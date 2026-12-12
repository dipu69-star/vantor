'use strict';
/*
 * Vero for Windows — main process.
 * Chromium engine via Electron; tabs are <webview> guests in the
 * renderer, everything around them (shield blocking, downloads,
 * permissions, suggestions, news, persistence) lives here.
 */
const { app, BrowserWindow, session, ipcMain, shell, dialog, clipboard, net, safeStorage, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const { pickBest } = require('./quality');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const syncCrypto = require('./sync');
const searchData = require('./search');
const bookmarkData = require('./bookmarks');
const vpnData = require('./vpn');
const { spawn } = require('child_process');

const APP_NAME = 'Vero';
// Renamed from VANTOR in 1.3.1: productName changed, so pin userData to the
// pre-rename folder — bookmarks/history/settings/vault must carry over and
// install-over updates must keep working. appId is unchanged too.
try { app.setPath('userData', path.join(app.getPath('appData'), 'VANTOR')); } catch (e) { /* keep default */ }
try { app.setAppUserModelId('io.github.dipu69_star.vantor'); } catch (e) { /* non-Windows */ }
let win = null; // main (normal) window
/* Window registry: every BrowserWindow (normal + private) is tracked so
 * IPC, downloads, blocked counts and dialogs go to the owning window,
 * and private windows can be told apart from normal ones. */
const windows = new Map(); // chrome webContents.id -> {win, isPrivate, partition}
const guestOwner = new Map(); // guest webContents.id -> chrome webContents.id
let privateSeq = 0;
function recordForSender(sender) { return sender ? windows.get(sender.id) : undefined; }
function isPrivateSender(sender) { const r = recordForSender(sender); return !!(r && r.isPrivate); }
function windowForGuest(guestId) {
  const hostId = guestOwner.get(guestId);
  const r = hostId && windows.get(hostId);
  return (r && !r.win.isDestroyed()) ? r.win : null;
}
function recordForGuest(guestId) {
  const hostId = guestOwner.get(guestId);
  return hostId ? windows.get(hostId) : undefined;
}

/* ---------------- crash guards + logging ----------------
 * A browser must survive a bad page, a GPU hiccup or a stray exception
 * in a handler. Log to userData/vantor-crash.log (capped) and keep
 * running instead of dying with an error dialog. */
function crashLog(kind, err) {
  try {
    const file = path.join(app.getPath('userData'), 'vantor-crash.log');
    let size = 0;
    try { size = fs.statSync(file).size; } catch (e) { /* new file */ }
    const line = new Date().toISOString() + ' [' + kind + '] ' +
      String((err && err.stack) || err).slice(0, 2000) + '\n';
    if (size > 512 * 1024) fs.writeFileSync(file, line);
    else fs.appendFileSync(file, line);
  } catch (e) { /* logging must never crash the app */ }
}
process.on('uncaughtException', (err) => crashLog('uncaughtException', err));
process.on('unhandledRejection', (err) => crashLog('unhandledRejection', err));

// GPU fallback: if the GPU process died last run, start without hardware
// acceleration (common crash cause on low-end Windows laptops/drivers).
const gpuFlagPath = () => path.join(app.getPath('userData'), 'vantor-no-gpu.flag');
// Known Electron-on-Windows freeze/crash source.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.on('child-process-gone', (event, details) => {
  crashLog('child-process-gone', details.type + ' ' + details.reason +
    ' exitCode=' + details.exitCode);
  if (details.type === 'GPU' && details.reason !== 'clean-exit') {
    try { fs.writeFileSync(gpuFlagPath(), new Date().toISOString()); } catch (e) { /* ignore */ }
  }
});
// dialog.showMessageBox needs a live parent or no parent at all;
// passing a null/destroyed window can throw.
function showBox(opts, parent) {
  const p = (parent && !parent.isDestroyed()) ? parent
    : (win && !win.isDestroyed()) ? win : null;
  return p ? dialog.showMessageBox(p, opts) : dialog.showMessageBox(opts);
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
  videoDownloadButton: true,
  newTabPage: 'search', searchExperience: 'vantor',
  hardwareAcceleration: true,
  permissionDefault: 'ask'
};
let store = {
  settings: { ...DEFAULT_SETTINGS },
  bookmarks: [], folders: [], readingList: [], history: [], quickLinks: null,
  downloads: [], sessionTabs: [], allowlist: [], customBlock: [],
  siteSettings: {}, sitePermissions: {}, blockedTotal: 0,
  searchHistory: [], extensions: [],
  proxy: { mode: 'off', host: '', port: 0 },
  searchApi: { provider: 'tavily', keys: { tavily: '', serper: '', brave: '' } },
  searchUiV13: false,
  sync: { enabled: false, codeEnc: '', includeHistory: true, auto: false,
    deviceId: '', lastSyncAt: 0, lastStatus: 'Not set up', lastDirection: '' }
};
function loadStore() {
  try {
    const raw = fs.readFileSync(storePath(), 'utf8');
    const parsed = JSON.parse(raw);
    store = { ...store, ...parsed, settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) } };
  } catch (e) { /* first run */ }
  // Cap runaway collections so state stays small and saves stay fast.
  if (Array.isArray(store.history) && store.history.length > 5000) store.history.length = 5000;
  if (Array.isArray(store.downloads) && store.downloads.length > 200) store.downloads.length = 200;
  if (!Array.isArray(store.searchHistory)) store.searchHistory = [];
  if (!Array.isArray(store.extensions)) store.extensions = [];
  if (!Array.isArray(store.readingList)) store.readingList = [];
  { const v = vpnData.validateProxy(store.proxy || {});
    store.proxy = v.ok ? v.proxy : { mode: 'off', host: '', port: 0 }; }
  if (store.readingList.length > 2000) store.readingList.length = 2000;
  // Search API providers: Tavily (free, no card), Serper (free credits),
  // Brave (may require a card). Migrate the old single Brave key.
  {
    const old = store.searchApi || {};
    const keys = { tavily: '', serper: '', brave: '', ...(old.keys || {}) };
    if (old.keyEnc && !keys.brave) keys.brave = old.keyEnc;
    store.searchApi = {
      provider: searchData.PROVIDERS[old.provider] ? old.provider
        : (keys.brave ? 'brave' : 'tavily'),
      keys
    };
  }
  // 1.3: results open in Vero's own UI by default (user correction).
  // One-time migration; afterwards the Settings choice is respected.
  if (!store.searchUiV13) {
    store.searchUiV13 = true;
    store.settings.searchExperience = 'vantor';
  }
  store.sync = { enabled: false, codeEnc: '', includeHistory: true, auto: false,
    deviceId: '', lastSyncAt: 0, lastStatus: 'Not set up', lastDirection: '',
    ...(store.sync || {}) };
  if (!store.sync.deviceId) store.sync.deviceId = crypto.randomUUID();
}
// Load early (before ready) so the hardware-acceleration setting and the
// GPU-crash fallback can be applied in time.
loadStore();
try {
  if (store.settings.hardwareAcceleration === false || fs.existsSync(gpuFlagPath())) {
    app.disableHardwareAcceleration();
  }
} catch (e) { /* ignore */ }
let saveTimer = null;
let saveFirstAt = 0;
let saveInFlight = false;
let saveAgain = false;
// Debounced async save with a max wait: continuous activity (blocked
// counters, history, downloads) must neither rewrite the whole state
// file synchronously on every event nor starve the save forever.
function saveStore() {
  const now = Date.now();
  if (!saveFirstAt) saveFirstAt = now;
  clearTimeout(saveTimer);
  const delay = Math.max(0, Math.min(600, 4000 - (now - saveFirstAt)));
  saveTimer = setTimeout(writeStore, delay);
}
function writeStore() {
  saveTimer = null; saveFirstAt = 0;
  if (saveInFlight) { saveAgain = true; return; }
  saveInFlight = true;
  let json;
  try { json = JSON.stringify(store); } catch (e) { saveInFlight = false; return; }
  const tmp = storePath() + '.tmp';
  fs.writeFile(tmp, json, (err) => {
    if (!err) { try { fs.renameSync(tmp, storePath()); } catch (e) { /* keep tmp */ } }
    saveInFlight = false;
    if (saveAgain) { saveAgain = false; writeStore(); }
  });
}
function flushStoreSync() {
  clearTimeout(saveTimer); saveTimer = null; saveFirstAt = 0;
  try { fs.writeFileSync(storePath(), JSON.stringify(store)); } catch (e) { /* ignore */ }
}


/* ---------------- extensions (unpacked, normal session only) ----------------
 * Electron can load unpacked Chrome extensions into a session. Content
 * scripts and extension pages work; some Chrome APIs (full browserAction
 * behaviour, Web Store install/update, many MV3 service-worker APIs) are
 * limited by Electron itself. Vero therefore shows real toolbar buttons
 * for loaded extensions and opens their popup/options page when present,
 * and labels the limit in Settings instead of faking support. Extensions
 * are never loaded into private-window sessions. */
const loadedExtensions = new Map(); // record id -> Electron Extension
function extensionManifest(extPath) {
  const file = path.join(extPath, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!manifest || typeof manifest !== 'object' || !manifest.name) {
    throw new Error('That folder does not contain a valid extension manifest.json.');
  }
  return manifest;
}
function extensionIconDataUrl(extPath, manifest) {
  try {
    const icons = manifest.icons || {};
    const sizes = Object.keys(icons).map(Number).filter(Boolean).sort((a, b) => b - a);
    let rel = sizes.length ? icons[String(sizes[0])] : null;
    const action = manifest.action || manifest.browser_action || manifest.page_action || {};
    if (!rel && typeof action.default_icon === 'string') rel = action.default_icon;
    if (!rel && action.default_icon && typeof action.default_icon === 'object') {
      const ks = Object.keys(action.default_icon).map(Number).filter(Boolean).sort((a, b) => b - a);
      if (ks.length) rel = action.default_icon[String(ks[0])];
    }
    if (!rel) return '';
    const file = path.resolve(extPath, String(rel));
    if (!file.startsWith(path.resolve(extPath) + path.sep)) return '';
    const buf = fs.readFileSync(file);
    if (buf.length > 512 * 1024) return '';
    const ext = path.extname(file).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    return 'data:' + mime + ';base64,' + buf.toString('base64');
  } catch (e) { return ''; }
}
function extensionRecord(extPath, manifest, existing) {
  const action = manifest.action || manifest.browser_action || manifest.page_action || {};
  return {
    id: existing && existing.id ? existing.id : crypto.randomUUID(),
    path: extPath,
    enabled: existing ? existing.enabled !== false : true,
    name: String(manifest.name || 'Extension').replace(/^__MSG_.*__$/, 'Extension'),
    version: String(manifest.version || ''),
    description: String(manifest.description || '').replace(/^__MSG_.*__$/, ''),
    manifestVersion: Number(manifest.manifest_version || 2),
    permissions: Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : [],
    hostPermissions: Array.isArray(manifest.host_permissions)
      ? manifest.host_permissions.map(String) : [],
    popup: action.default_popup ? String(action.default_popup) : '',
    options: manifest.options_page ||
      (manifest.options_ui && manifest.options_ui.page) || '',
    icon: extensionIconDataUrl(extPath, manifest),
    electronId: existing && existing.electronId ? existing.electronId : '',
    error: ''
  };
}
function publicExtensions() {
  return (store.extensions || []).map((e) => ({
    ...e, loaded: loadedExtensions.has(e.id)
  }));
}
function broadcastExtensions() {
  for (const r of windows.values()) {
    if (!r.isPrivate && !r.win.isDestroyed()) {
      try { r.win.webContents.send('extensions-changed', publicExtensions()); } catch (e) { /* ignore */ }
    }
  }
}
async function loadOneExtension(record) {
  if (loadedExtensions.has(record.id)) return loadedExtensions.get(record.id);
  const manifest = extensionManifest(record.path);
  const fresh = extensionRecord(record.path, manifest, record);
  Object.assign(record, fresh, { enabled: true, error: '' });
  const loaded = await session.defaultSession.loadExtension(record.path, {
    allowFileAccess: true
  });
  record.electronId = loaded.id;
  loadedExtensions.set(record.id, loaded);
  return loaded;
}
async function loadEnabledExtensions() {
  for (const record of store.extensions || []) {
    if (!record.enabled) continue;
    try { await loadOneExtension(record); }
    catch (e) {
      record.error = String((e && e.message) || e);
      crashLog('extension-load', e);
    }
  }
  saveStore();
  broadcastExtensions();
}
async function setExtensionEnabled(record, enabled) {
  record.enabled = !!enabled;
  record.error = '';
  if (enabled) {
    await loadOneExtension(record);
  } else if (loadedExtensions.has(record.id)) {
    const loaded = loadedExtensions.get(record.id);
    try { session.defaultSession.removeExtension(loaded.id); } catch (e) { /* already gone */ }
    loadedExtensions.delete(record.id);
  }
  saveStore();
  broadcastExtensions();
}

/* ---------------- account-less encrypted sync ----------------
 * Format: src/sync.js + SYNC-FORMAT.md (shared with Android). The code is
 * stored only through OS-backed safeStorage when available; otherwise it
 * is kept in memory for this run and the UI says so. Private senders are
 * denied every sync IPC. */
