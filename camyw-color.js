/*
  camyw-color.js : "Game Color" (saturation jusqu'a 300 %, luminosite, contraste).
  Appele par main.js : require("./camyw-color")(ipcMain, { app, log })
  Canaux : gc:apply · gc:status · gc:stop

  Comment ca marche :
  - Un petit programme PowerShell (nexa-color.ps1, dans le dossier de donnees de l'appli) reste en fond tant que Nexa Tweaks est ouvert.
  - Il applique une matrice de couleurs a l'ecran avec l'API Windows "Magnification" (MagSetFullscreenColorEffect),
    la meme que les filtres de couleur de Windows. Aucun fichier du jeu n'est lu ni modifie, rien n'est ecrit dans le registre.
  - Il regarde quelle fenetre est au premier plan : les couleurs ne sont appliquees que quand le jeu choisi est devant
    (option "Seulement dans le jeu"), sinon sur tout l'ecran.
  - Fermer le programme (ou Nexa Tweaks, ou un plantage) remet les couleurs normales toute seule : il n'y a rien a restaurer.
*/
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');

const DEFAULT_GAMES = ['FortniteClient-Win64-Shipping', 'cs2', 'VALORANT-Win64-Shipping'];

const PS = String.raw`# Nexa Tweaks - Game Color helper. ASCII only on purpose (Windows PowerShell 5.1 safe).
$ErrorActionPreference = 'Stop'
$cs = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class NxC {
  [StructLayout(LayoutKind.Sequential)]
  public struct NxM { [MarshalAs(UnmanagedType.ByValArray, SizeConst = 25)] public float[] t; }
  [DllImport("Magnification.dll")] static extern bool MagInitialize();
  [DllImport("Magnification.dll")] static extern bool MagUninitialize();
  [DllImport("Magnification.dll")] static extern bool MagSetFullscreenColorEffect(ref NxM e);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

  static readonly float[] ID = new float[] { 1,0,0,0,0, 0,1,0,0,0, 0,0,1,0,0, 0,0,0,1,0, 0,0,0,0,1 };
  static float[] want = (float[])ID.Clone();
  static float[] cur = null;
  static bool only = true;
  static HashSet<string> games = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  static Queue<string> q = new Queue<string>();
  static object lk = new object();
  static string lastFg = "";
  static int lastState = -1;

  static bool Same(float[] a, float[] b) {
    if (a == null || b == null) return false;
    for (int i = 0; i < 25; i++) if (Math.Abs(a[i] - b[i]) > 0.0005f) return false;
    return true;
  }
  static bool Send(float[] m) { NxM e = new NxM(); e.t = m; return MagSetFullscreenColorEffect(ref e); }
  static string Fg() {
    try {
      uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid);
      if (pid == 0) return "";
      return Process.GetProcessById((int)pid).ProcessName;
    } catch (Exception) { return ""; }
  }
  static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }

  public static void Run() {
    if (!MagInitialize()) { Say("ERR init"); return; }
    Thread rd = new Thread(delegate() {
      try { string l; while ((l = Console.In.ReadLine()) != null) { lock (lk) { q.Enqueue(l); } } } catch (Exception) { }
      lock (lk) { q.Enqueue("Q"); }
    });
    rd.IsBackground = true; rd.Start();
    Say("READY");
    bool quit = false;
    while (!quit) {
      List<string> cmds = new List<string>();
      lock (lk) { while (q.Count > 0) cmds.Add(q.Dequeue()); }
      foreach (string c in cmds) {
        try {
          if (c == "Q") { quit = true; }
          else if (c.StartsWith("M ")) {
            string[] p = c.Substring(2).Trim().Split(' ');
            if (p.Length == 25) { float[] m = new float[25]; for (int i = 0; i < 25; i++) m[i] = float.Parse(p[i], CultureInfo.InvariantCulture); want = m; }
          }
          else if (c.StartsWith("ONLY ")) { only = c.Substring(5).Trim() == "1"; }
          else if (c.StartsWith("GAMES")) {
            games.Clear();
            foreach (string g in c.Substring(5).Trim().Split(';')) { string n = g.Trim(); if (n.Length > 0) games.Add(n); }
          }
        } catch (Exception) { }
      }
      if (quit) break;
      string fg = Fg();
      bool apply = !Same(want, ID) && (!only || games.Contains(fg));
      try {
        if (apply) { if (!Same(cur, want)) { if (Send(want)) cur = (float[])want.Clone(); } }
        else if (cur != null) { Send(ID); cur = null; }
      } catch (Exception) { }
      int st = (cur != null) ? 1 : 0;
      if (st != lastState || (only && games.Contains(fg) && fg != lastFg)) { lastState = st; Say("APPLIED " + st + " " + (games.Contains(fg) ? fg : "")); }
      lastFg = fg;
      Thread.Sleep(300);
    }
    try { Send(ID); } catch (Exception) { }
    try { MagUninitialize(); } catch (Exception) { }
  }
}
'@
Add-Type -TypeDefinition $cs -Language CSharp -ReferencedAssemblies System.Core
[NxC]::Run()
`;

const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const mul = (a, b) => { const r = new Array(25).fill(0); for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) for (let k = 0; k < 5; k++) r[i * 5 + j] += a[i * 5 + k] * b[k * 5 + j]; return r; };

