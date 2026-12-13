/*
  camyw-retrac.js : niveaux graphiques pour Retrac OGFN (Balanced / Recommended) dans son GameUserSettings.ini.
  - Detection automatique : lanceur Retrac, dossier des fichiers du jeu (FortniteGame\Binaries\Win64\FortniteClient-Win64-Shipping.exe),
    fichier de config, et presence des anti-triche Arc.exe et Alea Anticheat (lecture seule : on n'y touche JAMAIS).
  - Si la detection echoue : bouton "Locate Retrac folder" (canal rt:browse) -> le dossier choisi est memorise (camyw-retrac.json).
  - Le fichier de config est cherche d'abord dans le dossier du jeu (FortniteGame\Saved\Config\WindowsClient), puis dans
    %LOCALAPPDATA%\FortniteGame\... (emplacement habituel des builds OG ; il peut etre partage avec Fortnite : status.shared = true).
  - Une sauvegarde de TON fichier est faite une seule fois (GameUserSettings.ini.camyw-backup) ; "Restore" la remet.
  - Aucun fichier du jeu n'est modifie : seulement le fichier de config.
  Canaux : rt:status - rt:apply (niveau) - rt:restore - rt:browse
  Appele par main.js : require("./camyw-retrac")(ipcMain, dialog, app)
*/
const fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");
const cfg = require("./camyw-cfg");

const EXE = "FortniteClient-Win64-Shipping.exe";
const REL_EXE = path.join("FortniteGame", "Binaries", "Win64", EXE);
const REL_INI = path.join("FortniteGame", "Saved", "Config", "WindowsClient", "GameUserSettings.ini");
const SKIP = /^(node_modules|\.git|windows|\$recycle\.bin|system volume information|microsoft|packages|temp|cache|code cache|gpucache|crashpad|logs?)$/i;

let ELECTRON_APP = null; try { ELECTRON_APP = require("electron").app; } catch (e) { }
const userData = () => { try { return ELECTRON_APP.getPath("userData"); } catch (e) { return path.join(process.env.APPDATA || os.homedir(), "Nexa Tweaks"); } };
const SAVE = () => path.join(userData(), "camyw-retrac.json");
const loadSaved = () => { try { return JSON.parse(fs.readFileSync(SAVE(), "utf8")) || {}; } catch (e) { return {}; } };
const saveSaved = o => { try { fs.mkdirSync(path.dirname(SAVE()), { recursive: true }); fs.writeFileSync(SAVE(), JSON.stringify(o)); } catch (e) { } };

// PowerShell (remplacable dans les tests)
let PS = cmd => new Promise(res => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd],
  { windowsHide: true, timeout: 15000, maxBuffer: 4e6 }, (e, o) => res(e ? "" : String(o || ""))));

// ---------------------------------------------------------------- recherche de fichiers (bornee)
function walk(root, maxDepth, pred, limit) {
  const q = [[root, 0]]; let n = 0; limit = limit || 4000;
  while (q.length) {
    const [d, k] = q.shift(); let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of ents) {
      if (++n > limit) return null;
      const p = path.join(d, e.name);
      if (pred(e, p)) return p;
      if (e.isDirectory() && k < maxDepth && !SKIP.test(e.name)) q.push([p, k + 1]);
    }
  }
  return null;
}
const exists = p => { try { return fs.existsSync(p); } catch (e) { return false; } };

// dossier "racine du jeu" (celui qui contient FortniteGame\Binaries\Win64\...exe) a partir d'un dossier choisi
function normalizeGameDir(p) {
  if (!p) return null;
  let d = path.resolve(String(p));
  for (let i = 0; i < 5 && d; i++) { if (exists(path.join(d, REL_EXE))) return d; const up = path.dirname(d); if (up === d) break; d = up; }
  const hit = walk(path.resolve(String(p)), 6, (e, f) => !e.isDirectory() && e.name.toLowerCase() === EXE.toLowerCase());
  if (hit) { const r = path.resolve(hit, "..", "..", "..", ".."); return exists(path.join(r, REL_EXE)) ? r : null; }
  return null;
}