let syncCodeMemory = '';
let syncTimer = null;
let lastSyncPayloadHash = '';
const SYNC_SETTING_KEYS = ['engine', 'theme', 'accent', 'textSize', 'homeShortcuts',
  'homeFrequent', 'homeRecent', 'homeNews', 'homeBackground', 'homeStats',
  'suggestions', 'privateSuggestions', 'adBlock', 'strictBlock', 'cosmetic',
  'httpsFirst', 'doNotTrack', 'thirdPartyCookies', 'cookies', 'javascript',
  'popups', 'forceZoom', 'restoreSession', 'desktopDefault', 'bookmarkBar',
  'sidebar', 'forceDarkPages', 'videoDownloadButton', 'permissionDefault',
  'newTabPage', 'searchExperience'];
function syncStatus() {
  const cfg = store.sync || {};
  return {
    enabled: !!cfg.enabled,
    hasCode: !!(cfg.codeEnc || syncCodeMemory),
    codeStored: !!cfg.codeEnc,
    includeHistory: cfg.includeHistory !== false,
    auto: !!cfg.auto,
    lastSyncAt: Number(cfg.lastSyncAt || 0),
    lastStatus: cfg.lastStatus || 'Not set up',
    lastDirection: cfg.lastDirection || ''
  };
}
function setSyncStatus(status, direction) {
  store.sync.lastStatus = status;
  if (direction) store.sync.lastDirection = direction;
  saveStore();
  for (const r of windows.values()) {
    if (!r.isPrivate && !r.win.isDestroyed()) {
      try { r.win.webContents.send('sync-status', syncStatus()); } catch (e) { /* ignore */ }
    }
  }
}
function storeSyncCode(code) {
  const raw = syncCrypto.normalizeSyncCode(code);
  syncCodeMemory = raw;
  store.sync.enabled = true;
  store.sync.codeEnc = '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      store.sync.codeEnc = safeStorage.encryptString(raw).toString('base64');
    }
  } catch (e) { crashLog('sync-code-store', e); }
  saveStore();
  return syncStatus();
}
function readSyncCode() {
  if (syncCodeMemory) return syncCodeMemory;
  try {
    if (store.sync.codeEnc && safeStorage.isEncryptionAvailable()) {
      syncCodeMemory = safeStorage.decryptString(
        Buffer.from(store.sync.codeEnc, 'base64'));
      return syncCodeMemory;
    }
  } catch (e) { crashLog('sync-code-read', e); }
  return '';
}
function portableSettings(source) {
  const out = {};
  for (const key of SYNC_SETTING_KEYS) {
    if (source && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}
function buildSyncPayload(openTabs) {
  const tabs = Array.isArray(openTabs) && openTabs.length
    ? openTabs : (store.sessionTabs || []).map((url) => ({ title: '', url, pinned: false }));
  return {
    version: syncCrypto.SYNC_VERSION,
    updatedAt: Date.now(),
    device: { id: store.sync.deviceId, name: 'Windows PC', platform: 'windows' },
    bookmarks: (store.bookmarks || []).slice(0, 5000),
    folders: store.folders || [],
    history: store.sync.includeHistory === false
      ? [] : (store.history || []).slice(0, 5000),
    settings: portableSettings(store.settings),
    quickLinks: store.quickLinks || [],
    allowlist: store.allowlist || [],
    customBlock: store.customBlock || [],
    siteSettings: store.siteSettings || {},
    openTabs: tabs.filter((t) => t && /^https?:\/\//.test(t.url || ''))
      .slice(0, 50)
      .map((t) => ({ title: String(t.title || ''), url: t.url, pinned: !!t.pinned }))
  };
}
function mergeSyncPayload(payload) {
  if (!payload || Number(payload.version) !== syncCrypto.SYNC_VERSION) {
    throw new Error('Unsupported sync payload version.');
  }
  const bookmarkKey = (b) => String(b.url || '') + '\n' + String(b.folder || '');
  const bookmarks = new Map();
  for (const b of [...(store.bookmarks || []), ...(payload.bookmarks || [])]) {
    if (b && /^https?:\/\//.test(b.url || '')) bookmarks.set(bookmarkKey(b), b);
  }
  store.bookmarks = [...bookmarks.values()].slice(0, 5000);
  store.folders = [...new Set([...(store.folders || []), ...(payload.folders || [])]
    .map(String).filter(Boolean))];
  const history = new Map();
  for (const h of [...(store.history || []), ...(payload.history || [])]) {
    if (!h || !/^https?:\/\//.test(h.url || '')) continue;
    const old = history.get(h.url);
    if (!old || Number(h.time || 0) > Number(old.time || 0)) {
      history.set(h.url, { ...old, ...h,
        visits: Math.max(Number(old && old.visits || 0), Number(h.visits || 0), 1) });
    }
  }
  store.history = [...history.values()]
    .sort((a, b) => Number(b.time || 0) - Number(a.time || 0)).slice(0, 5000);
  if (payload.settings && typeof payload.settings === 'object') {
    store.settings = { ...store.settings, ...portableSettings(payload.settings) };
  }
  if (Array.isArray(payload.quickLinks)) store.quickLinks = payload.quickLinks.slice(0, 50);
  if (Array.isArray(payload.allowlist)) {
    store.allowlist = [...new Set([...(store.allowlist || []), ...payload.allowlist]
      .map((d) => String(d).toLowerCase()).filter(Boolean))];
  }
  if (Array.isArray(payload.customBlock)) {
    store.customBlock = [...new Set([...(store.customBlock || []), ...payload.customBlock]
      .map((d) => String(d).toLowerCase()).filter(Boolean))];
  }
  if (payload.siteSettings && typeof payload.siteSettings === 'object') {
    store.siteSettings = { ...(store.siteSettings || {}), ...payload.siteSettings };
  }
  refreshShieldSets();
  saveStore();
  return (payload.openTabs || []).filter((t) => t && /^https?:\/\//.test(t.url || ''))
    .slice(0, 12);
}
function syncFetch(url, opts) {
  return fetchWithTimeout(url, opts || {}, 15000);
}
async function syncPush(openTabs, automatic) {
  const code = readSyncCode();
  if (!code) throw new Error('Set up a sync code first.');
  const payload = buildSyncPayload(openTabs);
  const hash = crypto.createHash('sha256').update(JSON.stringify({
    ...payload, updatedAt: 0
  })).digest('hex');
  if (automatic && hash === lastSyncPayloadHash) return syncStatus();
  const envelope = syncCrypto.encryptPayload(code, payload);
  await syncCrypto.cloudPush(code, envelope, syncFetch);
  lastSyncPayloadHash = hash;
  store.sync.lastSyncAt = Date.now();
  setSyncStatus('Cloud sync uploaded', 'push');
  return syncStatus();
}
async function syncPull() {
  const code = readSyncCode();
  if (!code) throw new Error('Set up a sync code first.');
  const envelope = await syncCrypto.cloudPull(code, syncFetch);
  const payload = syncCrypto.decryptEnvelope(code, envelope);
  const openTabs = mergeSyncPayload(payload);
  store.sync.lastSyncAt = Date.now();
  setSyncStatus('Cloud sync downloaded', 'pull');
  return { status: syncStatus(), openTabs };
}
function scheduleAutoSync() {
  if (!store.sync || !store.sync.enabled || !store.sync.auto) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncPush(null, true).catch((e) => {
      store.sync.lastStatus = String((e && e.message) || e);
      saveStore();
    });
  }, 30000);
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
// Cached allow/custom sets — rebuilt only when the store changes, never
// per request (this runs for every subresource of every page).
let allowSet = new Set();
let customSet = new Set();
function refreshShieldSets() {
  allowSet = new Set((store.allowlist || []).map((d) => String(d).toLowerCase()));
  customSet = new Set((store.customBlock || []).map((d) => String(d).toLowerCase()));
}
function isTrackerLabel(label) {
  if (TRACKER_LABELS.has(label)) return true;
  const dash = label.indexOf('-');
  if (dash > 0 && TRACKER_LABELS.has(label.slice(0, dash))) return true;
  const stripped = label.replace(/\d+$/, '');
  return stripped !== label && TRACKER_LABELS.has(stripped);
}
function shouldBlock(urlStr, pageUrlStr) {
  const s = store.settings;
  if (!s.adBlock) return false;
  if (!urlStr.startsWith('http://') && !urlStr.startsWith('https://')) return false;
  let url, page;
  try { url = new URL(urlStr); } catch (e) { return false; }
  try { page = pageUrlStr ? new URL(pageUrlStr) : null; } catch (e) { page = null; }
  const host = url.hostname.toLowerCase();
  const pageHost = page ? page.hostname.toLowerCase() : '';
  // First-party is never blocked; allowlist always wins.
  if (pageHost && registrable(host) === registrable(pageHost)) return false;
  if (pageHost && (allowSet.has(pageHost) || allowSet.has(registrable(pageHost)))) return false;
  if (pageHost && siteSetting(pageHost, 'block') === false) return false;
  if (hostMatchesList(host, blocklist)) return true;
  if (customSet.size && hostMatchesList(host, customSet)) return true;
  if (s.strictBlock && pageHost && registrable(host) !== registrable(pageHost)) {
    const labels = host.split('.');
    for (let i = 0; i < labels.length - 2; i++) {
      if (isTrackerLabel(labels[i])) return true;
    }
    const hay = (url.pathname + url.search).toLowerCase();
    for (const p of TRACKER_PATHS) if (hay.includes(p)) return true;
  }
  return false;
}

const blockedByContents = new Map();
let blockedFlushTimer = null;
let blockedDirty = new Set();
let lastCounterSave = 0;
// A heavy page can block hundreds of requests in a second. Counting is
// cheap; telling the renderer + saving state per request is not — that
// flood froze the chrome. Batch notifications to at most 2/second.
function noteBlocked(webContentsId, isPrivate) {
  blockedByContents.set(webContentsId, (blockedByContents.get(webContentsId) || 0) + 1);
  store.blockedTotal += 1;
  blockedDirty.add(webContentsId);
  if (!blockedFlushTimer) {
    blockedFlushTimer = setTimeout(() => {
      blockedFlushTimer = null;
      for (const id of blockedDirty) {
        const target = windowForGuest(id);
        if (target) {
          target.webContents.send('blocked', {
            webContentsId: id, count: blockedByContents.get(id) || 0, total: store.blockedTotal
          });
        }
      }
      blockedDirty = new Set();
    }, 500);
  }
  if (!isPrivate && Date.now() - lastCounterSave > 10000) {
    lastCounterSave = Date.now();
    saveStore();
  }
}

/* ---------------- media request sniffer ----------------
 * Many players never expose a direct file in the DOM: the mp4 only
 * appears as a network request (often inside an iframe). Observe
 * responses per session and remember direct media files per tab, so
 * the chrome can offer a toolbar download icon. In-memory only —
 * private-window detections are never persisted anywhere.
 * Hard boundary: streaming hosts and HLS/DASH manifests excluded. */
const MEDIA_EXTS = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'mp3', 'm4a', 'ogg', 'wav', 'flac'];
const MEDIA_BLOCKED_HOSTS = ['youtube.com', 'youtu.be', 'googlevideo.com', 'vimeo.com',
  'twitch.tv', 'netflix.com', 'hotstar.com', 'primevideo.com', 'disneyplus.com'];
function mediaHostBlocked(host) {
  host = (host || '').toLowerCase();
  return MEDIA_BLOCKED_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}
const mediaByContents = new Map(); // guest id -> [{url, filename, time}]
const mediaNotifyTimers = new Map();
function notifyMedia(guestId) {
  if (mediaNotifyTimers.has(guestId)) return;
  mediaNotifyTimers.set(guestId, setTimeout(() => {
    mediaNotifyTimers.delete(guestId);
    const target = windowForGuest(guestId);
    if (target) {
      try {
        target.webContents.send('media-detected', {
          webContentsId: guestId,
          items: (mediaByContents.get(guestId) || [])
            .map((m) => ({ url: m.url, filename: m.filename, size: m.size || 0 }))
        });
      } catch (e) { /* window gone */ }
    }
  }, 250));
}
function clearMedia(guestId) {
  if (mediaByContents.delete(guestId)) notifyMedia(guestId);
}
function sniffMedia(details) {
  try {
    const guestId = details.webContentsId;
    if (!guestId || details.statusCode < 200 || details.statusCode >= 300) return;
    if (['mainFrame', 'subFrame', 'image', 'font', 'stylesheet', 'script']
      .includes(details.resourceType)) return;
    let u;
    try { u = new URL(details.url); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    if (mediaHostBlocked(u.hostname)) return;
    if (details.referrer) {
      try { if (mediaHostBlocked(new URL(details.referrer).hostname)) return; }
      catch (e) { /* ignore */ }
    }
    if (/\.(m3u8|mpd)(\?|$)/i.test(u.pathname + u.search)) return;
    const ext = (u.pathname.toLowerCase().match(/\.([a-z0-9]{2,5})$/) || [])[1] || '';
    let contentType = '';
    const headers = details.responseHeaders || {};
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === 'content-type') {
        contentType = String(Array.isArray(headers[k]) ? headers[k][0] : headers[k])
          .toLowerCase().split(';')[0].trim();
        break;
      }
    }
    if (contentType.includes('mpegurl') || contentType.includes('dash+xml')) return;
    const byExt = MEDIA_EXTS.includes(ext);
    const byType = /^(video|audio)\//.test(contentType);
    if (!byExt && !byType) return;
    // Tiny audio/video beacons are not downloads. A Range response's
    // content-length is only the chunk, so judge by the total in
    // content-range when present.
    let totalBytes = 0;
    for (const k of Object.keys(headers)) {
      const v = String(Array.isArray(headers[k]) ? headers[k][0] : headers[k]);
      if (k.toLowerCase() === 'content-range') {
        const mm = v.match(/\/(\d+)\s*$/); if (mm) totalBytes = Number(mm[1]);
      } else if (k.toLowerCase() === 'content-length' && !totalBytes) {
        totalBytes = Number(v) || 0;
      }
    }
    if (totalBytes > 0 && totalBytes < 32768) return;
    let filename = '';
    try { filename = decodeURIComponent(u.pathname.split('/').pop() || ''); }
    catch (e) { filename = u.pathname.split('/').pop() || ''; }
    if (!byExt) {
      // Extension-less media URL (server said video/audio): give the
      // saved file a real extension from the content type.
      const sub = (contentType.split('/')[1] || 'mp4').replace(/[^a-z0-9]/g, '');
      const ext2 = { mpeg: 'mp3', 'x-m4a': 'm4a', quicktime: 'mov' }[sub] || sub || 'mp4';
      filename = (filename && !/\.[a-z0-9]{2,5}$/i.test(filename))
        ? filename + '.' + ext2
        : (filename || ('media.' + ext2));
    }
    const list = mediaByContents.get(guestId) || [];
    const existing = list.findIndex((m) => m.url === details.url);
    if (existing >= 0) list.splice(existing, 1);
    list.unshift({ url: details.url, filename, size: totalBytes, time: Date.now() });
    mediaByContents.set(guestId, list.slice(0, 20));
    notifyMedia(guestId);
  } catch (e) { crashLog('sniffMedia', e); }
}

function wireSession(ses, isPrivate) {
  // webRequest callbacks must fire exactly once; a throw after the first
  // call (or a second call) is an uncaught main-process exception, which
  // can take the whole browser down. Guard every listener.
  const once = (cb) => {
    let done = false;
    return (arg) => { if (!done) { done = true; try { cb(arg || {}); } catch (e) { crashLog('webRequest-callback', e); } } };
  };
  ses.webRequest.onBeforeRequest((details, callback) => {
    const cb = once(callback);
    try {
      // New top page: yesterday's detected media no longer applies.
      if (details.resourceType === 'mainFrame' && details.webContentsId) {
        clearMedia(details.webContentsId);
      }
      const pageUrl = details.referrer || '';
      // HTTPS-first upgrade (per-site toggle can disable it).
      if (store.settings.httpsFirst && details.url.startsWith('http://')) {
        let u = null;
        try { u = new URL(details.url); } catch (e) { /* ignore */ }
        if (u && !/^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) &&
            siteSetting(u.hostname, 'https') !== false) {
          u.protocol = 'https:';
          return cb({ redirectURL: u.toString() });
        }
      }
      if (details.resourceType !== 'mainFrame' && shouldBlock(details.url, pageUrl)) {
        noteBlocked(details.webContentsId, isPrivate);
        return cb({ cancel: true });
      }
    } catch (e) { crashLog('onBeforeRequest', e); }
    cb({});
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const cb = once(callback);
    try {
      if (!store.settings.doNotTrack) return cb({});
      const headers = { ...details.requestHeaders };
      headers['DNT'] = '1'; headers['Sec-GPC'] = '1';
      cb({ requestHeaders: headers });
    } catch (e) { crashLog('onBeforeSendHeaders', e); cb({}); }
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    const cb = once(callback);
    sniffMedia(details);
    try {
      // Fast path: nothing to strip for most users/requests.
      const stripThirdParty = !store.settings.thirdPartyCookies && details.referrer;
      const stripAll = !store.settings.cookies;
      const hasSiteRules = Object.keys(store.siteSettings).length > 0;
      if (!stripThirdParty && !stripAll && !hasSiteRules) return cb({});
      // Most responses set no cookie at all — skip URL parsing for them.
      const rawHeaders = details.responseHeaders || {};
      let hasCookie = false;
      for (const k of Object.keys(rawHeaders)) {
        if (k.toLowerCase() === 'set-cookie') { hasCookie = true; break; }
      }
      if (!hasCookie) return cb({});
      const headers = { ...rawHeaders };
      if (stripThirdParty) {
        const u = new URL(details.url); const p = new URL(details.referrer);
        if (registrable(u.hostname) !== registrable(p.hostname)) {
          for (const k of Object.keys(headers)) {
            if (k.toLowerCase() === 'set-cookie') delete headers[k];
          }
        }
      }
      if (stripAll || siteSetting(new URL(details.url).hostname, 'cookies') === false) {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'set-cookie') delete headers[k];
        }
      }
      cb({ responseHeaders: headers });
    } catch (e) { crashLog('onHeadersReceived', e); cb({}); }
  });

  ses.setPermissionRequestHandler(async (webContents, permission, callback, details) => {
    try {
      if (isPrivate) {
        // Private: sensitive permissions are denied outright; anything
        // else is asked each time and the decision is never remembered
        // (remembering would write the private site to disk).
        const sensitive = ['media', 'geolocation', 'midi', 'clipboard-read',
          'display-capture', 'idle-detection', 'serial', 'usb', 'hid'];
        if (sensitive.includes(permission)) return callback(false);
        const url0 = (details && details.requestingUrl) || webContents.getURL();
        const host0 = new URL(url0).hostname;
        const { response: r0 } = await showBox({
          type: 'question', buttons: ['Allow once', 'Block'], defaultId: 1, cancelId: 1,
          title: 'Private window permission',
          message: host0 + ' wants ' + permission + ' in this private window.',
          detail: 'This choice applies once and is not saved.'
        }, windowForGuest(webContents.id));
        return callback(r0 === 0);
      }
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
        detail: 'Vero will remember your choice for this site. You can change it later in Settings > Site settings.'
      }, windowForGuest(webContents.id));
      const decision = response === 0 ? 'allow' : 'block';
      store.sitePermissions[key] = decision;
      saveStore();
      callback(decision === 'allow');
    } catch (e) { callback(false); }
  });
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (isPrivate) return false;
    try {
      const host = new URL(requestingOrigin).hostname;
      return store.sitePermissions[registrable(host) + '|' + permission] === 'allow';
    } catch (e) { return false; }
  });

  ses.on('will-download', async (event, item, webContents) => {
    try {
      // Direct file downloads go through the fast multi-connection
      // manager. Anything else (POST results, blobs, unknown types)
      // keeps Chromium's native download path.
      const dlUrl = item.getURL();
      const dlName = item.getFilename() || '';
      const mime = (() => { try { return item.getMimeType() || ''; } catch (e) { return ''; } })();
      const directFile = DL_EXTS.includes(dlExtOf(dlName)) ||
        /^(video|audio)\//.test(mime) || mime === 'application/octet-stream' ||
        mime === 'application/zip' || mime === 'application/pdf';
      if (directFile && dlUrlAllowed(dlUrl) && typeof dlStart === 'function') {
        event.preventDefault();
        item.cancel();
        let cookie = '';
        try {
          const cookies = await ses.cookies.get({ url: dlUrl });
          cookie = cookies.map((c) => c.name + '=' + c.value).join('; ');
        } catch (e) { /* proceed without cookies */ }
        const ownerRec = recordForGuest(webContents.id);
        dlStart({ url: dlUrl, filename: dlName, cookie,
          referer: (() => { try { return webContents.getURL(); } catch (e) { return ''; } })(),
          isPrivate: !!isPrivate, ownerId: ownerRec ? ownerRec.win.webContents.id : null });
        return;
      }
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
      let lastSend = 0;
      const send = (state, force) => {
        const now = Date.now();
        if (!force && now - lastSend < 300) return; // progress flood guard
        lastSend = now;
        try {
          const target = windowForGuest(webContents.id);
          if (target) {
            target.webContents.send('download', {
              id, filename, path: savePath, url: item.getURL(),
              received: item.getReceivedBytes(), total: item.getTotalBytes(),
              state, isPrivate: !!isPrivate, time: now
            });
          }
        } catch (e) { crashLog('download-send', e); }
      };
      send('progressing', true);
      item.on('updated', (e, state) => send(state, state !== 'progressing'));
      item.on('done', (e, state) => {
        send(state, true); downloadItems.delete(id);
        if (isPrivate && state === 'completed') {
          const ownerRec2 = recordForGuest(webContents.id);
          const ownerId2 = ownerRec2 ? ownerRec2.win.webContents.id : 0;
          if (!privateDownloadFiles.has(ownerId2)) privateDownloadFiles.set(ownerId2, new Set());
          privateDownloadFiles.get(ownerId2).add(savePath);
        }
      });
    } catch (e) { crashLog('will-download', e); }
  });
}
const downloadItems = new Map();
/* Files a private window downloaded this session (paths only, memory
 * only) so its Downloads library can show exactly those — never the
 * whole download folder, and nothing is persisted. */
