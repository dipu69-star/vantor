'use strict';
/*
 * VANTOR for Windows — main process.
 * Chromium engine via Electron; tabs are <webview> guests in the
 * renderer, everything around them (shield blocking, downloads,
 * permissions, suggestions, news, persistence) lives here.
 */
const { app, BrowserWindow, session, ipcMain, shell, dialog, clipboard, net, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_NAME = 'VANTOR';
let win = null;
// dialog.showMessageBox needs a live parent or no parent at all;
// passing a null/destroyed window can throw.
function showBox(opts) {
  return (win && !win.isDestroyed())
    ? dialog.showMessageBox(win, opts)
    : dialog.showMessageBox(opts);
}

/* ---------------- persistent store ---------------- */
const storePath = () => path.join(app.getPath('userData'), 'vantor-state.json');
const DEFAULT_SETTINGS = {
  engine: 'google', theme: 'dark', accent: '#38bdf8', textSize: 100,
  homeShortcuts: true, homeFrequent: true, homeRecent: true,
  homeNews: false, homeBackground: 0,
  suggestions: true, privateSuggestions: false,
  adBlock: true, strictBlock: true, cosmetic: true,
  httpsFirst: true, doNotTrack: false, thirdPartyCookies: false,
  cookies: true, javascript: true, popups: false, forceZoom: false,
  downloadConfirm: false, restoreSession: true, desktopDefault: false,
  bookmarkBar: true, sidebar: false, forceDarkPages: false, homeStats: true,
  permissionDefault: 'ask'
};
let store = {
  settings: { ...DEFAULT_SETTINGS },
  bookmarks: [], folders: [], history: [], quickLinks: null,
  downloads: [], sessionTabs: [], allowlist: [], customBlock: [],
  siteSettings: {}, sitePermissions: {}, blockedTotal: 0
};
function loadStore() {
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    const parsed = JSON.parse(raw);
    store = { ...store, ...parsed, settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) } };
  } catch (e) { /* first run */ }
}
let saveTimer = null;
function saveStore() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(storePath(), JSON.stringify(store)); } catch (e) { /* ignore */ }
  }, 250);
}

/* ---------------- shield adblock ---------------- */
const blocklist = new Set();
function loadBlocklist() {
  try {
    const file = path.join(__dirname, '..', 'assets', 'blocklist.txt');
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const d = line.trim().toLowerCase();
      if (d && !d.startsWith('#')) blocklist.add(d);
    }
  } catch (e) { /* blocking degrades to heuristics only */ }
}
const TRACKER_LABELS = new Set(('ads ad adserver adservice adsystem adtech adnetwork adcdn adimg adimages banner banners ' +
  'tracker tracking track analytics analytic metrics metric telemetry beacon pixel pixels stats stat collect collector ' +
  'tag tags tagmanager fingerprint fingerprinting fp remarketing retargeting rtb dsp ssp bid bidder bidding auction ' +
  'programmatic syndication popunder popup popads click clicks clicktrack impression impressions conversion conversions ' +
  'attribution audience segments segment profile profiling identity idsync sync cookie-sync cookiesync match matching ' +
  'onboarding dmp sponsored promo promotions affiliate affiliates campaign campaigns marketing advertising advert ' +
  'adverts sponsor sponsors monetization monetisation instream outstream preroll midroll vast vpaid headerbidding ' +
  'prebid hb adx admanager doubleclick adsense adwords pagead pageads gampad pubads securepubads imasdk ima hotjar ' +
  'fullstory mouseflow clarity logrocket smartlook inspectlet crazyegg luckyorange sessionreplay replay heatmap ' +
  'heatmaps pushads mining miner cryptominer coinhive').split(' '));
const TRACKER_PATHS = ['/ads/', '/ad/', '/adserver', '/adservice', '/advert', '/banner', '/tracking', '/tracker',
  '/track/', '/pixel', '/beacon', '/collect', '/analytics', '/telemetry', '/metrics', '/tag/', '/gtag', '/gtm.js',
  '/fingerprint', '/remarketing', '/retargeting', '/popunder', '/popup', '/sponsored', '/impression', '/conversion',
  '/attribution', '/idsync', '/cookie-sync', '/cookiesync', '/prebid', '/header-bidding', '/vast', '/vpaid',
  '/preroll', '/instream', '/outstream', 'doubleclick', 'googlesyndication', 'googleadservices', 'adservice',
  'pagead', 'adsense', 'adnxs', 'criteo', 'taboola', 'outbrain', 'mgid', 'revcontent'];

