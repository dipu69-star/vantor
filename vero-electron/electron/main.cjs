'use strict';
/* Vero desktop browser — Electron main process.
   Shell UI is the existing React app; pages render in <webview> guests.
   Shields = real network blocking via @ghostery/adblocker-electron
   (EasyList + EasyPrivacy, cached on disk, bundled-sample fallback). */
const {app, BrowserWindow, ipcMain, session, shell, dialog, Menu, net} = require('electron');
const path = require('path');
const fs = require('fs');
const {ElectronBlocker, fromElectronDetails} = require('@ghostery/adblocker-electron');
let autoUpdater = null;
try { ({autoUpdater} = require('electron-updater')); } catch (e) { console.warn('[updater] unavailable', e.message); }

const isDev = !!process.env.VERO_DEV_URL;
if (process.env.VERO_USER_DATA) app.setPath('userData', process.env.VERO_USER_DATA);
app.setName('Vero');
if (process.env.VERO_NO_SANDBOX) app.commandLine.appendSwitch('no-sandbox');

const stateFile = () => path.join(app.getPath('userData'), 'vero-state.json');
const cacheFile = name => path.join(app.getPath('userData'), name);

/* ---------------- config synced from renderer ---------------- */
let config = {
  shieldsDefault: {up:true, trackers:'standard', httpsUpgrade:true, blockScripts:false,
    cookies:'cross-site', fingerprinting:'standard', blockSocial:false},
  shields: {}, social: {facebook:true, twitter:true, linkedin:true, google:true},
  permissions: {}, downloadDir: '', askDownload: false, dnt: true, gpc: true,
};
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./,''); } catch { return ''; } };
const shieldsFor = host => ({...config.shieldsDefault, ...(config.shields[host] || {})});

/* ---------------- Shields engines ---------------- */
const LISTS = {
  standard: [
    'https://easylist.to/easylist/easylist.txt',
    'https://easylist.to/easylist/easyprivacy.txt',
  ],
  aggressive: [
    'https://easylist.to/easylist/easylist.txt',
    'https://easylist.to/easylist/easyprivacy.txt',
    'https://secure.fanboy.co.nz/fanboy-annoyance.txt',
    'https://easylist.to/easylist/fanboy-social.txt',
  ],
};
const engines = {standard: null, aggressive: null};
let shieldsStatus = 'loading';

async function loadEngine(mode) {
  const cache = cacheFile(`adblock-${mode}.bin`);
  const WEEK = 7 * 24 * 3600 * 1000;
  // Fresh cache first (fast, offline-friendly).
  try {
    const st = fs.statSync(cache);
    if (Date.now() - st.mtimeMs < WEEK) {
      engines[mode] = ElectronBlocker.deserialize(fs.readFileSync(cache));
      return 'cache';
    }
  } catch {}
  if (!process.env.VERO_OFFLINE) {
    try {
      const engine = await ElectronBlocker.fromLists((u,o)=>net.fetch(u,o), LISTS[mode], {}, {
        path: cache,
        read: async p => fs.promises.readFile(p),
        write: async (p, buf) => fs.promises.writeFile(p, buf),
      });
      engines[mode] = engine;
      return 'lists';
    } catch (e) { console.warn('[shields] list fetch failed:', e.message); }
  }
  // Stale cache beats sample; sample beats nothing.
  try { engines[mode] = ElectronBlocker.deserialize(fs.readFileSync(cache)); return 'stale-cache'; } catch {}
  const sample = fs.readFileSync(path.join(__dirname, 'sample-filters.txt'), 'utf8');
  engines[mode] = ElectronBlocker.parse(sample);
  return 'sample';
}
async function initShields() {
  const results = await Promise.all([loadEngine('standard'), loadEngine('aggressive')]);
  shieldsStatus = results.join('/');
  console.log('[shields] engines ready:', shieldsStatus);
  broadcast('vero:shields-status', shieldsStatus);
}

const FINGERPRINT_HOSTS = ['fingerprintjs.com','fpjs.io','fingerprint.com','clientjs.org','perimeterx.net','datadome.co'];
const SOCIAL_HOSTS = {
  facebook: ['connect.facebook.net','facebook.com/plugins','facebook.net'],
  twitter: ['platform.twitter.com','syndication.twitter.com'],
  linkedin: ['platform.linkedin.com','snap.licdn.com'],
  google: ['apis.google.com/js/platform','plus.google.com'],
};