const privateDownloadFiles = new Map(); // owner chrome id -> Set of paths

/* ---------------- suggestions + news ---------------- */
// Every network call gets a hard timeout: a hung fetch must never
// wedge suggestions, news or the update check.
async function fetchWithTimeout(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms || 5000);
  try {
    return await net.fetch(url, { ...(opts || {}), signal: ctl.signal });
  } finally { clearTimeout(timer); }
}
const ENGINES = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
  bing: 'https://www.bing.com/osjson.aspx?query=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?q=%s&type=list',
  brave: 'https://search.brave.com/api/suggest?q=%s'
};
async function fetchSuggestions(engine, query) {
  const tpl = ENGINES[engine] || ENGINES.google;
  try {
    const res = await fetchWithTimeout(tpl.replace('%s', encodeURIComponent(query)), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) VBrowser/1.0', Accept: 'application/json' }
    }, 3500);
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
    const res = await fetchWithTimeout('https://feeds.bbci.co.uk/news/rss.xml', {
      headers: { 'User-Agent': 'VBrowser/1.0' }
    }, 8000);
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

/* ---------------- windows (normal + private) ----------------
 * A private window is a separate BrowserWindow on its own in-memory
 * session partition (no "persist:" prefix): cookies, cache and site
 * storage live only in RAM and are cleared when the window closes.
 * Nothing about private browsing is written to the store or logs. */
function createWindow(opts = {}) {
  const isPrivate = !!opts.private;
  let partition = null;
  if (isPrivate) {
    partition = 'vantor-private-' + (++privateSeq) + '-' + Date.now().toString(36);
    wireSession(session.fromPartition(partition), true);
    applyProxyTo(session.fromPartition(partition));
  }
  const w = new BrowserWindow({
    width: 1280, height: 820, minWidth: 860, minHeight: 560,
    title: isPrivate ? APP_NAME + ' — Private' : APP_NAME,
    backgroundColor: isPrivate ? '#150f24' : '#0a0e16',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webviewTag: true
    }
  });
  const record = { win: w, isPrivate, partition };
  windows.set(w.webContents.id, record);
  if (!isPrivate && !win) win = w;
  const query = {};
  if (isPrivate) {
    query.private = '1';
    query.partition = partition;
    if (opts.url && /^https?:\/\//.test(opts.url)) query.url = opts.url;
  }
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query });
  // If the chrome renderer itself dies (OOM/GPU), reload it in place —
  // the window (and the app) must not vanish with it.
  w.webContents.on('render-process-gone', (event, details) => {
    crashLog('chrome-render-process-gone', details.reason + ' exitCode=' + details.exitCode);
    if (details.reason !== 'clean-exit' && !w.isDestroyed()) {
      setTimeout(() => {
        try { if (!w.isDestroyed()) w.webContents.reload(); } catch (e) { /* ignore */ }
      }, 400);
    }
  });
  w.webContents.on('unresponsive', () => crashLog('chrome-unresponsive', 'renderer unresponsive'));
  w.on('closed', () => {
    windows.delete(w.webContents.id);
    if (win === w) win = null;
    if (isPrivate) {
      for (const [id, it] of dlItems) {
        if (it.isPrivate && it.ownerId === w.webContents.id) {
          it.state = 'cancelled';
          for (const r of it._reqs || []) { try { r.destroy(); } catch (e) { /* ignore */ } }
          dlItems.delete(id);
        }
      }
    }
    if (isPrivate && partition) {
      // Destroy everything the private session held. The partition is
      // in-memory only, so this plus process exit leaves nothing on disk.
      try {
        const ses = session.fromPartition(partition);
        ses.clearStorageData().catch(() => {});
        ses.clearCache().catch(() => {});
        if (ses.clearAuthCache) ses.clearAuthCache().catch(() => {});
        if (ses.closeAllConnections) ses.closeAllConnections();
      } catch (e) { /* already gone */ }
    }
  });
  return w;
}
function focusOrCreateMain() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.focus();
  } else if (app.isReady()) createWindow();
}
ipcMain.on('open-private-window', (e, url) => {
  createWindow({ private: true, url: typeof url === 'string' ? url : '' });
});
ipcMain.on('open-normal-window', () => { createWindow(); });

