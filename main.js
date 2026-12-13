const { app, BrowserWindow, Menu, shell, ipcMain, net, dialog, clipboard } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), https = require('https'), http = require('http'), crypto = require('crypto');
const { execFile } = require('child_process');

const log = m => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'camyw-debug.log'), new Date().toISOString() + ' ' + m + '\n'); } catch (e) {} };

// Pont page <-> application, généré ici (aucun preload.js à gérer)
const PRE = "const{contextBridge:c,ipcRenderer:r}=require('electron');const k={system:'sys:info',refresh:'sys:refresh',live:'sys:live',scan:'sys:scan',clean:'sys:clean',netInfo:'net:info',netTest:'net:test',open:'open:settings',discordLogin:'discord:login',discordMember:'discord:member',discordUser:'discord:user',tweak:'tweak:set',tweakVerify:'tweak:verify',act:'act:run',lapRead:'lap:read',lapSet:'lap:set',lapWatch:'lap:watch',lapOpen:'lap:open',fnStatus:'fn:status',fnApply:'fn:apply',fnRestore:'fn:restore',rtStatus:'rt:status',rtApply:'rt:apply',rtRestore:'rt:restore',rtBrowse:'rt:browse',nvApply:'nv:apply',nvReset:'nv:reset',nvTool:'nv:tool',xhStatus:'xh:status',xhApply:'xh:apply',xhRestore:'xh:restore',xhCopy:'xh:copy',xoShow:'xo:show',xoHide:'xo:hide',xoStatus:'xo:status',bootList:'boot:list',bootSet:'boot:set',loginGet:'app:loginGet',loginSet:'app:loginSet',appVer:'app:ver',updCheck:'upd:check',updOpen:'upd:open',appsList:'gb:apps',appsClose:'gb:close',appsOpen:'gb:open',keysGet:'keys:get',keysActivate:'keys:activate',uiStatus:'nexaui:status',uiApply:'nexaui:apply',uiRestore:'nexaui:restore',fpsStart:'fps:start',fpsStop:'fps:stop',fpsStatus:'fps:status',fpsPos:'fps:pos',cfgRead:'cfg:read',bestScan:'best:scan',bestApply:'best:apply',bestRestore:'best:restore',bestLive:'best:live',bestBoost:'best:boost',bestRam:'best:ram',bestServices:'best:services',bestLaunch:'best:launch',bestPickGame:'best:pickGame',bestPickExe:'best:pickExe',bestProcCount:'best:procCount',bestGames:'best:games',bestGameStates:'best:gameStates',bestGameSet:'best:gameSet',bestAddGame:'best:addGame',bestAuto:'best:auto',gcApply:'gc:apply',gcStatus:'gc:status',gcStop:'gc:stop',bestAutoState:'best:autoState',majState:'maj:state',majCheck:'maj:check',majDownload:'maj:download',majInstall:'maj:install'};const o={};for(const n in k)o[n]=(...a)=>r.invoke(k[n],...a);o.tweakNames=()=>{try{return r.sendSync('tweak:names')}catch(e){return null}};o.storeGet=x=>r.sendSync('store:get',x);o.storeSet=(x,y)=>r.send('store:set',x,y);c.exposeInMainWorld('camyw',o);";
const PRE_NX = PRE + ";const I=r.invoke.bind(r),A=/^(tweak:set|act:run|lap:set|boot:set|sys:clean|app:loginSet|best:gameSet|fps:(start|stop)|(fn|rt|nv|xh|nexaui|best|gc):(apply|restore|reset))$/;r.invoke=(h,...x)=>I(h,...x).then(v=>{if(A.test(h)&&!(v&&(v.ok===false||v.cancelled||v.error)))window.dispatchEvent(new Event('nx-applied'));return v})";
const preload = () => { const d = app.getPath('userData'), f = path.join(d, 'camyw-preload.js'); try { fs.mkdirSync(d, { recursive: true }); if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== PRE_NX) fs.writeFileSync(f, PRE_NX); } catch (e) { log('preload: ' + e); } return f; };

// Lecture du matériel (lecture seule), un groupe à la fois
const HEAD = "$ErrorActionPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;$o=@{};", TAIL = '$o|ConvertTo-Json -Depth 4 -Compress';
const G = {
  hw: String.raw`$o.os=(Get-CimInstance Win32_OperatingSystem).Caption;$o.cpu=(Get-CimInstance Win32_Processor|Select-Object -First 1).Name;$o.gpu=@(Get-CimInstance Win32_VideoController|Select-Object Name,AdapterRAM);$o.disks=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3'|Select-Object DeviceID,Size,FreeSpace);$o.pdisks=@(Get-PhysicalDisk|Select-Object FriendlyName,MediaType,Size);$o.battery=@(Get-CimInstance Win32_Battery|Select-Object EstimatedChargeRemaining,BatteryStatus,EstimatedRunTime);`,
  startup: String.raw`$o.startup=@(Get-CimInstance Win32_StartupCommand|Select-Object Name,Command);`,
  net: String.raw`$o.dns=@(Get-DnsClientServerAddress -AddressFamily IPv4|Where-Object {$_.ServerAddresses}|Select-Object InterfaceAlias,ServerAddresses);$o.adapters=@(Get-NetAdapter|Where-Object {$_.Status -eq 'Up'}|Select-Object Name,InterfaceDescription,LinkSpeed);`,
  procs: String.raw`$o.procs=@(Get-Process|Sort-Object WorkingSet64 -Descending|Select-Object -First 6 Name,WorkingSet64);`,
  sec: String.raw`$m=Get-MpComputerStatus;$o.mp=@{av=$m.AntivirusEnabled;rt=$m.RealTimeProtectionEnabled;sig=$m.AntivirusSignatureLastUpdated.ToString('yyyy-MM-dd')};$o.fw=@(Get-NetFirewallProfile|Select-Object Name,Enabled);`,
  apps: String.raw`$o.apps=@(Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'|Where-Object {$_.DisplayName -and -not $_.SystemComponent}|Select-Object DisplayName,Publisher,EstimatedSize,InstallDate);`
};
const runPS = s => new Promise(res => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', s], { windowsHide: true, maxBuffer: 64e6, timeout: 60000 }, (e, out, err) => {
  try { res({ data: JSON.parse(String(out).replace(/^\uFEFF/, '')) }); } catch (x) { res({ error: (e && e.message) || String(err || '').slice(0, 300) || 'invalid output' }); }
}));
async function readWin() {
  const n = Object.keys(G), r = await Promise.all(n.map(k => runPS(HEAD + G[k] + TAIL))), w = { _errors: [] };
  r.forEach((x, i) => x.data ? Object.assign(w, x.data) : (w._errors.push(n[i]), log(n[i] + ': ' + x.error)));
  return w;
}
let info = null;
const sysInfo = () => info || (info = (async () => {
  const win = process.platform === 'win32' ? await readWin() : null, c = os.cpus();
  return { platform: process.platform, arch: os.arch(), cpu: { model: (c[0] && c[0].model || '').trim(), count: c.length }, totalmem: os.totalmem(), win };
})());

// CPU / RAM / disque en direct
let prev = os.cpus();
function live() {
  const cur = os.cpus(), sum = c => Object.values(c.times).reduce((a, b) => a + b, 0);
  let idle = 0, tot = 0, disk = 0;
  cur.forEach((c, i) => { tot += sum(c) - sum(prev[i]); idle += c.times.idle - prev[i].times.idle; });
  prev = cur;
  try { const s = fs.statfsSync((process.env.SystemDrive || 'C:') + '\\'); disk = Math.round((1 - s.bavail / s.blocks) * 100); } catch (e) {}
  return { cpu: tot > 0 ? Math.round((1 - idle / tot) * 100) : 0, ram: Math.round((1 - os.freemem() / os.totalmem()) * 100), disk };
}

// Nettoyage : mesure réelle, suppression seulement après confirmation
function targets() {
  if (process.platform !== 'win32') return [];
  const L = process.env.LOCALAPPDATA || '', W = process.env.SystemRoot || 'C:\\Windows', j = path.join;
  const t = [{ k: 'tmp', n: 'Temporary files', d: 'User and Windows temp folders', dirs: [os.tmpdir(), j(W, 'Temp')], files: [] }];
  if (!L) return t;
  const ff = [], cache = []; let th = [];
  try { const b = j(L, 'Mozilla', 'Firefox', 'Profiles'); fs.readdirSync(b).forEach(d => ff.push(j(b, d, 'cache2'))); } catch (e) {}
  [['Google', 'Chrome'], ['Microsoft', 'Edge'], ['BraveSoftware', 'Brave-Browser']].forEach(([a, b]) => ['Cache', 'Code Cache', 'GPUCache'].forEach(c => cache.push(j(L, a, b, 'User Data', 'Default', c))));
  try { const d = j(L, 'Microsoft', 'Windows', 'Explorer'); th = fs.readdirSync(d).filter(f => /^thumbcache_.*\.db$/i.test(f)).map(f => j(d, f)); } catch (e) {}
  t.push({ k: 'cache', n: 'Browser cache', d: 'Chrome, Edge, Brave and Firefox caches', dirs: cache.concat(ff), files: [] },
    { k: 'thumbs', n: 'Thumbnail cache', d: 'Explorer thumbnail previews', dirs: [], files: th },
    { k: 'dumps', n: 'Crash dumps and reports', d: 'Old crash reports', files: [], dirs: [j(L, 'CrashDumps'), j(L, 'Microsoft', 'Windows', 'WER', 'ReportArchive'), j(L, 'Microsoft', 'Windows', 'WER', 'ReportQueue')] });
  return t;
}
async function dirSize(p, dl) {
  let n = 0; const st = [p];
  while (st.length && Date.now() < dl) {
    const d = st.pop(); let en;
    try { en = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of en) { const f = path.join(d, e.name); try { if (e.isDirectory()) st.push(f); else n += (await fs.promises.lstat(f)).size; } catch (x) {} }
  }
  return n;
}
async function sizeOf(t) {
  const dl = Date.now() + 6000; let n = 0;
  for (const d of t.dirs) n += await dirSize(d, dl);
  for (const f of t.files) { try { n += (await fs.promises.lstat(f)).size; } catch (e) {} }
  return n;
}
async function scan() { const o = []; for (const t of targets()) o.push({ k: t.k, n: t.n, d: t.d, mb: Math.round(await sizeOf(t) / 1048576) }); return o; }
async function emptyDir(d) {
  let en; try { en = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { return; }
  for (const e of en) { try { await fs.promises.rm(path.join(d, e.name), { recursive: true, force: true }); } catch (x) {} }
}
async function clean(keys, win) {
  const list = targets().filter(t => Array.isArray(keys) && keys.includes(t.k));
  if (!list.length) return { cancelled: true };
  let before = 0, after = 0;
  for (const t of list) before += await sizeOf(t);
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Clean', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Confirm cleanup', message: 'Delete about ' + Math.round(before / 1048576) + ' MB of files?', detail: list.map(t => '• ' + t.n).join('\n') + '\n\nFiles currently in use are skipped. This cannot be undone.' });
  if (r.response !== 0) return { cancelled: true };
  for (const t of list) { for (const d of t.dirs) await emptyDir(d); for (const f of t.files) { try { await fs.promises.rm(f, { force: true }); } catch (e) {} } }
  for (const t of list) after += await sizeOf(t);
  return { freed: Math.max(0, Math.round((before - after) / 1048576)) };
}

