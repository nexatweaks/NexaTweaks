/*
  camyw-best.js : tout le "cote jeu" du Game Booster, de la page Fortnite et de la page Retrac.
  Canaux (tous appeles par l'interface) :
    best:scan (id)                  -> etat du jeu "fn" (Fortnite) ou "rt" (Retrac) : fichier de config, valeurs, jeu ouvert, anti-triche
    best:apply (id, edits, lock)    -> ecrit UNIQUEMENT les lignes demandees dans GameUserSettings.ini (sauvegarde faite une fois)
    best:restore (id)               -> remet ton fichier d'origine
    best:live ()                    -> mesures en direct du jeu Retrac (CPU, GPU, RAM, priorite)
    best:boost ({ power, level })   -> Boost (voir ci-dessous), annule tout seul quand le jeu se ferme
    best:ram ()                     -> libere la RAM "en attente" de Windows (standby list), sans toucher au jeu
    best:services (liste, on)       -> met en pause / relance des services Windows inutiles (liste blanche interne)
    best:launch / best:pickGame / best:pickExe / best:procCount
    best:games / best:gameStates / best:gameSet / best:addGame   -> page "Jeux" (GPU performante, QoS, exclusion Defender)
    best:auto / best:autoState      -> Game Booster automatique : se lance quand un de tes jeux demarre, se coupe quand il se ferme
  Deux niveaux de Boost (reglage "gb_boost" dans camyw-settings.json, ou {level} a l'appel) :
    "prudent" (defaut) : plan d'alimentation rapide (si demande) + jeu en priorite haute + navigateurs / Discord / lanceurs en priorite basse.
    "aggressive"       : + ferme les applis de fond (selon camyw-apps : niveau de protection "gb_protect"), les fenetres de l'Explorateur de fichiers
                         (JAMAIS le shell : barre des taches et menu Demarrer restent), le lanceur Retrac, WebView2, Widgets, Phone Link, Game Bar, OneDrive.
  Tout est annule a la fin (priorites, plan d'alimentation, services, applis rouvertes). Si l'appli plante, l'etat est remis au prochain demarrage.
  Anti-triche (Arc.exe, Alea Anticheat, EasyAntiCheat, BattlEye...) : detecte en lecture seule, jamais touche ni ferme.
  Appele par main.js : require("./camyw-best")(ipcMain, dialog, app)
*/
const fs = require("fs"), path = require("path"), os = require("os"), { execFile, spawn } = require("child_process");
const cfg = require("./camyw-cfg"), rt = require("./camyw-retrac"), apps = require("./camyw-apps");