/* ---------------- in-app auto-update ----------------
 * Manifest: update.json on GitHub (pcVersion/pcUrl, optional
 * pcSizeBytes/pcSha256). The installer is built by CI after the
 * manifest is published, so its hash cannot be in the manifest in
 * advance — verification runs when the fields are present, otherwise
 * the download relies on HTTPS from GitHub. Progress is real bytes. */
const UPDATE_MANIFEST_URL = process.env.VANTOR_UPDATE_MANIFEST_URL ||
  'https://raw.githubusercontent.com/dipu69-star/vantor/main/update.json';
let updateManifest = null;
let updateState = { status: 'idle', version: null, notes: '', percent: 0,
  received: 0, total: 0, error: '' };
function broadcastUpdate() {
  for (const r of windows.values()) {
    if (!r.win.isDestroyed()) {
      try { r.win.webContents.send('update-status', updateState); } catch (e) { /* ignore */ }
    }
  }
}
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  broadcastUpdate();
}
function versionNewer(a, b) { // is a newer than b? "1.2.3" style
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
function downloadFile(url, dest, onProgress, redirects) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'VBrowser/' + app.getVersion() } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if ((redirects || 0) >= 6) return reject(new Error('Too many redirects'));
        return resolve(downloadFile(new URL(res.headers.location, url).toString(),
          dest, onProgress, (redirects || 0) + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('Download failed (HTTP ' + res.statusCode + ')'));
      }
      const total = Number(res.headers['content-length'] || 0);
      let received = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => {
        received += chunk.length;
        if (onProgress) onProgress(received, total);
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve({ received, total })));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.setTimeout(60000, () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}
async function downloadAndInstallUpdate(parent) {
  const m = updateManifest;
  if (!m || !m.pcUrl) return;
  if (updateState.status === 'downloading') return;
  const dest = path.join(app.getPath('temp'),
    'VANTOR-Setup-' + String(m.pcVersion).replace(/[^0-9.]/g, '') + '.exe');
  setUpdateState({ status: 'downloading', percent: 0, received: 0,
    total: Number(m.pcSizeBytes || 0), error: '' });
  let lastBroadcast = 0;
  try {
    const { received, total } = await downloadFile(m.pcUrl, dest, (got, tot) => {
      const now = Date.now();
      if (now - lastBroadcast < 250 && got !== tot) return;
      lastBroadcast = now;
      setUpdateState({ received: got, total: tot || Number(m.pcSizeBytes || 0),
        percent: tot ? Math.min(100, Math.round(got / tot * 100)) : 0 });
      if (win && !win.isDestroyed() && tot) win.setProgressBar(got / tot);
    });
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
    // Verify when the manifest carries size/hash (see note above).
    if (m.pcSizeBytes && received !== Number(m.pcSizeBytes)) {
      throw new Error('Downloaded file size does not match the update manifest.');
    }
    if (m.pcSha256) {
      const hash = crypto.createHash('sha256');
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(dest);
        rs.on('data', (c) => hash.update(c));
        rs.on('end', resolve); rs.on('error', reject);
      });
      if (hash.digest('hex').toLowerCase() !== String(m.pcSha256).toLowerCase()) {
        try { fs.unlinkSync(dest); } catch (e) { /* ignore */ }
        throw new Error('Downloaded file failed checksum verification and was deleted.');
      }
    }
    setUpdateState({ status: 'ready', percent: 100, received, total: total || received });
    if (process.env.VANTOR_UPDATE_TEST_NO_LAUNCH === '1') return; // headless test hook
    const { response } = await showBox({
      type: 'info', title: 'Update downloaded',
      message: 'Vero ' + m.pcVersion + ' is downloaded and ready.',
      detail: 'Install now? Vero will close and the installer will open. ' +
        'Your tabs, bookmarks and settings are kept.',
      buttons: ['Install now', 'Later'], defaultId: 0, cancelId: 1
    }, parent);
    if (response === 0) {
      const err = await shell.openPath(dest);
      if (err) throw new Error('Could not start the installer: ' + err);
      setTimeout(() => app.quit(), 600);
    }
  } catch (e) {
    if (win && !win.isDestroyed()) win.setProgressBar(-1);
    setUpdateState({ status: 'error', error: String((e && e.message) || e) });
    const { response } = await showBox({
      type: 'warning', title: 'Update failed',
      message: 'The update could not be downloaded or verified.',
      detail: String((e && e.message) || e),
      buttons: ['Open download page', 'OK'], defaultId: 0, cancelId: 1
    }, parent);
    if (response === 0 && m.pcUrl) shell.openExternal(m.pcUrl).catch(() => {});
  }
}
async function checkForUpdates(manual, parent) {
  try {
    setUpdateState({ status: 'checking', error: '' });
    const res = await fetchWithTimeout(UPDATE_MANIFEST_URL, {}, 8000);
    if (!res.ok) throw new Error('http ' + res.status);
    const m = await res.json();
    if (m.pcVersion && versionNewer(m.pcVersion, app.getVersion())) {
      updateManifest = m;
      setUpdateState({ status: 'available', version: m.pcVersion,
        notes: m.pcNotes || m.notes || '', percent: 0, received: 0,
        total: Number(m.pcSizeBytes || 0), error: '' });
      const snooze = store.updateSnooze || {};
      if (!manual && snooze.version === m.pcVersion && Date.now() < (snooze.until || 0)) {
        return true; // snoozed; Settings still shows it
      }
      const { response } = await showBox({
        type: 'info', title: 'Vero update available',
        message: 'Vero ' + m.pcVersion + ' is available (you have ' + app.getVersion() + ').',
        detail: (m.pcNotes || m.notes || '') +
          '\n\nDownload and install it inside Vero, or choose Later.',
        buttons: ['Download and install', 'Later', 'Open download page'],
        defaultId: 0, cancelId: 1
      }, parent);
      if (response === 0) downloadAndInstallUpdate(parent);
      else if (response === 2 && m.pcUrl) shell.openExternal(m.pcUrl).catch(() => {});
      else {
        store.updateSnooze = { version: m.pcVersion, until: Date.now() + 24 * 3600 * 1000 };
        saveStore();
      }
      return true;
    }
    updateManifest = null;
    setUpdateState({ status: 'uptodate', version: app.getVersion(), error: '' });
    if (manual) await showBox({ type: 'info', title: 'Vero', message: 'Vero is up to date (' + app.getVersion() + ').', buttons: ['OK'] }, parent);
    return false;
  } catch (e) {
    setUpdateState({ status: 'error', error: 'Could not check for updates.' });
    if (manual) await showBox({ type: 'warning', title: 'Vero', message: 'Could not check for updates. Check your connection and try again.', buttons: ['OK'] }, parent);
    return false;
  }
}
ipcMain.on('check-updates', (e) => {
  const r = recordForSender(e.sender);
  checkForUpdates(true, r ? r.win : null);
});
ipcMain.handle('update-status', () => updateState);
ipcMain.on('update-download', (e) => {
  const r = recordForSender(e.sender);
  if (updateManifest) downloadAndInstallUpdate(r ? r.win : null);
  else checkForUpdates(true, r ? r.win : null);
});
ipcMain.on('update-open-page', () => {
  if (updateManifest && updateManifest.pcUrl) shell.openExternal(updateManifest.pcUrl).catch(() => {});
});

// Single instance: a second launch focuses the existing window instead
// of starting a rival process fighting over the same state file.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { focusOrCreateMain(); });
}

app.whenReady().then(() => {
  dlLoad();
  loadBlocklist();
  refreshShieldSets();
  wireSession(session.defaultSession, false);
  wireSession(session.fromPartition('vantor-private'), true); // legacy in-window private tabs
  applyProxyAll();
  loadEnabledExtensions().catch((e) => crashLog('extensions-ready', e));
  createWindow();
  setTimeout(() => { checkForUpdates(false); },
    Number(process.env.VANTOR_UPDATE_CHECK_DELAY_MS || 6000));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', () => { flushStoreSync(); });
app.on('window-all-closed', () => { flushStoreSync(); app.quit(); });


/* Subframe video button: Electron webview preloads do NOT run inside
 * iframes (verified headlessly, nodeIntegrationInSubFrames does not
 * change it for <webview> guests), and most embed players live in
 * iframes. So main injects the same guest-preload script into every
 * subframe, with a small ipcRenderer shim: config is embedded, clicks
 * report over console-message. A page could forge a console message,
 * so main only honours a click when the URL is one the media sniffer
 * actually saw this tab load — no drive-by downloads of arbitrary
 * files. Main-frame clicks keep the unforgeable preload IPC path. */
let guestPreloadSource = null;
const dlTokensByGuest = new Map(); // guest id -> Set of frame tokens
function guestConfigFor(contents) {
  const rec = recordForGuest(contents.id);
  const isPrivate = rec ? !!rec.isPrivate
    : contents.session !== session.defaultSession;
  let topBlocked = false;
  try { topBlocked = mediaHostBlocked(new URL(contents.getURL()).hostname); }
  catch (e) { /* about:blank etc. */ }
  return {
    enabled: store.settings.videoDownloadButton !== false,
    accent: isPrivate ? '#a78bfa' : (store.settings.accent || '#38bdf8'),
    private: isPrivate,
    topBlocked
  };
}
function injectVideoButtonFrame(contents, frame) {
  try {
    const cfg = guestConfigFor(contents);
    if (!cfg.enabled || cfg.topBlocked) return;
    if (!guestPreloadSource) {
      guestPreloadSource = fs.readFileSync(
        path.join(__dirname, 'guest-preload.js'), 'utf8');
    }
    const shim = '(function(){' +
      'var __cfg=' + JSON.stringify(cfg) + ';' +
      'var __vantorIpc={' +
      'sendToHost:function(ch,data){try{console.log("__VANTOR_DL__"+' +
      'JSON.stringify({ch:ch,t:data&&data.t,url:data&&data.url}));}catch(e){}},' +
      'invoke:function(){return Promise.resolve(__cfg);},' +
      'on:function(ch,fn){window.__vantorDlCfg=fn;}};' +
      'var require=function(){return {ipcRenderer:__vantorIpc};};\n';
    frame.executeJavaScript(shim + guestPreloadSource + '\n})()')
      .catch(() => { /* frame navigated away */ });
  } catch (e) { crashLog('injectVideoButtonFrame', e); }
}
async function handleSubframeDownload(contents, data) {
  try {
    if (store.settings.videoDownloadButton === false) return;
    const tokens = dlTokensByGuest.get(contents.id);
    if (!data.t || !tokens || !tokens.has(String(data.t))) return;
    const cfg = guestConfigFor(contents);
    if (cfg.topBlocked) return;
    const url = String(data.url || '');
    if (!dlUrlAllowed(url)) return;
    if (!/\.(mp4|webm|mkv|mov|avi|mp3|m4a|ogg|wav|flac)(\?|$)/i.test(url)) return;
    // Anti-forgery gate: only files this tab really loaded as media.
    const sniffed = mediaByContents.get(contents.id) || [];
    // Download HD: same video, best quality up to 1080p, one click.
    const best = pickBest(sniffed, url);
    const dlUrl = best ? best.url : url;
    const owner = windowForGuest(contents.id);
    if (!sniffed.some((m) => m.url === url)) {
      if (owner) {
        try {
          owner.webContents.send('media-download-started',
            { error: 'Press play first, then use the download button' });
        } catch (e) { /* ignore */ }
      }
      return;
    }
    let cookie = '';
    try {
      const cookies = await contents.session.cookies.get({ url: dlUrl });
      cookie = cookies.map((c) => c.name + '=' + c.value).join('; ');
    } catch (e) { /* proceed without cookies */ }
    const rec = recordForGuest(contents.id);
    const started = await dlStart({
      url: dlUrl, referer: contents.getURL(), cookie,
      isPrivate: cfg.private, ownerId: rec ? rec.win.webContents.id : null
    });
    if (owner) {
      try {
        owner.webContents.send('media-download-started', started
          ? { filename: started.filename }
          : { error: 'That file cannot be downloaded directly' });
      } catch (e) { /* ignore */ }
    }
  } catch (e) { crashLog('handleSubframeDownload', e); }
}

// HTML5 fullscreen for guest webviews + external protocol links.
app.on('web-contents-created', (event, contents) => {
  if (contents.getType() === 'webview') {
    if (contents.hostWebContents) guestOwner.set(contents.id, contents.hostWebContents.id);
    // A crashed/OOM-killed tab reports to the chrome, which shows a
    // reload page for that tab only — the browser stays alive.
    contents.on('render-process-gone', (event, details) => {
      // No URL in the log: private browsing must leave no trace.
      crashLog('tab-render-process-gone', details.reason + ' exitCode=' + details.exitCode);
      blockedByContents.delete(contents.id);
      const owner = windowForGuest(contents.id);
      if (details.reason !== 'clean-exit' && owner) {
        owner.webContents.send('tab-crashed', { webContentsId: contents.id, reason: details.reason });
      }
      guestOwner.delete(contents.id);
    });
    contents.on('did-frame-finish-load', (event, isMainFrame, frameProcessId, frameRoutingId) => {
      if (isMainFrame) return; // preload handles the main frame
      try {
        const frame = contents.mainFrame.framesInSubtree
          .find((f) => f.processId === frameProcessId &&
            f.routingId === frameRoutingId);
        if (frame) injectVideoButtonFrame(contents, frame);
      } catch (e) { /* frame gone */ }
    });
    contents.on('console-message', (event, level, message) => {
      if (!message || !message.startsWith('__VANTOR_DL__')) return;
      let data = null;
      try { data = JSON.parse(message.slice('__VANTOR_DL__'.length)); }
      catch (e) { return; }
      if (!data) return;
      if (data.ch === 'vantor-media-hello' && data.t) {
        if (!dlTokensByGuest.has(contents.id)) dlTokensByGuest.set(contents.id, new Set());
        dlTokensByGuest.get(contents.id).add(String(data.t));
      } else if (data.ch === 'vantor-media-download') {
        handleSubframeDownload(contents, data);
      }
    });
    contents.on('destroyed', () => {
      dlTokensByGuest.delete(contents.id);
      mediaByContents.delete(contents.id);
      blockedByContents.delete(contents.id);
      guestOwner.delete(contents.id);
    });
    contents.on('enter-html-full-screen', () => { const o = windowForGuest(contents.id); if (o) o.setFullScreen(true); });
    contents.on('leave-html-full-screen', () => { const o = windowForGuest(contents.id); if (o) o.setFullScreen(false); });
    // Browser shortcuts must work while a page has focus, not only in
    // the chrome: forward handled combos to the owning window.
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const mod = input.control || input.meta;
      const key = String(input.key || '').toLowerCase();
      const handled = (mod && ['t','n','w','d','f','h','j','l','r','p','o','b','a','g',
          '=','+','-','0','tab','delete','1','2','3','4','5','6','7','8','9'].includes(key)) ||
        (input.alt && (key === 'arrowleft' || key === 'arrowright')) || key === 'f11';
      if (!handled) return;
      const owner = windowForGuest(contents.id);
      if (!owner) return;
      event.preventDefault();
      try {
        owner.webContents.send('shortcut', { key: input.key,
          ctrlKey: !!input.control, metaKey: !!input.meta,
          shiftKey: !!input.shift, altKey: !!input.alt });
      } catch (e) { /* window gone */ }
    });
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (/^(https?|about):/.test(url)) {
        if (!store.settings.popups && disposition === 'new-window') return { action: 'deny' };
        const owner = windowForGuest(contents.id);
        if (owner) owner.webContents.send('open-tab', { url });
      } else {
        shell.openExternal(url).catch(() => {});
      }
      return { action: 'deny' };
    });
  }
});

