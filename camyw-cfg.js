/*
  camyw-cfg.js : lecture (et outils d'ecriture partages) des fichiers GameUserSettings.ini de Fortnite / Retrac.
  - Canal  cfg:read  (path)  ->  { ok, file, values }   (path "" = le fichier de Fortnite)
      values : toutes les lignes cle=valeur du fichier, cles en minuscules, sans le nom de section
      (ex. "sg.texturequality": "0", "bshowgrass": "False")  : c'est ce que lit la carte "Best game settings".
  - Lecture seule. Pour des raisons de securite, seul un fichier nomme GameUserSettings.ini peut etre lu.
  - Exporte aussi parseIni / setKey / applyEdits / restoreFile, utilises par camyw-retrac.js et camyw-best.js.
    Regle commune : une sauvegarde de TON fichier est faite une seule fois (GameUserSettings.ini.camyw-backup),
    seules les lignes demandees changent, tout est relu apres ecriture, et Restaurer remet ton fichier d'origine.
  Appele par main.js : require("./camyw-cfg")(ipcMain)
*/
const fs = require("fs"), path = require("path");

const FN_INI = () => path.join(process.env.LOCALAPPDATA || "", "FortniteGame", "Saved", "Config", "WindowsClient", "GameUserSettings.ini");
const BACKUP = f => f + ".camyw-backup";

// "cle=valeur" -> { cle_en_minuscules: "valeur" }  (sections ignorees, derniere valeur gagnante)
function parseIni(text) {
  const v = {};
  for (const raw of String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l[0] === ";" || l[0] === "#" || l[0] === "[") continue;
    const i = l.indexOf("=");
    if (i < 1) continue;
    v[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
  }
  return v;
}

// modifie ou ajoute key=val dans [sec], sans toucher au reste du fichier
function setKey(lines, sec, key, val) {
  const H = "[" + sec + "]";
  const s = lines.findIndex(l => l.trim().toLowerCase() === H.toLowerCase());
  if (s < 0) { if (lines.length && lines[lines.length - 1].trim()) lines.push(""); lines.push(H, key + "=" + val); return; }
  let e = lines.length;
  for (let i = s + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i])) { e = i; break; }
  for (let i = s + 1; i < e; i++) if (lines[i].split("=")[0].trim().toLowerCase() === key.toLowerCase()) { lines[i] = key + "=" + val; return; }
  let at = e; while (at > s + 1 && !lines[at - 1].trim()) at--;
  lines.splice(at, 0, key + "=" + val);
}

const unlock = f => { try { fs.chmodSync(f, 0o666); } catch (e) { } };

// edits = { "NomDeSection": { Cle: valeur, ... }, ... }
// Le fichier de reglages de Fortnite est en lecture seule pour l'appli : jamais modifie, restaure ni verrouille.
const isFn = f => path.resolve(String(f)).toLowerCase() === path.resolve(FN_INI()).toLowerCase();
const NOFN = { ok: false, error: "Nexa Tweaks never changes your Fortnite settings" };

function applyEdits(f, edits, lock) {
  if (isFn(f)) return NOFN;
  try {
    if (!fs.existsSync(f)) return { ok: false, error: "Config file not found: launch the game once to create it" };
    const t = fs.readFileSync(f, "utf8");
    unlock(f);
    if (!fs.existsSync(BACKUP(f))) fs.copyFileSync(f, BACKUP(f));
    const eol = t.includes("\r\n") ? "\r\n" : "\n", lines = t.replace(/^\uFEFF/, "").split(/\r?\n/);
    for (const sec of Object.keys(edits)) for (const k of Object.keys(edits[sec])) setKey(lines, sec, k, String(edits[sec][k]));
    fs.writeFileSync(f, lines.join(eol), "utf8");
    const back = fs.readFileSync(f, "utf8").split(/\r?\n/).map(l => l.trim().toLowerCase()), miss = [];
    for (const sec of Object.keys(edits)) for (const k of Object.keys(edits[sec])) if (!back.includes((k + "=" + edits[sec][k]).toLowerCase())) miss.push(k);
    if (miss.length) return { ok: false, error: "Setting not written: " + miss.slice(0, 3).join(", ") };
    if (lock) fs.chmodSync(f, 0o444);
    return { ok: true, verified: true };
  } catch (e) { return { ok: false, error: e.message }; }
}

function restoreFile(f) {
  if (isFn(f)) return NOFN;
  try {
    const b = BACKUP(f);
    if (fs.existsSync(f)) unlock(f);
    if (fs.existsSync(b)) fs.copyFileSync(b, f);
    return { ok: true, restored: fs.existsSync(b) };
  } catch (e) { return { ok: false, error: e.message }; }
}

function read(p) {
  try {
    const f = p ? String(p) : FN_INI();
    if (path.basename(f).toLowerCase() !== "gameusersettings.ini") return { ok: false, error: "Not a GameUserSettings.ini file" };
    if (!fs.existsSync(f)) return { ok: false, error: "Config file not found" };
    return { ok: true, file: f, values: parseIni(fs.readFileSync(f, "utf8")) };
  } catch (e) { return { ok: false, error: e.message }; }
}

module.exports = ipcMain => { ipcMain.handle("cfg:read", (_e, p) => read(p)); };
Object.assign(module.exports, { read, parseIni, setKey, applyEdits, restoreFile, FN_INI, BACKUP });
