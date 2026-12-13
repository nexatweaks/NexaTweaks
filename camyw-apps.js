/*
  camyw-apps.js : liste / ferme / rouvre les applis ouvertes pour le Game Booster.
  Canaux : gb:apps  ->  [{ name, label, path, icon }]   applis avec une fenetre, qui seraient fermees
           gb:close (names[])  ->  { ok, closed, stuck }   ferme proprement
           gb:open  (paths[])  ->  { ok, opened }          rouvre ce qui a ete ferme
  Fermeture : d'abord une fermeture normale (la fenetre peut proposer d'enregistrer). Les applis de fond sans fenetre
  qui ne partent pas sont ensuite arretees ; une fenetre qui reste ouverte (ex. "Enregistrer ?") n'est JAMAIS tuee.
  Deux niveaux de protection (reglage "gb_protect" dans camyw-settings.json, ou option {protect} a l'appel) :
    "B" (par defaut) : jamais Windows, antivirus, pilotes, souris/clavier/son, anti-triche, jeux, ni Nexa Tweaks lui-meme.
    "A"              : comme B + Discord et les navigateurs ne sont jamais fermes.
  Appele par main.js : require("./camyw-apps")(ipcMain)
*/
const fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");

let ELECTRON_APP = null; try { ELECTRON_APP = require("electron").app; } catch (e) { }
const userData = () => { try { return ELECTRON_APP.getPath("userData"); } catch (e) { return path.join(process.env.APPDATA || os.homedir(), "Nexa Tweaks"); } };
const setting = (k, d) => { try { const v = JSON.parse(fs.readFileSync(path.join(userData(), "camyw-settings.json"), "utf8"))[k]; return v == null ? d : v; } catch (e) { return d; } };
const level = o => { const v = String((o && o.protect) || setting("gb_protect", "B")).toUpperCase(); return v === "A" ? "A" : "B"; };