/* ---------------- IPC ---------------- */
ipcMain.handle('get-state', (e) => {
  if (isPrivateSender(e.sender)) {
    // Sanitised copy: a private window never sees history, downloads,
    // restored tabs, notes or saved site decisions.
    return { ...store, bookmarks: [], folders: [], readingList: [], quickLinks: [],
      history: [], downloads: [], sessionTabs: [],
      notes: '', siteSettings: {}, sitePermissions: {}, searchHistory: [], searchApi: undefined,
      extensions: [], sync: { enabled: false, includeHistory: false, auto: false,
        lastSyncAt: 0, lastStatus: 'Unavailable in private windows', lastDirection: '' } };
  }
  const { searchApi, ...safe } = store;
  return safe;
});
ipcMain.on('save-state', (e, partial) => {
  if (isPrivateSender(e.sender)) return; // private windows write nothing
  try {
    if (partial && typeof partial === 'object') {
      const mainOwned = { extensions: store.extensions, sync: store.sync,
        searchApi: store.searchApi, searchUiV13: store.searchUiV13,
        proxy: store.proxy };
      store = { ...store, ...partial, ...mainOwned,
        settings: { ...DEFAULT_SETTINGS, ...(partial.settings || store.settings) } };
      if (Array.isArray(store.history) && store.history.length > 5000) store.history.length = 5000;
      if (Array.isArray(store.downloads)) {
        // Private-tab downloads are live UI only — never persisted,
        // even when a normal tab's save ships the whole state.
        store.downloads = store.downloads.filter((d) => d && !d.isPrivate).slice(0, 200);
      }
      if (!Array.isArray(store.readingList)) store.readingList = [];
      if (store.readingList.length > 2000) store.readingList.length = 2000;
      refreshShieldSets();
      saveStore();
      scheduleAutoSync();
    }
  } catch (err) { crashLog('save-state', err); }
});
ipcMain.handle('suggestions', (e, engine, query) =>
  isPrivateSender(e.sender) ? [] : fetchSuggestions(engine, query));

/* ---------------- Vero Search results (own UI) ----------------
 * Full results come from an official Search API with the user's own key:
 * Tavily (free, no card), Serper (free credits) or Brave (may require a
 * card). Keys are stored only through OS-backed safeStorage (DPAPI on
 * Windows); without it, a key lives in memory for this run and Settings
 * says so. No key: DuckDuckGo Instant Answer + Wikipedia.
 * Private windows may use the key; nothing is recorded. */
const searchKeyMemory = {}; // provider -> key (memory only if no encryption)
// Default search goes via the Vero proxy; no key ships in the app.
const SEARCH_PROXY_URL = 'https://vero-search.mdepu927.workers.dev';
function hasUserSearchKey(provider) {
  return !!(searchKeyMemory[provider] ||
    (store.searchApi.keys && store.searchApi.keys[provider]));
}
function activeProvider() {
  return searchData.PROVIDERS[store.searchApi.provider]
    ? store.searchApi.provider : 'tavily';
}
function readSearchKey(provider) {
  const id = searchData.PROVIDERS[provider] ? provider : activeProvider();
  if (searchKeyMemory[id]) return searchKeyMemory[id];
  try {
    const enc = store.searchApi.keys && store.searchApi.keys[id];
    if (enc && safeStorage.isEncryptionAvailable()) {
      searchKeyMemory[id] = safeStorage.decryptString(
        Buffer.from(enc, 'base64'));
      return searchKeyMemory[id];
    }
  } catch (e) { crashLog('search-key-read', e); }
  return '';
}
function searchKeyStatus() {
  let encryption = false;
  try { encryption = safeStorage.isEncryptionAvailable(); } catch (e) { /* ignore */ }
  const providers = {};
  for (const id of Object.keys(searchData.PROVIDERS)) {
    providers[id] = {
      hasKey: id === 'tavily' || !!readSearchKey(id),
      stored: !!(store.searchApi.keys && store.searchApi.keys[id]),
      userKey: hasUserSearchKey(id),
      builtIn: id === 'tavily' && !hasUserSearchKey(id)
    };
  }
  const provider = activeProvider();
  return {
    provider, providers, encryptionAvailable: encryption,
    hasKey: providers[provider].hasKey, stored: providers[provider].stored
  };
}
async function fetchJson(url, opts, ms) {
  const res = await fetchWithTimeout(url, opts, ms || 8000);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* non-JSON */ }
  return { ok: res.ok, status: res.status, json };
}
async function providerSearch(provider, key, query, category) {
  let r;
  if (provider === 'tavily') {
    const req = searchData.tavilyRequest(query, category);
    r = key ? await fetchJson(req.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        Authorization: 'Bearer ' + key
      },
      body: JSON.stringify(req.body)
    }, 12000) : await fetchJson(SEARCH_PROXY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, category })
    }, 12000);
    if (!r.ok) {
      const err = new Error('Tavily API error ' + r.status);
      err.status = r.status; throw err;
    }
    return searchData.normalizeTavily(r.json, category);
  }
  if (provider === 'serper') {
    const req = searchData.serperRequest(query, category);
    r = await fetchJson(req.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        'X-API-KEY': key
      },
      body: JSON.stringify(req.body)
    }, 12000);
    if (!r.ok) {
      const err = new Error('Serper API error ' + r.status);
      err.status = r.status; throw err;
    }
    return searchData.normalizeSerper(r.json, category);
  }
  r = await fetchJson(searchData.braveEndpoint(category, query), {
    headers: {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip',
      'X-Subscription-Token': key
    }
  }, 10000);
  if (!r.ok) {
    const err = new Error('Brave Search API error ' + r.status);
    err.status = r.status;
    throw err;
  }
  return searchData.normalizeBrave(r.json, category);
}
async function fallbackSearch(query) {
  const [ddg, wikiOpen] = await Promise.all([
    fetchJson(searchData.ddgEndpoint(query), {
      headers: { Accept: 'application/json', 'User-Agent': 'VBrowser/1.3' }
    }, 8000).then((r) => (r.ok ? r.json : null)).catch(() => null),
    fetchJson(searchData.wikiSearchEndpoint(query), {
      headers: { Accept: 'application/json', 'User-Agent': 'VBrowser/1.3' }
    }, 8000).then((r) => (r.ok ? r.json : null)).catch(() => null)
  ]);
  let summary = null;
  const topTitle = Array.isArray(wikiOpen) && Array.isArray(wikiOpen[1])
    ? wikiOpen[1][0] : '';
  if (topTitle) {
    summary = await fetchJson(searchData.wikiSummaryEndpoint(query, topTitle), {
      headers: { Accept: 'application/json', 'User-Agent': 'VBrowser/1.3' }
    }, 8000).then((r) => (r.ok ? r.json : null)).catch(() => null);
  }
  return searchData.normalizeFallback(ddg, wikiOpen, summary);
}
async function runSearch(query, category, isPrivate) {
  const q = String(query || '').trim().slice(0, 400);
  const cat = searchData.CATEGORIES.includes(category) ? category : 'all';
  if (!q) return { ok: false, error: 'empty' };
  const provider = activeProvider();
  const providerName = searchData.PROVIDERS[provider].name;
  const key = readSearchKey(provider);
  const relatedAllowed = !isPrivate || !!store.settings.privateSuggestions;
  const relatedP = relatedAllowed
    ? fetchSuggestions('brave', q).catch(() => []) : Promise.resolve([]);
  if ((key || provider === 'tavily') && searchData.providerSupports(provider, cat)) {
    try {
      const data = await providerSearch(provider, key, q, cat);
      const sug = await relatedP;
      const related = [...new Set([...(data.related || []), ...sug])]
        .filter((x) => x.toLowerCase() !== q.toLowerCase()).slice(0, 8);
      return { ok: true, source: provider + '-api', provider, providerName,
        category: cat, query: q,
        knowledge: data.knowledge, results: data.results, related };
    } catch (e) {
      // Honest degradation: say the key/API failed, still show the
      // no-key answer instead of a blank page.
      const data = cat === 'all' ? await fallbackSearch(q)
        : { knowledge: null, results: [] };
      return { ok: true, source: 'fallback', provider, providerName,
        category: cat, query: q,
        knowledge: data.knowledge, results: data.results,
        related: (await relatedP).slice(0, 8),
        keyError: key && (e.status === 401 || e.status === 403) ? 'invalid-key'
          : e.status === 429 ? 'rate-limit' : 'api-error' };
    }
  }
  if (cat !== 'all') {
    return { ok: true, source: 'fallback', provider, providerName,
      category: cat, query: q,
      knowledge: null, results: [], related: (await relatedP).slice(0, 8),
      limited: true, unsupported: !!key };
  }
  const data = await fallbackSearch(q);
  return { ok: true, source: 'fallback', provider, providerName,
    category: cat, query: q,
    knowledge: data.knowledge, results: data.results,
    related: (await relatedP).slice(0, 8) };
}
ipcMain.handle('search-results', (e, query, category) =>
  runSearch(query, category, isPrivateSender(e.sender))
    .catch(() => ({ ok: false, error: 'network' })));
ipcMain.handle('search-key-status', () => searchKeyStatus());
ipcMain.handle('search-provider-set', (e, provider) => {
  if (isPrivateSender(e.sender)) return { ok: false, error: 'private' };
  if (!searchData.PROVIDERS[provider]) return { ok: false, error: 'provider' };
  store.searchApi.provider = provider;
  saveStore();
  return { ok: true, ...searchKeyStatus() };
});
ipcMain.handle('search-key-set', (e, provider, key) => {
  if (isPrivateSender(e.sender)) return { ok: false, error: 'private' };
  // Back-compat: old callers passed only the key (Brave).
  if (key === undefined) { key = provider; provider = 'brave'; }
  if (!searchData.PROVIDERS[provider]) return { ok: false, error: 'provider' };
  const raw = String(key || '').trim();
  if (raw.length < 10 || raw.length > 300) return { ok: false, error: 'format' };
  searchKeyMemory[provider] = raw;
  store.searchApi.keys[provider] = '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      store.searchApi.keys[provider] =
        safeStorage.encryptString(raw).toString('base64');
    }
  } catch (err) { crashLog('search-key-store', err); }
  saveStore();
  return { ok: true, ...searchKeyStatus() };
});
ipcMain.handle('search-key-clear', (e, provider) => {
  if (isPrivateSender(e.sender)) return { ok: false, error: 'private' };
  const id = searchData.PROVIDERS[provider] ? provider : activeProvider();
  delete searchKeyMemory[id];
  store.searchApi.keys[id] = '';
  saveStore();
  return { ok: true, ...searchKeyStatus() };
});
ipcMain.handle('search-key-test', async (e, provider, key) => {
  if (isPrivateSender(e.sender)) return { ok: false, error: 'private' };
  if (key === undefined) { key = provider; provider = 'brave'; }
  if (!searchData.PROVIDERS[provider]) return { ok: false, error: 'provider' };
  const raw = String(key || '').trim() || readSearchKey(provider);
  if (!raw) return { ok: false, error: 'no-key' };
  try {
    const data = await providerSearch(provider, raw, 'Vero browser', 'all');
    return { ok: true, count: data.results.length };
  } catch (err) {
    return { ok: false, error: err.status === 401 || err.status === 403
      ? 'invalid-key' : err.status === 429 ? 'rate-limit' : 'api-error',
      status: err.status || 0 };
  }
});
ipcMain.handle('news', (e) => isPrivateSender(e.sender) ? [] : fetchNews());
ipcMain.handle('clipboard-text', (e) => isPrivateSender(e.sender) ? '' : clipboard.readText());
ipcMain.handle('blocklist-size', () => blocklist.size);
ipcMain.on('download-cancel', (e, id) => { const item = downloadItems.get(id); if (item) item.cancel(); });
ipcMain.on('open-path', (e, p) => { if (p) shell.openPath(p); });
ipcMain.on('show-in-folder', (e, p) => { if (p) shell.showItemInFolder(p); });
ipcMain.on('open-external', (e, url) => { if (url) shell.openExternal(url).catch(() => {}); });
ipcMain.handle('clear-data', async (e, what) => {
  const rec = recordForSender(e.sender);
  const ses = rec && rec.isPrivate && rec.partition
    ? session.fromPartition(rec.partition) : session.defaultSession;
  try {
    if (what.cookies) await ses.clearStorageData({ storages: ['cookies'] });
    if (what.cache) await ses.clearCache();
    if (what.siteData) await ses.clearStorageData();
  } catch (err) { /* report via return */ return false; }
  return true;
});
ipcMain.handle('app-version', () => app.getVersion());
/* Import bookmarks and settings: a Netscape bookmark HTML file as
 * exported by Chrome/Brave/Firefox/Edge. Bookmarks + folders merge
 * into the store (duplicates skipped); nothing else is read. */