const windows = new Set();
function broadcast(channel, payload) {
  for (const w of windows) if (!w.isDestroyed()) w.webContents.send(channel, payload);
}
let blockedQueue = [], blockedTimer = null;
function reportBlocked(item) {
  blockedQueue.push(item);
  if (!blockedTimer) blockedTimer = setTimeout(() => {
    broadcast('vero:blocked', blockedQueue); blockedQueue = []; blockedTimer = null;
  }, 400);
}

function setupSession(sess, isPrivate) {
  sess.webRequest.onBeforeRequest((details, callback) => {
    const {url, resourceType} = details;
    let u; try { u = new URL(url); } catch { return callback({}); }
    if (!/^https?:$/.test(u.protocol)) return callback({});
    const pageHost = hostOf(details.referrer || details.frame?.url || '') || u.hostname.replace(/^www\./,'');
    const sh = shieldsFor(pageHost);
    // HTTPS upgrade (never for localhost / IPs in dev).
    if (sh.up && sh.httpsUpgrade && u.protocol === 'http:' &&
        !/^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)) {
      u.protocol = 'https:';
      return callback({redirectURL: u.toString()});
    }
    if (!sh.up || sh.trackers === 'allow') return callback({});
    const reqHost = u.hostname.replace(/^www\./,'');
    const block = (type) => {
      reportBlocked({host: pageHost, domain: reqHost, type, url, at: Date.now()});
      callback({cancel: true});
    };
    if (sh.blockScripts && resourceType === 'script' && reqHost !== pageHost) return block('script');
    if (sh.fingerprinting === 'strict' && FINGERPRINT_HOSTS.some(h => reqHost.endsWith(h)))
      return block('fingerprinting');
    if (sh.blockSocial) {
      for (const [net, hosts] of Object.entries(SOCIAL_HOSTS))
        if (config.social[net] && hosts.some(h => url.includes(h))) return block('tracker');
    }
    const engine = engines[sh.trackers === 'aggressive' ? 'aggressive' : 'standard'] || engines.standard;
    if (engine) {
      try {
        const {match, redirect} = engine.match(fromElectronDetails(details));
        if (redirect) {
          reportBlocked({host: pageHost, domain: reqHost, type: resourceType === 'script' ? 'script' : 'tracker', url, at: Date.now()});
          return callback({redirectURL: redirect.dataUrl || redirect.url || 'data:,'});
        }
        if (match) return block(resourceType === 'script' ? 'script' : 'tracker');
      } catch (e) { /* never break browsing on filter errors */ }
    }
    callback({});
  });

  const cookieDecision = (details) => {
    const pageHost = hostOf(details.referrer || '') ;
    const sh = shieldsFor(pageHost || hostOf(details.url));
    if (!sh.up || sh.cookies === 'allow') return false;
    if (sh.cookies === 'all') return true;
    // cross-site: request host differs from page host (registrable-domain approx)
    const reqHost = hostOf(details.url);
    const root = h => h.split('.').slice(-2).join('.');
    return pageHost && root(reqHost) !== root(pageHost);
  };
  sess.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = {...details.requestHeaders};
    if (config.dnt) headers['DNT'] = '1';
    if (config.gpc) headers['Sec-GPC'] = '1';
    if (cookieDecision(details) && (headers.Cookie || headers.cookie)) {
      delete headers.Cookie; delete headers.cookie;
      reportBlocked({host: hostOf(details.referrer || details.url), domain: hostOf(details.url),
        type: 'cookies', url: details.url, at: Date.now()});
    }
    callback({requestHeaders: headers});
  });
  sess.webRequest.onHeadersReceived((details, callback) => {
    const headers = {...details.responseHeaders};
    if (cookieDecision(details)) {
      for (const k of Object.keys(headers)) if (k.toLowerCase() === 'set-cookie') delete headers[k];
    }
    callback({responseHeaders: headers});
  });

  sess.setPermissionRequestHandler((wc, permission, cb) => {
    const map = {media: 'camera', geolocation: 'location', notifications: 'notifications'};
    const key = map[permission] || permission;
    const v = config.permissions[key] || 'ask';
    cb(v === 'allow');
  });
  sess.setPermissionCheckHandler((wc, permission) => {
    const map = {media: 'camera', geolocation: 'location', notifications: 'notifications'};
    return config.permissions[map[permission] || permission] === 'allow';
  });

  sess.on('will-download', (event, item, webContents) => {
    const id = 'dl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const filename = item.getFilename();
    let savePath = path.join(
      config.downloadDir && fs.existsSync(config.downloadDir) ? config.downloadDir : app.getPath('downloads'),
      filename);
    if (config.askDownload) {
      const win = BrowserWindow.fromWebContents(webContents) || [...windows][0];
      const chosen = dialog.showSaveDialogSync(win, {defaultPath: savePath});
      if (!chosen) { item.cancel(); return; }
      savePath = chosen;
    }
    // de-duplicate filename
    let candidate = savePath, n = 1;
    while (fs.existsSync(candidate)) {
      const ext = path.extname(savePath);
      candidate = savePath.slice(0, savePath.length - ext.length) + ` (${n++})` + ext;
    }
    item.setSavePath(candidate);
    downloads.set(id, item);
    const send = status => broadcast('vero:download', {
      id, name: path.basename(candidate), size: item.getTotalBytes(),
      got: item.getReceivedBytes(), status, path: candidate, at: Date.now(),
      private: isPrivate,
    });
    send('downloading');
    item.on('updated', (e, state) => send(state === 'interrupted' ? 'paused' : (item.isPaused() ? 'paused' : 'downloading')));
    item.once('done', (e, state) => {
      send(state === 'completed' ? 'complete' : state === 'cancelled' ? 'cancelled' : 'interrupted');
      downloads.delete(id);
    });
  });
}
const downloads = new Map();

