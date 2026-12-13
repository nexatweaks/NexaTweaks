/*
  camyw-rpc.js : Discord Rich Presence (« Joue à Nexa Tweaks » + logo + bouton « Join Discord »).
  Aucune dépendance : parle directement au Discord installé sur le PC (IPC local).
  Si Discord est fermé, il réessaie tout seul toutes les 15 secondes.
  Appelé par main.js : require("./camyw-rpc")(app)

  À régler une seule fois dans https://discord.com/developers/applications :
   - Nom de l'application = « Nexa Tweaks » (c'est ce nom qui s'affiche après « Joue à »)
   - Rich Presence > Art Assets : envoyer discord-logo-512.png avec le nom exact  logo
*/
const net = require("net");
const os = require("os");
const path = require("path");

const CLIENT_ID = "1557893039983300620";          // ID de l'application Discord
const INVITE = "https://discord.gg/gzx75cw6fs";
const IMAGE_KEY = "logo";                          // nom de l'image dans Art Assets

module.exports = app => {
  let sock = null, ready = false, retry = null, stopped = false, buf = Buffer.alloc(0);
  const start = Date.now();

  const frame = (op, obj) => {
    const j = Buffer.from(JSON.stringify(obj), "utf8"), h = Buffer.alloc(8);
    h.writeInt32LE(op, 0); h.writeInt32LE(j.length, 4);
    return Buffer.concat([h, j]);
  };
  const paths = i => process.platform === "win32"
    ? ["\\\\?\\pipe\\discord-ipc-" + i]
    : [process.env.XDG_RUNTIME_DIR, process.env.TMPDIR, process.env.TMP, process.env.TEMP, "/tmp"]
      .filter(Boolean).map(d => path.join(d, "discord-ipc-" + i));

  const activity = () => ({
    details: "Using Nexa Tweaks",
    state: "Optimize your PC",
    timestamps: { start: Math.floor(start / 1000) },
    assets: { large_image: IMAGE_KEY, large_text: "Nexa Tweaks" },
    buttons: [{ label: "Join Discord", url: INVITE }]
  });
  const setActivity = () => {
    if (!sock || !ready) return;
    sock.write(frame(1, { cmd: "SET_ACTIVITY", args: { pid: process.pid, activity: activity() }, nonce: String(Date.now()) }));
  };

  function onData(d) {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 8) {
      const len = buf.readInt32LE(4);
      if (buf.length < 8 + len) return;
      let msg = null;
      try { msg = JSON.parse(buf.slice(8, 8 + len).toString("utf8")); } catch (e) { }
      buf = buf.slice(8 + len);
      if (msg && msg.evt === "READY") { ready = true; setActivity(); }
    }
  }
  function tryConnect(i, list) {
    if (stopped) return;
    if (i > 9) return schedule();
    const cands = paths(i);
    const attempt = k => {
      if (k >= cands.length) return tryConnect(i + 1);
      const s = net.createConnection(cands[k]);
      s.once("connect", () => {
        sock = s; ready = false; buf = Buffer.alloc(0);
        s.on("data", onData);
        s.on("close", () => { sock = null; ready = false; schedule(); });
        s.on("error", () => { });
        s.write(frame(0, { v: 1, client_id: CLIENT_ID }));
      });
      s.once("error", () => attempt(k + 1));
    };
    attempt(0);
  }
  function schedule() {
    if (stopped || retry) return;
    retry = setTimeout(() => { retry = null; if (!sock) tryConnect(0); }, 15000);
  }
  function stop() {
    stopped = true; clearTimeout(retry);
    try { if (sock && ready) sock.write(frame(1, { cmd: "SET_ACTIVITY", args: { pid: process.pid }, nonce: "x" })); } catch (e) { }
    try { if (sock) sock.destroy(); } catch (e) { }
  }
  app.whenReady().then(() => tryConnect(0));
  app.on("before-quit", stop);
};