ipcMain.handle('import-bookmarks-html', async (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Import is unavailable in private windows.');
  const rec = recordForSender(e.sender);
  const picked = await dialog.showOpenDialog(rec ? rec.win : win, {
    title: 'Import bookmarks and settings',
    properties: ['openFile'],
    filters: [{ name: 'Bookmark HTML file', extensions: ['html', 'htm'] },
      { name: 'All files', extensions: ['*'] }]
  });
  if (picked.canceled || !picked.filePaths.length) return null;
  const file = picked.filePaths[0];
  const stat = fs.statSync(file);
  if (stat.size > 32 * 1024 * 1024) throw new Error('That file is too large to be a bookmark export.');
  const parsed = bookmarkData.parseBookmarkHtml(fs.readFileSync(file, 'utf8'));
  if (!parsed.bookmarks.length) {
    throw new Error('No bookmarks found in that file. Export bookmarks as HTML from Chrome, Brave, Firefox or Edge first.');
  }
  const merged = bookmarkData.mergeBookmarks(store.bookmarks, store.folders, parsed);
  store.bookmarks = merged.bookmarks;
  store.folders = merged.folders;
  saveStore();
  return { added: merged.added, found: parsed.bookmarks.length,
    bookmarks: store.bookmarks, folders: store.folders };
});
/* Guest preload (all frames): path for the renderer to attach, config
 * for the preload itself, and live setting-toggle broadcast to every
 * guest frame (iframes included). */
ipcMain.handle('guest-preload-path', () => path.join(__dirname, 'guest-preload.js'));
ipcMain.handle('vantor-guest-config', (e) => {
  const rec = recordForGuest(e.sender.id);
  const isPrivate = rec ? !!rec.isPrivate
    : e.sender.session !== session.defaultSession;
  let topBlocked = false;
  try { topBlocked = mediaHostBlocked(new URL(e.sender.getURL()).hostname); }
  catch (err) { /* about:blank etc. */ }
  return {
    enabled: store.settings.videoDownloadButton !== false,
    accent: isPrivate ? '#a78bfa' : (store.settings.accent || '#38bdf8'),
    private: isPrivate,
    topBlocked
  };
});
ipcMain.on('video-button-setting', (e, enabled) => {
  const rec = recordForSender(e.sender);
  if (!(rec && rec.isPrivate)) {
    store.settings.videoDownloadButton = !!enabled;
    saveStore();
  }
  for (const [guestId, hostId] of guestOwner) {
    if (rec && rec.isPrivate && hostId !== e.sender.id) continue;
    const guest = webContents.fromId(guestId);
    if (!guest || guest.isDestroyed()) continue;
    try {
      for (const frame of guest.mainFrame.framesInSubtree) {
        try { frame.send('vantor-dl-config', { enabled: !!enabled }); }
        catch (err) { /* frame gone */ }
        // Subframe copies listen via the shim handler instead.
        try {
          frame.executeJavaScript(
            'window.__vantorDlCfg&&window.__vantorDlCfg(null,{enabled:' +
            (!!enabled) + '})').catch(() => {});
        } catch (err) { /* frame gone */ }
        if (enabled && frame !== guest.mainFrame) {
          injectVideoButtonFrame(guest, frame);
        }
      }
    } catch (err) { /* guest gone */ }
  }
});
ipcMain.on('clear-private', async (e) => {
  try {
    const rec = recordForSender(e.sender);
    const ses = session.fromPartition(
      rec && rec.isPrivate && rec.partition ? rec.partition : 'vantor-private');
    await ses.clearStorageData();
    await ses.clearCache();
  } catch (e) { /* private data is in-memory anyway */ }
});


/* ---------------- extensions + sync IPC ---------------- */
ipcMain.handle('extensions-list', (e) =>
  isPrivateSender(e.sender) ? [] : publicExtensions());
ipcMain.handle('extensions-add', async (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Extensions are unavailable in private windows.');
  const rec = recordForSender(e.sender);
  const picked = await dialog.showOpenDialog(rec ? rec.win : win, {
    title: 'Choose an unpacked extension folder',
    properties: ['openDirectory']
  });
  if (picked.canceled || !picked.filePaths.length) return publicExtensions();
  const extPath = picked.filePaths[0];
  const manifest = extensionManifest(extPath);
  let record = (store.extensions || []).find((x) => x.path === extPath);
  if (!record) {
    record = extensionRecord(extPath, manifest, null);
    store.extensions.push(record);
  } else {
    Object.assign(record, extensionRecord(extPath, manifest, record));
  }
  await setExtensionEnabled(record, true);
  return publicExtensions();
});
ipcMain.handle('extensions-set-enabled', async (e, id, enabled) => {
  if (isPrivateSender(e.sender)) throw new Error('Extensions are unavailable in private windows.');
  const record = (store.extensions || []).find((x) => x.id === id);
  if (!record) throw new Error('Extension not found.');
  await setExtensionEnabled(record, !!enabled);
  return publicExtensions();
});
ipcMain.handle('extensions-remove', async (e, id) => {
  if (isPrivateSender(e.sender)) throw new Error('Extensions are unavailable in private windows.');
  const record = (store.extensions || []).find((x) => x.id === id);
  if (record && loadedExtensions.has(record.id)) {
    try { session.defaultSession.removeExtension(loadedExtensions.get(record.id).id); }
    catch (err) { /* already gone */ }
    loadedExtensions.delete(record.id);
  }
  store.extensions = (store.extensions || []).filter((x) => x.id !== id);
  saveStore(); broadcastExtensions();
  return publicExtensions();
});
ipcMain.handle('extensions-open-options', (e, id) => {
  if (isPrivateSender(e.sender)) return false;
  const record = (store.extensions || []).find((x) => x.id === id);
  if (!record || !record.electronId || !record.options) return false;
  e.sender.send('open-tab', {
    url: 'chrome-extension://' + record.electronId + '/' +
      String(record.options).replace(/^\/+/, '')
  });
  return true;
});

ipcMain.handle('sync-status', (e) => isPrivateSender(e.sender)
  ? { enabled: false, hasCode: false, codeStored: false, includeHistory: false,
      auto: false, lastSyncAt: 0, lastStatus: 'Unavailable in private windows',
      lastDirection: '' }
  : syncStatus());
ipcMain.handle('sync-generate', (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  const code = syncCrypto.generateSyncCode();
  const status = storeSyncCode(code);
  setSyncStatus('Sync code created', '');
  return { code, status };
});
ipcMain.handle('sync-connect', (e, code) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  const raw = syncCrypto.normalizeSyncCode(code);
  if (raw.length < 16) throw new Error('Enter the full sync code.');
  const status = storeSyncCode(raw);
  setSyncStatus('Sync code saved', '');
  return status;
});
ipcMain.handle('sync-show-code', (e) => {
  if (isPrivateSender(e.sender)) return '';
  const code = readSyncCode();
  return code ? syncCrypto.formatSyncCode(code) : '';
});
ipcMain.handle('sync-options', (e, opts) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  if (opts && typeof opts === 'object') {
    if (opts.includeHistory !== undefined) store.sync.includeHistory = !!opts.includeHistory;
    if (opts.auto !== undefined) store.sync.auto = !!opts.auto;
  }
  saveStore();
  return syncStatus();
});
ipcMain.handle('sync-disconnect', (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  syncCodeMemory = '';
  store.sync = { ...store.sync, enabled: false, codeEnc: '', auto: false,
    lastStatus: 'Not set up', lastDirection: '' };
  saveStore();
  return syncStatus();
});
ipcMain.handle('sync-push', async (e, openTabs) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  try { return await syncPush(openTabs, false); }
  catch (err) { setSyncStatus(String((err && err.message) || err), 'push'); throw err; }
});
ipcMain.handle('sync-pull', async (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  try { return await syncPull(); }
  catch (err) { setSyncStatus(String((err && err.message) || err), 'pull'); throw err; }
});
ipcMain.handle('sync-export', async (e, openTabs) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  const code = readSyncCode();
  if (!code) throw new Error('Set up a sync code first.');
  const rec = recordForSender(e.sender);
  const picked = await dialog.showSaveDialog(rec ? rec.win : win, {
    title: 'Export encrypted Vero sync file',
    defaultPath: 'vantor-sync.vantorsync',
    filters: [{ name: 'Vero sync', extensions: ['vantorsync'] }]
  });
  if (picked.canceled || !picked.filePath) return { cancelled: true, status: syncStatus() };
  const envelope = syncCrypto.encryptPayload(code, buildSyncPayload(openTabs));
  fs.writeFileSync(picked.filePath, JSON.stringify(envelope, null, 2));
  store.sync.lastSyncAt = Date.now();
  setSyncStatus('Encrypted sync file exported', 'export');
  return { cancelled: false, status: syncStatus() };
});
ipcMain.handle('sync-import', async (e) => {
  if (isPrivateSender(e.sender)) throw new Error('Sync is unavailable in private windows.');
  const code = readSyncCode();
  if (!code) throw new Error('Enter the sync code first.');
  const rec = recordForSender(e.sender);
  const picked = await dialog.showOpenDialog(rec ? rec.win : win, {
    title: 'Import encrypted Vero sync file',
    properties: ['openFile'],
    filters: [{ name: 'Vero sync', extensions: ['vantorsync', 'json'] }]
  });
  if (picked.canceled || !picked.filePaths.length) {
    return { cancelled: true, status: syncStatus(), openTabs: [] };
  }
  const envelope = JSON.parse(fs.readFileSync(picked.filePaths[0], 'utf8'));
  const payload = syncCrypto.decryptEnvelope(code, envelope);
  const openTabs = mergeSyncPayload(payload);
  store.sync.lastSyncAt = Date.now();
  setSyncStatus('Encrypted sync file imported', 'import');
  return { cancelled: false, status: syncStatus(), openTabs };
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
    const name = 'V-browser-screenshot-' + new Date().toISOString().replace(/[:.]/g, '-') + '.png';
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
ipcMain.handle('vault-available', () => { try { return safeStorage.isEncryptionAvailable(); } catch (e) { crashLog('vault-available', e); return false; } });
ipcMain.handle('vault-list', (e) => isPrivateSender(e.sender) ? [] :
  loadVault().map((v) => ({ site: v.site, username: v.username })));
ipcMain.handle('vault-add', (e, entry) => {
  if (isPrivateSender(e.sender)) return false;
  try {
  if (!safeStorage.isEncryptionAvailable()) return false;
  const list = loadVault();
  list.push({
    site: String(entry.site || ''), username: String(entry.username || ''),
    secret: safeStorage.encryptString(String(entry.password || '')).toString('base64')
  });
  saveVault(list);
  return true;
  } catch (err) { crashLog('vault-add', err); return false; }
});
ipcMain.handle('vault-reveal', (e, index) => {
  if (isPrivateSender(e.sender)) return null;
  const list = loadVault();
  if (!list[index]) return null;
  try { return safeStorage.decryptString(Buffer.from(list[index].secret, 'base64')); }
  catch (err) { return null; }
});
ipcMain.handle('vault-delete', (e, index) => {
  if (isPrivateSender(e.sender)) return false;
  const list = loadVault();
  list.splice(index, 1);
  saveVault(list);
  return true;
});

/* ---------------- fast download manager ----------------
 * Multi-connection range downloads for direct file URLs only.
 * No streaming-service extraction: HLS/DASH manifests and known
 * streaming hosts are refused. Private-window downloads save the
 * file but are never recorded in the downloads state file. */
const DL_EXTS = ['mp4','webm','mkv','mov','avi','mp3','m4a','ogg','wav','flac',
  'zip','rar','7z','tar','gz','pdf','exe','msi','apk','iso','dmg','bin','epub'];
const DL_BLOCKED_HOSTS = ['youtube.com','youtu.be','googlevideo.com','vimeo.com',
  'twitch.tv','netflix.com','hotstar.com','primevideo.com','disneyplus.com'];
function dlUrlAllowed(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch (e) { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const host = u.hostname.toLowerCase();
  if (DL_BLOCKED_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return false;
  if (/\.(m3u8|mpd)(\?|$)/i.test(u.pathname + u.search)) return false;
  return true;
}
function dlExtOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]{2,5})(\?|$)/);
  return m ? m[1] : '';
}
const dlStatePath = () => path.join(app.getPath('userData'), 'vantor-downloads.json');
const dlItems = new Map(); // id -> item (runtime fields prefixed _)
function dlPublic(it) {
  return { id: it.id, url: it.isPrivate ? '' : it.url, filename: it.filename,
    path: it.path, total: it.total, received: it.received, state: it.state,
    speed: it.speed || 0, eta: it.eta || 0, connections: it.connections || 1,
    isPrivate: !!it.isPrivate, time: it.time, error: it.error || '' };
}
function dlBroadcast(it) {
  const data = dlPublic(it);
  if (it.isPrivate) {
    const r = it.ownerId && windows.get(it.ownerId);
    if (r && !r.win.isDestroyed()) {
      try { r.win.webContents.send('download-manager', data); } catch (e) { /* ignore */ }
    }
    return;
  }
  for (const r of windows.values()) {
    if (!r.isPrivate && !r.win.isDestroyed()) {
      try { r.win.webContents.send('download-manager', data); } catch (e) { /* ignore */ }
    }
  }
}
function dlPersist() {
  try {
    const list = [...dlItems.values()].filter((i) => !i.isPrivate).map((i) => ({
      id: i.id, url: i.url, filename: i.filename, path: i.path, total: i.total,
      received: i.received, state: i.state === 'downloading' ? 'paused' : i.state,
      connections: i.connections, segments: i.segments, time: i.time,
      headers: i.headers || {}
    }));
    fs.writeFileSync(dlStatePath(), JSON.stringify(list.slice(0, 100)));
  } catch (e) { /* ignore */ }
}
function dlLoad() {
  try {
    for (const raw of JSON.parse(fs.readFileSync(dlStatePath(), 'utf8'))) {
      dlItems.set(raw.id, { ...raw, speed: 0, eta: 0, isPrivate: false,
        state: raw.state === 'downloading' ? 'paused' : raw.state, _reqs: [] });
    }
  } catch (e) { /* first run */ }
}
function dlUniquePath(dir, filename) {
  let name = filename, savePath = path.join(dir, name);
  if (fs.existsSync(savePath)) {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    let n = 1;
    while (fs.existsSync(path.join(dir, base + ' (' + n + ')' + ext))) n++;
    name = base + ' (' + n + ')' + ext;
    savePath = path.join(dir, name);
  }
  return { name, savePath };
}
function dlRequest(url, headers, redirects) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers }, (res) => {
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if ((redirects || 0) >= 6) return reject(new Error('Too many redirects'));
        // A redirect must not smuggle the download onto a streaming
        // host or an HLS/DASH manifest the first URL passed as clean.
        let target = '';
        try { target = new URL(res.headers.location, url).toString(); } catch (e) { /* below */ }
        if (!target || !dlUrlAllowed(target)) {
          return reject(new Error('That file cannot be downloaded directly'));
        }
        return resolve(dlRequest(new URL(res.headers.location, url).toString(),
          headers, (redirects || 0) + 1));
      }
      resolve({ res, req });
    });
    req.setTimeout(60000, () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}
