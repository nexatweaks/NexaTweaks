/*
  camyw-nvidia.js : profil du pilote NVIDIA pour Fortnite (LOD bias des textures + settings compétitifs).
  Passe par NVIDIA Profile Inspector (outil gratuit, de Orbmu2k) : nvidiaProfileInspector.exe est dans le dossier "tools" (copie dans l'appli installee via package.json > extraResources).
  Settings du pilote uniquement, les fichiers du jeu ne sont pas touchés. Non testé sur une vraie machine NVIDIA.
*/
const fs = require("fs"), os = require("os"), path = require("path"), { execFile } = require("child_process");
// Valeurs DWORD telles qu'affichees dans NVIDIA Profile Inspector. DX : 8 = +1.0 / OGL : 16 = +1.0
const LEVELS = {
  recommended: { dx: 12, ogl: 24 },   // +1.5
  medium:      { dx: 24, ogl: 48 },   // +3.0
  max:         { dx: 69, ogl: 69 }    // 0x00000045
};
const find = () => [process.resourcesPath && path.join(process.resourcesPath, "tools"), path.join(__dirname, "tools"), path.join(process.cwd(), "tools")]
  .filter(Boolean).map(d => path.join(d, "nvidiaProfileInspector.exe")).find(f => fs.existsSync(f));
const S = (n, id, v) => `<ProfileSetting><SettingNameInfo>${n}</SettingNameInfo><SettingID>${id}</SettingID><SettingValue>${v}</SettingValue><ValueType>Dword</ValueType></ProfileSetting>`;
function nip(v) {
  const st = [S("Texture Filtering - LOD Bias (DX)", 7573135, v.dx), S("Texture Filtering - LOD Bias (OGL)", 541081465, v.ogl),
    S("Antialiasing - Transparency Supersampling", 282364549, v.aa), S("Texture Filtering - Negative LOD bias", 1686376, v.clamp), S("Texture Filtering - Quality", 13510289, v.tfq),
    S("Vertical Sync", 11041231, v.vsync), S("Power management mode", 274197361, v.power), S("Maximum pre-rendered frames", 8102046, v.pre)].join("");
  return `<?xml version="1.0" encoding="utf-16"?><ArrayOfProfile><Profile><ProfileName>Fortnite</ProfileName><Executeables><string>fortniteclient-win64-shipping.exe</string><string>arc.exe</string></Executeables><Settings>${st}</Settings></Profile></ArrayOfProfile>`;
}
// Profil GLOBAL (Base Profile) : toutes les applis. Utilise par OS Custom, uniquement si une carte NVIDIA est detectee.
function nipG(v) {
  const st = [v.power !== undefined && S("Power management mode", 274197361, v.power), v.pre !== undefined && S("Maximum pre-rendered frames", 8102046, v.pre)].filter(Boolean).join("");
  return `<?xml version="1.0" encoding="utf-16"?><ArrayOfProfile><Profile><ProfileName>Base Profile</ProfileName><Executeables></Executeables><Settings>${st}</Settings></Profile></ArrayOfProfile>`;
}
async function impG(v) {
  if (!(await hasNvidia())) return NONV;
  const exe = find(); if (!exe) return { ok: false, error: "nvidiaProfileInspector.exe missing in the “tools” folder: driver profile skipped" };
  const f = path.join(os.tmpdir(), "camyw-nvidia-global.nip"); fs.writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(nipG(v), "utf16le")]));
  const ok = (await run(exe, ["-silentImport", f])) || (await run(exe, ["-silent", f]));
  return ok ? { ok: true } : { ok: false, error: "NVIDIA Profile Inspector failed: run the app as administrator" };
}
const maxPerf = () => impG({ power: 1, pre: 1 });      // Prefer maximum performance + 1 pre-rendered frame
const resetGlobal = () => impG({ power: 0, pre: 0 });
const setPre = on => impG({ pre: on ? 1 : 0 });                       // « Limit pre-rendered frames » : profil global NVIDIA, 1 image pre-rendue   // valeurs par defaut du pilote
let _nv = null;                                                         // jamais d'import NVIDIA sans carte NVIDIA
const hasNvidia = () => _nv !== null ? Promise.resolve(_nv) : new Promise(r => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join ';'"],
  { windowsHide: true, timeout: 20000 }, (e, o) => r(_nv = !e && /NVIDIA/i.test(String(o)))));
const NONV = { ok: false, skipped: true, error: "No NVIDIA graphics card detected" };
const run = (exe, args) => new Promise(r => execFile(exe, args, { windowsHide: true, timeout: 60000 }, e => r(!e)));
async function imp(v) {
  if (!(await hasNvidia())) return NONV;
  const exe = find(); if (!exe) return { ok: false, error: "Put nvidiaProfileInspector.exe in the “tools” folder (github.com/Orbmu2k/nvidiaProfileInspector)" };
  const f = path.join(os.tmpdir(), "camyw-fortnite.nip"); fs.writeFileSync(f, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(nip(v), "utf16le")]));
  const ok = (await run(exe, ["-silentImport", f])) || (await run(exe, ["-silent", f]));
  return ok ? { ok: true } : { ok: false, error: "NVIDIA Profile Inspector failed: run the app as administrator" };
}
const apply = l => !LEVELS[l] ? Promise.resolve({ ok: false, error: "Unknown level" }) : imp({ ...LEVELS[l], aa: 8, clamp: 1, tfq: 20, vsync: 138504007, power: 1, pre: 1 });
const reset = () => imp({ dx: 0, ogl: 0, aa: 0, clamp: 0, tfq: 0, vsync: 1620202130, power: 0, pre: 0 });
module.exports = ipcMain => { ipcMain.handle("nv:apply", (_e, l) => apply(l)); ipcMain.handle("nv:reset", () => reset()); ipcMain.handle("nv:tool", () => !!find()) };
Object.assign(module.exports, { apply, reset, maxPerf, resetGlobal, setPre, hasTool: () => !!find() });