let ELECTRON_APP = null; try { ELECTRON_APP = require("electron").app; } catch (e) { }
const userData = () => { try { return ELECTRON_APP.getPath("userData"); } catch (e) { return path.join(process.env.APPDATA || os.homedir(), "Nexa Tweaks"); } };
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return d; } };
const writeJ = (f, o) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); } catch (e) { } };
const setting = (k, d) => { const v = readJ(path.join(userData(), "camyw-settings.json"), {})[k]; return v == null ? d : v; };
const STATE = () => path.join(userData(), "camyw-best-state.json");
const AUTOF = () => path.join(userData(), "camyw-auto.json");
const GAMESF = () => path.join(userData(), "camyw-games.json");
const sq = s => String(s).replace(/'/g, "''");
const exists = p => { try { return fs.existsSync(p); } catch (e) { return false; } };
const safeProc = n => /^[\w .\-]{1,80}$/.test(String(n || "")) ? String(n).replace(/\.exe$/i, "") : "";
const levelOf = o => String((o && o.level) || setting("gb_boost", "prudent")).toLowerCase() === "aggressive" ? "aggressive" : "prudent";

let PS = (cmd, ms) => new Promise(res => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='SilentlyContinue';" + cmd], { windowsHide: true, timeout: ms || 20000, maxBuffer: 16e6 }, (e, o) => res(String(o || ""))));
let RUN = (file, args, ms) => new Promise(res => execFile(file, args, { windowsHide: true, timeout: ms || 15000, maxBuffer: 8e6 }, (e, o, r) => res({ ok: !e, out: String(o || ""), err: String(r || (e && e.message) || "") })));

// ---------------------------------------------------------------- processus (tasklist : leger, sans PowerShell)
async function tasks() {
  const r = await RUN("tasklist", ["/FO", "CSV", "/NH"], 10000), rows = [];
  r.out.split(/\r?\n/).forEach(l => { const m = l.match(/^"([^"]+)","(\d+)"/); if (m) rows.push({ name: m[1], pid: +m[2] }); });
  return rows;
}
// spec = { names:[...], dir? } ; avec dir : seul un processus lance depuis ce dossier compte
async function findGame(spec) {
  const want = new Set((spec.names || []).map(n => safeProc(n).toLowerCase()).filter(Boolean));
  if (!want.size) return null;
  const hits = (await tasks()).filter(r => want.has(r.name.replace(/\.exe$/i, "").toLowerCase()));
  if (!hits.length) return null;
  if (!spec.dir) return { pid: hits[0].pid, name: hits[0].name.replace(/\.exe$/i, "") };
  const o = await PS("$d='" + sq(spec.dir) + "';Get-Process -Id " + hits.map(h => h.pid).join(",") + " -ErrorAction SilentlyContinue|Where-Object{$_.Path -and $_.Path.StartsWith($d,[StringComparison]::OrdinalIgnoreCase)}|Select-Object -First 1 Id,ProcessName|ConvertTo-Json -Compress");
  try { const j = JSON.parse(o); return j && j.Id ? { pid: j.Id, name: j.ProcessName } : null; } catch (e) { return null; }
}
const rtSpec = () => { const d = rt.detect(); return { names: ["FortniteClient-Win64-Shipping"], dir: d.gameDir || undefined }; };

// ---------------------------------------------------------------- scan / apply / restore
function fortniteDir() {
  const m = path.join(process.env.ProgramData || "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests");
  try { for (const f of fs.readdirSync(m)) { if (!/\.item$/i.test(f)) continue; const j = readJ(path.join(m, f), null);
    if (j && /^fortnite$/i.test(j.DisplayName || j.AppName || "") && j.InstallLocation && exists(j.InstallLocation)) return j.InstallLocation; } } catch (e) { }
  for (const b of [process.env.ProgramFiles, "C:\\Program Files"]) { const d = b && path.join(b, "Epic Games", "Fortnite"); if (d && exists(d)) return d; }
  return null;
}
async function scan(id) {
  if (id === "rt") {
    const d = rt.detect(), v = d.ini ? cfg.read(d.ini) : null;
    const [run, ac] = await Promise.all([rt.isRunning("rt", d.gameDir), d.arc || d.alea ? rt.anticheatRunning() : []]);
    const found = [d.arc && "Arc.exe", d.alea && "Alea Anticheat"].filter(Boolean);
    return { exists: !!d.ini, ini: d.ini, shared: d.shared, values: v && v.ok ? v.values : {}, running: run, launcher: d.launcher, gameFiles: d.gameDir,
      anticheat: { state: found.length ? found.join(" + ") + " detected" + (ac.length ? " (running)" : "") : "Arc.exe / Alea Anticheat not found" } };
  }
  if (id === "fn") {
    const ini = cfg.FN_INI(), ok = exists(ini), v = ok ? cfg.read(ini) : null, rd = rt.detect().gameDir, dir = fortniteDir();
    const eac = dir && (exists(path.join(dir, "EasyAntiCheat")) || exists(path.join(dir, "FortniteGame", "Binaries", "Win64", "EasyAntiCheat")));
    return { exists: ok, ini, values: v && v.ok ? v.values : {}, running: await rt.isRunning("fn", rd), launcher: null, gameFiles: dir,
      anticheat: { state: eac ? "EasyAntiCheat detected" : dir ? "No anti-cheat folder found" : "Fortnite not found" } };
  }
  return { exists: false, values: {}, running: false };
}
function cleanEdits(ed) {
  if (!ed || typeof ed !== "object") return null;
  const out = {}; let n = 0;
  for (const sec of Object.keys(ed)) {
    if (!/^[\w\/.\-: ]{1,120}$/.test(sec) || !ed[sec] || typeof ed[sec] !== "object") return null;
    out[sec] = {};
    for (const k of Object.keys(ed[sec])) {
      const v = ed[sec][k];
      if (!/^[\w.\-]{1,80}$/.test(k) || !(typeof v === "string" || typeof v === "number")) return null;
      const s = String(v); if (/[\r\n]/.test(s) || s.length > 100 || ++n > 80) return null;
      out[sec][k] = s;
    }
  }
  return out;
}
async function apply(id, edits, lock) {
  if (id !== "fn" && id !== "rt") return { ok: false, error: "Unknown game" };
  const ed = cleanEdits(edits); if (!ed) return { ok: false, error: "Invalid settings" };
  const s = await scan(id);
  if (!s.exists) return { ok: false, error: "Config file not found: launch the game once, then close it" };
  if (s.running) return { ok: false, error: "Close " + (id === "rt" ? "Retrac" : "Fortnite") + " first (it rewrites its config when closing)" };
  return cfg.applyEdits(s.ini, ed, !!lock);
}
async function restore(id) {
  if (id !== "fn" && id !== "rt") return { ok: false, error: "Unknown game" };
  const s = await scan(id);
  if (!s.ini || !exists(s.ini)) return { ok: false, error: "Config file not found" };
  if (s.running) return { ok: false, error: "Close " + (id === "rt" ? "Retrac" : "Fortnite") + " first" };
  return cfg.restoreFile(s.ini);
}

// ---------------------------------------------------------------- mesures en direct
let LIVE = null, LIVEBUSY = false;
async function live() {
  if (LIVEBUSY) return LIVE || { running: false };
  LIVEBUSY = true;
  try {
    const g = await findGame(rtSpec());
    if (!g) return (LIVE = { running: false });
    const o = await PS("$g=Get-Process -Id " + g.pid + " -ErrorAction SilentlyContinue;if(-not $g){'{\"running\":false}';return};$c=[Environment]::ProcessorCount;$t1=$g.TotalProcessorTime.TotalMilliseconds;Start-Sleep -Milliseconds 700;$g.Refresh();$t2=$g.TotalProcessorTime.TotalMilliseconds;" +
      "$cpu=[math]::Min(100,[math]::Round((($t2-$t1)/700)/$c*100,1));$gpu=0;try{$s=(Get-Counter ('\\GPU Engine(pid_" + g.pid + "*engtype_3D)\\Utilization Percentage') -ErrorAction Stop).CounterSamples|Measure-Object CookedValue -Sum;$gpu=[math]::Min(100,[math]::Round($s.Sum,1))}catch{};" +
      "$free=[math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024);@{running=$true;cpu=$cpu;gpu=$gpu;ram=[math]::Round($g.WorkingSet64/1MB);free=$free;prio=$g.PriorityClass.ToString();pid=$g.Id}|ConvertTo-Json -Compress", 15000);
    try { LIVE = JSON.parse(o); } catch (e) { LIVE = { running: true, cpu: 0, gpu: 0, ram: 0, free: 9999, prio: "?" }; }
    return LIVE;
  } finally { LIVEBUSY = false; }
}

// ---------------------------------------------------------------- RAM (standby list) : meme code que "Clear standby memory"
const PURGE_CS = 'using System;using System.Runtime.InteropServices;public class NxM{[DllImport("ntdll.dll")]public static extern int NtSetSystemInformation(int c,IntPtr i,int l);[DllImport("advapi32.dll",SetLastError=true)]public static extern bool OpenProcessToken(IntPtr h,int a,out IntPtr t);[DllImport("advapi32.dll",SetLastError=true)]public static extern bool LookupPrivilegeValue(string s,string n,out long l);[StructLayout(LayoutKind.Sequential,Pack=1)]public struct TP{public int C;public long L;public int A;}[DllImport("advapi32.dll",SetLastError=true)]public static extern bool AdjustTokenPrivileges(IntPtr t,bool d,ref TP n,int bl,IntPtr p,IntPtr r);public static int Purge(){IntPtr t;OpenProcessToken(System.Diagnostics.Process.GetCurrentProcess().Handle,0x28,out t);TP p=new TP();p.C=1;p.A=2;LookupPrivilegeValue(null,"SeProfileSingleProcessPrivilege",out p.L);AdjustTokenPrivileges(t,false,ref p,0,IntPtr.Zero,IntPtr.Zero);IntPtr m=Marshal.AllocHGlobal(4);Marshal.WriteInt32(m,4);int r=NtSetSystemInformation(80,m,4);Marshal.FreeHGlobal(m);return r;}}';
async function ram() {
  const o = await PS("Add-Type -TypeDefinition '" + PURGE_CS + "';[NxM]::Purge()", 30000);
  return /^\s*0\s*$/.test(o) ? { ok: true } : { ok: false, error: "Run the app as administrator to free the RAM" };
}

// ---------------------------------------------------------------- services (liste blanche : rien d'autre ne peut etre arrete)
const SVC_OK = new Set(["WSearch", "SysMain", "DiagTrack", "dmwappushservice", "DoSvc", "Spooler", "wuauserv", "UsoSvc", "Fax", "MapsBroker", "RetailDemo", "WalletService", "PhoneSvc", "lfsvc",
  "TrkWks", "WMPNetworkSvc", "icssvc", "SEMgrSvc", "XblAuthManager", "XblGameSave", "XboxNetApiSvc", "gupdate", "gupdatem", "edgeupdate", "edgeupdatem", "MozillaMaintenance"].map(s => s.toLowerCase()));
const SVC_AUTO = ["WSearch", "SysMain", "DiagTrack", "dmwappushservice", "DoSvc", "wuauserv", "UsoSvc"];
// owner "page" = page Game Booster (reste actif apres un redemarrage de l'appli) ; "sess" = Boost / mode auto (remis au prochain demarrage si plantage)
async function svcSet(list, on, owner) {
  const st = readJ(STATE(), {}); st[owner] = st[owner] || {}; st[owner].svc = st[owner].svc || [];
  if (on) {
    const names = [...new Set((Array.isArray(list) ? list : []).map(String).filter(n => /^[\w\-]{1,60}$/.test(n) && SVC_OK.has(n.toLowerCase())))];
    if (!names.length) return { ok: true, stopped: [] };
    const o = await PS("foreach($n in @('" + names.join("','") + "')){$s=Get-Service -Name $n -ErrorAction SilentlyContinue;if($s -and $s.Status -eq 'Running' -and $s.CanStop){try{Stop-Service -Name $n -Force -ErrorAction Stop;$n}catch{}}}", 60000);
    const stopped = o.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    st[owner].svc = [...new Set(st[owner].svc.concat(stopped))]; writeJ(STATE(), st);
    return { ok: true, stopped };
  }
  const back = st[owner].svc.filter(n => SVC_OK.has(String(n).toLowerCase()));
  if (back.length) await PS("foreach($n in @('" + back.join("','") + "')){Start-Service -Name $n -ErrorAction SilentlyContinue}", 60000);
  st[owner].svc = []; writeJ(STATE(), st);
  return { ok: true, started: back };
}

// ---------------------------------------------------------------- Boost : session (manuel ou automatique)
const PLAN_HIGH = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c", PLAN_ULT = "e9a42b02-d5df-448d-aa00-03f14749eb61";
const LOWER = ["chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "discord", "spotify", "steam", "steamwebhelper", "epicgameslauncher", "battle.net", "galaxyclient", "upc", "ubisoftconnect", "eadesktop", "origin", "onedrive"];
const JUNK = ["Widgets", "WidgetService", "PhoneExperienceHost", "YourPhone", "GameBar", "GameBarFTServer", "OneDrive", "msedgewebview2"];
const PRIOS = new Set(["Idle", "BelowNormal", "Normal", "AboveNormal", "High", "RealTime"]);
const S = { active: false, auto: false, level: "prudent", spec: null, seen: false, pid: 0, t0: 0, plan: null, prio: [], svc: false, closed: [], timer: null, watch: null, opts: {}, busy: false, steps: [] };

async function activePlan() { const r = await RUN("powercfg", ["/getactivescheme"]); const m = r.out.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i); return m ? m[1] : null; }
const setPlan = async g => (await RUN("powercfg", ["/setactive", g])).ok;
async function setPrio(pid, name, cls) {
  if (!PRIOS.has(cls) || !safeProc(name)) return null;
  const o = await PS("$p=Get-Process -Id " + (+pid) + " -ErrorAction SilentlyContinue;if($p -and $p.ProcessName -eq '" + sq(name) + "'){$o=$p.PriorityClass.ToString();$p.PriorityClass='" + cls + "';$o}");
  const old = o.trim(); return PRIOS.has(old) ? old : null;
}
async function lowerOthers() {
  const o = await PS("$r=@();foreach($n in @('" + LOWER.join("','") + "')){Get-Process -Name $n -ErrorAction SilentlyContinue|ForEach-Object{try{$old=$_.PriorityClass.ToString();if($old -ne 'BelowNormal'){$_.PriorityClass='BelowNormal';$r+=[pscustomobject]@{id=$_.Id;name=$_.ProcessName;old=$old}}}catch{}}};ConvertTo-Json -Compress @($r)", 30000);
  try { const j = JSON.parse(o); return (Array.isArray(j) ? j : j ? [j] : []).filter(x => x && x.id && PRIOS.has(x.old) && safeProc(x.name)).slice(0, 80); } catch (e) { return []; }
}
async function restorePrio(list) {
  const l = (list || []).filter(x => x && x.id && PRIOS.has(x.old) && safeProc(x.name)).slice(0, 120);
  if (!l.length) return;
  await PS(l.map(x => "$p=Get-Process -Id " + (+x.id) + " -ErrorAction SilentlyContinue;if($p -and $p.ProcessName -eq '" + sq(x.name) + "'){try{$p.PriorityClass='" + x.old + "'}catch{}}").join(";"), 30000);
}
function timerStart() {
  if (S.timer) return;
  try {
    const script = "$pp=" + process.pid + ";Add-Type -MemberDefinition '[DllImport(\"ntdll.dll\")] public static extern int NtSetTimerResolution(uint d,bool s,out uint c);' -Name T -Namespace NxT;$c=[uint32]0;[void][NxT.T]::NtSetTimerResolution(5000,$true,[ref]$c);while(Get-Process -Id $pp -ErrorAction SilentlyContinue){Start-Sleep -Seconds 3}";
    S.timer = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, stdio: "ignore" });
    S.timer.on("exit", () => { S.timer = null; }); S.timer.on("error", () => { S.timer = null; });
  } catch (e) { S.timer = null; }
}
const timerStop = () => { try { if (S.timer) S.timer.kill(); } catch (e) { } S.timer = null; };
const saveSess = () => { const st = readJ(STATE(), {}); st.sess = Object.assign({ svc: [] }, st.sess || {}, { plan: S.active ? S.plan : null }); if (!S.active) st.sess.svc = st.sess.svc || []; writeJ(STATE(), st); };

async function aggressiveStart(g) {
  // 1. applis de fond (niveau de protection de camyw-apps) ; elles seront rouvertes a la fin
  try { const l = await apps.list(); if (l.length) { const r = await apps.close(l.map(a => a.name)); if (r && r.ok) S.closed = l.filter(a => (r.closed || []).includes(a.name)).map(a => a.path); } } catch (e) { }
  // 2. fenetres de l'Explorateur de fichiers (le shell, la barre des taches et le menu Demarrer ne sont JAMAIS touches)
  await PS("try{(New-Object -ComObject Shell.Application).Windows()|Where-Object{$_.FullName -like '*\\explorer.exe'}|ForEach-Object{$_.Quit()}}catch{}");
  // 3. aides inutiles + lanceur Retrac + WebView2
  const names = JUNK.slice(); const d = rt.detect(); if (d.launcher) names.push(path.basename(d.launcher.path, path.extname(d.launcher.path)));
  const clean = names.map(safeProc).filter(n => n && !/^(arc|alea\S*|fortniteclient\S*|explorer)$/i.test(n));
  await PS("foreach($n in @('" + clean.map(sq).join("','") + "')){Get-Process -Name $n -ErrorAction SilentlyContinue|Stop-Process -Force -ErrorAction SilentlyContinue}", 30000);
  S.steps.push("background apps closed");
}
async function onGameStart(g) {
  S.steps.push("game " + g.name);
  const old = await setPrio(g.pid, g.name, "High"); if (old) { S.prio.push({ id: g.pid, name: g.name, old }); S.steps.push("game priority High"); }
  S.prio = S.prio.concat(await lowerOthers());
  if (S.opts.ram) await ram();
  if (S.opts.timer) timerStart();
  if (S.opts.svc) { const r = await svcSet(SVC_AUTO, true, "sess"); S.svc = !!(r && r.stopped && r.stopped.length); }
  if (S.level === "aggressive") await aggressiveStart(g);
}
async function tick() {
  if (!S.active || S.busy) return; S.busy = true;
  try {
    const g = await findGame(S.spec);
    if (g) { if (!S.seen || S.pid !== g.pid) { S.seen = true; S.pid = g.pid; await onGameStart(g); } }
    else if (S.seen || Date.now() - S.t0 > 45 * 60e3) await endSession();
  } catch (e) { } finally { S.busy = false; }
}
async function startSession(o) {
  if (S.active) await endSession();
  Object.assign(S, { active: true, auto: !!o.auto, level: o.level, spec: o.spec, seen: false, pid: 0, t0: Date.now(), plan: null, prio: [], svc: false, closed: [], opts: o, steps: [] });
  let okPlan = true;
  if (o.power) { const cur = await activePlan(); if (cur) { S.plan = cur; okPlan = (await setPlan(PLAN_HIGH)) || (await setPlan(PLAN_ULT)); if (okPlan) S.steps.push("power plan"); else S.plan = null; } else okPlan = false; }
  saveSess();
  S.watch = setInterval(tick, 3000); tick();
  return okPlan;
}
async function endSession() {
  if (!S.active) return;
  const keep = { plan: S.plan, prio: S.prio, svc: S.svc, closed: S.closed };
  clearInterval(S.watch); S.watch = null; S.active = false; S.auto = false; S.seen = false; S.pid = 0; timerStop();
  try { await restorePrio(keep.prio); } catch (e) { }
  try { if (keep.svc) await svcSet([], false, "sess"); } catch (e) { }
  try { if (keep.plan) await setPlan(keep.plan); } catch (e) { }
  try { if (keep.closed.length) await apps.open(keep.closed); } catch (e) { }
  S.plan = null; S.prio = []; S.closed = []; S.svc = false; saveSess();
}
async function boost(o) {
  o = o || {};
  const level = levelOf(o), ok = await startSession({ power: !!o.power, level, spec: rtSpec(), ram: false, timer: false, svc: false });
  return ok ? { ok: true, level, steps: S.steps.slice() } : { ok: false, level, error: "Run the app as administrator to change the power plan" };
}
// si l'appli a plante pendant un Boost : on remet les services et le plan d'alimentation
async function recover() {
  const st = readJ(STATE(), {}); if (!st.sess) return;
  try { if (st.sess.svc && st.sess.svc.length) await svcSet([], false, "sess"); } catch (e) { }
  try { if (st.sess.plan) await setPlan(st.sess.plan); } catch (e) { }
  const s2 = readJ(STATE(), {}); if (s2.sess) { s2.sess.plan = null; writeJ(STATE(), s2); }
}

// ---------------------------------------------------------------- lancer / choisir
async function launch() {
  const d = rt.detect(true);
  if (!d.launcher || !exists(d.launcher.path)) return { ok: false, error: "Retrac launcher not found" };
  try { const c = spawn(d.launcher.path, [], { cwd: path.dirname(d.launcher.path), detached: true, stdio: "ignore" }); c.on("error", () => { }); c.unref(); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
}
async function pickExe(dialog) {
  try {
    const r = await dialog.showOpenDialog({ title: "Select an application (.exe)", properties: ["openFile"], filters: [{ name: "Applications", extensions: ["exe"] }] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false };
    const f = r.filePaths[0]; if (!/\.exe$/i.test(f)) return { ok: false, error: "Pick an .exe file" };
    return { ok: true, name: path.basename(f), path: f };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ---------------------------------------------------------------- page "Jeux"
let GAMES = null, GT = 0;
const NOGAME = /unins|crash|redist|vc_?redist|dxsetup|dotnet|setup|easyanticheat|eac_|battleye|unitycrash|launcher_|cefprocess|webhelper|vcredist/i;
const NOTAGAME = /redistributable|steamworks|proton|steam linux|runtime|sdk|soundtrack|dedicated server|benchmark tool|wallpaper/i;
function bigExe(dir) {
  let best = null, size = 0;
  const w = (d, k) => { let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) { const p = path.join(d, e.name);
      if (e.isDirectory()) { if (k < 2 && !/^(_?commonredist|redist|engine|__installer)$/i.test(e.name)) w(p, k + 1); continue; }
      if (!/\.exe$/i.test(e.name) || NOGAME.test(e.name)) continue;
      try { const s = fs.statSync(p).size; if (s > size) { size = s; best = p; } } catch (x) { } } };
  w(dir, 0); return best;
}
async function games() {
  if (GAMES && Date.now() - GT < 60000) return GAMES;
  const list = [], seen = new Set();
  const add = (name, src, exe, dir, bid) => { if (!exe || !exists(exe)) return; const k = exe.toLowerCase(); if (seen.has(k)) return; seen.add(k);
    list.push({ name, src, exe, exeName: path.basename(exe), dir: dir || path.dirname(exe), bid: bid || undefined }); };
  const d = rt.detect(); if (d.gameDir) add("Retrac OGFN", "Retrac", path.join(d.gameDir, rt.REL_EXE), d.gameDir, "rt");
  const fd = fortniteDir(); if (fd) add("Fortnite", "Epic", path.join(fd, rt.REL_EXE), fd, "fn");
  // Epic
  const man = path.join(process.env.ProgramData || "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests");
  try { for (const f of fs.readdirSync(man)) { if (!/\.item$/i.test(f)) continue; const j = readJ(path.join(man, f), null);
    if (j && j.InstallLocation && j.LaunchExecutable && !/^fortnite$/i.test(j.DisplayName || "") && !NOTAGAME.test(j.DisplayName || "")) add(j.DisplayName || j.AppName, "Epic", path.join(j.InstallLocation, j.LaunchExecutable), j.InstallLocation); } } catch (e) { }
  // Steam
  const sd = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, "C:\\Program Files (x86)"].filter(Boolean).map(b => path.join(b, "Steam")).find(exists);
  if (sd) {
    const libs = new Set([sd]);
    try { const t = fs.readFileSync(path.join(sd, "steamapps", "libraryfolders.vdf"), "utf8"); let m; const re = /"path"\s+"([^"]+)"/g; while ((m = re.exec(t))) libs.add(m[1].replace(/\\\\/g, "\\")); } catch (e) { }
    for (const l of libs) { let fl = []; try { fl = fs.readdirSync(path.join(l, "steamapps")); } catch (e) { }
      for (const f of fl) { if (!/^appmanifest_\d+\.acf$/i.test(f)) continue;
        try { const t = fs.readFileSync(path.join(l, "steamapps", f), "utf8"), n = (t.match(/"name"\s+"([^"]+)"/) || [])[1], i = (t.match(/"installdir"\s+"([^"]+)"/) || [])[1];
          if (!n || !i || NOTAGAME.test(n)) continue; const dir = path.join(l, "steamapps", "common", i), exe = exists(dir) ? bigExe(dir) : null; if (exe) add(n, "Steam", exe, dir); } catch (e) { } } }
  }
  // Riot / Valorant
  add("VALORANT", "Riot", "C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe", "C:\\Riot Games\\VALORANT");
  // ajoutes a la main
  for (const g of readJ(GAMESF(), [])) if (g && g.exe) add(path.basename(g.exe, ".exe"), "Added", g.exe);
  list.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  GT = Date.now(); return (GAMES = list);
}
async function addGame(dialog) {
  const r = await pickExe(dialog); if (!r.ok) return r;
  const l = readJ(GAMESF(), []); if (!l.some(g => g.exe.toLowerCase() === r.path.toLowerCase())) l.push({ exe: r.path }); writeJ(GAMESF(), l.slice(-200)); GAMES = null;
  return { ok: true };
}
const qosName = exeName => "Nexa-" + String(exeName).replace(/[^\w]/g, "");
async function gameStates() {
  const o = await PS("$g=@();$k='HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences';if(Test-Path $k){$p=Get-ItemProperty $k;$p.PSObject.Properties|Where-Object{$_.Name -notlike 'PS*' -and [string]$_.Value -like '*GpuPreference=2*'}|ForEach-Object{$g+=$_.Name}};" +
    "$q=@(Get-NetQosPolicy -ErrorAction SilentlyContinue|Where-Object{$_.Name -like 'Nexa-*'}|ForEach-Object{$_.Name});$e=@((Get-MpPreference -ErrorAction SilentlyContinue).ExclusionPath|Where-Object{$_});ConvertTo-Json -Compress @{gpu=@($g);qos=@($q);ex=@($e)}", 30000);
  try { const j = JSON.parse(o), A = x => Array.isArray(x) ? x : x ? [x] : []; return { gpu: A(j.gpu), qos: A(j.qos), ex: A(j.ex) }; } catch (e) { return { gpu: [], qos: [], ex: [] }; }
}
const UNSAFE_DIR = /^([a-z]:\\?|[a-z]:\\(windows|users|program files|program files \(x86\)|programdata)\\?)$/i;
async function gameSet(g, k, on) {
  try {
    if (!g || typeof g.exe !== "string" || !path.isAbsolute(g.exe) || !/\.exe$/i.test(g.exe) || !exists(g.exe)) return { ok: false, error: "Game not found" };
    const exe = g.exe, exeName = path.basename(exe);
    if (k === "gpu") {
      const c = on ? "New-Item -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Force|Out-Null;New-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name '" + sq(exe) + "' -Value 'GpuPreference=2;' -PropertyType String -Force|Out-Null"
        : "Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences' -Name '" + sq(exe) + "' -ErrorAction SilentlyContinue";
      await PS(c); return { ok: true };
    }
    if (k === "qos") {
      const n = qosName(exeName);
      const o = await PS(on ? "$ErrorActionPreference='Stop';try{Get-NetQosPolicy -Name '" + n + "' -ErrorAction SilentlyContinue|Remove-NetQosPolicy -Confirm:$false;New-NetQosPolicy -Name '" + n + "' -AppPathNameMatch '" + sq(exeName) + "' -DSCPAction 46 -IPProtocolMatch Both|Out-Null;'OK'}catch{$_.Exception.Message}"
        : "$ErrorActionPreference='Stop';try{Get-NetQosPolicy -Name '" + n + "' -ErrorAction SilentlyContinue|Remove-NetQosPolicy -Confirm:$false;'OK'}catch{$_.Exception.Message}", 30000);
      return /OK/.test(o) ? { ok: true } : { ok: false, error: /denied|administrator|privilege|access/i.test(o) ? "Run the app as administrator" : (o.trim().split(/\r?\n/)[0] || "Failed") };
    }
    if (k === "scan") {
      const dir = path.resolve(String(g.dir || path.dirname(exe)));
      if (UNSAFE_DIR.test(dir) || dir.split(path.sep).filter(Boolean).length < 3) return { ok: false, error: "This folder is too wide to exclude" };
      if (!(exe.toLowerCase().startsWith(dir.toLowerCase() + path.sep))) return { ok: false, error: "The game is not in that folder" };
      const o = await PS("$ErrorActionPreference='Stop';try{" + (on ? "Add-MpPreference" : "Remove-MpPreference") + " -ExclusionPath '" + sq(dir) + "';'OK'}catch{$_.Exception.Message}", 30000);
      return /OK/.test(o) ? { ok: true } : { ok: false, error: /denied|administrator|privilege|access|0x800106ba/i.test(o) ? "Run the app as administrator (or Defender is managed by another antivirus)" : (o.trim().split(/\r?\n/)[0] || "Failed") };
    }
    return { ok: false, error: "Unknown option" };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ---------------------------------------------------------------- Game Booster automatique
let AUTO = { cfg: null, state: "off", game: "", w: null, busy: false };
const autoCfg = () => AUTO.cfg || (AUTO.cfg = Object.assign({ on: false, power: false, exes: [] }, readJ(AUTOF(), {})));
async function autoTick() {
  if (AUTO.busy) return; AUTO.busy = true;
  try {
    const c = autoCfg();
    if (S.active && S.auto) { AUTO.state = "active"; return; }
    if (AUTO.state === "active") { AUTO.state = "waiting"; AUTO.game = ""; }
    if (S.active) return;                                          // un Boost manuel est en cours : on ne s'en mele pas
    const g = await findGame({ names: c.exes });
    if (g) { AUTO.state = "active"; AUTO.game = g.name; await startSession({ power: !!c.power, level: levelOf(), spec: { names: [g.name] }, auto: true, ram: true, timer: true, svc: true }); }
  } catch (e) { } finally { AUTO.busy = false; }
}
function autoStart() {
  if (AUTO.w) { clearInterval(AUTO.w); AUTO.w = null; }
  const c = autoCfg();
  if (!c.on) { AUTO.state = "off"; AUTO.game = ""; if (S.active && S.auto) endSession(); return; }
  AUTO.state = S.active && S.auto ? "active" : "waiting"; AUTO.w = setInterval(autoTick, 3500);
}
async function autoSet(c) {
  const exes = [...new Set((Array.isArray(c && c.exes) ? c.exes : []).map(safeProc).filter(Boolean))].slice(0, 300);
  AUTO.cfg = { on: !!(c && c.on), power: !!(c && c.power), exes }; writeJ(AUTOF(), AUTO.cfg); autoStart();
  return { ok: true };
}

module.exports = (ipcMain, dialog, app) => {
  const H = (n, f) => ipcMain.handle("best:" + n, (_e, ...a) => f(...a));
  H("scan", id => scan(id)); H("apply", (id, e, l) => apply(id, e, l)); H("restore", id => restore(id));
  H("live", () => live()); H("boost", o => boost(o)); H("ram", () => ram());
  H("services", (l, on) => svcSet(l, !!on, "page"));
  H("launch", () => launch()); H("pickGame", () => rt.pickGame(dialog)); H("pickExe", () => pickExe(dialog));
  H("procCount", async () => ({ n: (await tasks()).length }));
  H("games", () => games()); H("gameStates", () => gameStates()); H("gameSet", (g, k, on) => gameSet(g, k, !!on)); H("addGame", () => addGame(dialog));
  H("auto", c => autoSet(c)); H("autoState", async () => ({ cfg: autoCfg(), state: AUTO.state, game: AUTO.game }));
  try { if (app && app.on) app.on("before-quit", () => { timerStop(); }); } catch (e) { }
  recover().then(() => autoStart()).catch(() => autoStart());
};
Object.assign(module.exports, { scan, apply, restore, boost, ram, svcSet, games, gameSet, gameStates, startSession, endSession, findGame, cleanEdits, levelOf, S, AUTO, autoSet,
  _mock: o => { if (o.PS) PS = o.PS; if (o.RUN) RUN = o.RUN; } });