async function dlProbe(it) {
  const headers = { ...(it.headers || {}), Range: 'bytes=0-0' };
  const { res } = await dlRequest(it.url, headers);
  const range = res.headers['content-range'] || '';
  const m = range.match(/\/(\d+)$/);
  const total = m ? Number(m[1]) : Number(res.headers['content-length'] || 0);
  const ranges = res.statusCode === 206 && !!m;
  res.resume();
  return { total, ranges };
}
function dlUpdateSpeed(it) {
  const now = Date.now();
  const dt = (now - (it._speedAt || now)) / 1000;
  if (dt >= 0.5) {
    const inst = (it.received - (it._speedBytes || 0)) / dt;
    it.speed = it.speed ? Math.round(it.speed * 0.6 + inst * 0.4) : Math.round(inst);
    it._speedAt = now; it._speedBytes = it.received;
    it.eta = it.speed > 0 && it.total > it.received
      ? Math.round((it.total - it.received) / it.speed) : 0;
  }
}
async function dlRun(it) {
  if (it.state === 'downloading') return;
  it.state = 'downloading'; it.error = '';
  it._reqs = []; it._speedAt = Date.now(); it._speedBytes = it.received;
  dlBroadcast(it);
  try {
    if (!it.total || !it.segments) {
      const probe = await dlProbe(it);
      it.total = probe.total;
      const conns = probe.ranges && it.total > 2 * 1024 * 1024 ? 8 : 1;
      it.connections = conns;
      it.segments = [];
      if (conns === 1) {
        it.segments.push({ start: 0, end: it.total ? it.total - 1 : -1, done: 0 });
      } else {
        const size = Math.ceil(it.total / conns);
        for (let i = 0; i < conns; i++) {
          const start = i * size;
          const end = Math.min(it.total - 1, start + size - 1);
          if (start <= end) it.segments.push({ start, end, done: 0 });
        }
      }
      // Preallocate so segment writes land at the right offsets.
      const fd = fs.openSync(it.path, 'w');
      if (it.total) fs.ftruncateSync(fd, it.total);
      fs.closeSync(fd);
      it.received = 0;
    }
    const fd = fs.openSync(it.path, 'r+');
    it._fd = fd;
    let lastBroadcast = 0;
    const segmentJob = async (seg) => {
      while (seg.done <= seg.end - seg.start) {
        if (it.state !== 'downloading') return;
        const from = seg.start + seg.done;
        const headers = { ...(it.headers || {}) };
        if (it.connections > 1 || seg.done > 0) {
          headers.Range = 'bytes=' + from + '-' + seg.end;
        }
        const { res, req } = await dlRequest(it.url, headers);
        it._reqs.push(req);
        if (res.statusCode !== 200 && res.statusCode !== 206) {
          res.resume();
          throw new Error('Download failed (HTTP ' + res.statusCode + ')');
        }
        if (seg.done > 0 && res.statusCode === 200 && it.connections === 1) {
          // Server ignored the range: restart this segment from zero.
          it.received -= seg.done; seg.done = 0;
        }
        await new Promise((resolve, reject) => {
          res.on('data', (chunk) => {
            if (it.state !== 'downloading') { req.destroy(); return; }
            try {
              fs.writeSync(fd, chunk, 0, chunk.length, seg.start + seg.done);
            } catch (e) { req.destroy(e); return; }
            seg.done += chunk.length;
            it.received += chunk.length;
            dlUpdateSpeed(it);
            const now = Date.now();
            if (now - lastBroadcast > 300) { lastBroadcast = now; dlBroadcast(it); }
          });
          res.on('end', resolve);
          res.on('error', reject);
          req.on('error', reject);
        });
        if (it.state !== 'downloading') return;
        if (seg.done > seg.end - seg.start) break;
        // Short read: loop re-requests the remainder (resume within run).
        if (res.complete === false) continue;
        break;
      }
    };
    await Promise.all(it.segments.map(segmentJob));
    try { fs.closeSync(fd); } catch (e) { /* ignore */ }
    it._fd = null;
    if (it.state !== 'downloading') { dlPersist(); dlBroadcast(it); return; }
    if (it.total && it.received < it.total) throw new Error('Download incomplete');
    it.state = 'completed'; it.speed = 0; it.eta = 0;
    if (!it.total) it.total = it.received;
  } catch (e) {
    if (it._fd) { try { fs.closeSync(it._fd); } catch (err) { /* ignore */ } it._fd = null; }
    if (it.state === 'downloading') {
      it.state = 'interrupted';
      it.error = String((e && e.message) || e);
    }
  }
  dlPersist(); dlBroadcast(it);
}
async function dlStart(opts) {
  if (!dlUrlAllowed(opts.url)) return null;
  let filename = opts.filename || '';
  if (!filename) {
    try { filename = decodeURIComponent(new URL(opts.url).pathname.split('/').pop() || 'download'); }
    catch (e) { filename = 'download'; }
  }
  filename = filename.replace(/[\\/:*?"<>|]/g, '_') || 'download';
  const { name, savePath } = dlUniquePath(app.getPath('downloads'), filename);
  const headers = { 'User-Agent': opts.userAgent || ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) VBrowser/' + app.getVersion()) };
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.referer) headers.Referer = opts.referer;
  const it = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    url: opts.url, filename: name, path: savePath, total: 0, received: 0,
    state: 'paused', speed: 0, eta: 0, connections: 1, segments: null,
    isPrivate: !!opts.isPrivate, ownerId: opts.ownerId || null,
    time: Date.now(), headers, _reqs: []
  };
  dlItems.set(it.id, it);
  dlPersist(); dlBroadcast(it);
  dlRun(it);
  return dlPublic(it);
}
function dlPause(it) {
  if (it.state !== 'downloading') return;
  it.state = 'paused'; it.speed = 0; it.eta = 0;
  for (const r of it._reqs || []) { try { r.destroy(); } catch (e) { /* ignore */ } }
  it._reqs = [];
  dlPersist(); dlBroadcast(it);
}
ipcMain.handle('downloads-list', (e) => {
  const rec = recordForSender(e.sender);
  return [...dlItems.values()]
    .filter((i) => rec && rec.isPrivate ? (i.isPrivate && i.ownerId === e.sender.id) : !i.isPrivate)
    .sort((a, b) => b.time - a.time).map(dlPublic);
});
ipcMain.handle('download-start', async (e, opts) => {
  const rec = recordForSender(e.sender);
  if (!opts || !dlUrlAllowed(opts.url)) return null;
  try {
    if (opts.referer && mediaHostBlocked(new URL(opts.referer).hostname)) return null;
  } catch (err) { /* unparsable referer: url check above already passed */ }
  let cookie = '';
  try {
    const ses = rec && rec.isPrivate && rec.partition
      ? session.fromPartition(rec.partition)
      : (opts && opts.privateTab ? session.fromPartition('vantor-private') : session.defaultSession);
    const cookies = await ses.cookies.get({ url: opts.url });
    cookie = cookies.map((c) => c.name + '=' + c.value).join('; ');
  } catch (err) { /* proceed without cookies */ }
  return dlStart({ url: opts.url, filename: opts.filename, referer: opts.referer,
    cookie, isPrivate: !!(rec && rec.isPrivate) || !!(opts && opts.privateTab),
    ownerId: e.sender.id });
});
ipcMain.on('download-pause', (e, id) => { const it = dlItems.get(id); if (it) dlPause(it); });
ipcMain.on('download-resume', (e, id) => { const it = dlItems.get(id); if (it) dlRun(it); });
ipcMain.on('download-cancel-manager', (e, id) => {
  const it = dlItems.get(id); if (!it) return;
  it.state = 'cancelled';
  for (const r of it._reqs || []) { try { r.destroy(); } catch (err) { /* ignore */ } }
  dlPersist(); dlBroadcast(it);
});
ipcMain.on('download-remove-manager', (e, id) => {
  dlItems.delete(id); dlPersist();
});
ipcMain.on('downloads-clear-completed', () => {
  for (const [id, it] of dlItems) {
    if (!it.isPrivate && it.state !== 'downloading') dlItems.delete(id);
  }
  dlPersist();
});

/* ---------------- downloads library (folder view) ----------------
 * Lists the real files in the OS download folder so they can be
 * opened, played in Vero, revealed or deleted from the Downloads
 * page. A private window only ever sees files it downloaded itself
 * this session. Deleting goes to the Recycle Bin (shell.trashItem)
 * and is refused for anything outside the download folder or still
 * downloading. */
