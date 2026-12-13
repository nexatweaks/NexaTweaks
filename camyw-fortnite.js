/*
  camyw-fortnite.js : applique les niveaux « Potato / Balanced / Recommended » dans
  %LOCALAPPDATA%\FortniteGame\Saved\Config\WindowsClient\GameUserSettings.ini
  (seulement ce fichier de config : on ne touche jamais aux fichiers du jeu, donc pas de risque anti-triche).
  Une sauvegarde de TON fichier est faite une seule fois (GameUserSettings.ini.camyw-backup).
  Si ton appli a un preload (pas de nodeIntegration) : require("./camyw-fortnite")(ipcMain) dans main.js
  et expose fnStatus / fnApply / fnRestore dans le preload (invoke "fn:status", "fn:apply", "fn:restore").
*/
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const FILE = () => path.join(process.env.LOCALAPPDATA || "", "FortniteGame", "Saved", "Config", "WindowsClient", "GameUserSettings.ini");
const U = "/Script/FortniteGame.FortGameUserSettings";
const sg = (tex, view, rest) => ({ "sg.TextureQuality": tex, "sg.ViewDistanceQuality": view, "sg.ShadowQuality": 0, "sg.AntiAliasingQuality": 0, "sg.GlobalIlluminationQuality": 0, "sg.ReflectionQuality": 0, "sg.PostProcessQuality": 0, "sg.EffectsQuality": 0, "sg.FoliageQuality": 0, "sg.ShadingQuality": 0, "sg.LandscapeQuality": 0, ...rest });
const COMMON = { bShowGrass: "False", bMotionBlur: "False", bUseVSync: "False", FrameRateLimit: "0.000000", bUseNanite: "False", bRayTracing: "False", DesiredGlobalIlluminationQuality: 0, PreNaniteGlobalIlluminationQuality: 0, DesiredReflectionQuality: 0, PreNaniteReflectionQuality: 0 };
const PRESETS = {
  potato:      { [U]: { ...COMMON, bAutoDownloadHighResTextures: "False" }, ScalabilityGroups: sg(0, 0, { "sg.ResolutionQuality": 70 }), PerformanceMode: { MeshQuality: 0 }, D3DRHIPreference: { PreferredRHI: "dx11", PreferredFeatureLevel: "es31", bPreferFeatureLevelES31: "True", bUseD3D12InGame: "False" } },
  balanced:    { [U]: { ...COMMON, bAutoDownloadHighResTextures: "False" }, ScalabilityGroups: sg(1, 1), PerformanceMode: { MeshQuality: 1 } },
  recommended: { [U]: { ...COMMON, bAutoDownloadHighResTextures: "True" },  ScalabilityGroups: sg(2, 2), PerformanceMode: { MeshQuality: 1 } }
};
const running = () => { try { return /FortniteClient-Win64-Shipping/i.test(execFileSync("tasklist", ["/fo", "csv", "/nh"], { windowsHide: true }).toString()) } catch (e) { return false } };
const unlock = f => { try { fs.chmodSync(f, 0o666) } catch (e) { } };
function setKey(lines, sec, key, val, eol) {                 // modifie ou ajoute key=val dans [sec], sans toucher au reste
  const H = "[" + sec + "]"; let s = lines.findIndex(l => l.trim() === H);
  if (s < 0) { if (lines.length && lines[lines.length - 1].trim()) lines.push(""); lines.push(H, key + "=" + val); return }
  let e = lines.length; for (let i = s + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i])) { e = i; break }
  for (let i = s + 1; i < e; i++) if (lines[i].split("=")[0].trim().toLowerCase() === key.toLowerCase()) { lines[i] = key + "=" + val; return }
  let at = e; while (at > s + 1 && !lines[at - 1].trim()) at--; lines.splice(at, 0, key + "=" + val);
}
function read() { const f = FILE(); if (!fs.existsSync(f)) return null; return fs.readFileSync(f, "utf8") }
function status() {
  const t = read(); if (t == null) return { exists: false, running: running() };
  const m = t.match(/^sg\.TextureQuality=(\d+)/mi), c = t.match(/^sg\.ViewDistanceQuality=(\d+)/mi);
  const tq = m ? +m[1] : null, pre = tq === 0 ? "potato" : tq === 1 ? "balanced" : tq === 2 ? "recommended" : "custom";
  return { exists: true, preset: m ? pre : null, backup: fs.existsSync(FILE() + ".camyw-backup"), running: running(), view: c ? +c[1] : null };
}
function apply(name) { return { ok: false, error: "Nexa Tweaks never changes your Fortnite settings" }; }
function restore() { return { ok: false, error: "Nexa Tweaks never changes your Fortnite settings" }; }
module.exports = ipcMain => { ipcMain.handle("fn:status", () => status()); ipcMain.handle("fn:apply", (_e, n) => apply(n)); ipcMain.handle("fn:restore", () => restore()) };
Object.assign(module.exports, { status, apply, restore });