function registrable(host) {
  if (!host) return '';
  const p = host.split('.');
  return p.length <= 2 ? host : p.slice(-2).join('.');
}
function hostMatchesList(host, list) {
  let h = host;
  while (h) {
    if (list.has(h)) return true;
    const i = h.indexOf('.');
    if (i < 0) break;
    h = h.slice(i + 1);
  }
  return false;
}
function siteSetting(host, key) {
  const s = store.siteSettings[registrable(host)] || store.siteSettings[host];
  return s ? s[key] : undefined;
}
function shouldBlock(urlStr, pageUrlStr) {
  const s = store.settings;
  if (!s.adBlock) return false;
  let url, page;
  try { url = new URL(urlStr); } catch (e) { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  try { page = pageUrlStr ? new URL(pageUrlStr) : null; } catch (e) { page = null; }
  const host = url.hostname.toLowerCase();
  const pageHost = page ? page.hostname.toLowerCase() : '';
  // First-party is never blocked; allowlist always wins.
  if (pageHost && registrable(host) === registrable(pageHost)) return false;
  const allow = new Set(store.allowlist.map((d) => d.toLowerCase()));
  if (pageHost && (allow.has(pageHost) || allow.has(registrable(pageHost)))) return false;
  if (pageHost && siteSetting(pageHost, 'block') === false) return false;
  if (hostMatchesList(host, blocklist)) return true;
  const custom = new Set(store.customBlock.map((d) => d.toLowerCase()));
  if (hostMatchesList(host, custom)) return true;
  if (s.strictBlock && pageHost && registrable(host) !== registrable(pageHost)) {
    const labels = host.split('.');
    for (let i = 0; i < labels.length - 2; i++) {
      const label = labels[i];
      if (TRACKER_LABELS.has(label)) return true;
      for (const t of TRACKER_LABELS) {
        if (label.startsWith(t + '-') ||
            (label.startsWith(t) && label.length > t.length && /\d/.test(label[t.length]))) return true;
      }
    }
    const hay = (url.pathname + url.search).toLowerCase();
    for (const p of TRACKER_PATHS) if (hay.includes(p)) return true;
  }
  return false;
}

const blockedByContents = new Map();
function noteBlocked(webContentsId) {
  blockedByContents.set(webContentsId, (blockedByContents.get(webContentsId) || 0) + 1);
  store.blockedTotal += 1;
  if (win && !win.isDestroyed()) {
    win.webContents.send('blocked', { webContentsId, count: blockedByContents.get(webContentsId), total: store.blockedTotal });
  }
  saveStore();
}

function wireSession(ses, isPrivate) {
  ses.webRequest.onBeforeRequest((details, callback) => {
    try {
      const pageUrl = details.referrer || '';
      // HTTPS-first upgrade (per-site toggle can disable it).
      if (store.settings.httpsFirst && details.url.startsWith('http://')) {
        let u = null;
        try { u = new URL(details.url); } catch (e) { /* ignore */ }
        if (u && !/^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) &&
            siteSetting(u.hostname, 'https') !== false) {
          u.protocol = 'https:';
          return callback({ redirectURL: u.toString() });
        }
      }
      if (details.resourceType !== 'mainFrame' && shouldBlock(details.url, pageUrl)) {
        noteBlocked(details.webContentsId);
        return callback({ cancel: true });
      }
    } catch (e) { /* never break navigation */ }
    callback({});
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (store.settings.doNotTrack) { headers['DNT'] = '1'; headers['Sec-GPC'] = '1'; }
    callback({ requestHeaders: headers });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    try {
      if (!store.settings.thirdPartyCookies && details.referrer) {
        const u = new URL(details.url); const p = new URL(details.referrer);
        if (registrable(u.hostname) !== registrable(p.hostname)) {
          for (const k of Object.keys(headers)) {
            if (k.toLowerCase() === 'set-cookie') delete headers[k];
          }
        }
      }
      if (!store.settings.cookies || siteSetting(new URL(details.url).hostname, 'cookies') === false) {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'set-cookie') delete headers[k];
        }
      }
    } catch (e) { /* ignore */ }
    callback({ responseHeaders: headers });
  });

  ses.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    try {
      const url = (details && details.requestingUrl) || webContents.getURL();
      const host = new URL(url).hostname;
      const key = registrable(host) + '|' + permission;
      const remembered = store.sitePermissions[key];
      if (remembered === 'allow') return callback(true);
      if (remembered === 'block') return callback(false);
      if (store.settings.permissionDefault === 'block') return callback(false);
      const names = { media: 'camera / microphone', geolocation: 'location', notifications: 'notifications',
        midi: 'MIDI devices', 'clipboard-read': 'clipboard' };
      const label = names[permission] || permission;
      const { response } = await showBox({
        type: 'question', buttons: ['Allow', 'Block'], defaultId: 1, cancelId: 1,
        title: 'Permission request',
        message: host + ' wants to use your ' + label + '.',
        detail: 'VANTOR will remember your choice for this site. You can change it later in Settings > Site settings.'
      });
      const decision = response === 0 ? 'allow' : 'block';
      store.sitePermissions[key] = decision;
      saveStore();
      callback(decision === 'allow');
    } catch (e) { callback(false); }
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    try {
      const host = new URL(requestingOrigin).hostname;
      return store.sitePermissions[registrable(host) + '|' + permission] === 'allow';
    } catch (e) { return false; }
  });

  ses.on('will-download', (event, item, webContents) => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    let filename = item.getFilename() || 'download';
    const dir = app.getPath('downloads');
    let savePath = path.join(dir, filename);
    // Duplicate handling: never overwrite silently.
    if (fs.existsSync(savePath)) {
      const ext = path.extname(filename);
      const base = filename.slice(0, filename.length - ext.length);
      let n = 1;
      while (fs.existsSync(path.join(dir, base + ' (' + n + ')' + ext))) n++;
      filename = base + ' (' + n + ')' + ext;
      savePath = path.join(dir, filename);
    }
    item.setSavePath(savePath);
    downloadItems.set(id, item);
    const send = (state) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('download', {
          id, filename, path: savePath, url: item.getURL(),
          received: item.getReceivedBytes(), total: item.getTotalBytes(),
          state, isPrivate: !!isPrivate, time: Date.now()
        });
      }
    };
    send('progressing');
    item.on('updated', (e, state) => send(state));
    item.on('done', (e, state) => { send(state); downloadItems.delete(id); });
  });
}
const downloadItems = new Map();

