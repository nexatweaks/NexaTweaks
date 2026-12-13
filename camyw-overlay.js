/*
  camyw-overlay.js : affiche le crosshair (SVG envoyé par la page « Crosshair ») dans une petite fenêtre
  transparente, au centre de l'écran principal, au-dessus du jeu. La fenêtre ignore la souris et le clavier :
  elle ne lit ni ne modifie le jeu (aucun risque anti-triche). Fortnite doit être en « Plein écran fenêtré ».
  Appelé par main.js : require("./camyw-overlay")(ipcMain, app)
  Canaux : xo:show { svg, ox, oy, only } · xo:hide · xo:status
*/
const { BrowserWindow, screen } = require("electron");
const { execFile } = require("child_process");

const SIZE = 200, GAME = "FortniteClient-Win64-Shipping.exe";
module.exports = (ipcMain, app) => {
  let win = null, cur = null, timer = null, shown = false;

  const html = svg => "data:text/html;charset=utf-8," + encodeURIComponent(
    '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}' +
    "body{display:flex;align-items:center;justify-content:center}svg{display:block}</style>" + svg);
  const safe = s => typeof s === "string" && s.length < 30000 && /^\s*<svg[\s>]/i.test(s) && !/<script|<foreignObject|<iframe|\son\w+\s*=|javascript:|href\s*=/i.test(s);
  const num = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v) || 0));
  const gameOn = () => new Promise(r => execFile("tasklist", ["/FI", "IMAGENAME eq " + GAME, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 8000 },
    (e, out) => r(!e && String(out).toLowerCase().includes(GAME.toLowerCase()))));

  function place() {
    if (!win || win.isDestroyed() || !cur) return;
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: Math.round(b.x + b.width / 2 - SIZE / 2 + cur.ox), y: Math.round(b.y + b.height / 2 - SIZE / 2 + cur.oy), width: SIZE, height: SIZE });
  }
  function make() {
    win = new BrowserWindow({
      width: SIZE, height: SIZE, show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false,
      maximizable: false, fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
    });
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "screen-saver");
    win.on("closed", () => { win = null; shown = false; });
    win.webContents.on("will-navigate", e => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
  function setVisible(v) {
    if (!win || win.isDestroyed()) return;
    if (v && !shown) { win.showInactive(); win.setAlwaysOnTop(true, "screen-saver"); shown = true; }
    if (!v && shown) { win.hide(); shown = false; }
  }
  async function sync() {                      // « Seulement avec Fortnite » : on cache l'overlay si le jeu est fermé
    if (!win) return;
    setVisible(!cur.only || await gameOn());
  }
  function stop() {
    clearInterval(timer); timer = null; cur = null;
    if (win && !win.isDestroyed()) win.destroy();
    win = null; shown = false;
  }

  ipcMain.handle("xo:show", async (_e, o) => {
    try {
      if (!o || !safe(o.svg)) return { ok: false, error: "Invalid crosshair" };
      const was = cur && cur.svg;
      cur = { svg: o.svg, ox: num(o.ox, -50, 50), oy: num(o.oy, -50, 50), only: o.only ? 1 : 0 };
      if (!win) { make(); await win.loadURL(html(cur.svg)); }
      else if (was !== cur.svg) await win.loadURL(html(cur.svg));
      place();
      await sync();
      if (!timer) timer = setInterval(() => { sync().catch(() => { }); place(); }, 3000);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle("xo:hide", () => { stop(); return { ok: true }; });
  ipcMain.handle("xo:status", () => ({ ok: true, on: !!win, visible: shown }));
  app.on("before-quit", stop);
  screen.on("display-metrics-changed", place);
};