let PS = (cmd, ms) => new Promise(res => execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='SilentlyContinue';" + cmd], { windowsHide: true, timeout: ms || 20000, maxBuffer: 16e6 }, (e, o) => res(String(o || ""))));

// ---------------------------------------------------------------- ce qu'on ne ferme jamais
const R = a => new RegExp("^(?:" + a.join("|") + ")$", "i");
const WINDOWS = R(["explorer", "dwm", "csrss", "winlogon", "services", "lsass", "svchost", "sihost", "ctfmon", "fontdrvhost", "runtimebroker", "smartscreen", "lockapp", "taskmgr",
  "applicationframehost", "shellexperiencehost", "startmenuexperiencehost", "searchhost", "searchapp", "searchui", "textinputhost", "systemsettings", "securityhealth[\\w .\\-]*", "windowsterminal", "conhost", "powershell", "cmd"]);
const ANTIVIRUS = R(["msmpeng", "nissrv", "msascuil", "mpdefendercoreservice", "avast[\\w .\\-]*", "avg[\\w .\\-]*", "avira[\\w .\\-]*", "avp", "kaspersky[\\w .\\-]*", "bdagent", "bitdefender[\\w .\\-]*", "mcafee[\\w .\\-]*", "mcshield", "mfemms", "norton[\\w .\\-]*", "ns",
  "ekrn", "egui", "mbam[\\w .\\-]*", "malwarebytes[\\w .\\-]*", "sophos[\\w .\\-]*", "fsav[\\w .\\-]*", "pccnt[\\w .\\-]*", "webroot[\\w .\\-]*", "wrsa"]);
const DRIVERS = R(["nv[\\w .\\-]*", "nvidia[\\w .\\-]*", "nvcontainer", "nvtray", "amd[\\w .\\-]*", "radeon[\\w .\\-]*", "cncmd", "atieclxx", "atiesrxx", "rtk[\\w .\\-]*", "ravcpl64", "ravbg64", "nahimic[\\w .\\-]*", "waves[\\w .\\-]*", "realtek[\\w .\\-]*", "igfx[\\w .\\-]*", "intel[\\w .\\-]*", "dptf[\\w .\\-]*", "wlanext"]);
const PERIPH = R(["lghub[\\w .\\-]*", "lcore", "logi[\\w .\\-]*", "synapse[\\w .\\-]*", "razer[\\w .\\-]*", "icue", "corsair[\\w .\\-]*", "steelseries[\\w .\\-]*", "ggs", "armoury[\\w .\\-]*", "asus[\\w .\\-]*", "msiafterburner", "rtss", "rtsshooks[\\w .\\-]*", "hwinfo[\\w .\\-]*", "hidguardian"]);
const ANTICHEAT = R(["easyanticheat[\\w .\\-]*", "eac[\\w .\\-]*", "beservice", "battleye[\\w .\\-]*", "vgc", "vgtray", "faceit[\\w .\\-]*", "alea[\\w .\\-]*", "arc", "equ8[\\w .\\-]*", "fortniteclient-win64-shipping[\\w .\\-]*", "fortniteclient[\\w .\\-]*"]);
const BROWSERS = R(["chrome", "msedge", "firefox", "brave", "opera", "opera_gx", "vivaldi", "iexplore", "waterfox", "librewolf"]);
const GAMEDIR = /[\\/](steamapps|epic games|riot games|battle\.net|ubisoft game launcher[\\/]games|gog games|xboxgames|origin games|ea games)[\\/]/i;
const SELF = () => { const b = path.basename(process.execPath || "", ".exe").toLowerCase(); return [b, "nexa tweaks", "nexa-tweaks", "nexatweaks", "electron"]; };

function whyProtected(name, p, lv, extraDirs) {
  const n = String(name || "").replace(/\.exe$/i, "");
  if (SELF().includes(n.toLowerCase())) return "Nexa Tweaks";
  if (WINDOWS.test(n)) return "Windows";
  if (ANTIVIRUS.test(n)) return "Antivirus";
  if (DRIVERS.test(n)) return "Driver";
  if (PERIPH.test(n)) return "Mouse / keyboard / sound";
  if (ANTICHEAT.test(n)) return "Anti-cheat";
  if (p && (GAMEDIR.test(p) || (extraDirs || []).some(d => d && p.toLowerCase().startsWith(String(d).toLowerCase() + path.sep)))) return "Game";
  if (lv === "A" && (/^discord/i.test(n) || (n.toLowerCase() === "update" && /discord/i.test(p || "")))) return "Discord";
  if (lv === "A" && BROWSERS.test(n)) return "Browser";
  return "";
}
// le lanceur Retrac n'est pas protege : le Boost le ferme expres (le jeu continue). Seul le dossier du JEU l'est.
const gameDirs = () => { try { const d = require("./camyw-retrac").detect(); return [d.gameDir].filter(Boolean); } catch (e) { return []; } };

// ---------------------------------------------------------------- liste
const ICONS = new Map();                                // chemin -> data URL (cache)
const LISTPS = "$s=@{};Get-Process|Where-Object{$_.MainWindowHandle -ne 0 -and $_.Path}|ForEach-Object{if(-not $s.ContainsKey($_.ProcessName)){$s[$_.ProcessName]=1;" +
  "[pscustomobject]@{n=$_.ProcessName;p=$_.Path;l=$(if($_.MainModule.FileVersionInfo.FileDescription){$_.MainModule.FileVersionInfo.FileDescription}else{$_.ProcessName})}}}|ConvertTo-Json -Compress";
const ICONPS = ps => "Add-Type -AssemblyName System.Drawing;$o=@{};foreach($p in '" + ps.map(x => x.replace(/'/g, "''")).join("','") + "'){try{$i=[System.Drawing.Icon]::ExtractAssociatedIcon($p);" +
  "$b=New-Object System.Drawing.Bitmap 20,20;$g=[System.Drawing.Graphics]::FromImage($b);$g.DrawImage($i.ToBitmap(),0,0,20,20);$m=New-Object System.IO.MemoryStream;$b.Save($m,[System.Drawing.Imaging.ImageFormat]::Png);" +
  "$o[$p]=[Convert]::ToBase64String($m.ToArray())}catch{}};$o|ConvertTo-Json -Compress";
const parse = t => { try { const j = JSON.parse(String(t).replace(/^\uFEFF/, "")); return Array.isArray(j) ? j : j ? [j] : []; } catch (e) { return []; } };

async function list(opts) {
  const lv = level(opts), dirs = gameDirs();
  const rows = parse(await PS(LISTPS)).filter(x => x && x.n && x.p).map(x => ({ name: x.n + ".exe", label: x.l || x.n, path: x.p, icon: ICONS.get(x.p) || "" }))
    .filter(a => !whyProtected(a.name, a.path, lv, dirs));
  const need = rows.filter(a => !a.icon && !ICONS.has(a.path)).map(a => a.path).slice(0, 25);
  if (need.length) {
    try { const m = JSON.parse(await PS(ICONPS(need), 25000) || "{}"); need.forEach(p => ICONS.set(p, m[p] ? "data:image/png;base64," + m[p] : "")); } catch (e) { need.forEach(p => ICONS.set(p, "")); }
    rows.forEach(a => { a.icon = ICONS.get(a.path) || ""; });
  }
  return rows.sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase()));
}

// ---------------------------------------------------------------- fermer / rouvrir
const safeName = n => /^[\w .()\-]{1,80}$/.test(String(n || "")) ? String(n).replace(/\.exe$/i, "") : "";
async function close(names, opts) {
  if (!Array.isArray(names)) return { ok: false, error: "No apps given" };
  const lv = level(opts), dirs = gameDirs();
  const todo = [...new Set(names.slice(0, 80).map(safeName).filter(n => n && !whyProtected(n, "", lv, dirs)))];
  if (!todo.length) return { ok: true, closed: [], stuck: [] };
  const arr = "@('" + todo.map(n => n.replace(/'/g, "''")).join("','") + "')";
  const out = await PS("$n=" + arr + ";foreach($x in $n){Get-Process -Name $x -ErrorAction SilentlyContinue|ForEach-Object{[void]$_.CloseMainWindow()}};Start-Sleep -Seconds 3;" +
    "$stuck=@();foreach($x in $n){Get-Process -Name $x -ErrorAction SilentlyContinue|ForEach-Object{if($_.MainWindowHandle -eq 0){Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue}else{$stuck+=$x}}};" +
    "ConvertTo-Json -Compress @{stuck=@($stuck|Select-Object -Unique)}", 30000);
  let stuck = []; try { stuck = JSON.parse(out).stuck || []; if (!Array.isArray(stuck)) stuck = [stuck]; } catch (e) { }
  return { ok: true, closed: todo.filter(n => !stuck.includes(n)).map(n => n + ".exe"), stuck: stuck.map(n => n + ".exe") };
}
async function open(paths) {
  if (!Array.isArray(paths)) return { ok: false, error: "No apps given" };
  const lv = level(), ok = [];
  for (const p of paths.slice(0, 50)) {
    try {
      const f = String(p || "");
      if (!path.isAbsolute(f) || !/\.exe$/i.test(f) || !fs.existsSync(f)) continue;
      if (whyProtected(path.basename(f), f, "B", [])) continue;
      ok.push(f);
    } catch (e) { }
  }
  if (!ok.length) return { ok: true, opened: [] };
  // on ne relance que ce qui ne tourne pas deja
  await PS("foreach($f in @('" + ok.map(x => x.replace(/'/g, "''")).join("','") + "')){$n=[IO.Path]::GetFileNameWithoutExtension($f);if(-not (Get-Process -Name $n -ErrorAction SilentlyContinue)){Start-Process -FilePath $f -ErrorAction SilentlyContinue}}", 30000);
  return { ok: true, opened: ok };
}

module.exports = ipcMain => {
  ipcMain.handle("gb:apps", (_e, o) => list(o));
  ipcMain.handle("gb:close", (_e, n, o) => close(n, o));
  ipcMain.handle("gb:open", (_e, p) => open(p));
};
Object.assign(module.exports, { list, close, open, whyProtected, level, _setPS: f => { PS = f; } });
