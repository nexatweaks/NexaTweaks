/*
  camyw-laptop.js : côté Windows de la page « Laptop » (processus principal Electron).

  MODE SIMPLE (nodeIntegration enabled) : rien à faire, la page charge ce fichier toute seule s'il est à côté de index.html.

  Sinon (preload / contextIsolation) :
  1) Dans ton main.js :
       const { ipcMain, shell } = require("electron");
       require("./camyw-laptop")(ipcMain, shell);

  2) Si tu utilises un preload avec contextBridge, ajoute dans l'objet camyw :
       lapRead:  ()  => ipcRenderer.invoke("lap:read"),
       lapSet:   (c) => ipcRenderer.invoke("lap:set", c),
       lapWatch: (o) => ipcRenderer.invoke("lap:watch", o),
       lapOpen:  (x) => ipcRenderer.invoke("lap:open", x)
     (avec nodeIntegration, la page appelle directement ipcRenderer : rien à ajouter.)

  L'appli doit tourner en administrateur pour écrire le mode d'alimentation.
  Non testé sur ta machine : les valeurs powercfg ci-dessous sont les GUID/alias Windows standards.
*/
const { execFile } = require("child_process");

const run = (cmd, args, t = 20000) =>
  new Promise(res => execFile(cmd, args, { windowsHide: true, timeout: t, maxBuffer: 4e6 },
    (e, out, err) => res({ ok: !e, out: String(out || ""), err: String(err || (e && e.message) || "") })));
const ps = s => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", s], 40000);

// clé -> [sous-groupe, réglage] pour powercfg
const G = {
  screenoff: ["SUB_VIDEO", "VIDEOIDLE"], sleep: ["SUB_SLEEP", "STANDBYIDLE"], hibernate: ["SUB_SLEEP", "HIBERNATEIDLE"],
  lid: ["SUB_BUTTONS", "LIDACTION"], pbutton: ["SUB_BUTTONS", "PBUTTONACTION"], adapt: ["SUB_VIDEO", "ADAPTBRIGHT"],
  esbright: ["de830923-a562-41af-a086-e3a2c6bad2da", "13d09884-f74e-474a-a852-b6bde8ad03a8"],
  esthresh: ["de830923-a562-41af-a086-e3a2c6bad2da", "e69653ca-cf7f-4f05-aa73-cb833fa90ad4"],
  lowlvl: ["SUB_BATTERY", "BATLEVELLOW"], critlvl: ["SUB_BATTERY", "BATLEVELCRIT"], critact: ["SUB_BATTERY", "BATACTIONCRIT"],
  usb: ["2a737441-1930-4402-8d77-b2bebba308a3", "48e6b7a6-50f5-4782-a5d4-53bb8f07e226"],
  wifi: ["19cbb8fa-5279-450e-9fac-8a3d5fedd0c1", "12bbebe6-58d6-4636-95bb-3217ef867c1a"],
  boost: ["SUB_PROCESSOR", "PERFBOOSTMODE"], cool: ["SUB_PROCESSOR", "SYSCOOLPOL"]
};
const OVA = { eco: "OVERLAY_SCHEME_MIN", balanced: "OVERLAY_SCHEME_NONE", perf: "OVERLAY_SCHEME_HIGH", max: "OVERLAY_SCHEME_MAX" };
const OV = { eco: "961cc777-2547-4f9d-8174-7d86181b8a7a", balanced: "00000000-0000-0000-0000-000000000000",
  perf: "3af9b8d9-7c97-431d-ad78-34a8bfea439f", max: "ded574b5-45a0-4f42-8737-46345c09c238" };
const SCH = { eco: "a1841308-3541-4fab-bc81-f71556f20b4a", balanced: "381b4222-f694-41f0-9685-ff5bb260df2e", perf: "381b4222-f694-41f0-9685-ff5bb260df2e", max: "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c" };
const REG = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes";
const ovName = g => Object.keys(OV).find(k => OV[k] === String(g || "").toLowerCase()) || "balanced";

async function readKey(k) {
  const [s, g] = G[k], r = await run("powercfg", ["/query", "SCHEME_CURRENT", s, g]);
  const m = r.out.match(/0x[0-9a-fA-F]{8}/g);       // les deux derniers = valeur secteur puis batterie
  return r.ok && m && m.length >= 2 ? { ac: parseInt(m[m.length - 2], 16), dc: parseInt(m[m.length - 1], 16) } : null;
}
const isAc = async () => /Online/i.test((await ps("Add-Type -AssemblyName System.Windows.Forms;[System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus")).out);

const INFO = `$ErrorActionPreference='SilentlyContinue'
$cs=Get-CimInstance Win32_ComputerSystem;$csp=Get-CimInstance Win32_ComputerSystemProduct
$full=(Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity|Select -First 1).FullChargedCapacity
$des=(Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData|Select -First 1).DesignedCapacity
$cyc=(Get-CimInstance -Namespace root\\wmi -ClassName BatteryCycleCount|Select -First 1).CycleCount
$k=Get-ItemProperty '${REG}'
$sch=(powercfg /getactivescheme) -join ' '
$apps=@()
if($env:CAMYW_APPS){$apps=@(Get-AppxPackage|Where-Object{$_.Name -match 'Lenovo|Legion|Armoury|ASUS|MSI|OMEN|HPSupport|myHP|Alienware|Predator|NitroSense' -and $_.Name -notmatch '^Microsoft|^Windows'}|Select-Object Name,PackageFamilyName,@{n='Id';e={@((Get-AppxPackageManifest $_).Package.Applications.Application)[0].Id}})}
[pscustomobject]@{man=$cs.Manufacturer;model=$cs.Model;ver=$csp.Version;full=$full;des=$des;cyc=$cyc;ovAc=$k.ActiveOverlayAcPowerScheme;ovDc=$k.ActiveOverlayDcPowerScheme;sch=$sch;apps=$apps}|ConvertTo-Json -Compress -Depth 4`;