// Network
function nics() {
  const o = [], all = os.networkInterfaces(), v = /vEthernet|VMware|VirtualBox|WSL|Loopback|Bluetooth|Hyper-V/i;
  for (const name in all) for (const a of all[name]) if (a.family === 'IPv4' && !a.internal) o.push({ name, ip: a.address });
  return o.sort((a, b) => v.test(a.name) - v.test(b.name));
}
const wifi = () => new Promise(res => {
  if (process.platform !== 'win32') return res(null);
  execFile('netsh', ['wlan', 'show', 'interfaces'], { windowsHide: true, timeout: 8000 }, (e, out) => {
    if (e || !out) return res(null);
    const s = out.match(/^\s*SSID\s*:\s*(.+)$/m), g = out.match(/^\s*Signal\s*:\s*(\d+)\s*%/m);
    res(s ? { ssid: s[1].trim(), signal: g ? +g[1] : null } : null);
  });
});
async function netTest() {
  const T = (u, o = {}, ms = 20000) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return net.fetch(u, { ...o, signal: c.signal }); };
  try {
    const lat = []; let trace = '';
    for (let i = 0; i < 5; i++) { const t = performance.now(), r = await T('https://www.cloudflare.com/cdn-cgi/trace', { cache: 'no-store' }, 6000), x = await r.text(); lat.push(performance.now() - t); if (!i) trace = x; }
    lat.sort((a, b) => a - b);
    const kv = Object.fromEntries(trace.trim().split('\n').map(l => l.split('=')));
    let t = performance.now();
    const buf = await (await T('https://speed.cloudflare.com/__down?bytes=25000000', { cache: 'no-store' })).arrayBuffer();
    const down = buf.byteLength * 8 / ((performance.now() - t) / 1000) / 1e6;
    t = performance.now();
    await T('https://speed.cloudflare.com/__up', { method: 'POST', body: Buffer.alloc(8e6), headers: { 'content-type': 'application/octet-stream' } });
    const up = 8e6 * 8 / ((performance.now() - t) / 1000) / 1e6;
    return { ok: true, ping: Math.round(lat[0]), jitter: Math.round(lat[4] - lat[0]), down: +down.toFixed(1), up: +up.toFixed(1), ip: kv.ip, loc: kv.loc, colo: kv.colo };
  } catch (e) { return { ok: false, error: String(e) }; }
}

// ============================================================
//  Enregistrement des settings (tweaks cochés, compte, panier...)
//  dans un fichier : ils sont retrouvés à chaque lancement
// ============================================================
const storeFile = () => path.join(app.getPath('userData'), 'camyw-settings.json');
let store = null;
const loadStore = () => { if (store) return store; try { store = JSON.parse(fs.readFileSync(storeFile(), 'utf8')) || {}; } catch (e) { store = {}; } return store; };
ipcMain.on('store:get', (e, k) => {
  const s = loadStore();
  e.returnValue = typeof k === 'string' && Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null;
});
ipcMain.on('store:set', (e, k, v) => {
  if (typeof k !== 'string' || k.length > 200) return;
  const s = loadStore(); s[k] = String(v);
  try { const f = storeFile(), t = f + '.tmp'; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(t, JSON.stringify(s)); fs.renameSync(t, f); } catch (err) { log('store: ' + err); }
});

// ============================================================
//  Connexion Discord + vérification du rôle (Premium / Gold)
//  Redirection à ajouter dans Discord > OAuth2 > Redirects :
//  http://localhost:38473/callback
// ============================================================
// >>> ID de l'application Discord de TON bot (Developer Portal > ton bot > General Information > Application ID) <<<
const DISCORD_CLIENT_ID = '1557893039983300620';
const DISCORD_REDIRECT = 'http://localhost:38473/callback';

const DISCORD_SCOPE = 'identify guilds.members.read';
const DISCORD_PAGE = '<!doctype html><meta charset="utf-8"><title>Nexa Tweaks</title><body style="font-family:system-ui;background:#0a0a0a;color:#eee;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2 id="t">Signing in…</h2><p id="s"></p></div><script>var q=new URLSearchParams(location.hash.slice(1)||location.search.slice(1));fetch("/token?"+q.toString()).then(function(r){var ok=r.ok;document.getElementById("t").textContent=ok?"Signed in!":"Sign-in refused";document.getElementById("s").textContent=ok?"You can close this tab and go back to Nexa Tweaks.":"Go back to the app and try again."}).catch(function(){document.getElementById("t").textContent="Error";document.getElementById("s").textContent="Go back to the app and try again."})</script></body>';

// Connexion par le navigateur du système : marche avec la double authentification (A2F), les passkeys, le QR code et les captchas
let CURLOGIN = null;   // connexion en cours : une nouvelle demande annule l'ancienne au lieu de se heurter au port
function discordLoginBrowser() {
  return new Promise(resolve => {
    if (CURLOGIN) { try { CURLOGIN(); } catch (x) {} }
    const state = crypto.randomBytes(16).toString('hex');
    let done = false, timer = null;
    const finish = r => { if (done) return; done = true; clearTimeout(timer); if (CURLOGIN === cancel) CURLOGIN = null; setTimeout(() => { try { srv.close(); } catch (x) {} }, 800); resolve(r); };
    const srv = http.createServer((req, res) => {
      let u; try { u = new URL(req.url, 'http://localhost:38473'); } catch (x) { res.writeHead(400); return res.end(); }
      if (u.pathname === '/callback') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(DISCORD_PAGE);
      } else if (u.pathname === '/token') {
        const q = u.searchParams, token = q.get('access_token');
        if (q.get('state') !== state) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('error'); }   // requête étrangère : on l'ignore
        res.writeHead(token ? 200 : 400, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end(token ? 'ok' : 'error');
        finish(token ? { ok: true, token, expiresIn: Number(q.get('expires_in')) || 604800 } : { ok: false, error: q.get('error') || 'cancelled' });
      } else { res.writeHead(404); res.end(); }
    });
    const cancel = () => { finish({ ok: false, error: 'closed' }); try { srv.close(); if (srv.closeAllConnections) srv.closeAllConnections(); } catch (x) {} };
    CURLOGIN = cancel;
    let tries = 0;
    srv.on('error', err => {
      if (!done && err && err.code === 'EADDRINUSE' && tries++ < 6) return setTimeout(() => { if (!done) srv.listen(38473, '127.0.0.1'); }, 500);   // le port met un instant à se libérer
      if (!done) { done = true; clearTimeout(timer); if (CURLOGIN === cancel) CURLOGIN = null; resolve({ ok: false, error: 'port' }); }
    });
    srv.once('listening', () => {
      timer = setTimeout(() => finish({ ok: false, error: 'timeout' }), 180000);
      shell.openExternal('https://discord.com/oauth2/authorize?' + new URLSearchParams({ client_id: DISCORD_CLIENT_ID, response_type: 'token', redirect_uri: DISCORD_REDIRECT, scope: DISCORD_SCOPE, state })).catch(() => finish({ ok: false, error: 'cancelled' }));
    });
    srv.listen(38473, '127.0.0.1');
  });
}

// Plan B : fenêtre intégrée (user-agent sans « Electron » pour que Discord ne la bloque pas)
function discordLoginWindow(e) {
  return new Promise(resolve => {
    const parent = BrowserWindow.fromWebContents(e.sender) || undefined;
    const w = new BrowserWindow({ width: 520, height: 780, parent, modal: !!parent, autoHideMenuBar: true, title: 'Log in with Discord', backgroundColor: '#1e1f22', webPreferences: { partition: 'persist:discord-auth', nodeIntegration: false, contextIsolation: true } });
    w.webContents.setUserAgent(w.webContents.getUserAgent().replace(/\s?Electron\/\S+/i, '').replace(/\s?camyw-tweaks\/\S+/i, ''));
    let done = false;
    const finish = r => { if (done) return; done = true; resolve(r); if (!w.isDestroyed()) w.close(); };
    const handle = (ev, url) => {
      if (typeof url !== 'string' || !url.startsWith(DISCORD_REDIRECT)) return;
      if (ev && ev.preventDefault) ev.preventDefault();
      const q = new URLSearchParams(url.includes('#') ? url.split('#')[1] : (url.split('?')[1] || '')), token = q.get('access_token');
      if (token) finish({ ok: true, token, expiresIn: Number(q.get('expires_in')) || 604800 });
      else finish({ ok: false, error: q.get('error') || 'cancelled' });
    };
    w.webContents.on('will-redirect', handle);
    w.webContents.on('will-navigate', handle);
    w.webContents.on('did-fail-load', (ev, code, desc, url) => handle(null, url));
    w.on('closed', () => finish({ ok: false, error: 'closed' }));
    w.loadURL('https://discord.com/oauth2/authorize?' + new URLSearchParams({ client_id: DISCORD_CLIENT_ID, response_type: 'token', redirect_uri: DISCORD_REDIRECT, scope: DISCORD_SCOPE }));
  });
}

ipcMain.handle('discord:login', async e => {
  if (!/^\d{15,25}$/.test(DISCORD_CLIENT_ID)) return { ok: false, error: 'config' };   // ID du bot pas encore renseigné
  const win = BrowserWindow.fromWebContents(e.sender);
  let r = await discordLoginBrowser();
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  return r;   // plus de fenêtre intégrée : la connexion se fait toujours dans le navigateur du système
});

ipcMain.handle('discord:member', (e, token, guildId) => new Promise(resolve => {
  if (typeof token !== 'string' || !/^\d{15,25}$/.test(String(guildId))) return resolve({ status: 400, data: null });
  const req = https.get({ hostname: 'discord.com', path: '/api/v10/users/@me/guilds/' + guildId + '/member', headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'NexaTweaks (app, 1.0)' }, timeout: 10000 }, res => {
    let body = '';
    res.on('data', c => body += c);
    res.on('end', () => { let data = null; try { data = JSON.parse(body); } catch (x) {} resolve({ status: res.statusCode, data }); });
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve({ status: 0, data: null }));
}));

ipcMain.handle('discord:user', (e, token) => new Promise(resolve => {
  if (typeof token !== 'string' || token.length < 10 || token.length > 300) return resolve({ status: 400, data: null });
  const req = https.get({ hostname: 'discord.com', path: '/api/v10/users/@me', headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'NexaTweaks (app, 1.0)' }, timeout: 10000 }, res => {
    let body = '';
    res.on('data', c => body += c);
    res.on('end', () => { let data = null; try { data = JSON.parse(body); } catch (x) {} resolve({ status: res.statusCode, data }); });
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve({ status: 0, data: null }));
}));


