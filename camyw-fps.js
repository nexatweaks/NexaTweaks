/*
  camyw-fps.js : petit panneau FPS (haut gauche / haut centre / haut droite) au-dessus des jeux.
  Dans un jeu : vrais FPS du jeu (Present() DXGI). Au bureau / sans jeu : vrais FPS d'affichage mesures en direct (DESKTOP).
  Aucun outil a installer : les FPS sont lus avec le suivi d'evenements integre a Windows (ETW, fournisseur DXGI),
  en lecture passive, sans rien injecter dans le jeu (aucun risque anti-triche). Necessite les droits administrateur.
  Jeux DirectX 10/11/12 (Fortnite, Valorant, CS2...). Le jeu doit etre en "Plein ecran fenetre".
  La fenetre du panneau ignore la souris et le clavier.
  Appele par main.js : require("./camyw-fps")(ipcMain, app)
  Canaux : fps:start - fps:stop - fps:status - fps:pos { pos: "left" | "center" | "right" }
*/
const { BrowserWindow, screen } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const W = 214, H = 34, MARGIN = 14;
const POS = ["left", "center", "right"];

/* ---------- assistant Windows : compte les Present() DXGI par processus ---------- */
const CS = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class NexaFps
{
    [StructLayout(LayoutKind.Sequential)]
    struct WNODE_HEADER { public uint BufferSize; public uint ProviderId; public ulong HistoricalContext; public long TimeStamp; public Guid Guid; public uint ClientContext; public uint Flags; }

    [StructLayout(LayoutKind.Sequential)]
    struct EVENT_TRACE_PROPERTIES
    {
        public WNODE_HEADER Wnode;
        public uint BufferSize; public uint MinimumBuffers; public uint MaximumBuffers; public uint MaximumFileSize;
        public uint LogFileMode; public uint FlushTimer; public uint EnableFlags; public int AgeLimit;
        public uint NumberOfBuffers; public uint FreeBuffers; public uint EventsLost; public uint BuffersWritten;
        public uint LogBuffersLost; public uint RealTimeBuffersLost; public IntPtr LoggerThreadId;
        public uint LogFileNameOffset; public uint LoggerNameOffset;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct SYSTEMTIME { public ushort wYear; public ushort wMonth; public ushort wDayOfWeek; public ushort wDay; public ushort wHour; public ushort wMinute; public ushort wSecond; public ushort wMilliseconds; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct TIME_ZONE_INFORMATION
    {
        public int Bias;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string StandardName;
        public SYSTEMTIME StandardDate;
        public int StandardBias;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DaylightName;
        public SYSTEMTIME DaylightDate;
        public int DaylightBias;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct TRACE_LOGFILE_HEADER
    {
        public uint BufferSize; public uint Version; public uint ProviderVersion; public uint NumberOfProcessors;
        public long EndTime; public uint TimerResolution; public uint MaximumFileSize; public uint LogFileMode; public uint BuffersWritten;
        public Guid LogInstanceGuid; public IntPtr LoggerName; public IntPtr LogFileName;
        public TIME_ZONE_INFORMATION TimeZone;
        public long BootTime; public long PerfFreq; public long StartTime; public uint ReservedFlags; public uint BuffersLost;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct EVENT_TRACE_HEADER
    {
        public ushort Size; public ushort FieldTypeFlags; public uint Version; public uint ThreadId; public uint ProcessId;
        public long TimeStamp; public Guid Guid; public uint KernelTime; public uint UserTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct EVENT_TRACE
    {
        public EVENT_TRACE_HEADER Header; public uint InstanceId; public uint ParentInstanceId; public Guid ParentGuid;
        public IntPtr MofData; public uint MofLength; public uint ClientContext;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct EVENT_TRACE_LOGFILE
    {
        public IntPtr LogFileName; public IntPtr LoggerName; public long CurrentTime; public uint BuffersRead; public uint ProcessTraceMode;
        public EVENT_TRACE CurrentEvent; public TRACE_LOGFILE_HEADER LogfileHeader;
        public IntPtr BufferCallback; public uint BufferSize; public uint Filled; public uint EventsLost;
        public IntPtr EventRecordCallback; public uint IsKernelTrace; public IntPtr Context;
    }

    delegate void EventRecordCallback(IntPtr eventRecord);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    static extern uint StartTrace(out ulong sessionHandle, string sessionName, IntPtr properties);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    static extern uint ControlTrace(ulong sessionHandle, string sessionName, IntPtr properties, uint controlCode);
    [DllImport("advapi32.dll")]
    static extern uint EnableTraceEx2(ulong traceHandle, ref Guid providerId, uint controlCode, byte level, ulong matchAnyKeyword, ulong matchAllKeyword, uint timeout, IntPtr enableParameters);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern ulong OpenTrace(ref EVENT_TRACE_LOGFILE logfile);
    [DllImport("advapi32.dll")]
    static extern uint ProcessTrace(ulong[] handleArray, uint handleCount, IntPtr startTime, IntPtr endTime);
    [DllImport("advapi32.dll")]
    static extern uint CloseTrace(ulong traceHandle);
    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    static readonly object gate = new object();
    static Dictionary<uint, int> counts = new Dictionary<uint, int>();
    static Dictionary<uint, string> names = new Dictionary<uint, string>();
    static EventRecordCallback cb;
    static volatile bool stop = false;
    const string SESSION = "NexaTweaksFPS";

    static void Out(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }

    static void OnEvent(IntPtr rec)
    {
        if (Marshal.ReadInt16(rec, 40) != 42) return;               // DXGI : Present (debut)
        uint pid = (uint)Marshal.ReadInt32(rec, 12);
        lock (gate) { int n; counts.TryGetValue(pid, out n); counts[pid] = n + 1; }
    }

    static IntPtr MakeProps()
    {
        int baseSize = Marshal.SizeOf(typeof(EVENT_TRACE_PROPERTIES));
        int size = baseSize + 4096;
        IntPtr p = Marshal.AllocHGlobal(size);
        for (int i = 0; i < size; i += 8) Marshal.WriteInt64(p, i, 0);
        EVENT_TRACE_PROPERTIES pr = new EVENT_TRACE_PROPERTIES();
        pr.Wnode.BufferSize = (uint)size;
        pr.Wnode.Flags = 0x00020000;
        pr.Wnode.ClientContext = 1;
        pr.LogFileMode = 0x00000100;
        pr.LoggerNameOffset = (uint)baseSize;
        Marshal.StructureToPtr(pr, p, false);
        return p;
    }

    static string NameOf(uint pid)
    {
        string n;
        if (names.TryGetValue(pid, out n)) return n;
        try { n = Process.GetProcessById((int)pid).ProcessName.ToLower(); } catch (Exception) { n = ""; }
        if (names.Count > 300) names.Clear();
        names[pid] = n;
        return n;
    }

    static bool Ignored(string n)
    {
        if (n == "") return true;
        string[] bad = new string[] { "dwm", "explorer", "searchhost", "searchapp", "shellexperiencehost", "startmenuexperiencehost",
            "textinputhost", "applicationframehost", "system", "idle", "nexa tweaks", "nexatweaks", "powershell", "discord" };
        for (int i = 0; i < bad.Length; i++) if (n == bad[i]) return true;
        return false;
    }

    public static void Run()
    {
        ulong session = 0, th = ulong.MaxValue;
        uint r = StartTrace(out session, SESSION, MakeProps());
        if (r == 183)
        {
            ControlTrace(0, SESSION, MakeProps(), 1);
            r = StartTrace(out session, SESSION, MakeProps());
        }
        if (r != 0) { Out("E|StartTrace error " + r + (r == 5 ? " (run Nexa Tweaks as administrator)" : "")); return; }
        try
        {
            Guid dxgi = new Guid("CA11C036-0102-4A2D-A6AD-F03CFED5D3C9");
            r = EnableTraceEx2(session, ref dxgi, 1, 5, ulong.MaxValue, 0, 0, IntPtr.Zero);
            if (r != 0) { Out("E|EnableTrace error " + r); return; }
            cb = new EventRecordCallback(OnEvent);
            EVENT_TRACE_LOGFILE lf = new EVENT_TRACE_LOGFILE();
            lf.LoggerName = Marshal.StringToHGlobalUni(SESSION);
            lf.ProcessTraceMode = 0x10000100;
            lf.EventRecordCallback = Marshal.GetFunctionPointerForDelegate(cb);
            th = OpenTrace(ref lf);
            if (th == ulong.MaxValue) { Out("E|OpenTrace error " + Marshal.GetLastWin32Error()); return; }
            ulong handle = th;
            Thread t = new Thread(delegate () { ProcessTrace(new ulong[] { handle }, 1, IntPtr.Zero, IntPtr.Zero); });
            t.IsBackground = true; t.Start();
            Thread q = new Thread(delegate ()
            {
                try { string l; while ((l = Console.In.ReadLine()) != null) { if (l.Trim() == "q") break; } } catch (Exception) { }
                stop = true;
            });
            q.IsBackground = true; q.Start();
            Out("R|ready");
            Dictionary<uint, int> prev = new Dictionary<uint, int>();
            while (!stop)
            {
                Thread.Sleep(500);
                Dictionary<uint, int> snap;
                lock (gate) { snap = counts; counts = new Dictionary<uint, int>(); }
                Dictionary<uint, int> win = new Dictionary<uint, int>(prev);
                foreach (KeyValuePair<uint, int> kv0 in snap) { int a0; win.TryGetValue(kv0.Key, out a0); win[kv0.Key] = a0 + kv0.Value; }
                prev = snap;
                uint fg = 0;
                try { GetWindowThreadProcessId(GetForegroundWindow(), out fg); } catch (Exception) { }
                string bestName = ""; int best = 0;
                foreach (KeyValuePair<uint, int> kv in win)
                {
                    string n = NameOf(kv.Key);
                    if (Ignored(n)) continue;
                    int fps = kv.Value;
                    if (kv.Key == fg && fps >= 5) { best = fps; bestName = n; break; }
                    if (fps > best) { best = fps; bestName = n; }
                }
                Out("F|" + bestName + "|" + best);
            }
        }
        finally
        {
            stop = true;
            try { if (th != ulong.MaxValue) CloseTrace(th); } catch (Exception) { }
            try { ControlTrace(session, SESSION, MakeProps(), 1); } catch (Exception) { }
        }
    }
}
`;
const PS = "$ErrorActionPreference = 'Stop'\r\n" +
  "try { Add-Type -TypeDefinition @'\r\n" + CS.replace(/\r?\n/g, "\r\n") + "\r\n'@ -Language CSharp }\r\n" +
  "catch { [Console]::Out.WriteLine('E|compile: ' + $_.Exception.Message.Split(\"`n\")[0]); exit 1 }\r\n" +
  "[NexaFps]::Run()\r\n";

module.exports = (ipcMain, app) => {
  const cfgFile = () => path.join(app.getPath("userData"), "nexa-fps.json");
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(cfgFile(), "utf8")); } catch (e) { return {}; } };
  const saveCfg = o => { try { fs.writeFileSync(cfgFile(), JSON.stringify(Object.assign(readCfg(), o))); } catch (e) { } };

  let win = null, proc = null, pos = POS.includes(readCfg().pos) ? readCfg().pos : "right";
  let starting = false, warn = "";

  /* ---------- fenetre du panneau ---------- */
  const html = () => "data:text/html;charset=utf-8," + encodeURIComponent(
    '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}' +
    'body{display:flex;align-items:center;justify-content:center;font:700 15px "Segoe UI",system-ui,sans-serif;color:#fff}' +
    '#b{display:flex;align-items:baseline;gap:6px;padding:6px 14px;border-radius:9px;background:rgba(0,0,0,.72);border:1px solid rgba(255,255,255,.18)}' +
    '#v{min-width:34px;text-align:right;font-variant-numeric:tabular-nums}small{font-size:10px;font-weight:600;letter-spacing:.08em;opacity:.65;white-space:nowrap}</style>' +
    '<div id="b"><span id="v">--</span><small id="l">FPS</small></div>' +
    '<script>var game=0,desk=0,n=0,t0=performance.now();' +
    'function render(){var v=document.getElementById("v"),l=document.getElementById("l");' +
    'if(game>=5){v.textContent=game;l.textContent="FPS"}else{v.textContent=desk>0?desk:"--";l.textContent="FPS \u00b7 DESKTOP"}}' +
    'window.nx=function(g){game=g|0;render()};' +
    'function loop(t){n++;if(t-t0>=1000){desk=Math.round(n*1000/(t-t0));n=0;t0=t;render()}requestAnimationFrame(loop)}' +
    'requestAnimationFrame(loop);<\/script>');

  function place() {
    if (!win || win.isDestroyed()) return;
    const b = screen.getPrimaryDisplay().bounds;
    const x = pos === "left" ? b.x + MARGIN : pos === "center" ? b.x + Math.round((b.width - W) / 2) : b.x + b.width - W - MARGIN;
    win.setBounds({ x: Math.round(x), y: Math.round(b.y + MARGIN), width: W, height: H });
  }
  async function makeWin() {
    win = new BrowserWindow({
      width: W, height: H, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, backgroundThrottling: false }
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "screen-saver");
    win.on("closed", () => { win = null; });
    win.webContents.on("will-navigate", e => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    await win.loadURL(html());
    place();
    win.showInactive();
    win.setAlwaysOnTop(true, "screen-saver");
  }
  const show = txt => {
    if (win && !win.isDestroyed()) win.webContents.executeJavaScript("window.nx&&window.nx(" + (parseInt(txt, 10) || 0) + ")").catch(() => { });
  };

  /* ---------- assistant ETW ---------- */
  function launch() {
    return new Promise(resolve => {
      let buf = "", done = false, p = null;
      const finish = (ok, err) => { if (done) return; done = true; clearTimeout(to); resolve(ok ? { p } : { error: err || "FPS could not start" }); };
      const to = setTimeout(() => { try { p && p.kill(); } catch (e) { } finish(false, "FPS helper did not start (timeout)"); }, 30000);
      try {
        const f = path.join(app.getPath("userData"), "nexa-fps.ps1");
        fs.writeFileSync(f, PS, "utf8");
        p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", f],
          { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      } catch (e) { return finish(false, e.message); }
      p.on("error", e => finish(false, e.message));
      p.on("exit", () => { if (proc === p) proc = null; finish(false, "FPS helper stopped"); });
      p.stdout.on("data", d => {
        buf += d.toString("utf8");
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, ""); buf = buf.slice(i + 1);
          if (line.startsWith("R|")) finish(true);
          else if (line.startsWith("E|")) { finish(false, line.slice(2).slice(0, 180)); try { p.kill(); } catch (e) { } }
          else if (line.startsWith("F|")) {
            const c = line.split("|"), n = parseInt(c[2], 10) || 0;
            show(n >= 5 ? n : 0);
          }
        }
      });
      p.stderr.on("data", () => { });
    });
  }

  async function start() {
    if (win || starting) return { ok: true };
    starting = true;
    try {
      const r = await launch();
      if (r.p) { proc = r.p; warn = ""; } else warn = r.error || "game tracking unavailable";
      await makeWin();
      show(0);
      return { ok: true, warn };
    } finally { starting = false; }
  }
  function stop() {
    if (proc) {
      const p = proc; proc = null;
      try { p.stdin.write("q\n"); p.stdin.end(); } catch (e) { }
      setTimeout(() => { try { p.kill(); } catch (e) { } }, 2500);
    }
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  ipcMain.handle("fps:start", async () => { try { return await start(); } catch (e) { stop(); return { ok: false, error: e.message }; } });
  ipcMain.handle("fps:stop", () => { stop(); return { ok: true }; });
  ipcMain.handle("fps:status", () => ({ ok: true, on: !!win, pos, warn }));
  ipcMain.handle("fps:pos", (_e, p) => {
    const v = p && typeof p === "object" ? p.pos : p;
    if (!POS.includes(v)) return { ok: false, error: "Invalid position" };
    pos = v; saveCfg({ pos }); place();
    return { ok: true, pos };
  });
  app.on("before-quit", stop);
};