const roots = () => {
  const E = process.env, r = [];
  const add = x => { if (x && exists(x)) r.push(x); };
  add(E.LOCALAPPDATA && path.join(E.LOCALAPPDATA, "Programs")); add(E.LOCALAPPDATA); add(E.APPDATA);
  add(E.ProgramFiles); add(E["ProgramFiles(x86)"]); add(E.ProgramData);
  if (process.platform === "win32") for (const L of "CDEFGHIJ") { const d = L + ":\\"; if (!exists(d)) continue;
    try { fs.readdirSync(d, { withFileTypes: true }).forEach(e => { if (e.isDirectory() && /retrac|ogfn/i.test(e.name)) r.push(path.join(d, e.name)); }); } catch (e) { } }
  return r;
};
const isLauncherExe = (e, p) => !e.isDirectory() && /^retrac.*\.exe$/i.test(e.name) && !/unins|uninstall|crash|update/i.test(e.name);

let CACHE = null, CT = 0;
function detect(force) {
  if (!force && CACHE && Date.now() - CT < 5000) return CACHE;
  const sv = loadSaved(), out = { launcher: null, gameDir: null, ini: null, shared: false, arc: null };
  // 1. dossier choisi a la main
  if (sv.dir && exists(sv.dir)) out.gameDir = normalizeGameDir(sv.dir);
  // 2. lanceur Retrac
  let launcher = sv.launcher && exists(sv.launcher) ? sv.launcher : null;
  const R = roots();
  if (!launcher) for (const r of R) { const d = /retrac|ogfn/i.test(path.basename(r)) ? r : null;
    const hit = d ? walk(d, 3, isLauncherExe) : walk(r, 2, (e, p) => isLauncherExe(e, p) && /retrac/i.test(p)); if (hit) { launcher = hit; break; } }
  if (launcher) out.launcher = { path: launcher };
  // 3. fichiers du jeu : a cote du lanceur, ou dans les dossiers Retrac / OGFN
  if (!out.gameDir) {
    const cands = [];
    if (launcher) { cands.push(path.dirname(launcher)); cands.push(path.dirname(path.dirname(launcher))); }
    R.forEach(r => { if (/retrac|ogfn/i.test(path.basename(r))) cands.push(r); });
    for (const c of cands) { const g = normalizeGameDir(c); if (g) { out.gameDir = g; break; } }
  }
  // 4. fichier de config
  if (out.gameDir) {
    const local = path.join(out.gameDir, REL_INI), shared = cfg.FN_INI();
    if (exists(local)) out.ini = local; else if (exists(shared)) { out.ini = shared; out.shared = true; }
  }
  // 5. anti-triche Arc.exe (lecture seule)
  const isArc = (e) => !e.isDirectory() && /^arc\.exe$/i.test(e.name);
  const isAlea = (e) => /^alea[\w .\-]*$/i.test(e.name);          // Alea Anticheat : alea*.exe / alea*.sys / dossier "Alea..."
  const bases = [out.gameDir && [out.gameDir, 3], launcher && [path.dirname(launcher), 2]].filter(Boolean);
  for (const base of bases) { const h = walk(base[0], base[1], isArc); if (h) { out.arc = h; break; } }
  for (const base of bases) { const h = walk(base[0], base[1], isAlea); if (h) { out.alea = h; break; } }
  CACHE = out; CT = Date.now(); return out;
}

// ---------------------------------------------------------------- jeu en cours ?
// chemins des processus FortniteClient en cours (pour ne pas confondre Retrac et Fortnite)
async function runningPaths() {
  const o = await PS("Get-Process -Name FortniteClient-Win64-Shipping -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }");
  return o.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}
const under = (p, dir) => { const a = path.resolve(p).toLowerCase(), b = path.resolve(dir).toLowerCase() + path.sep; return a.startsWith(b); };
// kind : "rt" -> un FortniteClient lance depuis le dossier Retrac ; "fn" -> un FortniteClient hors du dossier Retrac
async function isRunning(kind, gameDir) {
  const ps = await runningPaths();
  if (!ps.length) return false;
  if (!gameDir) return kind === "fn";
  const inRt = ps.some(p => under(p, gameDir));
  return kind === "rt" ? inRt : ps.some(p => !under(p, gameDir));
}
// anti-triche en cours ? (lecture seule) -> liste des noms trouves : "Arc", "Alea..."
async function anticheatRunning() {
  const o = await PS("Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^(Arc|alea.*)$' } | Select-Object -ExpandProperty ProcessName -Unique");
  return o.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}