/* ---------------- suggestions + news ---------------- */
const ENGINES = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
  bing: 'https://www.bing.com/osjson.aspx?query=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?q=%s&type=list',
  brave: 'https://search.brave.com/api/suggest?q=%s'
};
async function fetchSuggestions(engine, query) {
  const tpl = ENGINES[engine] || ENGINES.google;
  try {
    const res = await net.fetch(tpl.replace('%s', encodeURIComponent(query)), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) VANTOR/1.0', Accept: 'application/json' }
    });
    if (!res.ok) return [];
    const root = JSON.parse(await res.text());
    const items = Array.isArray(root) && Array.isArray(root[1]) ? root[1] : [];
    const out = [];
    for (const item of items) {
      const s = typeof item === 'string' ? item : (item && item.q);
      if (s && !out.includes(s)) out.push(s);
      if (out.length >= 8) break;
    }
    return out;
  } catch (e) { return []; }
}
let newsCache = { at: 0, items: [] };
async function fetchNews() {
  if (Date.now() - newsCache.at < 15 * 60 * 1000 && newsCache.items.length) return newsCache.items;
  try {
    const res = await net.fetch('https://feeds.bbci.co.uk/news/rss.xml', {
      headers: { 'User-Agent': 'VANTOR/1.0' }
    });
    if (!res.ok) return newsCache.items;
    const xml = await res.text();
    const items = [];
    const re = /<item>([\s\S]*?)<\/item>/g;
    let m;
    const pick = (block, tag) => {
      const mm = block.match(new RegExp('<' + tag + '>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</' + tag + '>'));
      return mm ? mm[1].trim() : '';
    };
    while ((m = re.exec(xml)) && items.length < 10) {
      const title = pick(m[1], 'title');
      const link = pick(m[1], 'link');
      if (title && link) items.push({ title, link });
    }
    if (items.length) newsCache = { at: Date.now(), items };
    return newsCache.items;
  } catch (e) { return newsCache.items; }
}

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 860, minHeight: 560,
    title: APP_NAME, backgroundColor: '#0a0e16',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webviewTag: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