// ===== Vrais settings Windows (nécessite les droits administrateur) =====
const K=s=>s.replace(/\//g,'\\'), C=c=>c+';if($LASTEXITCODE -ne 0){throw "Error "+$LASTEXITCODE}';
const rg=(k,n,t,v)=>C(`reg add "${K(k)}" /v "${n}" /t ${t} /d "${v}" /f`), rd=(k,n)=>`reg delete "${K(k)}" /v "${n}" /f 2>$null;$LASTEXITCODE=0`;
const d=(k,n,a,b)=>[rg(k,n,'REG_DWORD',a),rg(k,n,'REG_DWORD',b)], s=(k,n,a,b)=>[rg(k,n,'REG_SZ',a),rg(k,n,'REG_SZ',b)], pol=(k,n,a)=>[rg(k,n,'REG_DWORD',a),rd(k,n)];
const J=(...p)=>[p.map(x=>x[0]).join(';'),p.map(x=>x[1]).join(';')];
const svc=n=>[`Set-Service ${n} -StartupType Disabled;Stop-Service ${n} -Force`,`Set-Service ${n} -StartupType Automatic;Start-Service ${n}`];
const pw=(a,b,x,y)=>[x,y].map(v=>`powercfg /setacvalueindex SCHEME_CURRENT ${a} ${b} ${v};powercfg /setdcvalueindex SCHEME_CURRENT ${a} ${b} ${v};powercfg /setactive SCHEME_CURRENT`);
const EXP='HKCU/Software/Microsoft/Windows/CurrentVersion/Explorer/Advanced', GC='HKCU/System/GameConfigStore', PZ='HKCU/Software/Microsoft/Windows/CurrentVersion/Themes/Personalize', MMP='HKLM/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Multimedia/SystemProfile', POL='HKLM/SOFTWARE/Policies/Microsoft/Windows', MO='HKCU/Control Panel/Mouse', DK='HKCU/Control Panel/Desktop', IFS='HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces', CLS='HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}';
const WIN32=d('HKLM/SYSTEM/CurrentControlSet/Control/PriorityControl','Win32PrioritySeparation','0x26',2), CORES=pw('54533251-82be-4824-96c1-47b60b740d00','0cc5b647-c1df-4637-891a-dec35c318583',100,0);
const TW=[
[['Disable Game Bar','Disable game capture in background'],J(d(GC,'GameDVR_Enabled',0,1),d('HKCU/Software/Microsoft/Windows/CurrentVersion/GameDVR','AppCaptureEnabled',0,1))],
[['Enable Game Mode','Enable game mode'],d('HKCU/Software/Microsoft/GameBar','AutoGameModeEnabled',1,0)],
[['Hardware GPU scheduling'],d('HKLM/SYSTEM/CurrentControlSet/Control/GraphicsDrivers','HwSchMode',2,1)],
[['Disable fullscreen optimizations','Disable fullscreen overlays'],d(GC,'GameDVR_FSEBehaviorMode',2,0)],
[['Disable mouse acceleration','Retrac raw mouse input'],J(s(MO,'MouseSpeed','0','1'),s(MO,'MouseThreshold1','0','6'),s(MO,'MouseThreshold2','0','10'))],
[['Visual effects: best performance'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/Explorer/VisualEffects','VisualFXSetting',2,0)],
[['Disable window animations'],s('HKCU/Control Panel/Desktop/WindowMetrics','MinAnimate','0','1')],
[['Disable transparency effects'],d(PZ,'EnableTransparency',0,1)],
[['Dark theme'],J(d(PZ,'AppsUseLightTheme',0,1),d(PZ,'SystemUsesLightTheme',0,1))],
[['Instant menu display'],s(DK,'MenuShowDelay','0','400')],
[['Smooth font edges'],s(DK,'FontSmoothing','2','0')],
[['Disable taskbar animations'],d(EXP,'TaskbarAnimations',0,1)],
[['Show file extensions'],d(EXP,'HideFileExt',0,1)],
[['Show hidden files'],d(EXP,'Hidden',1,2)],
[['Open Explorer to This PC'],d(EXP,'LaunchTo',1,2)],
[['Disable recent files list'],d(EXP,'Start_TrackDocs',0,1)],
[['Disable thumbnail cache'],pol('HKCU/Software/Policies/Microsoft/Windows/Explorer','DisableThumbnailCache',1)],
[['Classic right-click menu'],[C(`reg add "${CLS}\\InprocServer32" /ve /d "" /f`),`reg delete "${CLS}" /f 2>$null;$LASTEXITCODE=0`]],
[['Disable advertising ID'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/AdvertisingInfo','Enabled',0,1)],
[['Disable activity history'],pol(POL+'/System','PublishUserActivities',0)],
[['Disable web results in Start'],pol('HKCU/Software/Policies/Microsoft/Windows/Explorer','DisableSearchBoxSuggestions',1)],
[['Hide app suggestions'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/ContentDeliveryManager','SystemPaneSuggestionsEnabled',0,1)],
[['Disable diagnostic data','Block telemetry','Disable telemetry tasks'],pol(POL+'/DataCollection','AllowTelemetry',0)],
[['Disable location services'],s('HKLM/SOFTWARE/Microsoft/Windows/CurrentVersion/CapabilityAccessManager/ConsentStore/location','Value','Deny','Allow')],
[['Disable voice assistant'],pol(POL+'/Windows Search','AllowCortana',0)],
[['Disable error reporting'],d('HKLM/SOFTWARE/Microsoft/Windows/Windows Error Reporting','Disabled',1,0)],
[['Disable Delivery Optimization'],d('HKLM/SOFTWARE/Microsoft/Windows/CurrentVersion/DeliveryOptimization/Config','DODownloadMode',0,1)],
[['Disable SysMain service','Disable Superfetch preloading'],svc('SysMain')],
[['Pause Windows Search indexing'],svc('WSearch')],
[['Disable hibernation','Disable hibernation file'],['powercfg -h off','powercfg -h on']],
[['Disable last-access timestamps'],[C('fsutil behavior set disablelastaccess 1'),C('fsutil behavior set disablelastaccess 2')]],
[['Disable 8.3 file names'],[C('fsutil behavior set disable8dot3 1'),C('fsutil behavior set disable8dot3 2')]],
[['Enable TRIM'],[C('fsutil behavior set DisableDeleteNotify 0'),C('fsutil behavior set DisableDeleteNotify 1')]],
[['Disable scheduled defrag on SSD'],['schtasks /change /tn "\\Microsoft\\Windows\\Defrag\\ScheduledDefrag" /disable','schtasks /change /tn "\\Microsoft\\Windows\\Defrag\\ScheduledDefrag" /enable']],
[['Disable memory compression'],[`$sm=Get-Service SysMain -ErrorAction SilentlyContinue;$was=if($sm){"$($sm.StartType)"}else{''};if($was -eq 'Disabled'){Set-Service SysMain -StartupType Manual};try{Start-Service SysMain -ErrorAction SilentlyContinue;Disable-MMAgent -MemoryCompression}finally{if($was -eq 'Disabled'){Stop-Service SysMain -Force -ErrorAction SilentlyContinue;Set-Service SysMain -StartupType Disabled}}`,`$sm=Get-Service SysMain -ErrorAction SilentlyContinue;$was=if($sm){"$($sm.StartType)"}else{''};if($was -eq 'Disabled'){Set-Service SysMain -StartupType Manual};try{Start-Service SysMain -ErrorAction SilentlyContinue;Enable-MMAgent -MemoryCompression}finally{if($was -eq 'Disabled'){Stop-Service SysMain -Force -ErrorAction SilentlyContinue;Set-Service SysMain -StartupType Disabled}}`]],
[["Disable Nagle's algorithm",'Reduce latency'],[`Get-ChildItem '${IFS}'|%{Set-ItemProperty $_.PSPath TcpAckFrequency 1 -Type DWord;Set-ItemProperty $_.PSPath TCPNoDelay 1 -Type DWord}`,`Get-ChildItem '${IFS}'|%{Remove-ItemProperty $_.PSPath TcpAckFrequency,TCPNoDelay -ErrorAction SilentlyContinue}`]],
[['Disable network throttling'],J(d(MMP,'NetworkThrottlingIndex','0xffffffff',10),d(MMP,'SystemResponsiveness',0,20))],
[['Remove bandwidth limit'],pol(POL+'/Psched','NonBestEffortLimit',0)],
[['Disable IPv6'],d('HKLM/SYSTEM/CurrentControlSet/Services/Tcpip6/Parameters','DisabledComponents','0xff',0)],
[['Disable Wi-Fi power saving','Disable network adapter power saving'],pw('19cbb8fa-5279-450e-9fac-8a3d5fedd0c1','12bbebe6-58d6-4636-95bb-3217ef867c1a',0,3)],
[['Fast DNS'],['Get-NetAdapter|?{$_.Status -eq "Up"}|%{Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses 1.1.1.1,1.0.0.1}','Get-NetAdapter|?{$_.Status -eq "Up"}|%{Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses}']],
[['Faster shutdown'],s('HKLM/SYSTEM/CurrentControlSet/Control','WaitToKillServiceTimeout','2000','5000')],
[['Auto-close hung apps'],s(DK,'AutoEndTasks','1','0')],
[['Disable startup sound'],d('HKLM/SOFTWARE/Microsoft/Windows/CurrentVersion/Authentication/LogonUI/BootAnimation','DisableStartupSound',1,0)],
[['Skip the lock screen'],pol(POL+'/Personalization','NoLockScreen',1)],
[['Ultimate Performance power plan'],['$o=powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61;if("$o" -match "([0-9a-f-]{36})"){powercfg /setactive $Matches[1]}','powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e']],
[['Disable CPU core parking','Disable core parking'],CORES],
[['Optimize processor scheduling','Boost active window priority','Short quantum scheduling'],WIN32],
[['Disable USB selective suspend'],pw('2a737441-1930-4402-8d77-b2bebba308a3','48e6b7a6-50f5-4782-a5d4-53bb8f07e226',0,1)],
[['Disable PCIe link power saving'],pw('501a4d13-42af-4429-9fd1-a8218c268e20','ee12f906-d277-404b-b6da-e5fa1a576df5',0,1)],
[['Never sleep the hard drive'],['powercfg /change disk-timeout-ac 0;powercfg /change disk-timeout-dc 0','powercfg /change disk-timeout-ac 20;powercfg /change disk-timeout-dc 10']]
];

const CDM='HKCU/Software/Microsoft/Windows/CurrentVersion/ContentDeliveryManager', MMM='HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/Memory Management', ACC='HKCU/Control Panel/Accessibility', SRCH='HKCU/Software/Microsoft/Windows/CurrentVersion/Search', GB='HKCU/Software/Microsoft/GameBar', MG=MMP+'/Tasks/Games', EDG='HKLM/SOFTWARE/Policies/Microsoft/Edge', KB='HKCU/Control Panel/Keyboard', SER='HKCU/Software/Microsoft/Windows/CurrentVersion/Explorer/Serialize';
const ns=(a,b)=>[C(`netsh ${a}`),C(`netsh ${b}`)];
TW.push(
[['Disable receive segment coalescing'],ns('int tcp set global rsc=disabled','int tcp set global rsc=enabled')],
[['Disable TCP timestamps'],ns('int tcp set global timestamps=disabled','int tcp set global timestamps=enabled')],
[['Disable Teredo'],ns('interface teredo set state disabled','interface teredo set state default')],
[['Disable LLMNR'],pol('HKLM/SOFTWARE/Policies/Microsoft/Windows NT/DNSClient','EnableMulticast',0)],
[['Disable Multiplane Overlay'],pol('HKLM/SOFTWARE/Microsoft/Windows/Dwm','OverlayTestMode',5)],
[['Disable Game DVR policy'],pol(POL+'/GameDVR','AllowGameDVR',0)],
[['Disable Game Bar startup tips'],J(d(GB,'ShowStartupPanel',0,1),d(GB,'UseNexusForGameBarEnabled',0,1))],
[['Game CPU priority (MMCSS)'],J(d(MG,'Priority',6,2),s(MG,'Scheduling Category','High','Medium'),s(MG,'SFIO Priority','High','Normal'))],
[['Disable background apps'],pol(POL+'/AppPrivacy','LetAppsRunInBackground',2)],
[['Disable Fast Startup'],d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/Power','HiberbootEnabled',0,1)],
[['Disable prefetcher'],d(MMM+'/PrefetchParameters','EnablePrefetcher',0,3)],
[['Keep kernel in RAM'],d(MMM,'DisablePagingExecutive',1,0)],
[['Disable startup delay'],pol(SER,'StartupDelayInMSec',0)],
[['Disable DiagTrack service'],svc('DiagTrack')],
[['Disable Windows Error Reporting service'],svc('WerSvc')],
[['Disable Windows tips'],J(d(CDM,'SoftLandingEnabled',0,1),d(CDM,'SubscribedContent-338389Enabled',0,1))],
[['Disable Edge background'],J(pol(EDG,'BackgroundModeEnabled',0),pol(EDG,'StartupBoostEnabled',0))],
[['Disable Sticky Keys prompt'],s(ACC+'/StickyKeys','Flags','506','510')],
[['Disable Filter Keys prompt'],s(ACC+'/Keyboard Response','Flags','122','126')],
[['Disable Toggle Keys prompt'],s(ACC+'/ToggleKeys','Flags','58','62')],
[['Faster keyboard repeat'],J(s(KB,'KeyboardDelay','0','1'),s(KB,'KeyboardSpeed','31','31'))],
[['Faster mouse hover'],s(MO,'MouseHoverTime','10','400')],
[['Disable Autoplay'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/Explorer/AutoplayHandlers','DisableAutoplay',1,0)],
[['Hide Task View button'],d(EXP,'ShowTaskViewButton',0,1)],
[['Hide taskbar search box'],d(SRCH,'SearchboxTaskbarMode',0,2)],
[['Hide Widgets'],d(EXP,'TaskbarDa',0,1)],
[['Hide Chat icon'],d(EXP,'TaskbarMn',0,1)],
[['Disable Copilot'],pol('HKCU/Software/Policies/Microsoft/Windows/WindowsCopilot','TurnOffWindowsCopilot',1)],
[['Disable lock screen tips'],J(d(CDM,'RotatingLockScreenEnabled',0,1),d(CDM,'RotatingLockScreenOverlayEnabled',0,1))],
[['Disable OneDrive sync'],pol(POL+'/OneDrive','DisableFileSyncNGSC',1)],
[['Disable crash dumps'],d('HKLM/SYSTEM/CurrentControlSet/Control/CrashControl','CrashDumpEnabled',0,7)],
[['Disable app launch tracking'],d(EXP,'Start_TrackProgs',0,1)],
[['Disable tailored experiences'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/Privacy','TailoredExperiencesWithDiagnosticDataEnabled',0,1)],
[['Disable feedback prompts'],pol('HKCU/Software/Microsoft/Siuf/Rules','NumberOfSIUFInPeriod',0)],
[['Disable clipboard history'],d('HKCU/Software/Microsoft/Clipboard','EnableClipboardHistory',0,1)],
[['Disable remote assistance'],d('HKLM/SYSTEM/CurrentControlSet/Control/Remote Assistance','fAllowToGetHelp',0,1)],
[['Disable SMBv1'],['Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force -Confirm:$false','Set-SmbServerConfiguration -EnableSMB1Protocol $true -Force -Confirm:$false']]
);

TW.push(
[['Disable Edge sidebar'],pol(EDG,'HubsSidebarEnabled',0)],
[['Disable Find My Device'],pol(POL+'/FindMyDevice','AllowFindMyDevice',0)],
[['Disable Game Bar controller shortcut'],d(GB,'UseNexusForGameBarEnabled',0,1)],
[['Disable background recording'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/GameDVR','AppCaptureEnabled',0,1)],
[['Disable PowerShell 2.0'],['Disable-WindowsOptionalFeature -Online -FeatureName MicrosoftWindowsPowerShellV2Root -NoRestart|Out-Null','Enable-WindowsOptionalFeature -Online -FeatureName MicrosoftWindowsPowerShellV2Root -NoRestart|Out-Null']],
[['Disable Print Spooler'],svc('Spooler')],
[['Disable linguistic data collection'],pol(POL+'/TextInput','AllowLinguisticDataCollection',0)],
[['Disable low disk space warnings'],d('HKCU/Software/Microsoft/Windows/CurrentVersion/Policies/Explorer','NoLowDiskSpaceChecks',1,0)],
[['Disable network connectivity probing'],d('HKLM/SYSTEM/CurrentControlSet/Services/NlaSvc/Parameters/Internet','EnableActiveProbing',0,1)],
[['Disable power throttling'],pol('HKLM/SYSTEM/CurrentControlSet/Control/Power/PowerThrottling','PowerThrottlingOff',1)],
[['Disable system sounds'],[C('reg add "HKCU\\AppEvents\\Schemes" /ve /t REG_SZ /d ".None" /f'),C('reg add "HKCU\\AppEvents\\Schemes" /ve /t REG_SZ /d ".Default" /f')]],
[['Disable telemetry scheduled tasks'],['Get-ScheduledTask -TaskPath "\\Microsoft\\Windows\\Application Experience\\","\\Microsoft\\Windows\\Customer Experience Improvement Program\\" -ErrorAction SilentlyContinue|Disable-ScheduledTask|Out-Null','Get-ScheduledTask -TaskPath "\\Microsoft\\Windows\\Application Experience\\","\\Microsoft\\Windows\\Customer Experience Improvement Program\\" -ErrorAction SilentlyContinue|Enable-ScheduledTask|Out-Null']],
[['Lower antivirus scan CPU load'],['Set-MpPreference -ScanAvgCPULoadFactor 20','Set-MpPreference -ScanAvgCPULoadFactor 50']],
[['Shorter boot menu timeout'],[C('bcdedit /timeout 3'),C('bcdedit /timeout 30')]],
[['Windowed game optimizations'],s('HKCU/Software/Microsoft/DirectX/UserGpuPreferences','DirectXUserGlobalSettings','SwapEffectUpgradeEnable=1;','SwapEffectUpgradeEnable=0;')]
);
const TWMAP={};TW.forEach(([n,p])=>n.forEach(x=>TWMAP[x]=p));
// ---- tweaks supplémentaires : alias vers des commandes existantes + nouvelles commandes réelles ----
const AL={'Disable window shadows':null,'Reduced visual effects':'Visual effects: best performance','Reduce visual effects':'Visual effects: best performance','Reduce animations':'Disable window animations','Reduce GPU-heavy animations':'Disable window animations','Reduce GPU-heavy effects':'Disable window animations',
'Prefer maximum performance':'Ultimate Performance power plan','Prefer maximum GPU performance':'Ultimate Performance power plan','High-performance mode':'Ultimate Performance power plan','Keep CPU at full speed':'Ultimate Performance power plan','Maximum graphics performance':'Ultimate Performance power plan',
'Disable CPU throttling on battery':'Disable power throttling','CPU and GPU priority':'Game CPU priority (MMCSS)','Prioritize streaming and games':'Game CPU priority (MMCSS)','Raise input thread priority':'Boost active window priority','Shorter keyboard repeat delay':'Faster keyboard repeat','Retrac RAM trim':'Keep kernel in RAM',
'Disable receive coalescing':'Disable receive segment coalescing','Targeted ads':'Disable advertising ID','Location tracking':'Disable location services','Background apps':'Disable background apps','Suspend idle apps':'Disable background apps','App sleep mode':'Disable background apps','Limit background apps':'Disable background apps','Limit background threads':'Disable background apps','Reduce background activity on battery':'Disable background apps','Reduce background refresh':'Disable background apps',
'File indexing':'Pause Windows Search indexing','Reduce indexing on HDD':'Pause Windows Search indexing','Lower indexing priority':'Pause Windows Search indexing','Reduce startup delay':'Disable startup delay','Reduce prefetch writes':'Disable prefetcher',
'Sharper text rendering':'Smooth font edges','Hardware-accelerated rendering':'Hardware GPU scheduling','Reduce frame latency':'Hardware GPU scheduling','Use all cores efficiently':'Disable CPU core parking','Aggressive memory compression':null,'Reduce latency':'Hardware GPU scheduling'};
for(const k in AL){if(AL[k]&&TWMAP[AL[k]]&&!TWMAP[k])TWMAP[k]=TWMAP[AL[k]]}
const IFP='Get-ChildItem "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces"';
const NEW={
'Disable window shadows':d(EXP,'ListviewShadow',0,1),
'Optimize timer resolution':d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/kernel','GlobalTimerResolutionRequests',1,0),
'Retrac timer resolution':d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/kernel','GlobalTimerResolutionRequests',1,0),
'Disable dynamic tick':['bcdedit /set disabledynamictick yes','bcdedit /deletevalue disabledynamictick;$LASTEXITCODE=0'],
'Disable deep core idle states':pw('sub_processor','5d76a2ca-e8c0-402f-a133-2158492d58ad',1,0),
'Disable Nagle\'s algorithm':[IFP+'|%{New-ItemProperty -Path $_.PSPath -Name TcpAckFrequency -Value 1 -PropertyType DWord -Force|Out-Null;New-ItemProperty -Path $_.PSPath -Name TCPNoDelay -Value 1 -PropertyType DWord -Force|Out-Null}',IFP+'|%{Remove-ItemProperty -Path $_.PSPath -Name TcpAckFrequency -ErrorAction SilentlyContinue;Remove-ItemProperty -Path $_.PSPath -Name TCPNoDelay -ErrorAction SilentlyContinue}'],
'Retrac TCP ack tuning':[IFP+'|%{New-ItemProperty -Path $_.PSPath -Name TcpAckFrequency -Value 1 -PropertyType DWord -Force|Out-Null}',IFP+'|%{Remove-ItemProperty -Path $_.PSPath -Name TcpAckFrequency -ErrorAction SilentlyContinue}'],
'Disable interrupt moderation':['Set-NetAdapterAdvancedProperty -Name * -DisplayName "Interrupt Moderation" -DisplayValue "Disabled" -ErrorAction Stop','Set-NetAdapterAdvancedProperty -Name * -DisplayName "Interrupt Moderation" -DisplayValue "Enabled" -ErrorAction Stop'],
'Prioritize game traffic (QoS)':pol(POL+'/Psched','NonBestEffortLimit',0),
'Prioritize game packets':pol(POL+'/Psched','NonBestEffortLimit',0),
'Enlarge DNS cache':d('HKLM/SYSTEM/CurrentControlSet/Services/Dnscache/Parameters','MaxCacheEntryTtlLimit',64000,86400),
'Increase file system cache':d(MMM,'LargeSystemCache',1,0),
'Open folders in separate process':d(EXP,'SeparateProcess',1,0),
'Show detailed boot messages':d('HKLM/SOFTWARE/Microsoft/Windows/CurrentVersion/Policies/System','VerboseStatus',1,0),
'Silence Storage Sense prompts':d('HKCU/Software/Microsoft/Windows/CurrentVersion/StorageSense/Parameters/StoragePolicy','01',0,1),
'Block notifications':d('HKCU/Software/Microsoft/Windows/CurrentVersion/PushNotifications','ToastEnabled',0,1),
'Auto saver below 20%':['powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 20;powercfg /setactive SCHEME_CURRENT','powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 0;powercfg /setactive SCHEME_CURRENT'],
'Variable refresh rate':s('HKCU/Software/Microsoft/DirectX/UserGpuPreferences','DirectXUserGlobalSettings','VRROptimizeEnable=1;','VRROptimizeEnable=0;'),
'Disable NVIDIA telemetry':['Set-Service NvTelemetryContainer -StartupType Disabled -ErrorAction Stop;Stop-Service NvTelemetryContainer -Force -ErrorAction SilentlyContinue','Set-Service NvTelemetryContainer -StartupType Automatic -ErrorAction Stop'],
'Desktop: CPU minimum 100%':pw('sub_processor','893dee8e-2bef-41e0-89c6-b55d0929964c',100,5),
'Desktop: aggressive CPU boost':pw('sub_processor','be337238-0d82-4146-a960-4f3749d470c7',2,1),
'Desktop: disable USB 3 link power saving':pw('2a737441-1930-4402-8d77-b2bebba308a3','d4e98f31-5ffe-4ce1-be31-1b38b384c009',0,2),
'Desktop: disable wake timers':pw('sub_sleep','bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d',0,1),
'Desktop: disable hybrid sleep':pw('sub_sleep','94ac6d29-73ce-41a6-809f-6363ba21b47e',0,1),
'Desktop: disable automatic sleep':['powercfg /change standby-timeout-ac 0;powercfg /change standby-timeout-dc 0','powercfg /change standby-timeout-ac 30;powercfg /change standby-timeout-dc 15'],
'Desktop: precise system timer':d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/kernel','GlobalTimerResolutionRequests',1,0)
};
for(const k in NEW)if(!TWMAP[k])TWMAP[k]=NEW[k];
try{const FX=require('./camyw-fixe');for(const k in FX)if(!TWMAP[k])TWMAP[k]=FX[k]}catch(e){log('fixe: '+e)}
// ---- tweaks supplémentaires : vraies commandes Windows (registre, services, alimentation, réseau) ----
{
const CV='HKCU/Software/Microsoft/Windows/CurrentVersion', LCV='HKLM/SOFTWARE/Microsoft/Windows/CurrentVersion', CCS='HKLM/SYSTEM/CurrentControlSet', TCP=CCS+'/Services/Tcpip/Parameters', ADV=CV+'/Explorer/Advanced', POLX=CV+'/Policies/Explorer', DESK=CV+'/Explorer/HideDesktopIcons/NewStartPanel', EP='HKLM/SOFTWARE/Policies/Microsoft/Edge', OFF='HKCU/Software/Policies/Microsoft/office', CDMX=CV+'/ContentDeliveryManager', PRIV=POL+'/AppPrivacy';
// services : l'annulation remet le type de démarrage d'origine de Windows
const sv=(names,def)=>['Disabled',def||'Manual'].map(t=>names.split(',').map(n=>`Set-Service -Name ${n} -StartupType ${t}`+(t==='Disabled'?`;Stop-Service -Name ${n} -Force -ErrorAction SilentlyContinue`:'')).join(';'));
const env=n=>[`[Environment]::SetEnvironmentVariable('${n}','1','User')`,`[Environment]::SetEnvironmentVariable('${n}',$null,'User')`];
const eee=(prop,off,on)=>[off,on].map(v=>`Get-NetAdapter -Physical|Set-NetAdapterAdvancedProperty -RegistryKeyword '${prop}' -RegistryValue ${v}`);
const MORE={
'Reduce TCP ACK delay':[IFP+'|%{New-ItemProperty -Path $_.PSPath -Name TcpDelAckTicks -Value 0 -PropertyType DWord -Force|Out-Null}',IFP+'|%{Remove-ItemProperty -Path $_.PSPath -Name TcpDelAckTicks -ErrorAction SilentlyContinue}'],
'Disable TCP heuristics':ns('int tcp set heuristics disabled','int tcp set heuristics enabled'),
'Disable large send offload':['Disable-NetAdapterLso -Name *','Enable-NetAdapterLso -Name *'],
'Raise web connection limit':J(pol(CV+'/Internet Settings','MaxConnectionsPerServer',16),pol(CV+'/Internet Settings','MaxConnectionsPer1_0Server',16)),
'Disable NetBIOS over TCP':[2,0].map(v=>`Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\NetBT\\Parameters\\Interfaces'|%{Set-ItemProperty -Path $_.PSPath -Name NetbiosOptions -Value ${v}}`),
'Disable network discovery services':sv('SSDPSRV,fdPHost,FDResPub'),
'Disable LMHOSTS lookup':d(CCS+'/Services/NetBT/Parameters','EnableLMHOSTS',0,1),
'Disable Wi-Fi hotspot auto-connect':d('HKLM/SOFTWARE/Microsoft/WcmSvc/wifinetworkmanager/config','AutoConnectAllowedOEM',0,1),
'Disable Remote Access Auto Connection':sv('RasAuto'),
'Enable TCP ECN':ns('int tcp set global ecncapability=enabled','int tcp set global ecncapability=default'),
'Use CTCP congestion control':ns('int tcp set supplemental template=internet congestionprovider=ctcp','int tcp set supplemental template=internet congestionprovider=cubic'),
'Disable TCP RTT resiliency':ns('int tcp set global nonsackrttresiliency=disabled','int tcp set global nonsackrttresiliency=default'),
'Disable ICMP redirects':d(TCP,'EnableICMPRedirect',0,1),
'Disable IP source routing':pol(TCP,'DisableIPSourceRouting',2),
'Disable mDNS':pol(CCS+'/Services/Dnscache/Parameters','EnableMDNS',0),
'Disable 6to4 and ISATAP':J(ns('interface 6to4 set state disabled','interface 6to4 set state default'),ns('interface isatap set state disabled','interface isatap set state default')),
'Disable Energy-Efficient Ethernet':eee('*EEE',0,1),
'Raise ephemeral port range':ns('int ipv4 set dynamicport tcp start=1025 num=64510','int ipv4 set dynamicport tcp start=49152 num=16384'),
'Shorten TIME_WAIT delay':pol(TCP,'TcpTimedWaitDelay',30),
'Disable Aero Peek':d('HKCU/Software/Microsoft/Windows/DWM','EnableAeroPeek',0,1),
'Disable full window drag':s(DK,'DragFullWindows','0','1'),
'Disable Xbox Game Monitoring':d(CCS+'/Services/xbgm','Start',4,3),
'Disable NVIDIA telemetry container':sv('NvTelemetryContainer','Automatic'),
'Disable AMD External Events':sv("'AMD External Events Utility'",'Automatic'),
'Disable cursor blink':s(DK,'CursorBlinkRate','-1','530'),
'Maximum wallpaper quality':pol(DK,'JPEGImportQuality',100),
'Disable Xbox services':sv('XblAuthManager,XblGameSave,XboxNetApiSvc,XboxGipSvc'),
'Disable Maps service':sv('MapsBroker','Automatic'),
'Disable Fax service':sv('Fax'),
'Disable Retail Demo service':sv('RetailDemo'),
'Disable Biometric service':sv('WbioSrvc'),
'Disable Smart Card services':sv('SCardSvr,ScDeviceEnum,SCPolicySvc'),
'Disable Phone service':sv('PhoneSvc'),
'Disable Mobile hotspot service':sv('icssvc'),
'Disable Geolocation service':sv('lfsvc'),
'Disable Insider service':sv('wisvc'),
'Disable scanner service':sv('stisvc'),
'Disable touch keyboard service':sv('TabletInputService'),
'Disable Compatibility Assistant':sv('PcaSvc'),
'Disable link tracking':sv('TrkWks','Automatic'),
'Disable Enterprise App Management':sv('EntAppSvc'),
'Disable Offline Files':sv('CscService'),
'Disable Secondary Logon':sv('seclogon'),
'Disable Remote Desktop service':sv('TermService'),
'Disable Windows Remote Management':sv('WinRM'),
'Disable Data Usage service':sv('DusmSvc','Automatic'),
'Disable DmWap push service':sv('dmwappushservice'),
'Disable Media Player network sharing':sv('WMPNetworkSvc'),
'Disable Camera Frame Server':sv('FrameServer'),
'Disable Wallet service':sv('WalletService'),
'Disable AllJoyn Router':sv('AJRouter'),
'Disable Sensor services':sv('SensorService,SensrSvc,SensorDataService'),
'Disable Peer Networking':sv('PNRPsvc,p2psvc,p2pimsvc'),
'Disable Network Connected Devices Setup':sv('NcdAutoSetup'),
'Disable automatic maintenance':pol('HKLM/SOFTWARE/Microsoft/Windows NT/CurrentVersion/Schedule/Maintenance','MaintenanceDisabled',1),
'Disable automatic driver updates':pol(POL+'/WindowsUpdate','ExcludeWUDriversInQualityUpdate',1),
'Set minimum CPU state to 100%':pw('sub_processor','893dee8e-2bef-41e0-89c6-b55d0929964c',100,5),
'Aggressive CPU boost mode':pw('sub_processor','be337238-0d82-4146-a960-4f3749d470c7',2,1),
'Never turn off the display on AC':['powercfg /change monitor-timeout-ac 0','powercfg /change monitor-timeout-ac 10'],
'Never sleep on AC':['powercfg /change standby-timeout-ac 0','powercfg /change standby-timeout-ac 30'],
'Disable wake timers':pw('sub_sleep','bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d',0,1),
'Disable boot-time defrag':s('HKLM/SOFTWARE/Microsoft/Dfrg/BootOptimizeFunction','Enable','N','Y'),
'Disable scheduled update reboot':pol(POL+'/WindowsUpdate/AU','NoAutoRebootWithLoggedOnUsers',1),
'Disable Windows Ink Workspace':pol('HKLM/SOFTWARE/Policies/Microsoft/WindowsInkWorkspace','AllowWindowsInkWorkspace',0),
'Disable touch feedback visuals':d('HKCU/Control Panel/Cursors','ContactVisualization',0,1),
'Disable audio ducking':d('HKCU/Software/Microsoft/Multimedia/Audio','UserDuckingPreference',3,1),
'Disable system beep':s('HKCU/Control Panel/Sound','Beep','no','yes'),
'Faster double-click':s(MO,'DoubleClickSpeed','200','500'),
'Enable NumLock at startup':s(KB,'InitialKeyboardIndicators','2','0'),
'Disable language switch hotkey':J(s('HKCU/Keyboard Layout/Toggle','Hotkey','3','1'),s('HKCU/Keyboard Layout/Toggle','Language Hotkey','3','1')),
'Disable Windows key shortcuts':pol(POLX,'NoWinKeys',1),
'Disable Print Screen snipping':d('HKCU/Control Panel/Keyboard','PrintScreenKeyForSnippingEnabled',0,1),
'Accent color on Start and taskbar':d(PZ,'ColorPrevalence',1,0),
'Accent color on title bars':d('HKCU/Software/Microsoft/Windows/DWM','ColorPrevalence',1,0),
'Hide desktop icons':d(ADV,'HideIcons',1,0),
'End task in taskbar right-click':d(ADV+'/TaskbarDeveloperSettings','TaskbarEndTask',1,0),
'Faster taskbar previews':pol(ADV,'ExtendedUIHoverTime',100),
'Notify before downloading updates':pol(POL+'/WindowsUpdate/AU','AUOptions',2),
'Lid close does nothing on AC':[0,1].map(v=>`powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION ${v};powercfg /setactive SCHEME_CURRENT`),
'Lid close does nothing on battery':[0,1].map(v=>`powercfg /setdcvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION ${v};powercfg /setactive SCHEME_CURRENT`),
'Disable Store lookup for unknown files':pol(POL+'/Explorer','NoUseStoreOpenWith',1),
'Raise NTFS memory usage':[C('fsutil behavior set memoryusage 2'),C('fsutil behavior set memoryusage 1')],
'Enable long paths':d(CCS+'/Control/FileSystem','LongPathsEnabled',1,0),
'Show full path in title bar':d(CV+'/Explorer/CabinetState','FullPath',1,0),
'Hide Quick Access recents':J(d(CV+'/Explorer','ShowRecent',0,1),d(CV+'/Explorer','ShowFrequent',0,1)),
'Disable Aero Shake':d(ADV,'DisallowShaking',1,0),
'Disable Snap Assist suggestions':d(ADV,'SnapAssist',0,1),
'Disable Windows Update auto-restart':pol(POL+'/WindowsUpdate/AU','NoAutoRebootWithLoggedOnUsers',1),
'Disable reserved storage':['Set-WindowsReservedStorageState -State Disabled','Set-WindowsReservedStorageState -State Enabled'],
'Disable Storage Sense':d(CV+'/StorageSense/Parameters/StoragePolicy','01',0,1),
'Show seconds in clock':d(ADV,'ShowSecondsInSystemClock',1,0),
'Show This PC on desktop':d(DESK,'{20D04FE0-3AEA-1069-A2D8-08002B30309D}',0,1),
'Show Control Panel on desktop':d(DESK,'{5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0}',0,1),
'Show User Files on desktop':d(DESK,'{59031a47-3f72-44a7-89c5-5595fe6b30ee}',0,1),
'Show Network on desktop':d(DESK,'{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}',0,1),
'Speed up folder loading':pol('HKCU/Software/Classes/Local Settings/Software/Microsoft/Windows/Shell/Bags/AllFolders/Shell','FolderType','0').map((c,i)=>i?c:rg('HKCU/Software/Classes/Local Settings/Software/Microsoft/Windows/Shell/Bags/AllFolders/Shell','FolderType','REG_SZ','NotSpecified')),
'Disable thumbnails on network folders':pol(POLX,'DisableThumbnailsOnNetworkFolders',1),
'Disable toast notifications':d(CV+'/PushNotifications','ToastEnabled',0,1),
'Disable Windows welcome experience':d(CDMX,'SubscribedContent-310093Enabled',0,1),
'Disable suggested content in Settings':J(d(CDMX,'SubscribedContent-338393Enabled',0,1),d(CDMX,'SubscribedContent-353694Enabled',0,1),d(CDMX,'SubscribedContent-353696Enabled',0,1)),
'Disable Explorer sync ads':d(ADV,'ShowSyncProviderNotifications',0,1),
'Hide recently added apps':pol(POL+'/Explorer','HideRecentlyAddedApps',1),
'Hide News and interests':pol(POL+'/Windows Feeds','EnableFeeds',0),
'Compact Explorer view':d(ADV,'UseCompactMode',1,0),
'Show protected system files':d(ADV,'ShowSuperHidden',1,0),
'Show Explorer checkboxes':d(ADV,'AutoCheckSelect',1,0),
'Expand navigation pane':d(ADV,'NavPaneExpandToCurrentFolder',1,0),
'Show icons instead of thumbnails':d(ADV,'IconsOnly',1,0),
'Disable sharing wizard':d(ADV,'SharingWizardOn',0,1),
'Align taskbar left':d(ADV,'TaskbarAl',0,1),
'Small taskbar icons':d(ADV,'TaskbarSmallIcons',1,0),
'Never combine taskbar buttons':d(ADV,'TaskbarGlomLevel',2,0),
'Hide Copilot button':d(ADV,'ShowCopilotButton',0,1),
'Disable Snap layouts flyout':d(ADV,'EnableSnapAssistFlyout',0,1),
'Disable translucent selection':d(ADV,'ListviewAlphaSelect',0,1),
'Disable icon label shadows':d(ADV,'ListviewShadow',0,1),
'Hide Start recommendations':d(ADV,'Start_IrisRecommendations',0,1),
'Hide Start account notifications':d(ADV,'Start_AccountNotifications',0,1),
'Disable Store auto-updates':pol('HKLM/SOFTWARE/Policies/Microsoft/WindowsStore','AutoDownload',2),
'Disable preinstalled apps':J(d(CDMX,'SilentInstalledAppsEnabled',0,1),d(CDMX,'PreInstalledAppsEnabled',0,1),d(CDMX,'OemPreInstalledAppsEnabled',0,1)),
'Disable CEIP':pol('HKLM/SOFTWARE/Policies/Microsoft/SQMClient/Windows','CEIPEnable',0),
'Disable app compatibility telemetry':J(pol(POL+'/AppCompat','AITEnable',0),pol(POL+'/AppCompat','DisableInventory',1)),
'Disable Steps Recorder':pol(POL+'/AppCompat','DisableUAR',1),
'Disable Recall snapshots':pol(POL+'/WindowsAI','DisableAIDataAnalysis',1),
'Disable cloud clipboard sync':pol(POL+'/System','AllowCrossDeviceClipboard',0),
'Disable settings sync':J(pol(POL+'/SettingSync','DisableSettingSync',2),pol(POL+'/SettingSync','DisableSettingSyncUserOverride',1)),
'Disable handwriting data sharing':pol(POL+'/TabletPC','PreventHandwritingDataSharing',1),
'Disable input personalization':J(pol('HKCU/Software/Microsoft/InputPersonalization','RestrictImplicitInkCollection',1),pol('HKCU/Software/Microsoft/InputPersonalization','RestrictImplicitTextCollection',1)),
'Disable speech data sharing':d('HKCU/Software/Microsoft/Speech_OneCore/Settings/OnlineSpeechPrivacy','HasAccepted',0,1),
'Disable language list access':d('HKCU/Control Panel/International/User Profile','HttpAcceptLanguageOptOut',1,0),
'Disable lock screen camera':pol(POL+'/Personalization','NoLockScreenCamera',1),
'Disable AutoRun':pol(LCV+'/Policies/Explorer','NoDriveTypeAutoRun',255),
'Disable Windows Spotlight':pol('HKCU/Software/Policies/Microsoft/Windows/CloudContent','DisableWindowsSpotlightFeatures',1),
'Disable search highlights':d(CV+'/SearchSettings','IsDynamicSearchBoxEnabled',0,1),
'Disable Edge telemetry':J(pol(EP,'MetricsReportingEnabled',0),pol(EP,'DiagnosticData',0)),
'Disable Edge shopping assistant':pol(EP,'EdgeShoppingAssistantEnabled',0),
'Disable Edge personalization reporting':pol(EP,'PersonalizationReportingEnabled',0),
'Disable Edge sync':pol(EP,'SyncDisabled',1),
'Disable Office telemetry':pol(OFF+'/common/clienttelemetry','SendTelemetry',3),
'Disable Office feedback':pol(OFF+'/16.0/common/feedback','Enabled',0),
'Disable Visual Studio telemetry':pol('HKCU/Software/Microsoft/VisualStudio/Telemetry','TurnOffSwitch',1),
'Disable .NET CLI telemetry':env('DOTNET_CLI_TELEMETRY_OPTOUT'),
'Disable PowerShell telemetry':env('POWERSHELL_TELEMETRY_OPTOUT'),
'Disable lock screen app notifications':pol(POL+'/System','DisableLockScreenAppNotifications',1),
'Disable password reveal button':pol(POL+'/CredUI','DisablePasswordReveal',1),
'Clear recent documents on exit':pol(POLX,'ClearRecentDocsOnExit',1),
'Restrict anonymous enumeration':d(CCS+'/Control/Lsa','RestrictAnonymous',1,0),
'Refuse NTLMv1':d(CCS+'/Control/Lsa','LmCompatibilityLevel',5,3),
'Desktop: CPU energy preference: performance':pw('sub_processor','36687f9e-e3a5-4dbf-b1dc-15eb381c6863',0,50),
'Desktop: never turn off display':['powercfg /change monitor-timeout-ac 0','powercfg /change monitor-timeout-ac 10'],
'Desktop: disable screen saver':s(DK,'ScreenSaveActive','0','1'),
'Desktop: Ethernet adapter never sleeps':['Disable-NetAdapterPowerManagement -Name *','Enable-NetAdapterPowerManagement -Name *'],
'Desktop: disable Energy-Efficient Ethernet':eee('*EEE',0,1),
'Desktop: disable Ethernet flow control':eee('*FlowControl',0,3),
'Desktop: no forced update restart':pol(POL+'/WindowsUpdate/AU','NoAutoRebootWithLoggedOnUsers',1),
'Desktop: no auto reboot on crash':d(CCS+'/Control/CrashControl','AutoReboot',0,1)
};
// Block app access to … : réglage officiel de confidentialité des applications (2 = refusé)
for(const[n,k]of Object.entries({'contacts':'AccessContacts','account info':'AccessAccountInfo','call history':'AccessCallHistory','email':'AccessEmail','messages':'AccessMessaging','app diagnostics':'GetDiagnosticInfo','notifications':'AccessNotifications','tasks':'AccessTasks','calendar':'AccessCalendar','motion':'AccessMotion','eye tracking':'AccessGazeInput','other devices':'SyncWithDevices','radios':'AccessRadios','bluetooth sync':'AccessTrustedDevices'}))MORE['Block app access to '+n]=pol(PRIV,'LetApps'+k,2);
for(const[n,k]of Object.entries({'file system':'broadFileSystemAccess','documents':'documentsLibrary'}))MORE['Block app access to '+n]=s(LCV+'/CapabilityAccessManager/ConsentStore/'+k,'Value','Deny','Allow');
for(const k in MORE)if(!TWMAP[k])TWMAP[k]=MORE[k];

// ---- Commandes Windows ajoutees pour les tweaks qui n'en avaient pas (liste « ADD ») ----
const WCI='HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
const GPUK=rx=>"Get-ChildItem '"+WCI+"'|Where-Object{$_.PSChildName -match '^\\d{4}$'}|Where-Object{(Get-ItemProperty $_.PSPath).DriverDesc -match '"+rx+"'}";
const svq=(names,def)=>{const L=names.map(x=>"'"+x+"'").join(',');const f=t=>'foreach($n in '+L+'){if(Get-Service -Name $n -ErrorAction SilentlyContinue){Set-Service -Name $n -StartupType '+t+(t==='Disabled'?';Stop-Service -Name $n -Force -ErrorAction SilentlyContinue':'')+'}}';return[f('Disabled'),f(def||'Manual')]};
const pwdc=(a,b,x,y)=>[x,y].map(v=>`powercfg /setdcvalueindex SCHEME_CURRENT ${a} ${b} ${v};powercfg /setactive SCHEME_CURRENT`);
const PURGE_CS='using System;using System.Runtime.InteropServices;public class NxM{[DllImport("ntdll.dll")]public static extern int NtSetSystemInformation(int c,IntPtr i,int l);[DllImport("advapi32.dll",SetLastError=true)]public static extern bool OpenProcessToken(IntPtr h,int a,out IntPtr t);[DllImport("advapi32.dll",SetLastError=true)]public static extern bool LookupPrivilegeValue(string s,string n,out long l);[StructLayout(LayoutKind.Sequential,Pack=1)]public struct TP{public int C;public long L;public int A;}[DllImport("advapi32.dll",SetLastError=true)]public static extern bool AdjustTokenPrivileges(IntPtr t,bool d,ref TP n,int bl,IntPtr p,IntPtr r);public static int Purge(){IntPtr t;OpenProcessToken(System.Diagnostics.Process.GetCurrentProcess().Handle,0x28,out t);TP p=new TP();p.C=1;p.A=2;LookupPrivilegeValue(null,"SeProfileSingleProcessPrivilege",out p.L);AdjustTokenPrivileges(t,false,ref p,0,IntPtr.Zero,IntPtr.Zero);IntPtr m=Marshal.AllocHGlobal(4);Marshal.WriteInt32(m,4);int r=NtSetSystemInformation(80,m,4);Marshal.FreeHGlobal(m);return r;}}';
const PURGE_PS="Add-Type -TypeDefinition '"+PURGE_CS+"';$r=[NxM]::Purge();if($r -ne 0){throw 'Standby purge failed: '+$r}";
const TSKREG=(name,argExpr)=>"$a=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ("+argExpr+");$t=New-ScheduledTaskTrigger -AtLogOn;$p=New-ScheduledTaskPrincipal -UserId $env:USERNAME -RunLevel Highest;Register-ScheduledTask -TaskName '"+name+"' -Action $a -Trigger $t -Principal $p -Force|Out-Null";
const TSKDEL=name=>"Unregister-ScheduledTask -TaskName '"+name+"' -Confirm:$false -ErrorAction SilentlyContinue";
const TEMPCMD='Get-ChildItem $env:TEMP -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue';
const CLEANTMP=[TSKREG('NexaTweaks-CleanTemp',"'-NoProfile -WindowStyle Hidden -Command \""+TEMPCMD+"\"'"),TSKDEL('NexaTweaks-CleanTemp')];
const PURGE_B64=Buffer.from(PURGE_PS,'utf8').toString('base64');
const PURGE_FILE='"$env:ProgramData\\NexaTweaks\\purge.ps1"';
const PFAUTO='$c=Get-CimInstance Win32_ComputerSystem;Set-CimInstance -InputObject $c -Property @{AutomaticManagedPagefile=$true}';
const PFSET=(a,b)=>'$r=[int]((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1MB);$c=Get-CimInstance Win32_ComputerSystem;Set-CimInstance -InputObject $c -Property @{AutomaticManagedPagefile=$false};$i='+a+';$m='+b+";$f=Get-WmiObject Win32_PageFileSetting|Where-Object{$_.Name -like 'C:*'};if($f){$f.InitialSize=$i;$f.MaximumSize=$m;$f.Put()|Out-Null}else{Set-WmiInstance -Class Win32_PageFileSetting -Arguments @{Name='C:\\pagefile.sys';InitialSize=$i;MaximumSize=$m} -EnableAllPrivileges|Out-Null}";
const WCACHE=on=>"foreach($b in 'SCSI','IDE','NVME'){$p='HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\'+$b;if(Test-Path $p){Get-ChildItem $p|ForEach-Object{Get-ChildItem $_.PSPath}|ForEach-Object{$k=$_.PSPath+'\\Device Parameters\\Disk';if(Test-Path $k){"+(on?"New-ItemProperty -Path $k -Name UserWriteCacheSetting -Value 1 -PropertyType DWord -Force|Out-Null":"Remove-ItemProperty -Path $k -Name UserWriteCacheSetting -ErrorAction SilentlyContinue")+"}}}}";
const WUP='$k=\'HKLM:\\SOFTWARE\\Microsoft\\WindowsUpdate\\UX\\Settings\';';
const WUA=['PauseUpdatesStartTime','PauseFeatureUpdatesStartTime','PauseQualityUpdatesStartTime'], WUB=['PauseUpdatesExpiryTime','PauseFeatureUpdatesEndTime','PauseQualityUpdatesEndTime'];
const ADD={
'Clear standby memory':[PURGE_PS,'$true'],
'Free RAM on launch':["New-Item -ItemType Directory -Force -Path \"$env:ProgramData\\NexaTweaks\"|Out-Null;$f="+PURGE_FILE+";[IO.File]::WriteAllBytes($f,[Convert]::FromBase64String('"+PURGE_B64+"'));"+TSKREG('NexaTweaks-FreeRam',"'-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File \"'+$f+'\"'")+";powershell -NoProfile -ExecutionPolicy Bypass -File $f",TSKDEL('NexaTweaks-FreeRam')+';Remove-Item '+PURGE_FILE+' -Force -ErrorAction SilentlyContinue'],
'Aggressive memory compression':['Enable-MMAgent -MemoryCompression -PageCombining','Enable-MMAgent -MemoryCompression;Disable-MMAgent -PageCombining'],
'Allow more shared video memory':pol('HKLM/SOFTWARE/Intel/GMM','DedicatedSegmentSize',512),
'Auto brightness':pw('7516b95f-f776-4464-8c53-06167f40cc99','fbd9aa66-9553-4097-ba44-ed6e9d65eab8',1,0),
'Dim display on battery':pwdc('SUB_VIDEO','17aaa29b-8b43-4b94-aafe-35f64daaf1ee',30,120),
'Auto-clean temp files on restart':CLEANTMP,
'Clear temp files at logoff':CLEANTMP,
'Compact system logs':[C('wevtutil sl Application /ms:2097152')+';'+C('wevtutil sl System /ms:2097152'),C('wevtutil sl Application /ms:20971520')+';'+C('wevtutil sl System /ms:20971520')],
'Delay non-essential startup tasks':pol('HKCU/Software/Microsoft/Windows/CurrentVersion/Explorer/Serialize','StartupDelayInMSec',10000),
'Desktop: disable Memory Integrity (VBS)':d('HKLM/SYSTEM/CurrentControlSet/Control/DeviceGuard/Scenarios/HypervisorEnforcedCodeIntegrity','Enabled',0,1),
'Disable Device Management Enrollment':svq(['DmEnrollmentSvc'],'Manual'),
'Disable Intel telemetry':[svq(['SystemUsageReportSvc_QUEENCREEK'],'Automatic')[0]+";Get-ScheduledTask -ErrorAction SilentlyContinue|Where-Object{$_.TaskPath -like '\\Intel\\*' -and $_.TaskName -match 'Telemetry|Usage|Feedback|Experience|Data'}|Disable-ScheduledTask|Out-Null",svq(['SystemUsageReportSvc_QUEENCREEK'],'Automatic')[1]+";Get-ScheduledTask -ErrorAction SilentlyContinue|Where-Object{$_.TaskPath -like '\\Intel\\*' -and $_.TaskName -match 'Telemetry|Usage|Feedback|Experience|Data'}|Enable-ScheduledTask|Out-Null"],
'Disable Radeon telemetry':svq(['AMD Crash Defender Service'],'Automatic'),
'Disable ULPS':[GPUK('AMD|Radeon')+"|ForEach-Object{New-ItemProperty -Path $_.PSPath -Name EnableUlps -Value 0 -PropertyType DWord -Force|Out-Null;New-ItemProperty -Path $_.PSPath -Name EnableUlps_NA -Value '0' -PropertyType String -Force|Out-Null}",GPUK('AMD|Radeon')+"|ForEach-Object{New-ItemProperty -Path $_.PSPath -Name EnableUlps -Value 1 -PropertyType DWord -Force|Out-Null;New-ItemProperty -Path $_.PSPath -Name EnableUlps_NA -Value '1' -PropertyType String -Force|Out-Null}"],
'Disable unnecessary services':svq(['Fax','MapsBroker','RetailDemo','WMPNetworkSvc','PhoneSvc','SEMgrSvc','wisvc'],'Manual'),
'Enable write caching':[WCACHE(true),WCACHE(false)],
'Enlarge virtual memory':[PFSET('[Math]::Min([int]($r*1.5),12288)','[Math]::Min($r*3,24576)'),PFAUTO],
'Optimize virtual memory':[PFSET('[Math]::Min($r,8192)','[Math]::Min($r*2,16384)'),PFAUTO],
'Smaller page file':[PFSET('2048','4096'),PFAUTO],
'Fast startup':d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/Power','HiberbootEnabled',1,0),
'No password on wake from sleep':pw('fea3413e-7e05-4911-9a71-700331f1c294','0e796bdb-100d-47d6-a2d5-f7d2daa51f51',0,1),
'Optimize TCP auto-tuning':ns('int tcp set global autotuninglevel=normal rss=enabled','int tcp set global autotuninglevel=normal'),
'Pause updates':[WUP+"if(!(Test-Path $k)){New-Item $k -Force|Out-Null};$n=Get-Date;$e=$n.AddDays(7);$f='yyyy-MM-ddTHH:mm:ssZ';foreach($x in "+WUA.map(x=>"'"+x+"'").join(',')+"){Set-ItemProperty -Path $k -Name $x -Value $n.ToUniversalTime().ToString($f)};foreach($x in "+WUB.map(x=>"'"+x+"'").join(',')+"){Set-ItemProperty -Path $k -Name $x -Value $e.ToUniversalTime().ToString($f)}",WUP+"foreach($x in "+WUA.concat(WUB).map(x=>"'"+x+"'").join(',')+"){Remove-ItemProperty -Path $k -Name $x -ErrorAction SilentlyContinue}"],
'Schedule defragmentation':["Enable-ScheduledTask -TaskPath '\\Microsoft\\Windows\\Defrag\\' -TaskName ScheduledDefrag|Out-Null","Disable-ScheduledTask -TaskPath '\\Microsoft\\Windows\\Defrag\\' -TaskName ScheduledDefrag|Out-Null"],
'Secure DNS':["Get-NetAdapter|Where-Object{$_.Status -eq 'Up'}|ForEach-Object{Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses ('1.1.1.1','1.0.0.1')};foreach($a in '1.1.1.1','1.0.0.1'){if(-not(Get-DnsClientDohServerAddress -ServerAddress $a -ErrorAction SilentlyContinue)){Add-DnsClientDohServerAddress -ServerAddress $a -DohTemplate 'https://cloudflare-dns.com/dns-query' -AllowFallbackToUdp $true -AutoUpgrade $true|Out-Null}};ipconfig /flushdns|Out-Null","Get-NetAdapter|Where-Object{$_.Status -eq 'Up'}|ForEach-Object{Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses};ipconfig /flushdns|Out-Null"],
'Block trackers':pol('HKLM/SOFTWARE/Policies/Microsoft/Edge','TrackingPrevention',3),
'Real-time protection':['Set-MpPreference -DisableRealtimeMonitoring $false','Set-MpPreference -DisableRealtimeMonitoring $true'],
'Web protection':['Set-MpPreference -EnableNetworkProtection Enabled','Set-MpPreference -EnableNetworkProtection Disabled'],
'Ransomware shield':['Set-MpPreference -EnableControlledFolderAccess Enabled','Set-MpPreference -EnableControlledFolderAccess Disabled'],
'Firewall':['Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled True','Set-NetFirewallProfile -Profile Domain,Public,Private -Enabled False'],
'Skip pagefile clearing at shutdown':d('HKLM/SYSTEM/CurrentControlSet/Control/Session Manager/Memory Management','ClearPageFileAtShutdown',0,1),
'Use GPU for video decoding':J(pol('HKLM/SOFTWARE/Policies/Microsoft/Edge','HardwareAccelerationModeEnabled',1),pol('HKLM/SOFTWARE/Policies/Google/Chrome','HardwareAccelerationModeEnabled',1))
};
for(const k in ADD)if(!TWMAP[k])TWMAP[k]=ADD[k];
}
const TWNAMES=()=>Object.keys(TWMAP).concat(['Potato graphics (NVIDIA)','Fortnite potato graphics','Limit pre-rendered frames','FPS overlay']);
ipcMain.on('tweak:names',e=>{e.returnValue=TWNAMES()});
const PL=(g)=>C('powercfg /setactive '+g);
const ACT={'Flush DNS cache':C('ipconfig /flushdns'),'Reset connection':'netsh winsock reset;netsh int ip reset;ipconfig /release;ipconfig /renew','Optimize storage':'defrag $env:SystemDrive /O','Check disk':'chkdsk $env:SystemDrive','Repair system files':'sfc /scannow','Create restore point':'Enable-ComputerRestore -Drive "$env:SystemDrive\\";Checkpoint-Computer -Description "Nexa Tweaks" -RestorePointType MODIFY_SETTINGS','Empty trash':'Clear-RecycleBin -Force -ErrorAction SilentlyContinue','Quick scan':'Start-MpScan -ScanType QuickScan','Full scan':'Start-MpScan -ScanType FullScan','Clear history':'Remove-Item "$env:APPDATA\\Microsoft\\Windows\\Recent\\*" -Recurse -Force -ErrorAction SilentlyContinue','Update everything':'winget upgrade --all --silent --accept-source-agreements --accept-package-agreements','Power saver':PL('a1841308-3541-4fab-bc81-f71556f20b4a'),'Balanced':PL('381b4222-f694-41f0-9685-ff5bb260df2e'),'High performance':PL('8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')};
const GFXL=['Disable Game Bar','Enable Game Mode','Hardware GPU scheduling','Disable fullscreen optimizations','Visual effects: best performance','Disable transparency effects','Disable window animations','Disable taskbar animations','Disable window shadows'].filter(n=>TWMAP[n]);
ACT['Potato graphics (NVIDIA)']=GFXL.map(n=>TWMAP[n][0]).join(';')+';'+ACT['High performance'];
ACT['Restore default graphics']=GFXL.map(n=>TWMAP[n][1]).join(';')+';'+ACT['Balanced'];

// ===== Fortnite : potato graphics (GameUserSettings.ini) =====
const FNM=()=>require('./camyw-fortnite');
const NVM=()=>require('./camyw-nvidia');
async function fnApply(){try{return await NVM().apply('recommended')}catch(e){return{ok:false,error:'NVIDIA module unavailable'}}}
async function fnRestore(){try{return await NVM().reset()}catch(e){return{ok:false,error:'NVIDIA module unavailable'}}}
const psRun=(c,ms)=>new Promise(res=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',"[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='Stop';"+c+';exit 0'],{windowsHide:true,timeout:ms||120000,maxBuffer:16e6},(e,o,r)=>{if(!e)return res({ok:true});const t=String(r||o||e.message).trim().split(/\r?\n/)[0].replace(/\s+(Au caract|At line:).*$/i,'').slice(0,160);log('tweak: '+t);res({ok:false,error:/denied|privilege|administrator|0x80070005/i.test(t)?'Run Nexa Tweaks as administrator':t})}));
ipcMain.handle('tweak:set',(e,n,on)=>{if(process.platform!=='win32')return{ok:false,error:'Windows only'};if(n==='Fortnite potato graphics')return on?fnApply():fnRestore();if(n==='Potato graphics (NVIDIA)')return on?fnApply():fnRestore();if(n==='Limit pre-rendered frames'){try{return NVM().setPre(!!on)}catch(err){return{ok:false,error:'NVIDIA module unavailable'}}}const t=TWMAP[String(n)];return t?psRun(t[on?0:1]):{ok:false,error:'Not available on this PC yet'}});
// ===== Vérification réelle (lecture seule) : lit le registre / les services de CE PC =====
// Sert au pourcentage de la page Home : rien n'est simulé, rien n'est modifié.
const VERIFY_PS=String.raw`$ErrorActionPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8
$j=Get-Content -Raw -Encoding UTF8 -LiteralPath $env:HXV_FILE|ConvertFrom-Json;$s=@($j);$o=@{}
foreach($x in $s){$res=1;$na=$false
 foreach($r in @($x.regs)){$v=$null;try{$v=(Get-ItemProperty -LiteralPath ('Registry::'+$r.k) -Name $r.n -ErrorAction Stop).($r.n)}catch{}
  if($null -eq $v){$res=0;continue}
  if($r.t -eq 'REG_DWORD'){if(([int64]$v -band 0xFFFFFFFF) -ne [int64]$r.v){$res=0}}elseif("$v" -ne "$($r.v)"){$res=0}}
 foreach($sv in @($x.svcs)){$g=Get-Service -Name $sv -ErrorAction SilentlyContinue;if($null -eq $g){$na=$true}elseif("$($g.StartType)" -ne 'Disabled'){$res=0}}
 if($na -and $res -eq 1){$res=-1}
 $o[[string]$x.n]=$res}
$o|ConvertTo-Json -Compress`;
function vSpec(n){
  const t=TWMAP[String(n)];if(!t||typeof t[0]!=='string')return null;
  const on=t[0],regs=[],svcs=[];let m;
  const re=/reg add "([^"]+)" \/v "([^"]+)" \/t (REG_[A-Z_]+) \/d "([^"]*)" \/f/g;
  while((m=re.exec(on))){
    if(m[3]==='REG_DWORD'){const v=Number(m[4]);if(Number.isFinite(v))regs.push({k:m[1],n:m[2],t:m[3],v})}
    else if(m[3]==='REG_SZ')regs.push({k:m[1],n:m[2],t:m[3],v:m[4]});
  }
  const rs=/Set-Service (?:-Name )?([A-Za-z0-9_]+) -StartupType Disabled/g;
  while((m=rs.exec(on)))svcs.push(m[1]);
  regs.forEach(r=>{r.k=r.k.replace(/^HKLM/,'HKEY_LOCAL_MACHINE').replace(/^HKCU/,'HKEY_CURRENT_USER')});
  return(regs.length||svcs.length)?{n:String(n),regs,svcs}:null;
}
ipcMain.handle('tweak:verify',(e,names)=>{
  if(process.platform!=='win32'||!Array.isArray(names))return{ok:false};
  const specs=[];for(const n of names.slice(0,500)){const s=vSpec(n);if(s)specs.push(s)}
  if(!specs.length)return{ok:true,res:{}};
  const f=path.join(app.getPath('userData'),'nexa-verify.json');
  try{fs.writeFileSync(f,JSON.stringify(specs),'utf8')}catch(err){log('verify write: '+err);return{ok:false}}
  return new Promise(res=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',VERIFY_PS],{windowsHide:true,timeout:30000,maxBuffer:8e6,env:Object.assign({},process.env,{HXV_FILE:f})},(er,out)=>{
    try{res({ok:true,res:JSON.parse(String(out).replace(/^\uFEFF/,''))})}catch(x){log('verify: '+((er&&er.message)||String(out).slice(0,200)));res({ok:false})}
  }));
});
ipcMain.handle('act:run',(e,n)=>{if(process.platform!=='win32')return{ok:false,error:'Windows only'};if(n==='Drivers'){shell.openExternal('ms-settings:windowsupdate');return{ok:true}}if(n==='Fortnite potato graphics'||n==='Potato graphics (NVIDIA)')return fnApply();if(n==='Restore Fortnite settings')return fnRestore();const c=ACT[String(n)];return c?psRun(c,3600000):{ok:false,error:'Not available on this PC yet'}});

const SETTINGS = { startup: 'ms-settings:startupapps', apps: 'ms-settings:appsfeatures', defender: 'windowsdefender:', network: 'ms-settings:network', storage: 'ms-settings:storagesense', power: 'ms-settings:powersleep' };

const psOut=(c,env)=>new Promise(res=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',c],{windowsHide:true,timeout:30000,maxBuffer:8e6,env:Object.assign({},process.env,env||{})},(e,o,r)=>res({ok:!e,out:String(o||''),err:String(r||(e&&e.message)||'')})));
const BOOT_LIST=String.raw`$ErrorActionPreference='SilentlyContinue';$C='\Software\Microsoft\Windows\CurrentVersion\';$R=@()
$ok=@(@(('HKCU:'+$C+'Run'),('HKCU:'+$C+'Explorer\StartupApproved\Run')),@(('HKLM:'+$C+'Run'),('HKLM:'+$C+'Explorer\StartupApproved\Run')),@('HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run',('HKLM:'+$C+'Explorer\StartupApproved\Run32')))
foreach($p in $ok){$v=Get-ItemProperty $p[0];$a=Get-ItemProperty $p[1];foreach($n in @($v.PSObject.Properties|?{$_.Name -notmatch '^PS(Path|ParentPath|ChildName|Drive|Provider)$'})){$b=$a.($n.Name);$R+=[pscustomobject]@{name=$n.Name;key=$n.Name;cmd=[string]$n.Value;ap=$p[1];on=-not($b -and ($b[0] -band 1))}}}
foreach($f in @(@(($env:APPDATA+'\Microsoft\Windows\Start Menu\Programs\Startup'),('HKCU:'+$C+'Explorer\StartupApproved\StartupFolder')),@(($env:ProgramData+'\Microsoft\Windows\Start Menu\Programs\Startup'),('HKLM:'+$C+'Explorer\StartupApproved\StartupFolder')))){$a=Get-ItemProperty $f[1];foreach($i in @(Get-ChildItem $f[0] -File|?{$_.Name -ne 'desktop.ini'})){$b=$a.($i.Name);$R+=[pscustomobject]@{name=$i.BaseName;key=$i.Name;cmd=$i.FullName;ap=$f[1];on=-not($b -and ($b[0] -band 1))}}}
ConvertTo-Json -InputObject @($R) -Compress`;
const BOOT_SET=String.raw`$p=$env:CAMYW_AP;$k=$env:CAMYW_KEY;if(!(Test-Path $p)){New-Item $p -Force|Out-Null};$b=New-Object byte[] 12;if($env:CAMYW_ON -eq '1'){$b[0]=2}else{$b[0]=3;[BitConverter]::GetBytes((Get-Date).ToFileTime()).CopyTo($b,4)};Set-ItemProperty -Path $p -Name $k -Value $b -Type Binary`;
ipcMain.handle('boot:list',async()=>{const r=await psOut(BOOT_LIST);try{const j=JSON.parse(r.out);return Array.isArray(j)?j:[j]}catch(e){log('boot: '+r.err);return[]}});
ipcMain.handle('boot:set',async(e,it,on)=>{if(!it||!/^HK(CU|LM):.*StartupApproved/.test(String(it.ap)))return{ok:false,error:'Invalid'};const r=await psOut("$ErrorActionPreference='Stop';"+BOOT_SET,{CAMYW_AP:String(it.ap),CAMYW_KEY:String(it.key||it.name),CAMYW_ON:on?'1':'0'});return r.ok?{ok:true}:{ok:false,error:/denied|accès|access/i.test(r.err)?'Run the app as administrator':r.err.trim().slice(0,150)}});
/* ===== OS Custom (look Nexa OS + optimisations FPS / delai) : tout est dans camyw-oscustom.js, avec sauvegarde complete et restauration exacte ===== */
const HX_WP64='iVBORw0KGgoAAAANSUhEUgAADwAAAAhwCAAAAAC11ZSuAACj2ElEQVR42uz9a3RUV54geu4SEkItCyQRN5CQ1TIPYzXmYUYXgzEXY2ySIbGdNOlHUl4uZ2bnza7HrdurZ1avWXet+XTXrDXTc2fWnb7d9ejsrIfb4/IjnVw/kybxg6QwGNMaDCYpDMakWuhBVKAHQi0EQswH7Cw/sK2Q9gmFpN/vC0gR53/23rHjKP6x99k7BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIfA/w+OtasF22nr2wAAAABJRU5ErkJggg==';
try{require('./camyw-oscustom')(ipcMain,{app,log,wall:()=>HX_WP64})}catch(e){log('oscustom: '+e)}
try{require('./camyw-laptop')(ipcMain,shell)}catch(e){log('laptop: '+e)}
try{require('./camyw-fortnite')(ipcMain)}catch(e){log('fortnite: '+e)}
try{require('./camyw-nvidia')(ipcMain)}catch(e){log('nvidia: '+e)}
try{require('./camyw-crosshair')(ipcMain,clipboard)}catch(e){log('crosshair: '+e)}
try{require('./camyw-color')(ipcMain,{app,log})}catch(e){log('color: '+e)}
try{require('./camyw-overlay')(ipcMain,app)}catch(e){log('overlay: '+e)}
try{require('./camyw-retrac')(ipcMain,dialog,app)}catch(e){log('retrac: '+e)}
try{require('./camyw-apps')(ipcMain)}catch(e){log('apps: '+e)}
try{require('./camyw-fps')(ipcMain,app)}catch(e){log('fps: '+e)}
try{require('./camyw-rpc')(app)}catch(e){log('rpc: '+e)}
try{require('./camyw-cfg')(ipcMain)}catch(e){log('cfg: '+e)}
try{require('./camyw-best')(ipcMain,dialog,app)}catch(e){log('best: '+e)}
// ---------- Your Keys : l'appli parle au bot (voir ses clés / activer une clé) ----------
// >>> A MODIFIER : adresse publique de l'API du bot (voir les explications), sans "/" à la fin <<<
const KEYS_API = 'https://af4qhti3tv.apps.bot-hosting.cloud';
async function keysCall(method, p, token, body) {
  if (!/^https:\/\/[^\s]+$/.test(KEYS_API) || KEYS_API.includes('CHANGE-MOI')) return { ok: false, error: 'Keys server not set up yet' };
  if (typeof token !== 'string' || token.length < 10 || token.length > 200) return { ok: false, error: 'Not signed in' };
  try {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 15000);
    const r = await net.fetch(KEYS_API + p, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: c.signal });
    clearTimeout(t);
    const j = await r.json().catch(() => ({}));
    const out = Object.assign({ ok: false }, j, { status: r.status });
    if (!out.ok && !out.error) out.error = 'Keys server answered ' + r.status;
    return out;
  } catch (e) { return { ok: false, error: 'Cannot reach the keys server (' + String((e && e.message) || e).slice(0, 80) + ')' }; }
}
ipcMain.handle('keys:get', (e, token) => keysCall('GET', '/api/keys', token));
ipcMain.handle('keys:activate', (e, token, key) => keysCall('POST', '/api/activate', token, { key: String(key || '').slice(0, 40) }));
ipcMain.handle('sys:info', () => sysInfo());
ipcMain.handle('sys:refresh', () => { info = null; return sysInfo(); });
ipcMain.handle('sys:live', () => live());
ipcMain.handle('sys:scan', () => scan());
ipcMain.handle('sys:clean', (e, keys) => clean(keys, BrowserWindow.fromWebContents(e.sender)).catch(err => ({ error: String(err) })));
ipcMain.handle('net:info', async () => ({ nics: nics(), wifi: await wifi() }));
ipcMain.handle('net:test', () => netTest());
ipcMain.handle('app:loginGet',()=>{try{return{on:!!app.getLoginItemSettings().openAtLogin}}catch(e){return{on:false}}});
ipcMain.handle('app:loginSet',(e,on)=>{try{app.setLoginItemSettings({openAtLogin:!!on});return{ok:true}}catch(err){return{ok:false,error:String(err)}}});
ipcMain.handle('open:settings', (e, key) => { if (SETTINGS[key]) shell.openExternal(SETTINGS[key]); });

// Mises à jour : la page lit la version de package.json et compare avec un petit fichier latest.json hébergé en ligne.
// Format de latest.json : {"version":"4.2.3","url":"https://.../Nexa_Tweaks_Setup_4.2.3.exe","notes":"ce qui change"}
const UPDATE_URL = ''; // <-- colle ici le lien direct vers ton latest.json (ex. GitHub raw). Vide = aucune vérification.
ipcMain.handle('app:ver', () => app.getVersion());
ipcMain.handle('upd:check', async () => {
  if (!/^https:\/\//.test(UPDATE_URL)) return { ok: false };
  try {
    const r = await net.fetch(UPDATE_URL + (UPDATE_URL.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return { ok: false };
    const j = await r.json();
    return { ok: true, version: String(j.version || ''), url: String(j.url || ''), notes: String(j.notes || '') };
  } catch (e) { return { ok: false }; }
});
ipcMain.handle('upd:open', (e, url) => { if (typeof url === 'string' && /^https:\/\//.test(url)) shell.openExternal(url); return { ok: true }; });

// Fenêtre
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const showError = (win, msg) => win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="background:#0c0e13;color:#e8eaf0;font:14px Segoe UI,sans-serif;padding:32px"><h2>Unable to load the application</h2><pre style="white-space:pre-wrap;color:#f87171">' + esc(msg) + '</pre></body>'));
function createWindow() {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({ width: 1280, height: 800, minWidth: 900, minHeight: 600, backgroundColor: '#02050f', title: 'Nexa Tweaks', icon: path.join(__dirname, 'build', 'icon.ico'), titleBarStyle: 'hidden', titleBarOverlay: { color: '#080c18', symbolColor: '#a9b8e6', height: 34 }, webPreferences: { contextIsolation: true, preload: preload() } });
  const file = path.join(__dirname, 'index.html');
  win.webContents.on('render-process-gone', (e, d) => log('renderer gone: ' + JSON.stringify(d)));
  win.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'F12') win.webContents.toggleDevTools(); });
  win.webContents.on('did-fail-load', (e, code, desc, url) => { if (!(url && url.startsWith('data:'))) showError(win, 'Error ' + code + ': ' + desc + '\n' + url); });
  if (fs.existsSync(file)) win.loadFile(file); else showError(win, 'File not found:\n' + file + '\n\nPut index.html in the same folder as main.js.');
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
// Mise à jour : lit les "Releases" de github.com/nexatweaks/NexaTweaks, téléchargement au clic
const MAJ = { st: 'idle', version: '', pct: 0 };
let majU = null;
const majErr = e => { log('maj: ' + e); MAJ.st = MAJ.version ? 'available' : 'error'; };
function majCheck() { if (majU && !['downloading', 'ready'].includes(MAJ.st)) { MAJ.st = 'checking'; majU.checkForUpdates().catch(majErr); } }
function autoMaj() {
  if (!app.isPackaged) return;
  try {
    majU = require('electron-updater').autoUpdater;
    // Téléchargement et installation silencieux des nouvelles versions.
    majU.autoDownload = true;
    majU.autoInstallOnAppQuit = true;
    majU.autoRunAppAfterInstall = true;
    majU.on('update-available', i => { MAJ.st = 'downloading'; MAJ.version = i.version; MAJ.pct = 0; });
    majU.on('update-not-available', () => { MAJ.st = 'none'; });
    majU.on('download-progress', p => { MAJ.st = 'downloading'; MAJ.pct = Math.round(p.percent); });
    majU.on('update-downloaded', () => {
      MAJ.st = 'ready';
      log('Mise à jour ' + MAJ.version + ' téléchargée; installation silencieuse.');
      // Ferme puis relance l'application après installation sans afficher l'assistant NSIS.
      majU.quitAndInstall(true, true);
    });
    majU.on('error', majErr);
    majCheck();
  } catch (e) { majErr(e); }
}
ipcMain.handle('maj:state', () => MAJ);
ipcMain.handle('maj:check', () => { majCheck(); return MAJ; });
ipcMain.handle('maj:download', () => { if (majU && MAJ.st === 'available') { MAJ.st = 'downloading'; MAJ.pct = 0; majU.downloadUpdate().catch(majErr); } return MAJ; });
ipcMain.handle('maj:install', () => { if (majU && MAJ.st === 'ready') majU.quitAndInstall(); });
app.whenReady().then(() => { sysInfo(); createWindow(); autoMaj(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// FIN DU FICHIER