/* ---------------- windows ---------------- */
function createWindow(privateMode = false, urls = []) {
  const win = new BrowserWindow({
    width: 1320, height: 860, minWidth: 760, minHeight: 520,
    frame: false, autoHideMenuBar: true,
    backgroundColor: privateMode ? '#2a1a3e' : '#eef0f4',
    title: privateMode ? 'Vero — Private' : 'Vero',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      webviewTag: true,
      partition: privateMode ? 'vero-shell-private' : undefined,
    },
  });
  windows.add(win);
  win.on('closed', () => windows.delete(win));
  const sendMax = () => win.webContents.send('vero:window-state', {maximized: win.isMaximized()});
  win.on('maximize', sendMax); win.on('unmaximize', sendMax);

  if (isDev) win.loadURL(process.env.VERO_DEV_URL + (privateMode ? '?private=1' : ''));
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'),
    privateMode ? {query: {private: '1'}} : undefined);
  const openUrls = (Array.isArray(urls) ? urls : [urls]).filter(u => /^https?:\/\//.test(u || ''));
  if (openUrls.length) win.webContents.once('did-finish-load', () =>
    setTimeout(() => openUrls.forEach(url => win.webContents.send('vero:open-tab', {url})), 600));
  return win;
}

/* Guest (webview) hardening + popups/context menu */
app.on('web-contents-created', (event, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setWindowOpenHandler(({url}) => {
    broadcast('vero:open-tab', {url});
    return {action: 'deny'};
  });
  contents.on('context-menu', (e, params) => {
    const items = [];
    if (params.linkURL) {
      items.push({label: 'Open link in new tab', click: () => broadcast('vero:open-tab', {url: params.linkURL})});
      items.push({label: 'Copy link address', click: () => require('electron').clipboard.writeText(params.linkURL)});
    }
    if (params.selectionText) items.push({label: 'Copy', role: 'copy'});
    if (params.isEditable) items.push({label: 'Paste', role: 'paste'});
    items.push({type: 'separator'},
      {label: 'Back', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack()},
      {label: 'Forward', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward()},
      {label: 'Reload', click: () => contents.reload()},
      {type: 'separator'},
      {label: 'Inspect', click: () => contents.openDevTools()});
    Menu.buildFromTemplate(items).popup();
  });
});