const arcRunning = async () => (await anticheatRunning()).length > 0;

// ---------------------------------------------------------------- niveaux
const U = "/Script/FortniteGame.FortGameUserSettings";
const sg = (tex, view, rest) => Object.assign({ "sg.TextureQuality": tex, "sg.ViewDistanceQuality": view, "sg.ShadowQuality": 0, "sg.AntiAliasingQuality": 0, "sg.GlobalIlluminationQuality": 0,
  "sg.ReflectionQuality": 0, "sg.PostProcessQuality": 0, "sg.EffectsQuality": 0, "sg.FoliageQuality": 0, "sg.ShadingQuality": 0 }, rest || {});
const COMMON = { bShowGrass: "False", bMotionBlur: "False", bUseVSync: "False", FrameRateLimit: "0.000000" };
const PRESETS = {
  potato:      { [U]: COMMON, ScalabilityGroups: sg(0, 0, { "sg.ResolutionQuality": 70 }), PerformanceMode: { MeshQuality: 0 } },
  balanced:    { [U]: COMMON, ScalabilityGroups: sg(1, 1), PerformanceMode: { MeshQuality: 1 } },
  recommended: { [U]: COMMON, ScalabilityGroups: sg(2, 2), PerformanceMode: { MeshQuality: 1 } }
};

async function status() {
  const d = detect(), found = !!(d.gameDir || d.launcher);
  const o = { found, ini: d.ini || null, shared: d.shared, launcher: d.launcher, gameFiles: d.gameDir, running: false, preset: null, backup: false };
  if (d.ini) {
    const v = cfg.read(d.ini); o.backup = exists(cfg.BACKUP(d.ini));
    if (v.ok) { const t = v.values["sg.texturequality"]; o.preset = t === undefined ? null : t === "0" ? "potato" : t === "1" ? "balanced" : t === "2" ? "recommended" : "custom"; }
  }
  o.running = await isRunning("rt", d.gameDir);
  return o;
}
async function apply(name) {
  const P = PRESETS[name]; if (!P) return { ok: false, error: "Unknown level" };
  const d = detect(true);
  if (!d.ini) return { ok: false, error: d.gameDir || d.launcher ? "Retrac found: launch it once to create its config" : "Retrac not found on this PC" };
  if (await isRunning("rt", d.gameDir)) return { ok: false, error: "Close Retrac first (it rewrites its config when closing)" };
  const r = cfg.applyEdits(d.ini, P, true);
  return r.ok ? { ok: true, verified: true, shared: d.shared } : r;
}
async function restore() {
  const d = detect(true);
  if (!d.ini) return { ok: false, error: "Retrac config not found" };
  if (await isRunning("rt", d.gameDir)) return { ok: false, error: "Close Retrac first" };
  return cfg.restoreFile(d.ini);
}
async function pickGame(dialog, title) {
  try {
    const r = await dialog.showOpenDialog({ title: title || "Select the Retrac folder (the one that contains FortniteGame)", properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false };
    const g = normalizeGameDir(r.filePaths[0]);
    if (!g) return { ok: false, error: "No FortniteGame\\Binaries\\Win64\\" + EXE + " in this folder" };
    const sv = loadSaved(); sv.dir = g; saveSaved(sv); CACHE = null;
    return { ok: true, dir: g };
  } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = (ipcMain, dialog) => {
  ipcMain.handle("rt:status", () => status());
  ipcMain.handle("rt:apply", (_e, n) => apply(n));
  ipcMain.handle("rt:restore", () => restore());
  ipcMain.handle("rt:browse", () => pickGame(dialog));
};
Object.assign(module.exports, { status, apply, restore, pickGame, detect, normalizeGameDir, isRunning, arcRunning, anticheatRunning, walk, PRESETS, loadSaved, saveSaved, userData, EXE, REL_EXE,
  _setPS: f => { PS = f; }, _reset: () => { CACHE = null; } });