async function readAll() {
  process.env.CAMYW_APPS = "1";
  const [r, sets] = await Promise.all([ps(INFO), Promise.all(Object.keys(G).map(async k => [k, await readKey(k)]))]); let j = {};
  try { j = JSON.parse(r.out) } catch (e) { }
  const sch = String(j.sch || "").toLowerCase();
  const legacy = sch.includes(SCH.max) ? "max" : sch.includes(SCH.eco) ? "eco" : "balanced";
  const d = { ac: {}, dc: {}, info: {
    man: j.man || "", model: j.model || "", ver: j.ver || "", cycles: j.cyc || 0,
    health: j.full && j.des ? Math.min(100, Math.round(j.full / j.des * 100)) : 0, apps: [].concat(j.apps || []) } };
  d.ac.mode = j.ovAc ? ovName(j.ovAc) : legacy;
  d.dc.mode = j.ovDc ? ovName(j.ovDc) : legacy;
  for (const [k, v] of sets) { d.ac[k] = v ? v.ac : null; d.dc[k] = v ? v.dc : null; }
  return d;
}

async function setMode(src, mode) {
  if (!OV[mode]) return { ok: false, error: "Unknown mode" };
  if ((src === "ac") === await isAc()) {                       // source actuellement utilisée
    let r = await run("powercfg", ["/overlaysetactive", OVA[mode]]);   // Windows 11 : alias
    if (!r.ok) r = await run("powercfg", ["/overlaysetactive", OV[mode]]); // puis GUID
    if (r.ok) return r;
    r = await run("powercfg", ["/setactive", SCH[mode]]);              // Windows 10 sans overlay
    if (!r.ok) {                                                       // plan absent (PC en veille moderne) : on le recrée
      await run("powercfg", ["/duplicatescheme", SCH[mode], SCH[mode]]);
      r = await run("powercfg", ["/setactive", SCH[mode]]);
    }
    return r;
  }
  const n = src === "ac" ? "ActiveOverlayAcPowerScheme" : "ActiveOverlayDcPowerScheme";
  return ps(`New-Item -Path '${REG}' -Force|Out-Null;Set-ItemProperty -Path '${REG}' -Name ${n} -Value '${OV[mode]}' -Type String`);
}

async function apply(changes) {
  for (const c of changes) {
    if (c.src !== "ac" && c.src !== "dc") return { ok: false, error: "Source invalide" };
    let r;
    if (c.key === "mode") r = await setMode(c.src, String(c.value));
    else if (G[c.key] && Number.isFinite(+c.value))
      r = await run("powercfg", [c.src === "ac" ? "/setacvalueindex" : "/setdcvalueindex", "SCHEME_CURRENT", G[c.key][0], G[c.key][1], String(Math.trunc(+c.value))]);
    else return { ok: false, error: "Unknown setting: " + c.key };
    if (!r.ok) return { ok: false, error: /acc[eè]s|denied|privil|administrat|5\b/i.test(r.err) ? "Access denied: run the app as administrator" : r.err.trim().slice(0, 160) || "powercfg failed" };
  }
  await run("powercfg", ["/setactive", "SCHEME_CURRENT"]);
  return { ok: true };
}

// Game Booster on battery : surveille les jeux, passe la batterie en « Best performance » le temps de la partie
const GAMES = ["FortniteClient-Win64-Shipping", "VALORANT-Win64-Shipping", "cs2", "r5apex", "RocketLeague", "GTA5", "RustClient", "eldenring", "Cyberpunk2077", "League of Legends", "TslGame", "Overwatch", "destiny2", "Warzone"];
let timer = null, boosted = null;
async function tick() {
  const t = await run("tasklist", ["/fo", "csv", "/nh"]);
  const run_ = GAMES.filter(g => t.out.toLowerCase().includes('"' + g.toLowerCase() + '.exe"'));
  if (run_.length && !boosted && !(await isAc())) {
    boosted = { mode: (await readAll()).dc.mode };
    await setMode("dc", "max");
    await ps(run_.map(g => `Get-Process -Name '${g}' -EA 0|ForEach-Object{$_.PriorityClass='High'}`).join(";"));
  } else if (!run_.length && boosted) { await setMode("dc", boosted.mode); boosted = null; }
}
function watch(on) {
  if (on && !timer) timer = setInterval(() => tick().catch(() => { }), 6000);
  if (!on && timer) { clearInterval(timer); timer = null; if (boosted) { setMode("dc", boosted.mode); boosted = null; } }
  return { ok: true };
}

async function open(x, shell) {
  if (x && x.url && /^https:\/\//.test(x.url)) { await shell.openExternal(x.url); return { ok: true } }
  if (x && x.app && x.app.PackageFamilyName && x.app.Id) { await run("explorer.exe", ["shell:AppsFolder\\" + x.app.PackageFamilyName + "!" + x.app.Id]); return { ok: true } }
  return { ok: false };
}
module.exports = (ipcMain, shell) => {
  ipcMain.handle("lap:read", () => readAll());
  ipcMain.handle("lap:set", (_e, ch) => apply(Array.isArray(ch) ? ch : []));
  ipcMain.handle("lap:watch", (_e, on) => watch(!!on));
  ipcMain.handle("lap:open", (_e, x) => open(x, shell));
};
Object.assign(module.exports, { read: readAll, set: apply, watch, open });

