/*
  camyw-crosshair.js : outils crosshair (copie d'un code Valorant dans le presse-papiers).
  Le crosshair Fortnite passe par camyw-overlay.js. Appelé par main.js : require("./camyw-crosshair")(ipcMain, clipboard)
  Canaux : xh:status · xh:apply · xh:restore · xh:copy
*/
module.exports = (ipcMain, clipboard) => {
  ipcMain.handle("xh:copy", (_e, code) => {
    try {
      if (typeof code !== "string" || !code || code.length > 500 || !/^[0-9A-Za-z;.,#_-]+$/.test(code)) return { ok: false, error: "Invalid code" };
      clipboard.writeText(code); return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  // CS2 : l'écriture du crosshair dans le jeu n'est pas activée dans cette version de l'appli
  ipcMain.handle("xh:status", () => ({ found: false }));
  ipcMain.handle("xh:apply", () => ({ ok: false, error: "Not available in this version" }));
  ipcMain.handle("xh:restore", () => ({ ok: false, error: "Not available in this version" }));
};