/* ---------------- IPC ---------------- */
ipcMain.handle('vero:load-state', () => {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return null; }
});
let saveTimer = null;
ipcMain.handle('vero:save-state', (e, state) => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(stateFile()), {recursive: true});
      const tmp = stateFile() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, stateFile());
    } catch (err) { console.warn('[state] save failed', err.message); }
  }, 250);
  return true;
});
ipcMain.on('vero:config', (e, cfg) => { config = {...config, ...cfg}; });
ipcMain.handle('vero:shields-status', () => shieldsStatus);
ipcMain.on('vero:window', (e, action) => {
  const win = BrowserWindow.fromWebContents(e.sender); if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (action === 'close') win.close();
  else if (action === 'fullscreen') win.setFullScreen(!win.isFullScreen());
});
ipcMain.on('vero:new-window', (e, arg) => {
  if (arg && typeof arg === 'object') createWindow(!!arg.privateMode, arg.urls || []);
  else createWindow(!!arg);
});
ipcMain.on('vero:download-action', (e, {id, action, path: p}) => {
  const item = downloads.get(id);
  if (action === 'pause') item?.pause();
  else if (action === 'resume') item?.resume();
  else if (action === 'cancel') item?.cancel();
  else if (action === 'open' && p) shell.openPath(p);
  else if (action === 'show' && p) shell.showItemInFolder(p);
});
ipcMain.handle('vero:pick-download-dir', async e => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, {properties: ['openDirectory']});
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.on('vero:open-external', (e, url) => {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
});


/* ---------------- in-app auto-update (electron-updater) ----------------
   Feed = generic provider on the fixed vero-v1.0.0 GitHub release, which CI
   republishes with Vero-Setup.exe + latest.yml + blockmap on every build.
   (GitHub "latest release" provider would break: vantor's newest release is
   often an Android one without latest.yml.) */
const UPDATE_FEED = 'https://github.com/dipu69-star/vantor/releases/download/vero-v1.0.0';
let updateState = {state: 'idle', version: null, percent: 0, message: ''};
function sendUpdate(patch) {
  updateState = {...updateState, ...patch};
  broadcast('vero:update-status', updateState);
  return updateState;
}
let updateChecking = false;
async function checkForUpdates(manual = false) {
  if (!autoUpdater) return sendUpdate({state: 'error', message: 'Updater unavailable in this build.'});
  if (!app.isPackaged)
    return sendUpdate({state: 'dev', message: 'Updates work in the installed app (dev build).'});
  if (updateChecking) return updateState;
  updateChecking = true;
  sendUpdate({state: 'checking', percent: 0, message: 'Checking for updates…'});
  try {
    const r = await autoUpdater.checkForUpdates();
    if (!r || !r.updateInfo || r.updateInfo.version === app.getVersion())
      sendUpdate({state: 'uptodate', version: app.getVersion(), message: 'Vero is up to date.'});
  } catch (e) {
    console.warn('[updater] check failed:', e.message);
    sendUpdate({state: 'error', message: 'Update check failed: ' + e.message});
  } finally { updateChecking = false; }
  return updateState;
}
function initUpdater() {
  if (!autoUpdater) return;
  try {
    autoUpdater.setFeedURL({provider: 'generic', url: UPDATE_FEED});
    autoUpdater.autoDownload = true;          // download inside the app
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on('update-available', info =>
      sendUpdate({state: 'downloading', version: info.version, percent: 0,
        message: `Downloading Vero ${info.version}…`}));
    autoUpdater.on('update-not-available', () =>
      sendUpdate({state: 'uptodate', version: app.getVersion(), message: 'Vero is up to date.'}));
    autoUpdater.on('download-progress', p =>
      sendUpdate({state: 'downloading', percent: Math.round(p.percent || 0),
        message: `Downloading update… ${Math.round(p.percent || 0)}%`}));
    autoUpdater.on('update-downloaded', info =>
      sendUpdate({state: 'ready', version: info.version, percent: 100,
        message: `Vero ${info.version} is ready — restart to install.`}));
    autoUpdater.on('error', e => {
      console.warn('[updater]', e.message);
      if (updateState.state !== 'ready')
        sendUpdate({state: 'error', message: 'Update error: ' + e.message});
    });
  } catch (e) { console.warn('[updater] init failed', e.message); return; }
  if (app.isPackaged && !process.env.VERO_SMOKE) {
    setTimeout(() => checkForUpdates(false), 8000);                    // on start
    setInterval(() => checkForUpdates(false), 6 * 3600 * 1000);       // every 6h
  }
}
ipcMain.handle('vero:update-check', () => checkForUpdates(true));
ipcMain.on('vero:update-install', () => {
  if (autoUpdater && updateState.state === 'ready') autoUpdater.quitAndInstall(false, true);
});