const LIBRARY_MEDIA_EXTS = ['mp4','webm','mkv','mov','avi','mp3','m4a','ogg','wav','flac'];
function libraryEntry(full, name) {
  try {
    const st = fs.statSync(full);
    const ext = st.isDirectory() ? '' : dlExtOf(name);
    return { name, path: full, size: st.isDirectory() ? 0 : st.size,
      mtime: st.mtimeMs, isDir: st.isDirectory(), ext,
      media: LIBRARY_MEDIA_EXTS.includes(ext) };
  } catch (e) { return null; }
}
ipcMain.handle('downloads-library', (e) => {
  const dir = app.getPath('downloads');
  const rec = recordForSender(e.sender);
  if (rec && rec.isPrivate) {
    const mine = new Set(privateDownloadFiles.get(e.sender.id) || []);
    for (const it of dlItems.values()) {
      if (it.isPrivate && it.ownerId === e.sender.id && it.state === 'completed') {
        mine.add(it.path);
      }
    }
    return { dir: '', private: true,
      files: [...mine].map((f) => libraryEntry(f, path.basename(f)))
        .filter(Boolean).sort((a, b) => b.mtime - a.mtime) };
  }
  let names = [];
  try { names = fs.readdirSync(dir); } catch (err) { names = []; }
  const files = names
    .map((name) => libraryEntry(path.join(dir, name), name))
    .filter(Boolean)
    .sort((a, b) => (b.isDir - a.isDir) || (b.mtime - a.mtime))
    .slice(0, 500);
  return { dir, private: false, files };
});
ipcMain.handle('downloads-delete-file', async (e, target) => {
  const dir = path.resolve(app.getPath('downloads'));
  const full = path.resolve(String(target || ''));
  const rec = recordForSender(e.sender);
  if (rec && rec.isPrivate) {
    const mine = privateDownloadFiles.get(e.sender.id) || new Set();
    const owned = mine.has(full) || [...dlItems.values()].some((it) =>
      it.isPrivate && it.ownerId === e.sender.id && path.resolve(it.path) === full);
    if (!owned) return { ok: false, error: 'That file is not a private download from this window.' };
  } else if (full !== dir && !full.startsWith(dir + path.sep)) {
    return { ok: false, error: 'Only files in the download folder can be deleted here.' };
  }
  if (full === dir) return { ok: false, error: 'The download folder itself cannot be deleted.' };
  for (const it of dlItems.values()) {
    if (it.state === 'downloading' && path.resolve(it.path) === full) {
      return { ok: false, error: 'That file is still downloading.' };
    }
  }
  try {
    await shell.trashItem(full);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'Could not delete that file.' };
  }
});

/* ---------------- VPN (VPN Gate + OpenVPN) & manual proxy ----------------
 * VPN Gate servers are OpenVPN servers run by volunteers. There is
 * no fake "connected": Vero only reports connected when a real
 * openvpn process it launched prints "Initialization Sequence
 * Completed". If OpenVPN is not installed, the user gets a clear
 * message and can download the .ovpn config to use elsewhere.
 * A system OpenVPN tunnel covers normal and private windows alike.
 * The manual SOCKS5/HTTP proxy is separate and applies per session
 * (normal + private) via session.setProxy. */
const VPN_GATE_URL = 'https://www.vpngate.net/api/iphone/';
let vpnServers = [];
let vpnFetchedAt = 0;
let vpnProc = null;
let vpnConfigPath = '';
let vpnState = { state: 'disconnected', serverId: '', country: '',
  hostName: '', logTail: [], error: '' };
let freeState = { state: 'disconnected', country: '', countryShort: '', ip: '', ping: 0, error: '' };
let freeServers = []; let freeFetchedAt = 0;
function broadcastVpn() {
  for (const r of windows.values()) {
    if (!r.win.isDestroyed()) {
      try { r.win.webContents.send('vpn-status', vpnStatus()); } catch (e) { /* gone */ }
    }
  }
}
function findOpenVpn() {
  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\OpenVPN\\bin\\openvpn.exe',
      'C:\\Program Files (x86)\\OpenVPN\\bin\\openvpn.exe',
      'C:\\Program Files\\OpenVPN Connect\\openvpn.exe');
  }
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, process.platform === 'win32' ? 'openvpn.exe' : 'openvpn'));
  }
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (e) { /* ignore */ }
  }
  return '';
}
function vpnStatus() {
  const bin = findOpenVpn();
  return { openvpnFound: !!bin, openvpnPath: bin,
    connection: { ...vpnState }, proxy: store.proxy, free: { ...freeState },
    serverCount: vpnServers.length, fetchedAt: vpnFetchedAt };
}
async function fetchVpnServers(force) {
  if (!force && vpnServers.length && Date.now() - vpnFetchedAt < 10 * 60 * 1000) {
    return vpnServers;
  }
  const res = await fetchWithTimeout(VPN_GATE_URL, {
    headers: { 'User-Agent': 'Vero/' + app.getVersion(), Accept: 'text/plain' }
  }, 30000);
  if (!res.ok) throw new Error('VPN Gate list failed (HTTP ' + res.status + ')');
  const parsed = vpnData.parseVpnGateCsv(await res.text());
  if (!parsed.length) throw new Error('VPN Gate returned no usable servers.');
  vpnServers = parsed;
  vpnFetchedAt = Date.now();
  return vpnServers;
}
function vpnLog(line) {
  const clean = String(line || '').trim();
  if (!clean) return;
  vpnState.logTail = [...vpnState.logTail, clean].slice(-8);
  if (/Initialization Sequence Completed/i.test(clean)) {
    vpnState.state = 'connected'; vpnState.error = '';
  } else if (/AUTH_FAILED|TLS Error|Cannot open TUN|exiting due to fatal error/i.test(clean)) {
    if (vpnState.state !== 'connected') {
      vpnState.state = 'failed';
      vpnState.error = clean.slice(0, 200);
    }
  }
  broadcastVpn();
}
function stopVpn() {
  if (vpnConfigPath) {
    try { fs.unlinkSync(vpnConfigPath); } catch (e) { /* already gone */ }
    vpnConfigPath = '';
  }
  if (vpnProc) {
    try { vpnProc.kill(); } catch (e) { /* already gone */ }
    vpnProc = null;
  }
  vpnState = { state: 'disconnected', serverId: '', country: '',
    hostName: '', logTail: vpnState.logTail, error: '' };
  broadcastVpn();
}
ipcMain.handle('vpn-status', () => vpnStatus());
ipcMain.handle('vpn-servers', async (e, force) => {
  const list = await fetchVpnServers(!!force);
  return { servers: list.map(vpnData.publicServer), fetchedAt: vpnFetchedAt,
    status: vpnStatus() };
});
ipcMain.handle('vpn-connect', async (e, serverId) => {
  const server = vpnServers.find((x) => x.id === serverId);
  if (!server) return { ok: false, error: 'Refresh the server list first.' };
  const bin = findOpenVpn();
  if (!bin) {
    return { ok: false, reason: 'no-openvpn',
      error: 'OpenVPN is not installed on this PC, so Vero cannot connect. ' +
        'Install OpenVPN (openvpn.net), or download the config file and use it in another OpenVPN app.' };
  }
  stopVpn();
  // Temp config only (deleted on disconnect/exit) so connecting from
  // a private window leaves no server record in the profile.
  const safeName = server.hostName.replace(/[^a-z0-9.-]/gi, '_');
  const configPath = path.join(app.getPath('temp'), 'vero-vpn-' + safeName + '.ovpn');
  vpnConfigPath = configPath;
  fs.writeFileSync(configPath,
    Buffer.from(server.configBase64, 'base64').toString('utf8'));
  vpnState = { state: 'connecting', serverId: server.id,
    country: server.country, hostName: server.hostName, logTail: [], error: '' };
  broadcastVpn();
  try {
    vpnProc = spawn(bin, ['--config', configPath, '--verb', '3'],
      { windowsHide: true });
  } catch (err) {
    vpnState.state = 'failed';
    vpnState.error = String((err && err.message) || err);
    broadcastVpn();
    return { ok: false, error: vpnState.error };
  }
  const onData = (buf) => String(buf).split(/\r?\n/).forEach(vpnLog);
  vpnProc.stdout.on('data', onData);
  vpnProc.stderr.on('data', onData);
  vpnProc.on('error', (err) => {
    vpnState.state = 'failed';
    vpnState.error = String((err && err.message) || err) +
      ' — on Windows OpenVPN may need administrator rights and the TAP/Wintun driver.';
    vpnProc = null; broadcastVpn();
  });
  vpnProc.on('exit', (code) => {
    const was = vpnState.state;
    vpnProc = null;
    if (was === 'connecting' || was === 'connected') {
      vpnState.state = was === 'connected' ? 'disconnected' : 'failed';
      if (was === 'connecting' && !vpnState.error) {
        vpnState.error = 'OpenVPN exited (code ' + code + '). On Windows it may ' +
          'need administrator rights and the TAP/Wintun driver; try another server.';
      }
    }
    broadcastVpn();
  });
  return { ok: true, status: vpnStatus() };
});
ipcMain.handle('vpn-disconnect', () => { stopVpn(); freeProxy = null;
  freeState = { state: 'disconnected', country: '', countryShort: '', ip: '', ping: 0, error: '' };
  applyProxyAll(); broadcastVpn(); return vpnStatus(); });
ipcMain.handle('vpn-download-config', async (e, serverId) => {
  const server = vpnServers.find((x) => x.id === serverId);
  if (!server) return { ok: false, error: 'Refresh the server list first.' };
  const rec = recordForSender(e.sender);
  const safeName = server.hostName.replace(/[^a-z0-9.-]/gi, '_');
  const picked = await dialog.showSaveDialog(rec ? rec.win : win, {
    title: 'Save OpenVPN config',
    defaultPath: path.join(app.getPath('downloads'), safeName + '.ovpn'),
    filters: [{ name: 'OpenVPN config', extensions: ['ovpn'] }]
  });
  if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
  fs.writeFileSync(picked.filePath,
    Buffer.from(server.configBase64, 'base64').toString('utf8'));
  return { ok: true, path: picked.filePath };
});
let freeProxy = null; // {mode:'socks5',host,port,country,ip} when built-in VPN on
function applyProxyTo(ses) {
  try {
    const rules = vpnData.proxyRules(freeProxy || store.proxy);
    const cfg = rules
      ? { proxyRules: rules, proxyBypassRules: '<local>' }
      : { mode: 'direct' };
    const r = ses.setProxy(cfg);
    if (r && r.catch) r.catch(() => {});
  } catch (e) { crashLog('setProxy', e); }
}
function applyProxyAll() {
  applyProxyTo(session.defaultSession);
  applyProxyTo(session.fromPartition('vantor-private'));
  for (const r of windows.values()) {
    if (r.isPrivate && r.partition) applyProxyTo(session.fromPartition(r.partition));
  }
}

/* ---- Built-in free VPN (Brave-style, one tap, nothing to install) ----
 * Live free SOCKS5 servers (ProxyScrape). Connect tries servers in
 * turn, routes Vero sessions (normal + private) through the server,
 * and only reports Connected after an IP check through the tunnel
 * proves traffic exits at a different IP. Browser traffic only —
 * not system-wide; the UI says so honestly. */
const FREE_VPN_URL = 'https://api.proxyscrape.com/v4/free-proxy-list/get' +
  '?request=display_proxies&protocol=socks5&proxy_format=protocolipport&format=json';
async function fetchFreeServers(force) {
  if (!force && freeServers.length && Date.now() - freeFetchedAt < 10 * 60 * 1000) return freeServers;
  const res = await fetchWithTimeout(FREE_VPN_URL,
    { headers: { 'User-Agent': 'Vero/' + app.getVersion(), Accept: 'application/json' } }, 30000);
  if (!res.ok) throw new Error('Free server list failed (HTTP ' + res.status + ')');
  const parsed = vpnData.parseFreeProxies(await res.json());
  if (!parsed.length) throw new Error('No free servers available right now.');
  freeServers = parsed; freeFetchedAt = Date.now();
  return freeServers;
}
async function currentIp() {
  const res = await fetchWithTimeout('https://api.ipify.org?format=json', {}, 10000);
  if (!res.ok) throw new Error('IP check failed');
  const j = await res.json();
  return String(j.ip || '');
}
ipcMain.handle('vpn-free-servers', async (e, force) => {
  const list = await fetchFreeServers(!!force);
  return { countries: vpnData.groupByCountry(list), total: list.length,
    fetchedAt: freeFetchedAt, status: vpnStatus() };
});
ipcMain.handle('vpn-free-connect', async (e, country) => {
  let list;
  try { list = await fetchFreeServers(false); }
  catch (err) { return { ok: false, error: String(err.message || err) }; }
  const pool = (country ? list.filter((x) => x.country === country) : list)
    .filter((x) => x.uptime >= 50).slice(0, 10);
  const candidates = pool.length ? pool : list.slice(0, 10);
  let baseline = '';
  try { baseline = await currentIp(); } catch (err) { /* proceed */ }
  freeState = { state: 'connecting', country: country || '', countryShort: '', ip: '', ping: 0, error: '' };
  broadcastVpn();
  for (const srv of candidates) {
    freeProxy = { mode: 'socks5', host: srv.ip, port: srv.port };
    applyProxyAll();
    // give Chromium a moment to pick up the new proxy
    await new Promise((r) => setTimeout(r, 600));
    try {
      const ip = await currentIp();
      if (ip && ip !== baseline) {
        freeState = { state: 'connected', country: srv.country,
          countryShort: srv.countryShort, ip, ping: srv.ping, error: '' };
        broadcastVpn();
        return { ok: true, status: vpnStatus() };
      }
    } catch (err) { /* dead server, try next */ }
  }
  freeProxy = null; applyProxyAll();
  freeState = { state: 'failed', country: country || '', countryShort: '', ip: '', ping: 0,
    error: 'Free servers did not respond. Tap Connect again or pick another country.' };
  broadcastVpn();
  return { ok: false, error: freeState.error, status: vpnStatus() };
});
ipcMain.handle('proxy-set', async (e, input) => {
  const v = vpnData.validateProxy(input || {});
  if (!v.ok) return { ok: false, error: v.error };
  store.proxy = v.proxy;
  saveStore();
  applyProxyAll();
  broadcastVpn();
  return { ok: true, status: vpnStatus() };
});
app.on('before-quit', () => { if (vpnProc) { try { vpnProc.kill(); } catch (e) { /* ignore */ } } });