// Meme ordre et memes poids que l'apercu CSS de l'appli : luminosite, puis contraste, puis saturation.
// Magnification utilise des vecteurs ligne : sortie = entree x matrice (la derniere ligne sert de decalage).
function matrix(sat, bri, con) {
  const s = sat / 100, b = bri / 100, c = con / 100, t = 0.5 * (1 - c), wr = 0.213, wg = 0.715, wb = 0.072;
  const B = [b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  const C = [c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, c, 0, 0, 0, 0, 0, 1, 0, t, t, t, 0, 1];
  const S = [wr * (1 - s) + s, wr * (1 - s), wr * (1 - s), 0, 0,
             wg * (1 - s), wg * (1 - s) + s, wg * (1 - s), 0, 0,
             wb * (1 - s), wb * (1 - s), wb * (1 - s) + s, 0, 0,
             0, 0, 0, 1, 0,
             0, 0, 0, 0, 1];
  return mul(mul(B, C), S);
}

module.exports = (ipcMain, ctx) => {
  const { app, log } = ctx;
  let child = null, startP = null;
  let st = { running: false, applied: false, game: '', error: '' };
  let cfg = { on: false, sat: 100, bri: 100, con: 100, only: true, games: DEFAULT_GAMES.slice() };
  let buf = '';

  const send = line => { try { if (child && child.stdin && child.stdin.writable) child.stdin.write(line + '\n'); } catch (e) { log('color write: ' + e); } };
  const push = () => {
    const m = cfg.on ? matrix(cfg.sat, cfg.bri, cfg.con) : matrix(100, 100, 100);
    send('M ' + m.map(x => x.toFixed(5)).join(' '));
    send('ONLY ' + (cfg.only ? '1' : '0'));
    send('GAMES ' + cfg.games.join(';'));
  };

  const stop = () => {
    const c = child; child = null; st = { running: false, applied: false, game: '', error: st.error && !st.running ? st.error : '' };
    if (!c) return;
    try { c.stdin.write('Q\n'); c.stdin.end(); } catch (e) {}
    setTimeout(() => { try { c.kill(); } catch (e) {} }, 1500);
  };

  const start = () => {
    if (child && st.running) return Promise.resolve(true);
    if (startP) return startP;
    startP = start0().then(ok => { startP = null; return ok; });
    return startP;
  };
  const start0 = () => new Promise(res => {
    if (child) return res(true);
    if (process.platform !== 'win32') { st.error = 'Windows only'; return res(false); }
    let file;
    try { const dir = app.getPath('userData'); fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, 'nexa-color.ps1'); fs.writeFileSync(file, '\uFEFF' + PS); }
    catch (e) { log('color prepare: ' + e); st.error = 'Could not prepare Game Color'; return res(false); }
    let done = false;
    const fin = ok => { if (!done) { done = true; res(ok); } };
    try {
      const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      child = c; buf = ''; st.error = '';
      c.stdout.on('data', d => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (l === 'READY') { st.running = true; push(); fin(true); }
          else if (l === 'ERR init') { st.error = 'Windows refused the color filter (is Magnifier or another color filter running?)'; fin(false); }
          else if (l.startsWith('APPLIED ')) { const p = l.split(' '); st.applied = p[1] === '1'; st.game = p.slice(2).join(' '); }
        }
      });
      c.stderr.on('data', d => { const t = String(d).trim().slice(0, 300); if (t) log('color helper: ' + t); });
      c.on('error', e => { log('color spawn: ' + e); if (child === c) { child = null; st = { running: false, applied: false, game: '', error: 'Could not start Game Color' }; } fin(false); });
      c.on('exit', () => { if (child === c) { child = null; st = { running: false, applied: false, game: '', error: st.error || (done ? '' : 'Game Color stopped unexpectedly') }; } fin(false); });
      setTimeout(() => fin(false), 20000);
    } catch (e) { log('color start: ' + e); child = null; st.error = 'Could not start Game Color'; fin(false); }
  });

  const clean = c => {
    const games = (Array.isArray(c && c.games) ? c.games : DEFAULT_GAMES)
      .map(g => String(g).trim().replace(/\.exe$/i, '')).filter(g => /^[A-Za-z0-9._ -]{1,60}$/.test(g)).slice(0, 20);
    return { on: !!(c && c.on), sat: num(c && c.sat, 0, 300, 100), bri: num(c && c.bri, 50, 150, 100), con: num(c && c.con, 50, 150, 100), only: !(c && c.only === false), games: games.length ? games : DEFAULT_GAMES.slice() };
  };

  ipcMain.handle('gc:apply', async (_e, c) => {
    cfg = clean(c);
    if (!cfg.on) { if (child) push(); stop(); return { ok: true, running: false }; }
    const ok = await start();
    if (!ok) return { ok: false, error: st.error || 'Could not start Game Color' };
    push();
    return { ok: true, running: true };
  });
  ipcMain.handle('gc:status', () => ({ ok: true, running: st.running, applied: st.applied, game: st.game, error: st.error }));
  ipcMain.handle('gc:stop', () => { cfg.on = false; stop(); return { ok: true }; });

  app.on('before-quit', () => { try { if (child) { child.stdin.write('Q\n'); child.kill(); } } catch (e) {} });
};

module.exports.matrix = matrix;