function versionNewer(a, b) { // is a newer than b? "1.2.3" style
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
async function checkForUpdates(manual) {
  try {
    const res = await net.fetch('https://raw.githubusercontent.com/dipu69-star/vantor/main/update.json');
    if (!res.ok) throw new Error('http ' + res.status);
    const m = await res.json();
    if (m.pcVersion && versionNewer(m.pcVersion, app.getVersion())) {
      const { response } = await showBox({
        type: 'info', title: 'VANTOR update available',
        message: 'VANTOR ' + m.pcVersion + ' is available (you have ' + app.getVersion() + ').',
        detail: (m.pcNotes || m.notes || '') + '\n\nDownload the new installer and run it to update.',
        buttons: ['Download update', 'Later'], defaultId: 0, cancelId: 1
      });
      if (response === 0 && m.pcUrl) shell.openExternal(m.pcUrl).catch(() => {});
      return true;
    }
    if (manual) await showBox({ type: 'info', title: 'VANTOR', message: 'VANTOR is up to date (' + app.getVersion() + ').', buttons: ['OK'] });
    return false;
  } catch (e) {
    if (manual) await showBox({ type: 'warning', title: 'VANTOR', message: 'Could not check for updates. Check your connection and try again.', buttons: ['OK'] });
    return false;
  }
}
ipcMain.on('check-updates', () => { checkForUpdates(true); });

app.whenReady().then(() => {
  loadStore();
  loadBlocklist();
  wireSession(session.defaultSession, false);
  wireSession(session.fromPartition('vantor-private'), true);
  createWindow();
  setTimeout(() => { checkForUpdates(false); }, 4000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { saveStore(); app.quit(); });

// HTML5 fullscreen for guest webviews + external protocol links.
app.on('web-contents-created', (event, contents) => {
  if (contents.getType() === 'webview') {
    contents.on('enter-html-full-screen', () => { if (win) win.setFullScreen(true); });
    contents.on('leave-html-full-screen', () => { if (win) win.setFullScreen(false); });
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (/^(https?|about):/.test(url)) {
        if (!store.settings.popups && disposition === 'new-window') return { action: 'deny' };
        if (win && !win.isDestroyed()) win.webContents.send('open-tab', { url });
      } else {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });
  }
});

/* ---------------- IPC ---------------- */
ipcMain.handle('get-state', () => store);
ipcMain.on('save-state', (e, partial) => {
  if (partial && typeof partial === 'object') {
    store = { ...store, ...partial, settings: { ...DEFAULT_SETTINGS, ...(partial.settings || store.settings) } };
    saveStore();
  }
});
ipcMain.handle('suggestions', (e, engine, query) => fetchSuggestions(engine, query));
ipcMain.handle('news', () => fetchNews());
ipcMain.handle('clipboard-text', () => clipboard.readText());
ipcMain.handle('blocklist-size', () => blocklist.size);
ipcMain.on('download-cancel', (e, id) => { const item = downloadItems.get(id); if (item) item.cancel(); });
ipcMain.on('open-path', (e, p) => { if (p) shell.openPath(p); });
ipcMain.on('show-in-folder', (e, p) => { if (p) shell.showItemInFolder(p); });
ipcMain.on('open-external', (e, url) => { if (url) shell.openExternal(url).catch(() => {}); });
ipcMain.handle('clear-data', async (e, what) => {
  const ses = session.defaultSession;
  try {
    if (what.cookies) await ses.clearStorageData({ storages: ['cookies'] });
    if (what.cache) await ses.clearCache();
    if (what.siteData) await ses.clearStorageData();
  } catch (err) { /* report via return */ return false; }
  return true;
});
ipcMain.handle('app-version', () => app.getVersion());
ipcMain.on('clear-private', async () => {
  try {
    const ses = session.fromPartition('vantor-private');
    await ses.clearStorageData();
    await ses.clearCache();
  } catch (e) { /* private data is in-memory anyway */ }
});

/* ---------------- QR, screenshot, password vault ---------------- */
ipcMain.handle('qr-dataurl', async (e, text) => {
  try {
    const QRCode = require('qrcode');
    return await QRCode.toDataURL(String(text), { width: 320, margin: 2 });
  } catch (err) { return null; }
});
ipcMain.handle('save-screenshot', async (e, dataUrl) => {
  try {
    const base64 = String(dataUrl).split(',')[1];
    const name = 'VANTOR-screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
    const file = path.join(app.getPath('pictures'), name);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    return file;
  } catch (err) { return null; }
});
const vaultPath = () => path.join(app.getPath('userData'), 'vantor-vault.json');
function loadVault() {
  try { return JSON.parse(fs.readFileSync(vaultPath(), 'utf8')); } catch (e) { return []; }
}
function saveVault(list) {
  try { fs.writeFileSync(vaultPath(), JSON.stringify(list)); } catch (e) { /* ignore */ }
}
ipcMain.handle('vault-available', () => safeStorage.isEncryptionAvailable());
ipcMain.handle('vault-list', () => loadVault().map((v) => ({ site: v.site, username: v.username })));
ipcMain.handle('vault-add', (e, entry) => {
  if (!safeStorage.isEncryptionAvailable()) return false;
  const list = loadVault();
  list.push({
    site: String(entry.site || ''), username: String(entry.username || ''),
    secret: safeStorage.encryptString(String(entry.password || '')).toString('base64')
  });
  saveVault(list);
  return true;
});
ipcMain.handle('vault-reveal', (e, index) => {
  const list = loadVault();
  if (!list[index]) return null;
  try { return safeStorage.decryptString(Buffer.from(list[index].secret, 'base64')); }
  catch (err) { return null; }
});
ipcMain.handle('vault-delete', (e, index) => {
  const list = loadVault();
  list.splice(index, 1);
  saveVault(list);
  return true;
});