/* ---------------- lifecycle ---------------- */
app.whenReady().then(async () => {
  setupSession(session.defaultSession, false);
  setupSession(session.fromPartition('vero-private'), true);       // in-memory: no persist:
  setupSession(session.fromPartition('vero-shell-private'), true);
  const win = createWindow(false);
  initShields();
  initUpdater();
  app.on('activate', () => { if (!windows.size) createWindow(false); });
  if (process.env.VERO_SMOKE) runSmoke(win);
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

/* Headless smoke test: VERO_SMOKE=1 electron . (under xvfb) */
async function runSmoke(win) {
  const fail = msg => { console.log('SMOKE_FAIL', msg); app.exit(1); };
  const timeout = setTimeout(() => fail('timeout'), 60000);
  try {
    await new Promise(r => win.webContents.once('did-finish-load', r));
    await new Promise(r => setTimeout(r, 1500));
    const bridge = await win.webContents.executeJavaScript(
      `({vero: !!window.vero, electron: !!(window.vero&&window.vero.isElectron)})`);
    console.log('SMOKE bridge', JSON.stringify(bridge));
    if (!bridge.electron) return fail('preload bridge missing');
    // persistence round-trip through IPC
    await win.webContents.executeJavaScript(
      `window.vero.saveState({smoke:123,settings:{}})`);
    await new Promise(r => setTimeout(r, 700));
    let disk = null;
    try { disk = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch {}
    const rt = disk && (disk.smoke === 123 || Array.isArray(disk.tabs));
    console.log('SMOKE persistence', rt ? 'ok' : 'missing', stateFile());
    if (!rt) return fail('persistence round-trip');
    // navigate active tab to example.com via the omnibox store path:
    // simulate by dispatching the same navigate the UI uses (window.__veroStore exposed in dev/smoke)
    const nav = await win.webContents.executeJavaScript(`(async () => {
      const st = window.__veroStore; if (!st) return 'no-store';
      const s = st.getState(); const t = s.active();
      s.navigate(t.id, 'https://example.com');
      return 'navigated';
    })()`);
    console.log('SMOKE navigate', nav);
    if (nav !== 'navigated') return fail('navigate');
    // wait for a webview to load example.com
    const deadline = Date.now() + 30000;
    let ok = null;
    while (Date.now() < deadline) {
      ok = await win.webContents.executeJavaScript(`(() => {
        const wv = document.querySelector('webview');
        if (!wv) return null;
        let url=''; try { url = wv.getURL(); } catch(e) {}
        return {url, title: document.title};
      })()`);
      if (ok && ok.url && ok.url.includes('example.com')) break;
      await new Promise(r => setTimeout(r, 500));
    }
    console.log('SMOKE webview', JSON.stringify(ok));
    if (!ok || !ok.url.includes('example.com')) return fail('webview did not load example.com');
    // shields engine check: wait for list fetch/fallback to finish first
    const sDeadline = Date.now() + 45000;
    while (shieldsStatus === 'loading' && Date.now() < sDeadline)
      await new Promise(r => setTimeout(r, 500));
    const engine = engines.standard;
    let blocked = false;
    if (engine) {
      const {Request} = require('@ghostery/adblocker');
      const req = Request.fromRawDetails({
        url: 'https://googleads.g.doubleclick.net/pagead/id',
        sourceUrl: 'https://example.com/', type: 'script',
      });
      blocked = !!engine.match(req).match;
    }
    const upd = await win.webContents.executeJavaScript(
      `window.vero.checkForUpdates ? window.vero.checkForUpdates() : null`);
    console.log('SMOKE updater', JSON.stringify(upd));
    if (!upd || !['dev','idle','checking','uptodate','error'].includes(upd.state))
      return fail('updater IPC');
    console.log('SMOKE shields', shieldsStatus, 'blocks-doubleclick=', blocked);
    if (!blocked) return fail('adblock engine did not match doubleclick');
    clearTimeout(timeout);
    try { const img = await win.webContents.capturePage();
      fs.writeFileSync('/tmp/vero-smoke.png', img.toPNG()); } catch {}
    console.log('SMOKE_OK');
    app.exit(0);
  } catch (e) { fail(e.message); }
}
