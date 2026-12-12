'use strict';
/* Vero for Windows — renderer (browser chrome + internal pages). */
const $ = (id) => document.getElementById(id);
const ENGINES = {
  google: { name: 'Google', search: 'https://www.google.com/search?q=%s',
    images: 'https://www.google.com/search?tbm=isch&q=%s',
    videos: 'https://www.google.com/search?tbm=vid&q=%s',
    news: 'https://www.google.com/search?tbm=nws&q=%s',
    maps: 'https://www.google.com/maps/search/%s' },
  bing: { name: 'Bing', search: 'https://www.bing.com/search?q=%s',
    images: 'https://www.bing.com/images/search?q=%s',
    videos: 'https://www.bing.com/videos/search?q=%s',
    news: 'https://www.bing.com/news/search?q=%s',
    maps: 'https://www.bing.com/maps?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', search: 'https://duckduckgo.com/?q=%s',
    images: 'https://duckduckgo.com/?q=%s&iax=images&ia=images',
    videos: 'https://duckduckgo.com/?q=%s&iax=videos&ia=videos',
    news: 'https://duckduckgo.com/?q=%s&iar=news&ia=news',
    maps: 'https://www.openstreetmap.org/search?query=%s' },
  brave: { name: 'Brave Search', search: 'https://search.brave.com/search?q=%s',
    images: 'https://search.brave.com/images?q=%s',
    videos: 'https://search.brave.com/videos?q=%s',
    news: 'https://search.brave.com/news?q=%s',
    maps: 'https://search.brave.com/maps?q=%s' }
};
const SEARCH_CATEGORIES = [
  ['all', 'All'], ['images', 'Images'], ['videos', 'Videos'],
  ['news', 'News'], ['maps', 'Maps']
];
const ACCENTS = ['#38bdf8', '#a78bfa', '#f472b6', '#fb7185', '#fbbf24', '#34d399', '#2dd4bf', '#f8fafc'];
const BACKGROUNDS = [
  'linear-gradient(160deg,#0a0e16,#12233d)', 'linear-gradient(160deg,#150f24,#2b1b4d)',
  'linear-gradient(160deg,#071a1a,#0d3330)', 'linear-gradient(160deg,#1a0f14,#3d1226)',
  'linear-gradient(160deg,#141005,#33270a)', 'linear-gradient(160deg,#0b1220,#1d3a5f)',
  'linear-gradient(160deg,#f4f6fa,#dbe7f5)', 'linear-gradient(160deg,#fdf6ec,#f3e2c7)'
];
const COSMETIC_CSS = 'ins.adsbygoogle,.adsbygoogle,[id^="google_ads"],[id^="div-gpt-ad"],' +
  '[class*="ad-container"],[class*="ad_container"],[class*="ads-container"],[class*="ad-wrapper"],' +
  '[class*="ad_wrapper"],[class*="ad-slot"],[class*="adslot"],[class*="banner-ad"],[class*="ad-banner"],' +
  '[id*="ad-container"],[id*="ad_container"],[id*="banner-ad"],[class*="sponsored"],[id*="sponsored"],' +
  '[class*="taboola"],[id*="taboola"],[class*="outbrain"],[id*="outbrain"],[class*="mgid"],[id*="mgid"],' +
  '[class*="revcontent"],iframe[src*="doubleclick"],iframe[src*="googlesyndication"],' +
  'iframe[src*="amazon-adsystem"],iframe[src*="adnxs"],iframe[id^="google_ads"],iframe[name^="google_ads"],' +
  '[class*="sticky-ad"],[class*="ad-sticky"],[id*="sticky-ad"],[class*="floating-ad"],[class*="popup-ad"],' +
  '[class*="ad-popup"],[class*="interstitial-ad"],[id*="interstitial"],[aria-label="Advertisement"],' +
  '[aria-label="advertisement"],[data-ad],[data-ad-slot],[data-google-query-id]' +
  '{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important;' +
  'max-height:0!important;overflow:hidden!important}';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

const PARAMS = new URLSearchParams(location.search);
const IS_PRIVATE_WINDOW = PARAMS.get('private') === '1';
const PRIVATE_PARTITION = PARAMS.get('partition') || 'vantor-private';
const INITIAL_URL = PARAMS.get('url') || '';
let S = null;               // persisted state from main
let tabs = [];
let activeId = null;
let tabSeq = 0;
let blocklistSize = 766;
let closedTabs = [];
let GUEST_PRELOAD = ''; // guest preload path (all frames) from main

const settings = () => S.settings;
const activeTab = () => tabs.find((t) => t.id === activeId);
// persist() ships the whole state (history can be thousands of entries)
// over IPC. It used to run on every navigation, title change, download
// progress tick and notes keystroke — a self-inflicted flood that froze
// the chrome. Debounce it; flush on unload.
let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 500);
}
function persistNow() {
  clearTimeout(persistTimer); persistTimer = null;
  if (!S || IS_PRIVATE_WINDOW) return; // private windows write nothing
  S.sessionTabs = tabs.filter((t) => !t.private && !t.internal && /^https?:/.test(t.url)).map((t) => t.url);
  // Private-tab downloads show live in the list but must never be
  // persisted — ship a copy without them.
  const copy = { ...S, downloads: (S.downloads || []).filter((d) => !d.isPrivate) };
  try { window.vantor.saveState(copy); } catch (e) { /* main gone */ }
}
window.addEventListener('beforeunload', persistNow);

// Coalesce chrome re-renders into one animation frame. Tab events
// (title, favicon, loading, in-page navigation) can fire in bursts;
// rebuilding the tab strip + bookmark bar for each one janked badly.
let chromeQueued = false;
let tabsQueued = false;
function scheduleChrome() {
  if (chromeQueued) return;
  chromeQueued = true;
  requestAnimationFrame(() => {
    chromeQueued = false;
    if (tabsQueued) { tabsQueued = false; renderTabs(); }
    syncChrome();
  });
}
function scheduleTabs() {
  tabsQueued = true;
  scheduleChrome();
}
function toast(msg) {
  const el = $('toast'); el.textContent = msg; el.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hostOf(url) { try { return new URL(url).hostname; } catch (e) { return ''; } }
function registrable(host) {
  const p = (host || '').split('.');
  return p.length <= 2 ? host : p.slice(-2).join('.');
}
function faviconUrl(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin + '/favicon.ico' : '';
  } catch (e) { return ''; }
}
function searchUrl(q, category) {
  const e = ENGINES[settings().engine] || ENGINES.google;
  const tpl = e[category] || e.search;
  return tpl.replace('%s', encodeURIComponent(q));
}
function recordRecentSearch(q) {
  q = String(q || '').trim();
  if (!q || IS_PRIVATE_WINDOW || (activeTab() && activeTab().private)) return;
  S.searchHistory = (S.searchHistory || []).filter((x) => x.q !== q);
  S.searchHistory.unshift({ q, time: Date.now() });
  S.searchHistory = S.searchHistory.slice(0, 30);
  persist();
}
function vantorSearchUrl(q, category) {
  return 'vantor://search?q=' + encodeURIComponent(q || '') +
    '&cat=' + encodeURIComponent(category || 'all');
}
function vantorResultsUrl(q, category) {
  return 'vantor://results?q=' + encodeURIComponent(q || '') +
    '&cat=' + encodeURIComponent(category || 'all');
}
// Search entry point: Vero's own results UI by default; the engine's
// own page only when the user chose "Engine page" in Settings. Maps
// always opens the engine page (marked with an external arrow in UI).
function submitSearch(tab, query, category) {
  const q = String(query || '').trim();
  if (!q) return;
  recordRecentSearch(q);
  const cat = category || 'all';
  if (cat === 'maps' || settings().searchExperience !== 'vantor') {
    navigate(tab, searchUrl(q, cat));
  } else {
    navigate(tab, vantorResultsUrl(q, cat));
  }
}
function isDomainLike(text) {
  const t = text.trim();
  if (!t || /\s/.test(t)) return false;
  if (/^https?:\/\//i.test(t)) return true;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/.*)?$/i.test(t)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(t) && /\.[a-z]{2,}$/i.test(t.split(/[/?#]/)[0]);
}
function resolveInput(text) {
  const t = text.trim();
  if (!t) return null;
  if (/^vantor:\/\//i.test(t)) return 'vantor://' + t.slice(9);
  if (/^https?:\/\//i.test(t)) return t;
  if (isDomainLike(t)) return 'https://' + t;
  return searchUrl(t);
}
function siteSetting(host, key) {
  const s = S.siteSettings[registrable(host)] || S.siteSettings[host];
  return s ? s[key] : undefined;
}
function setSiteSetting(host, key, value) {
  const k = registrable(host);
  S.siteSettings[k] = { ...(S.siteSettings[k] || {}), [key]: value };
  persist();
}

/* ---------------- tabs ---------------- */
function newTab(opts = {}) {
  const tab = {
    id: ++tabSeq, title: opts.private ? 'Private tab' : (opts.lazy && opts.url ? (hostOf(opts.url) || 'Tab') : 'New tab'),
    url: opts.url || (settings().newTabPage === 'home' ? 'vantor://home' : 'vantor://search'), favicon: '',
    private: IS_PRIVATE_WINDOW || !!opts.private,
    internal: null, webview: null, blocked: 0, zoom: settings().textSize / 100,
    desktopUA: !!settings().desktopDefault, loading: false, canBack: false, canForward: false,
    pinned: !!opts.pinned, muted: false, splitWith: null,
    // Restored/background tabs stay unloaded until first opened, so
    // startup doesn't spin up a dozen live webviews at once (OOM/jank).
    lazy: !!opts.lazy, pending: false,
    detectedMedia: [], _dlTokens: new Set()
  };
  tabs.push(tab);
  if (opts.activate !== false) activeId = tab.id;
  navigate(tab, tab.url, true);
  renderTabs(); syncChrome();
  return tab;
}
function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [tab] = tabs.splice(i, 1);
  if (!tab.private && !tab.internal) {
    closedTabs.unshift({ url: tab.url, title: tab.title, time: Date.now() });
    closedTabs = closedTabs.slice(0, 15);
  }
  for (const t of tabs) if (t.splitWith === tab.id) t.splitWith = null;
  if (tab.webview) tab.webview.remove();
  if (!IS_PRIVATE_WINDOW && tab.private && !tabs.some((t) => t.private)) window.vantor.clearPrivate();
  if (!tabs.length) { if (IS_PRIVATE_WINDOW) { window.close(); return; } newTab(); return; }
  if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)].id;
  renderTabs(); syncChrome(); persist();
}
function activateTab(id) {
  activeId = id;
  const tab = activeTab();
  if (tab && tab.pending) {
    tab.pending = false; tab.lazy = false;
    const wv = ensureWebview(tab);
    if (wv.getAttribute('src') !== tab.url) wv.setAttribute('src', tab.url);
  }
  renderTabs(); syncChrome();
}

function ensureWebview(tab) {
  if (tab.webview) return tab.webview;
  const wv = document.createElement('webview');
  wv.setAttribute('allowpopups', '');
  // Guest preload runs in every frame (iframes too) and powers the
  // floating download button where embed players actually live.
  if (GUEST_PRELOAD) wv.setAttribute('preload', GUEST_PRELOAD);
  if (tab.private) wv.setAttribute('partition', PRIVATE_PARTITION);
  const jsOn = settings().javascript && siteSetting(hostOf(tab.url), 'javascript') !== false;
  // nodeIntegrationInSubFrames makes the guest preload run inside
  // iframes too (embed players); nodeIntegration stays off and the
  // preload runs isolated/sandboxed, so pages get no Node access.
  wv.setAttribute('webpreferences', 'javascript=' + (jsOn ? 'yes' : 'no') +
    ',contextIsolation=yes,nodeIntegration=no,nodeIntegrationInSubFrames=yes');
  wv.classList.add('hidden');
  $('webviews').appendChild(wv);
  tab.webview = wv;
  wireWebview(tab, wv);
  return wv;
}
function wireWebview(tab, wv) {
  wv.addEventListener('dom-ready', () => {
    tab.webContentsId = wv.getWebContentsId();
    try { wv.setZoomFactor(tab.zoom); } catch (e) { /* ignore */ }
    if (tab.desktopUA) { try { wv.setUserAgent(MOBILE_UA); } catch (e) { /* ignore */ } }
    injectCosmetic(tab);
  });
  wv.addEventListener('ipc-message', (e) => {
    // Channel for the floating "Download this video" button (guest
    // preload, every frame). The page cannot forge it: it has no
    // ipcRenderer access, and clicks must carry a token a frame
    // registered via hello. URL re-validated here and again in main.
    const data = (e.args && e.args[0]) || {};
    if (e.channel === 'vantor-media-hello') {
      if (data.t) tab._dlTokens.add(String(data.t));
      return;
    }
    if (e.channel !== 'vantor-media-download') return;
    if (!data.t || !tab._dlTokens.has(String(data.t))) return;
    if (!settings().videoDownloadButton) return;
    if (isStreamingHost(hostOf(tab.url))) return;
    if (!isDirectMediaUrl(data.url)) return;
    startMediaDownload(tab, data.url);
  });
  wv.addEventListener('did-start-loading', () => { tab.loading = true; tab.blocked = 0; scheduleChrome(); });
  wv.addEventListener('did-stop-loading', () => { tab.loading = false; scheduleChrome(); });
  wv.addEventListener('did-navigate', (e) => onNavigated(tab, e.url));
  wv.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) onNavigated(tab, e.url, true); });
  wv.addEventListener('page-title-updated', (e) => {
    if (e.title && e.title !== tab.title) {
      tab.title = e.title; scheduleTabs();
      if (!tab.private) recordHistory(tab.url, tab.title);
    }
  });
  wv.addEventListener('page-favicon-updated', (e) => {
    if (e.favicons && e.favicons[0] && e.favicons[0] !== tab.favicon) { tab.favicon = e.favicons[0]; scheduleTabs(); }
  });
  wv.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3 || !e.isMainFrame) return; // aborted
    tab.loading = false;
    // Never leave a silent blank page: show a plain error page with retry.
    if (tab.internal !== 'error') {
      tab.errorInfo = { code: e.errorCode, desc: e.errorDescription || '',
        url: e.validatedURL || tab.url };
      tab.internal = 'error';
      tab.title = 'Page failed to load';
    }
    renderTabs(); syncChrome();
  });
  wv.addEventListener('found-in-page', (e) => {
    $('find-count').textContent = e.result.matches
      ? e.result.activeMatchOrdinal + ' / ' + e.result.matches : 'No matches';
  });
  wv.addEventListener('context-menu', (e) => showContextMenu(tab, e.params));
}
function onNavigated(tab, url, inPage) {
  if (!url || url === 'about:blank') return;
  // SPA sites fire in-page navigation constantly; ignore no-ops.
  if (inPage && url === tab.url && !tab.internal) {
    try {
      tab.canBack = tab.webview.canGoBack(); tab.canForward = tab.webview.canGoForward();
    } catch (e) { /* not ready */ }
    if (tab.id === activeId) scheduleChrome();
    return;
  }
  tab.url = url; tab.internal = null;
  if (!inPage) { tab.detectedMedia = []; tab._dlTokens = new Set(); }
  try {
    tab.canBack = tab.webview.canGoBack(); tab.canForward = tab.webview.canGoForward();
  } catch (e) { /* not ready */ }
  if (!tab.private && /^https?:/.test(url)) recordHistory(url, tab.title);
  scheduleTabs(); persist();
  if (!inPage) injectCosmetic(tab);
}
function recordHistory(url, title) {
  if (!url || !/^https?:/.test(url)) return;
  const existing = S.history.find((h) => h.url === url);
  if (existing) {
    existing.time = Date.now(); existing.visits = (existing.visits || 1) + 1;
    if (title && title !== 'New tab') existing.title = title;
  } else {
    S.history.unshift({ url, title: title || hostOf(url), time: Date.now(), visits: 1 });
    if (S.history.length > 5000) S.history.length = 5000;
  }
  persist();
}
function injectCosmetic(tab) {
  injectForceDark(tab);
  if (!settings().adBlock || !settings().cosmetic || !tab.webview) return;
  const host = hostOf(tab.url);
  if (S.allowlist.includes(host) || S.allowlist.includes(registrable(host))) return;
  if (siteSetting(host, 'block') === false) return;
  const js = "(function(){try{if(document.getElementById('vantor-cosmetic'))return;" +
    "var s=document.createElement('style');s.id='vantor-cosmetic';" +
    's.textContent=' + JSON.stringify(COSMETIC_CSS) + ';' +
    '(document.head||document.documentElement).appendChild(s);}catch(e){}})()';
  tab.webview.executeJavaScript(js).catch(() => {});
}
function navigate(tab, input, replace) {
  const url = resolveInput(input) || 'vantor://home';
  if (url.startsWith('vantor://')) {
    const parsed = new URL(url);
    tab.internal = parsed.hostname || 'home';
    tab.url = url;
    if (tab.internal === 'search' || tab.internal === 'results') {
      tab.searchQuery = parsed.searchParams.get('q') || '';
      tab.searchCategory = parsed.searchParams.get('cat') || 'all';
    }
    tab.title = { home: 'New tab', search: 'Vero Search',
      results: (tab.searchQuery ? tab.searchQuery + ' — Vero Search' : 'Vero Search'),
      bookmarks: 'Bookmarks', 'reading-list': 'Reading list', vpn: 'VPN',
      history: 'History', downloads: 'Downloads', settings: 'Settings' }[tab.internal] || 'Vero';
    if (tab.id === activeId) renderPage();
  } else {
    tab.internal = null; tab.url = url;
    if (tab.lazy && tab.id !== activeId) {
      tab.pending = true; // load on first activation, not now
    } else {
      tab.pending = false;
      const wv = ensureWebview(tab);
      if (wv.getAttribute('src') !== url) wv.setAttribute('src', url);
      else if (!replace) { try { wv.loadURL(url); } catch (e) { wv.setAttribute('src', url); } }
    }
  }
  renderTabs(); syncChrome(); persist();
}
function renderTabs() {
  const box = $('tabs');
  const plus = $('new-tab');
  box.innerHTML = '';
  for (const tab of tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeId ? ' active' : '') + (tab.private ? ' private' : '') +
      (tab.pinned ? ' pinned' : '');
    const fav = tab.favicon || faviconUrl(tab.url);
    el.innerHTML = (fav && !tab.internal ? '<img src="' + esc(fav) + '" alt="">'
      : '<span class="t-ico">' + (tab.private ? '&#128374;' : '&#128737;') + '</span>') +
      '<span class="t-title">' + esc(tab.title) + '</span>' +
      (tab.muted ? '<span class="t-mute" title="Muted">&#128263;</span>' : '') +
      '<button class="t-close" title="Close tab">&times;</button>';
    el.addEventListener('click', () => activateTab(tab.id));
    el.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tab.id); });
    el.querySelector('.t-close').addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab.id); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); showTabMenu(tab); });
    box.appendChild(el);
  }
  // Brave-style: "+" sits immediately after the last tab (sticky at the
  // right edge when tabs overflow, so it is always reachable).
  if (plus) box.appendChild(plus);
}
function syncChrome() {
  const tab = activeTab(); if (!tab) return;
  document.body.classList.toggle('private', !!tab.private);
  document.body.classList.toggle('private-window', IS_PRIVATE_WINDOW);
  let splitTab = tab.splitWith ? tabs.find((t) => t.id === tab.splitWith) : null;
  if (splitTab && splitTab.internal) { tab.splitWith = null; splitTab = null; }
  $('webviews').classList.toggle('split', !!splitTab);
  for (const t of tabs) {
    if (t.webview) {
      const show = !tab.internal && (t.id === activeId || (splitTab && t.id === splitTab.id));
      t.webview.classList.toggle('hidden', !show);
    }
  }
  renderBookmarkBar();
  $('sidebar').classList.toggle('hidden', !settings().sidebar);
  $('page').classList.toggle('hidden', !tab.internal);
  // Re-render only when the internal page identity changes, so background
  // tab activity cannot wipe scroll position / focus / typed search text.
  if (tab.internal && renderedPageKey !== tab.id + ':' + tab.internal + ':' + (tab.url || '') + ':' + (tab.settingsSection || '')) renderPage();
  if (document.activeElement !== $('omnibox')) {
    $('omnibox').value = (tab.internal && tab.internal !== 'error') ? '' : tab.url;
  }
  $('omni-clear').style.visibility = $('omnibox').value ? 'visible' : 'hidden';
  $('lock').innerHTML = (tab.internal && tab.internal !== 'error') ? '&#9673;'
    : (tab.url.startsWith('https://') ? '&#128274;' : '&#9888;');
  $('back').disabled = !tab.canBack;
  $('forward').disabled = !tab.canForward;
  $('reload').innerHTML = tab.loading ? '&times;' : '&#8635;';
  $('progress').classList.toggle('hidden', !tab.loading);
  $('progress-bar').style.width = tab.loading ? '72%' : '0';
  const badge = $('shield-badge');
  badge.textContent = tab.blocked > 99 ? '99+' : String(tab.blocked);
  badge.classList.toggle('hidden', !tab.blocked);
  const mediaBtn = $('media-download');
  if (mediaBtn) {
    const n = (!tab.internal && tab.detectedMedia) ? tab.detectedMedia.length : 0;
    mediaBtn.classList.toggle('hidden', !n);
    const mb = $('media-badge');
    if (mb) { mb.textContent = n > 9 ? '9+' : String(n); mb.classList.toggle('hidden', n < 2); }
  }
  const starred = S.bookmarks.some((b) => b.url === tab.url);
  $('bookmark-star').innerHTML = starred ? '&#9733;' : '&#9734;';
  $('bookmark-star').style.color = starred ? 'var(--accent)' : '';
}

/* ---------------- omnibox + suggestions ---------------- */
let sugItems = []; let sugSel = -1; let sugToken = 0;
function hideSuggestions() { $('suggestions').classList.add('hidden'); sugItems = []; sugSel = -1; }
function showSuggestions(items) {
  const box = $('suggestions');
  sugItems = items; sugSel = -1;
  if (!items.length) { hideSuggestions(); return; }
  box.innerHTML = '';
  items.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'sug';
    el.innerHTML = '<span class="s-ico">' + item.icon + '</span>' +
      '<span class="s-main">' + esc(item.label) + '</span>' +
      (item.sub ? '<span class="s-sub">' + esc(item.sub) + '</span>' : '') +
      (item.refine ? '<button class="refine" title="Refine">&#8598;</button>' : '');
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (e.target.classList.contains('refine')) {
        $('omnibox').value = item.label; $('omnibox').focus(); updateSuggestions();
      } else submitOmnibox(item.action);
    });
    el.addEventListener('mouseenter', () => selectSuggestion(i));
    box.appendChild(el);
  });
  box.classList.remove('hidden');
}
function selectSuggestion(i) {
  sugSel = i;
  [...$('suggestions').children].forEach((el, j) => el.classList.toggle('sel', j === i));
}
function submitOmnibox(action) {
  hideSuggestions();
  const tab = activeTab(); if (!tab) return;
  const text = String(action || '').trim();
  if (text && !isDomainLike(text) && !/^vantor:\/\//i.test(text)) {
    submitSearch(tab, text, 'all');
    $('omnibox').blur();
    return;
  }
  navigate(tab, action);
  $('omnibox').blur();
}
async function updateSuggestions() {
  const q = $('omnibox').value.trim();
  const tab = activeTab();
  const token = ++sugToken;
  const items = [];
  if (!q) {
    if (IS_PRIVATE_WINDOW) { showSuggestions([]); return; }
    const clip = (await window.vantor.clipboardText() || '').trim();
    if (token !== sugToken) return;
    if (clip && clip.length < 300) {
      items.push(isDomainLike(clip)
        ? { icon: '&#128203;', label: 'Paste and go', sub: clip, action: clip }
        : { icon: '&#128203;', label: 'Search clipboard text', sub: clip, action: clip });
    }
    if (!tab.private) {
      for (const h of S.history.slice(0, 5)) {
        items.push({ icon: '&#128337;', label: h.title || h.url, sub: h.url, action: h.url });
      }
    }
    showSuggestions(items);
    return;
  }
  if (isDomainLike(q)) items.push({ icon: '&#8599;', label: 'Go to ' + q, action: q });
  items.push({ icon: '&#128269;', label: 'Search ' + (ENGINES[settings().engine] || ENGINES.google).name,
    sub: q, action: q });
  if (!tab.private) {
    const ql = q.toLowerCase();
    for (const b of S.bookmarks.filter((b) => (b.title + b.url).toLowerCase().includes(ql)).slice(0, 3)) {
      items.push({ icon: '&#9733;', label: b.title, sub: b.url, action: b.url });
    }
    for (const h of S.history.filter((h) => (h.title + h.url).toLowerCase().includes(ql)).slice(0, 3)) {
      items.push({ icon: '&#128337;', label: h.title || h.url, sub: h.url, action: h.url });
    }
  }
  showSuggestions(items);
  const wantEngine = !IS_PRIVATE_WINDOW && settings().suggestions &&
    (!tab.private || settings().privateSuggestions);
  if (!wantEngine) return;
  clearTimeout(updateSuggestions._t);
  updateSuggestions._t = setTimeout(async () => {
    const list = await window.vantor.suggestions(settings().engine, q);
    if (token !== sugToken || $('omnibox').value.trim() !== q) return;
    const merged = items.concat(list.filter((s) => s.toLowerCase() !== q.toLowerCase())
      .map((s) => ({ icon: '&#128269;', label: s, action: s, refine: true })));
    showSuggestions(merged.slice(0, 10));
  }, 140);
}

/* ---------------- panels & menus ---------------- */
function togglePanel(id, build) {
  const panel = $(id);
  const wasHidden = panel.classList.contains('hidden');
  $('shield-panel').classList.add('hidden');
  $('menu-panel').classList.add('hidden');
  if (wasHidden) { build(panel); panel.classList.remove('hidden'); }
}
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.panel') && !e.target.closest('#shield') && !e.target.closest('#menu')) {
    $('shield-panel').classList.add('hidden'); $('menu-panel').classList.add('hidden');
  }
  if (!e.target.closest('#omnibox-wrap')) hideSuggestions();
});
function toggleRow(label, hint, on, fn) {
  const row = document.createElement('div');
  row.className = 'toggle-row';
  row.innerHTML = '<div class="grow">' + esc(label) +
    (hint ? '<span class="hint">' + esc(hint) + '</span>' : '') + '</div>' +
    '<button class="switch' + (on ? ' on' : '') + '" role="switch" aria-checked="' + !!on + '"></button>';
  row.querySelector('.switch').addEventListener('click', (e) => {
    const now = !e.currentTarget.classList.contains('on');
    e.currentTarget.classList.toggle('on', now);
    fn(now);
  });
  return row;
}
function buildShield(panel) {
  const tab = activeTab();
  const host = hostOf(tab.url);
  panel.innerHTML = '<h3>&#128737; Shield</h3><div class="sub">' +
    esc(tab.internal ? 'Vero page' : host) + '</div>';
  const stats = document.createElement('div');
  stats.className = 'stat-grid';
  stats.innerHTML = '<div class="stat"><b>' + tab.blocked + '</b><span>here</span></div>' +
    '<div class="stat"><b>' + S.blockedTotal + '</b><span>total</span></div>' +
    '<div class="stat"><b>' + blocklistSize + '</b><span>domains</span></div>';
  panel.appendChild(stats);
  if (tab.internal || !host) {
    panel.insertAdjacentHTML('beforeend',
      '<div class="sub">Open a website to use per-site shield controls.</div>');
    return;
  }
  const allowlisted = S.allowlist.includes(host) || S.allowlist.includes(registrable(host));
  panel.appendChild(toggleRow('Ads & trackers', '',
    settings().adBlock && !allowlisted && siteSetting(host, 'block') !== false, (on) => {
      setSiteSetting(host, 'block', on);
      if (on) S.allowlist = S.allowlist.filter((d) => d !== host && d !== registrable(host));
      persist(); reloadTab(tab);
    }));
  panel.appendChild(toggleRow('Strict', '',
    settings().strictBlock, (on) => { settings().strictBlock = on; persist(); reloadTab(tab); }));
  panel.appendChild(toggleRow('Cosmetic', '',
    settings().cosmetic, (on) => { settings().cosmetic = on; persist(); reloadTab(tab); }));
  panel.appendChild(toggleRow('HTTPS upgrade', '',
    settings().httpsFirst && siteSetting(host, 'https') !== false, (on) => {
      setSiteSetting(host, 'https', on); reloadTab(tab);
    }));
  panel.appendChild(toggleRow('JavaScript', '', 
    settings().javascript && siteSetting(host, 'javascript') !== false, (on) => {
      setSiteSetting(host, 'javascript', on); recreateWebview(tab);
    }));
  panel.appendChild(toggleRow('Force dark', '',
    settings().forceDarkPages || siteSetting(host, 'forceDark') === true, (on) => {
      setSiteSetting(host, 'forceDark', on); reloadTab(tab);
    }));
  panel.appendChild(toggleRow('Cookies', '',
    settings().cookies && siteSetting(host, 'cookies') !== false, (on) => {
      setSiteSetting(host, 'cookies', on); reloadTab(tab);
    }));
}
function reloadTab(tab) { if (tab.webview && !tab.internal) { try { tab.webview.reload(); } catch (e) { /* ignore */ } } }
function recreateWebview(tab) {
  const url = tab.url;
  if (tab.webview) { tab.webview.remove(); tab.webview = null; }
  tab.internal = null;
  const wv = ensureWebview(tab);
  wv.setAttribute('src', url);
  syncChrome();
}
function menuRow(panel, icon, label, key, fn) {
  const b = document.createElement('button');
  b.className = 'menu-row';
  b.innerHTML = '<span>' + icon + '</span><span>' + esc(label) + '</span>' +
    (key ? '<span class="k">' + esc(key) + '</span>' : '');
  b.addEventListener('click', () => { $('menu-panel').classList.add('hidden'); fn(); });
  panel.appendChild(b);
}
function openSettingsSection(tab, section) {
  tab.settingsSection = section;
  renderedPageKey = '';
  navigate(tab, 'vantor://settings');
}
function menuSep(panel) {
  const d = document.createElement('div');
  d.className = 'menu-sep';
  panel.appendChild(d);
}
function submenu(panel, build) {
  const p = $('menu-panel');
  build(p);
  p.classList.remove('hidden');
}
function buildMenu(panel) {
  const tab = activeTab();
  panel.innerHTML = '';
  menuRow(panel, '&#43;', 'New tab', 'Ctrl+T', () => newTab());
  menuRow(panel, '&#10697;', 'New window', 'Ctrl+N',
    () => window.vantor.openNormalWindow());
  menuRow(panel, '&#128374;', 'New private window', 'Ctrl+Shift+N',
    () => window.vantor.openPrivateWindow());
  menuSep(panel);
  menuRow(panel, '&#128337;', 'History', 'Ctrl+H', () => navigate(tab, 'vantor://history'));
  menuRow(panel, '&#9734;', 'Bookmarks and lists', '', () =>
    submenu(panel, buildBookmarksMenu));
  menuRow(panel, '&#11015;', 'Downloads', 'Ctrl+J', () => navigate(tab, 'vantor://downloads'));
  menuRow(panel, '&#129513;', 'Extensions', '', () => openSettingsSection(tab, 'extensions'));
  menuRow(panel, '&#128737;', 'VPN', '', () => navigate(tab, 'vantor://vpn'));
  menuSep(panel);
  menuRow(panel, '&#128465;', 'Delete browsing data', 'Ctrl+Shift+Delete',
    () => openDeleteBrowsingData());
  menuSep(panel);
  const zoomRow = document.createElement('div');
  zoomRow.className = 'menu-zoom';
  zoomRow.innerHTML = '<span>Zoom</span><span class="zoom-ctl">' +
    '<button class="icon-btn small" data-z="-" title="Zoom out (Ctrl+-)">&minus;</button>' +
    '<button class="zoom-pct" data-z="0" title="Reset zoom (Ctrl+0)">' +
    Math.round(tab.zoom * 100) + '%</button>' +
    '<button class="icon-btn small" data-z="+" title="Zoom in (Ctrl++)">+</button></span>';
  zoomRow.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.z === '+') setZoom(tab, tab.zoom + 0.1);
    else if (b.dataset.z === '-') setZoom(tab, tab.zoom - 0.1);
    else setZoom(tab, 1);
    zoomRow.querySelector('.zoom-pct').textContent = Math.round(tab.zoom * 100) + '%';
  }));
  panel.appendChild(zoomRow);
  menuRow(panel, '&#128424;', 'Print', 'Ctrl+P', () => printTab(tab));
  menuRow(panel, '&#128269;', 'Find', 'Ctrl+F', () => openFind());
  menuSep(panel);
  menuRow(panel, '&#128269;', 'Vero Search', '', () => navigate(tab, 'vantor://search'));
  menuRow(panel, '&#8943;', 'More tools', '', () => submenu(panel, buildMoreTools));
  menuRow(panel, '&#9881;', 'Settings', '', () => navigate(tab, 'vantor://settings'));
}
function buildBookmarksMenu(panel) {
  const tab = activeTab();
  panel.innerHTML = '';
  menuRow(panel, '&#8592;', 'Back', '', () => submenu(panel, buildMenu));
  menuSep(panel);
  menuRow(panel, '&#9734;', 'Bookmark this tab', 'Ctrl+D', () => toggleBookmark());
  menuRow(panel, '&#9733;', 'Bookmark all tabs', 'Ctrl+Shift+D', () => bookmarkAllTabs());
  menuRow(panel, settings().bookmarkBar ? '&#10003;' : '&#8203;',
    'Show bookmarks bar', 'Ctrl+Shift+B', () => {
      settings().bookmarkBar = !settings().bookmarkBar; persist(); syncChrome();
    });
  menuSep(panel);
  menuRow(panel, '&#9776;', 'Bookmarks side panel', '', () => openSidePanel('bookmarks'));
  menuRow(panel, '&#128193;', 'Bookmark manager', 'Ctrl+Shift+O',
    () => navigate(tab, 'vantor://bookmarks'));
  menuRow(panel, '&#128214;', 'Reading list', '', () => navigate(tab, 'vantor://reading-list'));
  menuRow(panel, '&#43;', 'Add tab to reading list', '', () => addToReadingList(tab));
  menuRow(panel, '&#128229;', 'Import bookmarks and settings', '', () => importBookmarks());
  if (S.folders.length || S.bookmarks.length) {
    menuSep(panel);
    const head = document.createElement('div');
    head.className = 'menu-head';
    head.textContent = 'Folders';
    panel.appendChild(head);
    const noFolder = S.bookmarks.filter((b) => !b.folder).length;
    if (noFolder) {
      menuRow(panel, '&#9733;', 'Bookmarks (' + noFolder + ')', '', () =>
        submenu(panel, (p) => buildFolderMenu(p, '')));
    }
    for (const folder of S.folders) {
      const n = S.bookmarks.filter((b) => b.folder === folder).length;
      menuRow(panel, '&#128193;', folder + ' (' + n + ')', '', () =>
        submenu(panel, (p) => buildFolderMenu(p, folder)));
    }
  }
}
function buildFolderMenu(panel, folder) {
  const tab = activeTab();
  const items = S.bookmarks.filter((b) => (b.folder || '') === folder);
  panel.innerHTML = '';
  menuRow(panel, '&#8592;', 'Back', '', () => submenu(panel, buildBookmarksMenu));
  menuSep(panel);
  if (items.length) {
    menuRow(panel, '&#8599;', 'Open all (' + items.length + ')', '', () => {
      items.forEach((b, i) => {
        if (i === 0) navigate(tab, b.url);
        else newTab({ url: b.url, activate: false });
      });
    });
    menuSep(panel);
    for (const b of items.slice(0, 30)) {
      menuRow(panel, '&#9733;', b.title, '', () => navigate(tab, b.url));
    }
  } else {
    menuRow(panel, '&#128193;', 'No bookmarks in this folder', '', () => {});
  }
  menuSep(panel);
  menuRow(panel, '&#128193;', 'Open in bookmark manager', '', () => {
    renderBookmarks._folder = folder || 'All';
    navigate(tab, 'vantor://bookmarks');
  });
}
function printTab(tab) {
  if (!tab) return;
  if (tab.internal || !tab.webview) { window.print(); return; }
  try { tab.webview.print(); } catch (e) { toast('Print is not available here'); }
}
function openSidePanel(which) {
  if (!settings().sidebar) { settings().sidebar = true; persist(); }
  syncChrome();
  renderSidebar(which);
}
function openDeleteBrowsingData() {
  openModal('Delete browsing data',
    '<label>Time range (history)</label><select id="cd-range">' +
    '<option value="3600000">Last hour</option><option value="86400000">Last 24 hours</option>' +
    '<option value="604800000">Last 7 days</option><option value="0" selected>All time</option></select>' +
    '<div id="cd-opts"></div>', async (root) => {
      const range = Number(root.querySelector('#cd-range').value);
      const opts = {};
      root.querySelectorAll('[data-cd]').forEach((el) => { opts[el.dataset.cd] = el.classList.contains('on'); });
      if (opts.history) {
        S.history = range ? S.history.filter((h) => Date.now() - h.time > range) : [];
        S.searchHistory = [];
      }
      if (opts.downloads) {
        S.downloads = S.downloads.filter((d) => d.state === 'progressing');
        window.vantor.downloadsClearCompleted();
        managerDownloads = managerDownloads.filter((d) => d.state === 'downloading');
      }
      await window.vantor.clearData({ cookies: !!opts.cookies, cache: !!opts.cache, siteData: !!opts.siteData });
      persist(); toast('Browsing data deleted');
      const t = activeTab();
      if (t && (t.internal === 'history' || t.internal === 'downloads')) renderPage();
    }, 'Delete');
  const box = document.querySelector('#cd-opts');
  for (const [key, label] of [['history', 'Browsing history'], ['cookies', 'Cookies'],
      ['cache', 'Cached files'], ['siteData', 'Site data'],
      ['downloads', 'Download history (files stay)']]) {
    const row = toggleRow(label, '', true, () => {});
    row.querySelector('.switch').dataset.cd = key;
    box.appendChild(row);
  }
}
async function importBookmarks() {
  if (IS_PRIVATE_WINDOW) { toast('Import is not available in a private window'); return; }
  try {
    const r = await window.vantor.importBookmarksHtml();
    if (!r) return; // cancelled
    S.bookmarks = r.bookmarks; S.folders = r.folders;
    persist(); syncChrome();
    const tab = activeTab();
    if (tab && tab.internal === 'bookmarks') renderPage();
    if (settings().sidebar) renderSidebar('bookmarks');
    toast('Imported ' + r.added + ' bookmark' + (r.added === 1 ? '' : 's') +
      (r.found > r.added ? ' (' + (r.found - r.added) + ' duplicates skipped)' : ''));
  } catch (e) {
    toast(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': Error: /, ''));
  }
}
function buildMoreTools(panel) {
  const tab = activeTab();
  panel.innerHTML = '';
  menuRow(panel, '&#8592;', 'Back', '', () => {
    buildMenu(panel); panel.classList.remove('hidden');
  });
  menuRow(panel, '&#128269;', 'Find in page', 'Ctrl+F', () => openFind());
  menuRow(panel, '&#128241;', tab.desktopUA ? 'Mobile site' : 'Desktop site', '', () => {
    tab.desktopUA = !tab.desktopUA;
    if (tab.webview) {
      try {
        tab.webview.setUserAgent(tab.desktopUA ? MOBILE_UA : '');
        tab.webview.reload();
      } catch (e) { /* ignore */ }
    }
    toast(tab.desktopUA ? 'Mobile site' : 'Desktop site');
  });
  menuRow(panel, '&#43;', 'Zoom in', 'Ctrl++', () => setZoom(tab, tab.zoom + 0.1));
  menuRow(panel, '&#8722;', 'Zoom out', 'Ctrl+-', () => setZoom(tab, tab.zoom - 0.1));
  menuRow(panel, '&#9974;', 'Full screen', 'F11', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  });
  menuRow(panel, '&#128214;', 'Reader mode', '', () => readerMode(tab));
  menuRow(panel, '&#128247;', 'Screenshot', '', () => screenshot(tab));
  menuRow(panel, '&#9638;', 'QR code', '', () => qrCode(tab));
  menuRow(panel, '&#128250;', 'Picture-in-picture', '', () => pictureInPicture(tab));
  menuRow(panel, '&#11015;', 'Download video', '', () => downloadVideo(tab));
  menuRow(panel, '&#127760;', 'Translate', '', () => translatePage(tab));
  menuRow(panel, '&#9707;', tab.splitWith ? 'Close split view' : 'Split view', '', () => toggleSplit(tab));
  menuRow(panel, '&#128269;', 'Search tabs', 'Ctrl+Shift+A', () => tabSearch());
  menuRow(panel, '&#8634;', 'Reopen closed tab', 'Ctrl+Shift+T', () => reopenClosed());
  menuRow(panel, '&#9733;', (settings().bookmarkBar ? 'Hide' : 'Show') + ' bookmarks bar', 'Ctrl+Shift+B',
    () => { settings().bookmarkBar = !settings().bookmarkBar; persist(); syncChrome(); });
  menuRow(panel, '&#9776;', (settings().sidebar ? 'Hide' : 'Show') + ' sidebar', '',
    () => { settings().sidebar = !settings().sidebar; persist(); syncChrome(); renderSidebar('notes'); });
  menuRow(panel, '&#128214;', 'Add tab to reading list', '', () => addToReadingList(tab));
  menuRow(panel, '&#128229;', 'Import bookmarks and settings', '', () => importBookmarks());
  menuRow(panel, '&#8635;', 'Sync', '', () => openSettingsSection(tab, 'sync'));
}
function setZoom(tab, z) {
  tab.zoom = Math.min(3, Math.max(0.3, Math.round(z * 100) / 100));
  if (tab.webview) { try { tab.webview.setZoomFactor(tab.zoom); } catch (e) { /* ignore */ } }
  toast('Zoom ' + Math.round(tab.zoom * 100) + '%');
}
function showContextMenu(tab, params) {
  const panel = $('menu-panel');
  panel.innerHTML = '';
  if (params.linkURL) {
    menuRow(panel, '&#8599;', 'Open link in new tab', '', () => newTab({ url: params.linkURL, private: tab.private }));
    menuRow(panel, '&#128374;', 'Open link in private window', '',
      () => window.vantor.openPrivateWindow(params.linkURL));
    menuRow(panel, '&#128203;', 'Copy link address', '', () => {
      navigator.clipboard.writeText(params.linkURL).catch(() => {}); toast('Link copied');
    });
  }
  if ((params.mediaType === 'video' || params.mediaType === 'audio') && params.srcURL &&
      isDetectedMediaUrl(params.srcURL) && !isStreamingHost(hostOf(tab.url))) {
    menuRow(panel, '&#11015;', 'Download video', '', () => startMediaDownload(tab, params.srcURL));
  }
  if (params.selectionText) {
    menuRow(panel, '&#128203;', 'Copy', '', () => {
      navigator.clipboard.writeText(params.selectionText).catch(() => {});
    });
    menuRow(panel, '&#128269;', 'Search for "' + params.selectionText.slice(0, 30) + '"', '',
      () => {
        const t = newTab({ url: 'vantor://search', private: tab.private });
        submitSearch(t, params.selectionText, 'all');
      });
  }
  if (!tab.internal && /^https?:/.test(tab.url)) {
    menuRow(panel, '&#9734;', 'Bookmark this page', 'Ctrl+D', () => toggleBookmark());
    menuRow(panel, '&#128214;', 'Add page to reading list', '', () => addToReadingList(tab));
  }
  menuRow(panel, '&#8592;', 'Back', '', () => { if (tab.webview) tab.webview.goBack(); });
  menuRow(panel, '&#8635;', 'Reload', '', () => reloadTab(tab));
  panel.classList.remove('hidden');
}
function openModal(title, bodyHtml, onOk, okLabel) {
  const root = $('modal-root');
  root.innerHTML = '<div class="overlay"><div class="modal"><h3>' + esc(title) + '</h3>' +
    bodyHtml + '<div class="actions"><button class="btn ghost" id="m-cancel">Cancel</button>' +
    '<button class="btn" id="m-ok">' + esc(okLabel || 'Save') + '</button></div></div></div>';
  const close = () => { root.innerHTML = ''; };
  root.querySelector('#m-cancel').addEventListener('click', close);
  root.querySelector('.overlay').addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('overlay')) close();
  });
  root.querySelector('#m-ok').addEventListener('click', () => { if (onOk(root) !== false) close(); });
  const first = root.querySelector('input,select');
  if (first) { first.focus(); if (first.select) first.select(); }
  return root;
}
function confirmModal(title, text, okLabel, fn) {
  openModal(title, '<p style="color:var(--muted)">' + esc(text) + '</p>', () => fn(), okLabel);
}

/* ---------------- internal pages ---------------- */
let renderedPageKey = '';
function renderPage() {
  const tab = activeTab();
  if (!tab || !tab.internal) return;
  renderedPageKey = tab.id + ':' + tab.internal + ':' + (tab.url || '') + ':' + (tab.settingsSection || '');
  const page = $('page');
  page.style.background = '';
  page.style.color = '';
  for (const v of ['--text', '--muted', '--surface', '--surface2', '--border', '--hover']) {
    page.style.removeProperty(v);
  }
  if (tab.internal === 'home') renderHome(page, tab);
  else if (tab.internal === 'search') renderSearch(page, tab);
  else if (tab.internal === 'results') renderResults(page, tab);
  else if (tab.internal === 'bookmarks') renderBookmarks(page, tab);
  else if (tab.internal === 'reading-list') renderReadingList(page, tab);
  else if (tab.internal === 'vpn') renderVpn(page, tab);
  else if (tab.internal === 'history') renderHistory(page, tab);
  else if (tab.internal === 'downloads') {
    renderDownloads(page, tab);
    refreshDownloadsData(tab);
  }
  else if (tab.internal === 'settings') renderSettings(page, tab);
  else if (tab.internal === 'reader') renderReader(page, tab);
  else if (tab.internal === 'error') renderError(page, tab);
}
function renderError(page, tab) {
  const info = tab.errorInfo || {};
  page.innerHTML = '<div class="page-inner" style="max-width:560px;padding-top:8vh">' +
    '<h1 style="font-size:26px;margin:0 0 10px">' +
    (info.crashed ? 'This tab crashed' : 'This page could not be loaded') + '</h1>' +
    '<p style="color:var(--muted);line-height:1.6;word-break:break-all">' + esc(info.url || tab.url) + '</p>' +
    '<p style="color:var(--muted);line-height:1.6">' +
    (info.crashed
      ? 'The page ran out of memory or hit a graphics problem and was stopped. ' +
        'Vero itself is fine — reload the tab to continue.'
      : 'Check your connection and the address, then try again.') +
    (info.desc ? ' (' + esc(info.desc) + (info.code ? ', ' + esc(info.code) : '') + ')' : '') + '</p>' +
    '<div style="display:flex;gap:10px;margin-top:18px">' +
    '<button class="btn" id="err-retry">' + (info.crashed ? 'Reload tab' : 'Try again') + '</button>' +
    '<button class="btn ghost" id="err-home">Go to homepage</button></div></div>';
  page.querySelector('#err-retry').addEventListener('click', () => {
    const crashed = info.crashed;
    tab.internal = null; tab.errorInfo = null; renderedPageKey = '';
    if (crashed && tab.webview) { tab.webview.remove(); tab.webview = null; tab.webContentsId = null; }
    const wv = ensureWebview(tab);
    try { wv.loadURL(tab.url); } catch (e) { wv.setAttribute('src', tab.url); }
    renderTabs(); syncChrome();
  });
  page.querySelector('#err-home').addEventListener('click', () => navigate(tab, 'vantor://home'));
}
function rowHtml(item, meta) {
  return '<div class="list-row" data-url="' + esc(item.url) + '">' +
    '<img src="' + esc(faviconUrl(item.url)) + '" alt="">' +
    '<div class="grow"><div class="title">' + esc(item.title || item.url) + '</div>' +
    '<div class="url">' + esc(item.url) + '</div></div>' +
    (meta ? '<span class="meta">' + esc(meta) + '</span>' : '') + '</div>';
}
function wireRows(page, tab) {
  page.querySelectorAll('.list-row[data-url]').forEach((el) => {
    el.addEventListener('click', () => navigate(tab, el.dataset.url));
  });
}
function renderHome(page, tab) {
  const bgIndex = settings().homeBackground || 0;
  page.style.background = BACKGROUNDS[bgIndex] || BACKGROUNDS[0];
  // Homepage palette follows the background, not the app theme, so text
  // never lands dark-on-dark (light theme + dark gradient) or the reverse.
  const lightBg = bgIndex >= 6;
  const palette = lightBg
    ? { '--text': '#16202f', '--muted': '#5b6b82', '--surface': '#ffffff',
        '--surface2': '#eef2f8', '--border': '#d7e0ec', '--hover': '#e8eef6' }
    : { '--text': '#e8eef7', '--muted': '#93a3ba', '--surface': '#121826',
        '--surface2': '#1a2233', '--border': '#26314a', '--hover': '#1e293f' };
  for (const [k, v] of Object.entries(palette)) page.style.setProperty(k, v);
  page.style.color = palette['--text'];
  const now = new Date();
  const frequent = [...S.history].sort((a, b) => (b.visits || 1) - (a.visits || 1)).slice(0, 6);
  const recent = S.history.slice(0, 6);
  page.innerHTML = '<div class="page-inner home">' +
    '<img class="logo-img" src="../../assets/icon.png" alt="Vero">' +
    '<div class="wordmark">Vero</div>' +
    '<div class="datetime" id="home-clock">' + esc(now.toLocaleDateString(undefined,
      { weekday: 'long', day: 'numeric', month: 'long' })) + ' &middot; ' +
      esc(now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) + '</div>' +
    (tab.private ? '<div class="sub" style="color:var(--muted)">' +
      'Private — nothing is saved.' +
      '</div>' : '') +
    (!tab.private && settings().homeStats ? privacyStatsHtml() : '') +
    '<form class="home-search" id="home-search"><input id="home-q" placeholder="Search ' +
      esc((ENGINES[settings().engine] || ENGINES.google).name) + ' or type a URL" autocomplete="off">' +
      '<button type="submit">Search</button></form>' +
    (!IS_PRIVATE_WINDOW && settings().homeShortcuts ? '<div class="shortcuts" id="shortcuts"></div>' : '') +
    (settings().homeFrequent && frequent.length && !tab.private
      ? '<div class="section"><h2>Frequent</h2>' +
        frequent.map((h) => rowHtml(h, (h.visits || 1) + ' visits')).join('') + '</div>' : '') +
    (settings().homeRecent && recent.length && !tab.private
      ? '<div class="section"><h2>Recent</h2>' +
        recent.map((h) => rowHtml(h, new Date(h.time).toLocaleTimeString(undefined,
          { hour: 'numeric', minute: '2-digit' }))).join('') + '</div>' : '') +
    (!tab.private && settings().homeNews ? '<div class="section"><h2>Top stories</h2><div id="news">' +
      '<div class="empty">Loading news…</div></div></div>' : '') +
    '</div>';
  page.querySelector('#home-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = page.querySelector('#home-q').value.trim();
    if (!q) return;
    if (!isDomainLike(q)) { submitSearch(tab, q, 'all'); return; }
    navigate(tab, q);
  });
  const sc = page.querySelector('#shortcuts');
  if (sc) {
    S.quickLinks.forEach((link, i) => {
      const el = document.createElement('div');
      el.className = 'shortcut';
      el.innerHTML = '<div class="tile"><img src="' + esc(faviconUrl(link.url)) +
        '" alt="" data-letter="' + esc((link.title || '?')[0].toUpperCase()) + '"></div>' +
        '<div class="lbl">' + esc(link.title) + '</div><div class="edit">edit</div>';
      el.querySelector('.tile').addEventListener('click', () => navigate(tab, link.url));
      el.querySelector('.lbl').addEventListener('click', () => navigate(tab, link.url));
      el.querySelector('.edit').addEventListener('click', () => editQuickLink(i));
      sc.appendChild(el);
    });
    const add = document.createElement('div');
    add.className = 'shortcut';
    add.innerHTML = '<div class="tile">+</div><div class="lbl">Add shortcut</div>';
    add.addEventListener('click', () => editQuickLink(-1));
    sc.appendChild(add);
  }
  wireRows(page, tab);
  if (!tab.private && settings().homeNews) {
    window.vantor.news().then((items) => {
      const box = page.querySelector('#news');
      if (!box) return;
      box.innerHTML = items.length
        ? items.map((n) => '<div class="list-row news-item" data-url="' + esc(n.link) +
            '"><div class="grow"><div class="title">' + esc(n.title) +
            '</div><div class="url">BBC News</div></div></div>').join('')
        : '<div class="empty">News unavailable right now (offline?).</div>';
      wireRows(page, tab);
    });
  }
  clearInterval(renderHome._clock);
  renderHome._clock = setInterval(() => {
    const el = page.querySelector('#home-clock');
    if (!el) { clearInterval(renderHome._clock); return; }
    const d = new Date();
    el.innerHTML = esc(d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })) +
      ' &middot; ' + esc(d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
  }, 30000);
}
function editQuickLink(index) {
  const link = index >= 0 ? S.quickLinks[index] : { title: '', url: '' };
  openModal(index >= 0 ? 'Edit shortcut' : 'Add shortcut',
    '<label>Title</label><input id="ql-title" value="' + esc(link.title) + '">' +
    '<label>URL</label><input id="ql-url" value="' + esc(link.url) + '" placeholder="example.com">' +
    (index >= 0 ? '<div style="margin-top:16px"><button class="btn danger" id="ql-del">Remove shortcut</button></div>' : ''),
    (root) => {
      const title = root.querySelector('#ql-title').value.trim();
      const url = resolveInput(root.querySelector('#ql-url').value);
      if (!title || !url || url.startsWith('vantor://')) { toast('Enter a title and a valid URL'); return false; }
      if (index >= 0) S.quickLinks[index] = { title, url };
      else S.quickLinks.push({ title, url });
      persist(); renderPage();
    });
  const del = document.querySelector('#ql-del');
  if (del) del.addEventListener('click', () => {
    S.quickLinks.splice(index, 1); persist();
    $('modal-root').innerHTML = ''; renderPage();
  });
}
function pageHead(title, extra) {
  return '<div class="page-inner"><div class="page-head"><h1>' + esc(title) + '</h1>' + (extra || '') + '</div>';
}
function renderBookmarks(page, tab) {
  const folder = renderBookmarks._folder || 'All';
  const q = (renderBookmarks._q || '').toLowerCase();
  const list = S.bookmarks.filter((b) =>
    (folder === 'All' || (b.folder || '') === folder) &&
    (!q || (b.title + b.url).toLowerCase().includes(q)));
  page.innerHTML = pageHead('Bookmarks',
    '<span style="display:flex;gap:8px;flex-wrap:wrap">' +
    '<button class="btn ghost" id="bm-import">Import</button>' +
    (list.length ? '<button class="btn ghost" id="bm-open-all">Open all</button>' : '') +
    (folder !== 'All' ? '<button class="btn ghost" id="bm-del-folder">Delete folder</button>' : '') +
    '<button class="btn ghost" id="bm-folder">New folder</button></span>') +
    '<div class="search-box"><span>&#128269;</span><input id="bm-q" placeholder="Search bookmarks" value="' +
    esc(renderBookmarks._q || '') + '"></div>' +
    '<div class="chips">' + ['All', ...S.folders].map((f) =>
      '<button class="chip' + (f === folder ? ' sel' : '') + '" data-folder="' + esc(f) + '">' +
      (f === 'All' ? 'All' : '&#128193; ' + esc(f)) + ' (' +
      (f === 'All' ? S.bookmarks.length
        : S.bookmarks.filter((b) => (b.folder || '') === f).length) +
      ')</button>').join('') + '</div>' +
    (list.length ? list.map((b) => {
      const i = S.bookmarks.indexOf(b);
      return '<div class="list-row" data-url="' + esc(b.url) + '">' +
        '<img src="' + esc(faviconUrl(b.url)) + '" alt="">' +
        '<div class="grow"><div class="title">' + esc(b.title) + '</div><div class="url">' + esc(b.url) +
        (b.folder ? ' &middot; ' + esc(b.folder) : '') + '</div></div>' +
        '<button class="btn ghost" data-edit="' + i + '">Edit</button></div>';
    }).join('') : '<div class="empty">No bookmarks here yet. Press Ctrl+D on a page to add one.</div>') +
    '</div>';
  page.querySelector('#bm-q').addEventListener('input', (e) => {
    renderBookmarks._q = e.target.value; renderBookmarks(page, tab);
    const input = page.querySelector('#bm-q'); input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  page.querySelectorAll('[data-folder]').forEach((el) => el.addEventListener('click', () => {
    renderBookmarks._folder = el.dataset.folder; renderBookmarks(page, tab);
  }));
  page.querySelector('#bm-folder').addEventListener('click', () => {
    openModal('New folder', '<label>Folder name</label><input id="f-name">', (root) => {
      const name = root.querySelector('#f-name').value.trim();
      if (!name) return false;
      if (!S.folders.includes(name)) S.folders.push(name);
      persist(); renderBookmarks(page, tab);
    }, 'Create');
  });
  page.querySelectorAll('[data-edit]').forEach((el) => el.addEventListener('click', (e) => {
    e.stopPropagation(); editBookmark(Number(el.dataset.edit));
  }));
  page.querySelector('#bm-import').addEventListener('click', () => importBookmarks());
  const openAll = page.querySelector('#bm-open-all');
  if (openAll) openAll.addEventListener('click', () => {
    list.forEach((b, i) => {
      if (i === 0) navigate(tab, b.url);
      else newTab({ url: b.url, activate: false });
    });
  });
  const delFolder = page.querySelector('#bm-del-folder');
  if (delFolder) delFolder.addEventListener('click', () => {
    confirmModal('Delete folder',
      'Delete folder "' + folder + '"? Its bookmarks move to the top level.',
      'Delete', () => {
        for (const b of S.bookmarks) if (b.folder === folder) b.folder = '';
        S.folders = S.folders.filter((f) => f !== folder);
        renderBookmarks._folder = 'All';
        persist(); renderBookmarks(page, tab); syncChrome();
      });
  });
  wireRows(page, tab);
}
function renderReadingList(page, tab) {
  const list = S.readingList || [];
  page.innerHTML = pageHead('Reading list',
    list.some((x) => x.read)
      ? '<button class="btn ghost" id="rl-clear-read">Clear read</button>' : '') +
    (list.length ? list.map((x, i) =>
      '<div class="list-row" data-url="' + esc(x.url) + '">' +
      '<img src="' + esc(faviconUrl(x.url)) + '" alt="">' +
      '<div class="grow"><div class="title"' +
      (x.read ? ' style="color:var(--muted)"' : '') + '>' + esc(x.title || x.url) +
      '</div><div class="url">' + esc(x.url) + (x.read ? ' &middot; Read' : '') +
      '</div></div>' +
      '<button class="btn ghost" data-rl-toggle="' + i + '">' +
      (x.read ? 'Mark unread' : 'Mark read') + '</button>' +
      '<button class="icon-btn small" data-rl-del="' + i + '" title="Remove">&times;</button></div>'
    ).join('')
    : '<div class="empty">Nothing saved yet. Use Bookmarks and lists &gt; ' +
      'Add tab to reading list.</div>') + '</div>';
  const clear = page.querySelector('#rl-clear-read');
  if (clear) clear.addEventListener('click', () => {
    S.readingList = list.filter((x) => !x.read);
    persist(); renderReadingList(page, tab);
  });
  page.querySelectorAll('[data-rl-toggle]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const x = S.readingList[Number(el.dataset.rlToggle)];
      x.read = !x.read; persist(); renderReadingList(page, tab);
    }));
  page.querySelectorAll('[data-rl-del]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      S.readingList.splice(Number(el.dataset.rlDel), 1);
      persist(); renderReadingList(page, tab);
    }));
  wireRows(page, tab);
}
function addToReadingList(tab) {
  if (IS_PRIVATE_WINDOW || (tab && tab.private)) {
    toast('Reading list is not saved from a private tab'); return;
  }
  if (!tab || tab.internal || !/^https?:/.test(tab.url)) {
    toast('Open a website to add it to the reading list'); return;
  }
  if (!Array.isArray(S.readingList)) S.readingList = [];
  const existing = S.readingList.find((x) => x.url === tab.url);
  if (existing) {
    existing.read = false; existing.time = Date.now();
    toast('Already in reading list — marked unread');
  } else {
    S.readingList.unshift({ title: tab.title || hostOf(tab.url), url: tab.url,
      time: Date.now(), read: false });
    toast('Added to reading list');
  }
  persist();
  if (settings().sidebar) renderSidebar('reading');
}
function editBookmark(index) {
  const b = S.bookmarks[index];
  openModal('Edit bookmark',
    '<label>Title</label><input id="bm-title" value="' + esc(b.title) + '">' +
    '<label>URL</label><input id="bm-url" value="' + esc(b.url) + '">' +
    '<label>Folder</label><select id="bm-folder-sel"><option value="">No folder</option>' +
    S.folders.map((f) => '<option' + (b.folder === f ? ' selected' : '') + '>' + esc(f) + '</option>').join('') +
    '</select><div style="margin-top:16px"><button class="btn danger" id="bm-del">Delete bookmark</button></div>',
    (root) => {
      b.title = root.querySelector('#bm-title').value.trim() || b.title;
      b.url = resolveInput(root.querySelector('#bm-url').value) || b.url;
      b.folder = root.querySelector('#bm-folder-sel').value;
      persist(); renderPage(); syncChrome();
    });
  document.querySelector('#bm-del').addEventListener('click', () => {
    S.bookmarks.splice(index, 1); persist();
    $('modal-root').innerHTML = ''; renderPage(); syncChrome();
  });
}
function renderHistory(page, tab) {
  const q = (renderHistory._q || '').toLowerCase();
  const list = S.history.filter((h) => !q || (h.title + h.url).toLowerCase().includes(q));
  let html = pageHead('History', '<button class="btn danger" id="hist-clear">Clear all</button>') +
    '<div class="search-box"><span>&#128269;</span><input id="hist-q" placeholder="Search history" value="' +
    esc(renderHistory._q || '') + '"></div>';
  if (!list.length) html += '<div class="empty">No history yet.</div>';
  let lastDay = '';
  for (const h of list.slice(0, 300)) {
    const day = new Date(h.time).toLocaleDateString(undefined,
      { weekday: 'long', day: 'numeric', month: 'long' });
    if (day !== lastDay) { html += '<div class="day-head">' + esc(day) + '</div>'; lastDay = day; }
    const i = S.history.indexOf(h);
    html += '<div class="list-row" data-url="' + esc(h.url) + '">' +
      '<img src="' + esc(faviconUrl(h.url)) + '" alt="">' +
      '<div class="grow"><div class="title">' + esc(h.title || h.url) + '</div><div class="url">' +
      esc(h.url) + '</div></div><span class="meta">' +
      esc(new Date(h.time).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) +
      '</span><button class="icon-btn small" data-del="' + i + '" title="Delete">&times;</button></div>';
  }
  page.innerHTML = html + '</div>';
  page.querySelector('#hist-q').addEventListener('input', (e) => {
    renderHistory._q = e.target.value; renderHistory(page, tab);
    const input = page.querySelector('#hist-q'); input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  page.querySelector('#hist-clear').addEventListener('click', () => {
    confirmModal('Clear history', 'Delete all browsing history?', 'Clear', () => {
      S.history = []; persist(); renderHistory(page, tab);
    });
  });
  page.querySelectorAll('[data-del]').forEach((el) => el.addEventListener('click', (e) => {
    e.stopPropagation();
    S.history.splice(Number(el.dataset.del), 1); persist(); renderHistory(page, tab);
  }));
  wireRows(page, tab);
}
function fmtSize(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return n.toFixed(i ? 1 : 0) + ' ' + u[i];
}
let managerDownloads = [];
let libraryDownloads = null; // {dir, private, files} from main
function refreshDownloadsData(tab) {
  window.vantor.downloadsList().then((list) => {
    managerDownloads = list || [];
    const t = activeTab();
    if (t && t.internal === 'downloads') renderDownloads($('page'), t);
  }).catch(() => {});
  window.vantor.downloadsLibrary().then((lib) => {
    libraryDownloads = lib || { dir: '', files: [] };
    const t = activeTab();
    if (t && t.internal === 'downloads') renderDownloads($('page'), t);
  }).catch(() => {});
}
function fileUrlOf(fullPath) {
  return 'file:///' + String(fullPath).replace(/\\/g, '/')
    .split('/').map(encodeURIComponent).join('/');
}
function playDownloadFile(file) {
  const tab = newTab({ private: IS_PRIVATE_WINDOW });
  tab.internal = null;
  tab.title = file.name;
  tab.url = fileUrlOf(file.path);
  const wv = ensureWebview(tab);
  wv.setAttribute('src', tab.url);
  renderTabs(); syncChrome();
}
function fmtEta(sec) {
  if (!sec) return '';
  if (sec >= 3600) return Math.floor(sec / 3600) + 'h ' + Math.round(sec % 3600 / 60) + 'm left';
  if (sec >= 60) return Math.floor(sec / 60) + 'm ' + (sec % 60) + 's left';
  return sec + 's left';
}
function renderDownloads(page, tab) {
  const mgr = managerDownloads;
  const list = S.downloads;
  const mgrHtml = mgr.map((d) => {
      const pct = d.total ? Math.min(100, Math.round(d.received / d.total * 100)) : 0;
      const state = d.state === 'completed' ? 'Done'
        : d.state === 'cancelled' ? 'Cancelled'
        : d.state === 'interrupted' ? 'Failed' + (d.error ? ' — ' + d.error : '')
        : d.state === 'paused' ? 'Paused ' + pct + '%'
        : 'Downloading ' + pct + '%' +
          (d.speed ? ' · ' + fmtSize(d.speed) + '/s' : '') +
          (d.eta ? ' · ' + fmtEta(d.eta) : '') +
          (d.connections > 1 ? ' · ' + d.connections + ' connections' : '');
      return '<div class="list-row" style="cursor:default"><div class="grow">' +
        '<div class="title">' + esc(d.filename) + '</div><div class="url">' + esc(state) +
        (d.total ? ' &middot; ' + fmtSize(d.received) + ' / ' + fmtSize(d.total) : '') + '</div>' +
        (d.state === 'downloading' || d.state === 'paused'
          ? '<div class="dl-bar"><div style="width:' + pct + '%"></div></div>' : '') +
        '</div>' +
        (d.state === 'downloading'
          ? '<button class="btn ghost" data-mpause="' + esc(d.id) + '">Pause</button>' +
            '<button class="btn ghost" data-mcancel="' + esc(d.id) + '">Cancel</button>'
          : d.state === 'paused' || d.state === 'interrupted'
            ? '<button class="btn ghost" data-mresume="' + esc(d.id) + '">Resume</button>' +
              '<button class="btn ghost" data-mcancel="' + esc(d.id) + '">Cancel</button>'
            : d.state === 'completed'
              ? '<button class="btn ghost" data-mopen="' + esc(d.id) + '">Open</button>' +
                '<button class="btn ghost" data-mfolder="' + esc(d.id) + '">Folder</button>'
              : '') +
        '<button class="icon-btn small" data-mremove="' + esc(d.id) + '" title="Remove from list">&times;</button></div>';
    }).join('');
  const lib = libraryDownloads;
  const libQ = (renderDownloads._q || '').toLowerCase();
  const libFiles = lib ? lib.files.filter((f) =>
    !libQ || f.name.toLowerCase().includes(libQ)) : [];
  const libHtml = '<div class="day-head" style="margin-top:26px">Download folder' +
    (lib && lib.dir ? ' &middot; ' + esc(lib.dir) : '') + '</div>' +
    '<div class="search-box"><span>&#128269;</span><input id="dl-q" ' +
    'placeholder="Search downloaded files" value="' + esc(renderDownloads._q || '') + '">' +
    '</div><div style="display:flex;gap:8px;margin-bottom:14px">' +
    (lib && lib.dir ? '<button class="btn ghost" id="dl-open-folder">Open folder</button>' : '') +
    '<button class="btn ghost" id="dl-refresh">Refresh</button></div>' +
    (!lib ? '<div class="empty">Loading files…</div>'
      : libFiles.length ? libFiles.map((f, i) =>
        '<div class="list-row" style="cursor:default"><span style="font-size:18px">' +
        (f.isDir ? '&#128193;' : f.media ? '&#127916;' : '&#128196;') + '</span>' +
        '<div class="grow"><div class="title">' + esc(f.name) + '</div>' +
        '<div class="url">' + (f.isDir ? 'Folder' : fmtSize(f.size) || '0 B') +
        ' &middot; ' + esc(new Date(f.mtime).toLocaleString(undefined,
          { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) +
        '</div></div>' +
        (f.media && !f.isDir
          ? '<button class="btn ghost" data-libplay="' + i + '">Play</button>' : '') +
        '<button class="btn ghost" data-libopen="' + i + '">Open</button>' +
        '<button class="btn ghost" data-libreveal="' + i + '">Reveal</button>' +
        '<button class="btn ghost" data-libdel="' + i + '">Delete</button></div>').join('')
      : '<div class="empty">' + (libQ ? 'No files match that search.'
          : lib.private ? 'Files you download in this private window will appear here. Nothing is recorded.'
          : 'No files in the download folder yet.') + '</div>');
  page.innerHTML = pageHead('Downloads',
    (list.length || mgr.length) ? '<button class="btn ghost" id="dl-clear">Clear list</button>' : '') +
    mgrHtml +
    (list.length ? list.map((d, i) => {
      const pct = d.total ? Math.min(100, Math.round(d.received / d.total * 100)) : 0;
      const state = d.state === 'completed' ? 'Done'
        : d.state === 'cancelled' ? 'Cancelled'
        : d.state === 'interrupted' ? 'Failed'
        : 'Downloading ' + pct + '%';
      return '<div class="list-row" style="cursor:default"><div class="grow">' +
        '<div class="title">' + esc(d.filename) + '</div><div class="url">' + esc(state) +
        (d.total ? ' &middot; ' + fmtSize(d.received) + ' / ' + fmtSize(d.total) : '') + '</div>' +
        (d.state === 'progressing' ? '<div class="dl-bar"><div style="width:' + pct + '%"></div></div>' : '') +
        '</div>' +
        (d.state === 'progressing'
          ? '<button class="btn ghost" data-cancel="' + esc(d.id) + '">Cancel</button>'
          : d.state === 'completed'
            ? '<button class="btn ghost" data-open="' + i + '">Open</button>' +
              '<button class="btn ghost" data-folder="' + i + '">Folder</button>'
            : '') +
        '<button class="icon-btn small" data-remove="' + i + '" title="Remove from list">&times;</button></div>';
    }).join('') : (mgr.length ? '' : '<div class="empty">No downloads yet.</div>')) +
    libHtml + '</div>';
  const libSearch = page.querySelector('#dl-q');
  if (libSearch) libSearch.addEventListener('input', (e) => {
    renderDownloads._q = e.target.value; renderDownloads(page, tab);
    const input = page.querySelector('#dl-q'); input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  const openFolder = page.querySelector('#dl-open-folder');
  if (openFolder) openFolder.addEventListener('click', () =>
    window.vantor.openPath(libraryDownloads.dir));
  page.querySelector('#dl-refresh').addEventListener('click', () => refreshDownloadsData(tab));
  page.querySelectorAll('[data-libplay]').forEach((el) => el.addEventListener('click', () =>
    playDownloadFile(libFiles[Number(el.dataset.libplay)])));
  page.querySelectorAll('[data-libopen]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.openPath(libFiles[Number(el.dataset.libopen)].path)));
  page.querySelectorAll('[data-libreveal]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.showInFolder(libFiles[Number(el.dataset.libreveal)].path)));
  page.querySelectorAll('[data-libdel]').forEach((el) => el.addEventListener('click', () => {
    const f = libFiles[Number(el.dataset.libdel)];
    confirmModal('Delete file', 'Move "' + f.name + '" to the Recycle Bin?', 'Delete',
      async () => {
        const r = await window.vantor.downloadsDeleteFile(f.path).catch(() => null);
        if (r && r.ok) { toast('Deleted ' + f.name); refreshDownloadsData(tab); }
        else toast((r && r.error) || 'Could not delete that file');
      });
  }));
  const clear = page.querySelector('#dl-clear');
  if (clear) clear.addEventListener('click', () => {
    S.downloads = S.downloads.filter((d) => d.state === 'progressing');
    window.vantor.downloadsClearCompleted();
    managerDownloads = managerDownloads.filter((d) => d.state === 'downloading');
    persist(); renderDownloads(page, tab);
  });
  page.querySelectorAll('[data-mpause]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.downloadPause(el.dataset.mpause)));
  page.querySelectorAll('[data-mresume]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.downloadResume(el.dataset.mresume)));
  page.querySelectorAll('[data-mcancel]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.downloadCancelManager(el.dataset.mcancel)));
  page.querySelectorAll('[data-mremove]').forEach((el) => el.addEventListener('click', () => {
    window.vantor.downloadRemoveManager(el.dataset.mremove);
    managerDownloads = managerDownloads.filter((d) => d.id !== el.dataset.mremove);
    renderDownloads(page, tab);
  }));
  page.querySelectorAll('[data-mopen]').forEach((el) => el.addEventListener('click', () => {
    const d = managerDownloads.find((x) => x.id === el.dataset.mopen);
    if (d) window.vantor.openPath(d.path);
  }));
  page.querySelectorAll('[data-mfolder]').forEach((el) => el.addEventListener('click', () => {
    const d = managerDownloads.find((x) => x.id === el.dataset.mfolder);
    if (d) window.vantor.showInFolder(d.path);
  }));
  page.querySelectorAll('[data-cancel]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.downloadCancel(el.dataset.cancel)));
  page.querySelectorAll('[data-open]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.openPath(S.downloads[Number(el.dataset.open)].path)));
  page.querySelectorAll('[data-folder]').forEach((el) => el.addEventListener('click', () =>
    window.vantor.showInFolder(S.downloads[Number(el.dataset.folder)].path)));
  page.querySelectorAll('[data-remove]').forEach((el) => el.addEventListener('click', () => {
    S.downloads.splice(Number(el.dataset.remove), 1); persist(); renderDownloads(page, tab);
  }));
}


/* ---------------- Vero Search ----------------
 * A clean branded search page. Results are opened on the user's chosen
 * engine — Vero does not scrape or proxy result pages. */
function renderSearch(page, tab) {
  const q = tab.searchQuery || '';
  const category = SEARCH_CATEGORIES.some(([id]) => id === tab.searchCategory)
    ? tab.searchCategory : 'all';
  const recent = (!tab.private && !IS_PRIVATE_WINDOW)
    ? (S.searchHistory || []).slice(0, 8) : [];
  page.innerHTML = '<div class="page-inner search-page">' +
    '<img class="logo-img small" src="../../assets/icon.png" alt="Vero">' +
    '<div class="search-wordmark">Vero <span>Search</span></div>' +
    '<form class="home-search search-main" id="vantor-search-form">' +
      '<span class="search-ico">&#128269;</span>' +
      '<input id="vantor-search-q" value="' + esc(q) + '" placeholder="Search the web" autocomplete="off">' +
      '<button type="submit">Search</button>' +
      '<div id="search-suggestions" class="search-suggestions hidden"></div>' +
    '</form>' +
    '<div class="search-cats">' + SEARCH_CATEGORIES.map(([id, label]) =>
      '<button type="button" class="chip' + (id === category ? ' sel' : '') +
      '" data-search-cat="' + id + '">' + label +
      (id === 'maps' ? ' &#8599;' : '') + '</button>').join('') + '</div>' +
    (recent.length
      ? '<div class="recent-searches"><div class="recent-head"><span>Recent</span>' +
        '<button id="clear-recent-searches">Clear</button></div>' +
        recent.map((r) => '<button class="recent-item" data-recent="' + esc(r.q) + '">' +
          '<span>&#128337;</span><span>' + esc(r.q) + '</span></button>').join('') +
        '</div>'
      : '') +
    '<div class="search-engine-note">Results in Vero &middot; Maps opens ' +
      esc((ENGINES[settings().engine] || ENGINES.google).name) + ' &#8599;</div>' +
    '</div>';
  const input = page.querySelector('#vantor-search-q');
  const box = page.querySelector('#search-suggestions');
  let timer = null;
  let token = 0;
  const submit = (cat) => {
    const query = input.value.trim();
    if (!query) { input.focus(); return; }
    // Vero Search always lands on Vero's own results page
    // (Maps opens the engine page, marked ↗ on its chip).
    recordRecentSearch(query);
    if ((cat || category) === 'maps') navigate(tab, searchUrl(query, 'maps'));
    else navigate(tab, vantorResultsUrl(query, cat || category));
  };
  page.querySelector('#vantor-search-form').addEventListener('submit', (e) => {
    e.preventDefault(); submit(category);
  });
  page.querySelectorAll('[data-search-cat]').forEach((el) =>
    el.addEventListener('click', () => {
      const query = input.value.trim();
      if (query) submit(el.dataset.searchCat);
      else navigate(tab, vantorSearchUrl('', el.dataset.searchCat));
    }));
  page.querySelectorAll('[data-recent]').forEach((el) =>
    el.addEventListener('click', () => {
      input.value = el.dataset.recent; submit(category);
    }));
  const clear = page.querySelector('#clear-recent-searches');
  if (clear) clear.addEventListener('click', () => {
    S.searchHistory = []; persist(); renderSearch(page, tab);
  });
  input.addEventListener('input', () => {
    const query = input.value.trim();
    const mine = ++token;
    clearTimeout(timer);
    if (!query || IS_PRIVATE_WINDOW || !settings().suggestions ||
        (tab.private && !settings().privateSuggestions)) {
      box.classList.add('hidden'); box.innerHTML = ''; return;
    }
    timer = setTimeout(async () => {
      const list = await window.vantor.suggestions(settings().engine, query)
        .catch(() => []);
      if (mine !== token || input.value.trim() !== query) return;
      const items = [...new Set([query, ...list])].slice(0, 8);
      box.innerHTML = items.map((item) =>
        '<button type="button" data-suggestion="' + esc(item) + '">' +
        '<span>&#128269;</span><span>' + esc(item) + '</span></button>').join('');
      box.classList.toggle('hidden', !items.length);
      box.querySelectorAll('[data-suggestion]').forEach((el) =>
        el.addEventListener('mousedown', (e) => {
          e.preventDefault(); input.value = el.dataset.suggestion; submit(category);
        }));
    }, 140);
  });
  input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 120));
  if (!q) setTimeout(() => input.focus(), 30);
}


/* ---------------- Vero Search results (own UI) ----------------
 * Line-by-line results in Vero's own design — never another engine's
 * page. Data: Tavily / Serper / Brave Search API with the user's own key
 * (Tavily and Serper need no card), else the limited DuckDuckGo +
 * Wikipedia answer, labelled honestly. */
let resultsToken = 0;
function resultCardHtml(r, category) {
  const thumb = r.thumbnail
    ? '<img class="res-thumb" src="' + esc(r.thumbnail) +
      '" alt="" loading="lazy">'
    : '';
  const meta = [r.age, r.duration, r.views ? r.views + ' views' : '']
    .filter(Boolean).join(' \u00b7 ');
  let crumb = r.host || '';
  try {
    const u = new URL(r.url);
    const parts = u.pathname.split('/').filter(Boolean).slice(0, 2)
      .map((x) => { try { return decodeURIComponent(x); } catch (e) { return x; } });
    if (parts.length) crumb += ' \u203a ' + parts.join(' \u203a ');
  } catch (e) { /* keep host */ }
  return '<article class="res-card" data-res-url="' + esc(r.url) + '">' +
    '<div class="res-main">' +
      '<div class="res-site">' +
        '<span class="res-favicon">' +
          (r.favicon ? '<img src="' + esc(r.favicon) + '" alt="">'
            : '<span>' + esc((r.site || r.host || '?').slice(0, 1).toUpperCase()) + '</span>') +
        '</span>' +
        '<span class="res-site-text">' +
          '<span class="res-site-name">' + esc(r.site || r.host) + '</span>' +
          '<span class="res-host">' + esc(crumb) + '</span>' +
        '</span>' +
      '</div>' +
      '<h3 class="res-title">' + esc(r.title) + '</h3>' +
      (r.snippet ? '<p class="res-snippet">' +
        (meta ? '<span class="res-age">' + esc(meta) + ' \u2014 </span>' : '') +
        esc(r.snippet) + '</p>'
        : (meta ? '<p class="res-snippet"><span class="res-age">' +
          esc(meta) + '</span></p>' : '')) +
    '</div>' + thumb + '</article>';
}
function renderResults(page, tab) {
  const q = tab.searchQuery || '';
  const category = SEARCH_CATEGORIES.some(([id]) => id === tab.searchCategory)
    ? tab.searchCategory : 'all';
  if (!q) { navigate(tab, vantorSearchUrl('', category)); return; }
  const engineName = (ENGINES[settings().engine] || ENGINES.google).name;
  page.innerHTML = '<div class="page-inner results-page">' +
    '<div class="results-head">' +
      '<img class="logo-img results-logo" src="../../assets/icon.png" alt="Vero">' +
      '<form class="home-search results-search" id="results-form">' +
        '<span class="search-ico">&#128269;</span>' +
        '<input id="results-q" value="' + esc(q) + '" placeholder="Search the web" autocomplete="off">' +
        '<button type="submit">Search</button>' +
      '</form>' +
    '</div>' +
    '<nav class="results-cats">' + SEARCH_CATEGORIES.map(([id, label]) =>
      '<button type="button" class="res-tab' + (id === category ? ' sel' : '') +
      '" data-res-cat="' + id + '">' + label +
      (id === 'maps' ? ' &#8599;' : '') + '</button>').join('') + '</nav>' +
    '<div id="results-body"><div class="res-loading">' +
      '<div class="res-skel"></div><div class="res-skel"></div>' +
      '<div class="res-skel"></div></div></div>' +
    '</div>';
  const input = page.querySelector('#results-q');
  page.querySelector('#results-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) { input.focus(); return; }
    recordRecentSearch(query);
    navigate(tab, vantorResultsUrl(query, category));
  });
  page.querySelectorAll('[data-res-cat]').forEach((el) =>
    el.addEventListener('click', () => {
      const cat = el.dataset.resCat;
      if (cat === 'maps') { navigate(tab, searchUrl(q, 'maps')); return; }
      if (cat !== category) navigate(tab, vantorResultsUrl(q, cat));
    }));

  const body = page.querySelector('#results-body');
  const mine = ++resultsToken;
  const openEngineBtn = '<button class="btn ghost" id="res-open-engine">Open in ' +
    esc(engineName) + ' &#8599;</button>';
  const wireCommon = () => {
    body.querySelectorAll('img').forEach((img) =>
      img.addEventListener('error', () => img.remove()));
    const oe = body.querySelector('#res-open-engine');
    if (oe) oe.addEventListener('click', () =>
      navigate(tab, searchUrl(q, category)));
    const addKey = body.querySelector('#res-add-key');
    if (addKey) addKey.addEventListener('click', () =>
      openSettingsSection(tab, 'search'));
    body.querySelectorAll('[data-res-url]').forEach((el) =>
      el.addEventListener('click', (e) => {
        const url = el.dataset.resUrl;
        if (e.ctrlKey || e.metaKey || e.button === 1) {
          newTab({ url, private: tab.private, activate: false });
        } else navigate(tab, url);
      }));
    body.querySelectorAll('[data-related]').forEach((el) =>
      el.addEventListener('click', () => {
        recordRecentSearch(el.dataset.related);
        navigate(tab, vantorResultsUrl(el.dataset.related, 'all'));
      }));
  };

  window.vantor.searchResults(q, category).then((data) => {
    if (mine !== resultsToken || !body.isConnected) return;
    if (!data || !data.ok) {
      body.innerHTML = '<div class="res-note"><b>Could not load results.</b>' +
        '<span>Check your connection, then try again.</span>' +
        '<div class="res-note-actions"><button class="btn" id="res-retry">Try again</button>' +
        openEngineBtn + '</div></div>';
      body.querySelector('#res-retry').addEventListener('click', () =>
        renderResults(page, tab));
      wireCommon();
      return;
    }
    let html = '';
    const providerName = data.providerName || 'Search API';
    if (data.keyError) {
      html += '<div class="res-note warn"><b>' +
        (data.keyError === 'invalid-key' ? providerName + ' key was rejected.'
          : data.keyError === 'rate-limit' ? providerName + ' limit reached for now.'
          : providerName + ' could not be reached.') + '</b>' +
        '<span>Showing the limited no-key answer below. Check the key in Settings.</span>' +
        '<div class="res-note-actions"><button class="btn ghost" id="res-add-key">Check key</button>' +
        openEngineBtn + '</div></div>';
    } else if (data.source === 'fallback') {
      html += '<div class="res-note"><b>Limited results.</b>' +
        '<span>Full line-by-line results need a free search API key — ' +
        'Tavily and Serper need no card ' +
        '(কার্ড ছাড়াই ফ্রি key যোগ করলেই পুরো ফলাফল আসবে). This answer is from ' +
        'DuckDuckGo + Wikipedia.</span>' +
        '<div class="res-note-actions"><button class="btn" id="res-add-key">Add free key</button>' +
        openEngineBtn + '</div></div>';
    }
    if (data.limited) {
      html += '<div class="empty">' + esc(category) +
        (data.unsupported
          ? ' results are not offered by ' + esc(providerName) +
            ' — switch provider in Settings, or open them in '
          : ' results need a free search API key, or open them in ') +
        esc(engineName) + '.</div>';
    }
    const k = data.knowledge;
    if (k && (k.title || k.text)) {
      html += '<aside class="res-knowledge" data-res-url="' + esc(k.url || '') + '">' +
        '<div class="res-knowledge-main"><h2>' + esc(k.title) + '</h2>' +
        (k.source ? '<div class="res-knowledge-source">' + esc(k.source) + '</div>' : '') +
        '<p>' + esc(k.text) + '</p></div>' +
        (k.image ? '<img src="' + esc(k.image) + '" alt="">' : '') +
        '</aside>';
    }
    if (category === 'images' && data.results.length) {
      html += '<div class="res-images">' + data.results.map((r) =>
        '<figure class="res-image" data-res-url="' + esc(r.url) + '">' +
        '<img src="' + esc(r.image || r.thumbnail) +
        '" alt="" loading="lazy">' +
        '<figcaption><b>' + esc(r.title) + '</b><span>' +
        esc(r.source || r.host) + '</span></figcaption></figure>').join('') + '</div>';
    } else if (data.results.length) {
      html += '<div class="res-list">' +
        data.results.map((r) => resultCardHtml(r, category)).join('') + '</div>';
    } else if (!data.limited) {
      html += '<div class="empty">No results for &ldquo;' + esc(q) + '&rdquo;.</div>';
    }
    if (data.related && data.related.length) {
      html += '<div class="res-related"><h2>Related searches</h2><div>' +
        data.related.map((r) => '<button class="res-related-item" data-related="' +
          esc(r) + '">' + esc(r) + '</button>').join('') + '</div></div>';
    }
    html += '<div class="search-engine-note">' +
      (data.source && data.source.endsWith('-api')
        ? 'Vero Search &middot; data: ' + esc(providerName)
        : 'Vero Search &middot; data: DuckDuckGo + Wikipedia') + '</div>';
    body.innerHTML = html;
    wireCommon();
  }).catch(() => {
    if (mine !== resultsToken || !body.isConnected) return;
    body.innerHTML = '<div class="res-note"><b>Could not load results.</b>' +
      '<div class="res-note-actions">' + openEngineBtn + '</div></div>';
    wireCommon();
  });
}

/* ---------------- extensions UI ---------------- */
let extensionRecords = [];
function renderExtensionActions() {
  const box = $('extension-actions');
  if (!box) return;
  box.innerHTML = '';
  if (IS_PRIVATE_WINDOW) return;
  for (const ext of extensionRecords.filter((e) => e.enabled && e.loaded)) {
    const b = document.createElement('button');
    b.className = 'icon-btn extension-action';
    b.title = ext.name;
    b.innerHTML = ext.icon
      ? '<img src="' + esc(ext.icon) + '" alt="">'
      : '<span>' + esc((ext.name || 'E').slice(0, 1).toUpperCase()) + '</span>';
    b.addEventListener('click', () => openExtensionPopup(ext));
    box.appendChild(b);
  }
}
function openExtensionPopup(ext) {
  const panel = $('menu-panel');
  $('shield-panel').classList.add('hidden');
  panel.innerHTML = '<div class="extension-popup-head"><span>' + esc(ext.name) +
    '</span><button class="icon-btn small" id="ext-popup-close">&times;</button></div>';
  if (ext.popup && ext.electronId) {
    const wv = document.createElement('webview');
    wv.className = 'extension-popup';
    wv.setAttribute('src', 'chrome-extension://' + ext.electronId + '/' +
      String(ext.popup).replace(/^\/+/, ''));
    panel.appendChild(wv);
  } else if (ext.options) {
    panel.insertAdjacentHTML('beforeend',
      '<div class="sub">No popup. Options are available.</div>' +
      '<button class="btn ghost" id="ext-popup-options">Open options</button>');
    panel.querySelector('#ext-popup-options').addEventListener('click', async () => {
      panel.classList.add('hidden');
      await window.vantor.extensionsOpenOptions(ext.id);
    });
  } else {
    panel.insertAdjacentHTML('beforeend',
      '<div class="sub">Running in pages. No popup.</div>');
  }
  panel.querySelector('#ext-popup-close').addEventListener('click', () =>
    panel.classList.add('hidden'));
  panel.classList.remove('hidden');
}
async function refreshExtensions(page, tab) {
  extensionRecords = await window.vantor.extensionsList().catch(() => []);
  renderExtensionActions();
  const box = page && page.querySelector('#extensions-list');
  if (!box) return;
  if (IS_PRIVATE_WINDOW) {
    box.innerHTML = '<div class="empty compact">Unavailable in private windows.</div>';
    return;
  }
  box.innerHTML = extensionRecords.length ? extensionRecords.map((ext) =>
    '<div class="extension-row">' +
      (ext.icon ? '<img src="' + esc(ext.icon) + '" alt="">'
        : '<span class="extension-letter">' + esc((ext.name || 'E').slice(0, 1)) + '</span>') +
      '<div class="grow"><div class="title">' + esc(ext.name) +
        (ext.version ? ' <span class="meta">' + esc(ext.version) + '</span>' : '') + '</div>' +
        '<div class="hint">' + esc(ext.error || ext.description ||
          (ext.loaded ? 'Loaded' : ext.enabled ? 'Not loaded' : 'Off')) + '</div></div>' +
      '<button class="switch' + (ext.enabled ? ' on' : '') + '" data-ext-toggle="' +
        esc(ext.id) + '" aria-label="Enable extension"></button>' +
      (ext.options ? '<button class="btn ghost" data-ext-options="' + esc(ext.id) +
        '">Options</button>' : '') +
      '<button class="btn ghost" data-ext-remove="' + esc(ext.id) + '">Remove</button>' +
    '</div>').join('')
    : '<div class="empty compact">No extensions.</div>';
  box.querySelectorAll('[data-ext-toggle]').forEach((el) =>
    el.addEventListener('click', async () => {
      const ext = extensionRecords.find((x) => x.id === el.dataset.extToggle);
      try {
        extensionRecords = await window.vantor.extensionsSetEnabled(ext.id, !ext.enabled);
        renderExtensionActions(); refreshExtensions(page, tab);
      } catch (e) { toast(String((e && e.message) || e)); }
    }));
  box.querySelectorAll('[data-ext-options]').forEach((el) =>
    el.addEventListener('click', () => window.vantor.extensionsOpenOptions(el.dataset.extOptions)));
  box.querySelectorAll('[data-ext-remove]').forEach((el) =>
    el.addEventListener('click', async () => {
      extensionRecords = await window.vantor.extensionsRemove(el.dataset.extRemove);
      renderExtensionActions(); refreshExtensions(page, tab);
    }));
}

/* ---------------- sync UI ---------------- */
function syncOpenTabs() {
  return tabs.filter((t) => !t.private && !t.internal && /^https?:\/\//.test(t.url))
    .map((t) => ({ title: t.title, url: t.url, pinned: !!t.pinned }));
}
async function applySyncedState(result) {
  S = await window.vantor.getState();
  if (!Array.isArray(S.readingList)) S.readingList = [];
  if (!Array.isArray(S.bookmarks)) S.bookmarks = [];
  if (!Array.isArray(S.folders)) S.folders = [];
  applyTheme(); renderTabs(); syncChrome();
  const tab = activeTab();
  const openTabs = (result && result.openTabs) || [];
  let opened = 0;
  for (const item of openTabs) {
    if (!tabs.some((t) => t.url === item.url)) {
      newTab({ url: item.url, pinned: !!item.pinned, activate: false, lazy: true });
      opened++;
    }
  }
  if (tab && tab.internal === 'settings') renderSettings($('page'), tab);
  toast(opened ? 'Synced. ' + opened + ' tab' + (opened === 1 ? '' : 's') + ' added.'
    : 'Synced.');
}
function paintSyncStatus(page, st) {
  const el = page && page.querySelector('#sync-status');
  if (!el || !st) return;
  el.textContent = st.lastStatus || 'Not set up';
  const meta = page.querySelector('#sync-meta');
  if (meta) {
    meta.textContent = st.hasCode
      ? (st.codeStored ? 'Code saved securely on this PC' : 'Code kept for this run only') +
        (st.lastSyncAt ? ' · ' + new Date(st.lastSyncAt).toLocaleString() : '')
      : 'No account. One code for your devices.';
  }
  const history = page.querySelector('#sync-history');
  const auto = page.querySelector('#sync-auto');
  if (history) history.classList.toggle('on', !!st.includeHistory);
  if (auto) auto.classList.toggle('on', !!st.auto);
}
async function refreshSync(page) {
  const st = await window.vantor.syncStatus().catch(() => null);
  paintSyncStatus(page, st);
  return st;
}
function wireSyncSettings(page, tab) {
  const run = async (fn, after) => {
    try {
      const result = await fn();
      await refreshSync(page);
      if (after) await after(result);
      return result;
    } catch (e) {
      toast(String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': Error: /, ''));
      await refreshSync(page);
      return null;
    }
  };
  page.querySelector('#sync-generate').addEventListener('click', () =>
    run(() => window.vantor.syncGenerate(), async (result) => {
      if (!result) return;
      openModal('Sync code',
        '<p class="modal-note">Enter this code on your other device. Keep it private.</p>' +
        '<div class="sync-code">' + esc(result.code) + '</div>',
        () => true, 'Done');
    }));
  page.querySelector('#sync-connect').addEventListener('click', () => {
    openModal('Connect sync',
      '<label>Sync code</label><input id="sync-code-input" autocomplete="off" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">',
      (root) => {
        const code = root.querySelector('#sync-code-input').value.trim();
        if (!code) return false;
        run(() => window.vantor.syncConnect(code));
      }, 'Connect');
  });
  page.querySelector('#sync-show').addEventListener('click', async () => {
    const code = await window.vantor.syncShowCode().catch(() => '');
    openModal('Sync code', code
      ? '<div class="sync-code">' + esc(code) + '</div>'
      : '<p class="modal-note">No sync code set up.</p>', () => true, 'Done');
  });
  page.querySelector('#sync-push').addEventListener('click', () =>
    run(() => window.vantor.syncPush(syncOpenTabs())));
  page.querySelector('#sync-pull').addEventListener('click', () =>
    run(() => window.vantor.syncPull(), applySyncedState));
  page.querySelector('#sync-export').addEventListener('click', () =>
    run(() => window.vantor.syncExport(syncOpenTabs())));
  page.querySelector('#sync-import').addEventListener('click', () =>
    run(() => window.vantor.syncImport(), async (result) => {
      if (result && !result.cancelled) await applySyncedState(result);
    }));
  page.querySelector('#sync-disconnect').addEventListener('click', () =>
    run(() => window.vantor.syncDisconnect()));
  page.querySelector('#sync-history').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    await run(() => window.vantor.syncOptions({ includeHistory: on }));
  });
  page.querySelector('#sync-auto').addEventListener('click', async (e) => {
    const on = !e.currentTarget.classList.contains('on');
    await run(() => window.vantor.syncOptions({ auto: on }));
  });
  refreshSync(page);
}

function setRow(label, hint, controlHtml) {
  return '<div class="set-row"><div class="grow">' + esc(label) +
    (hint ? '<span class="hint">' + esc(hint) + '</span>' : '') + '</div>' + controlHtml + '</div>';
}
function switchHtml(key) {
  return '<button class="switch' + (settings()[key] ? ' on' : '') + '" data-setting="' + key + '"></button>';
}

const SEARCH_PROVIDERS = {
  tavily: {
    name: 'Tavily — free, no card (recommended)',
    short: 'Tavily', url: 'https://app.tavily.com',
    site: 'app.tavily.com',
    steps: 'Sign up with your email (no card), copy the API key from the ' +
      'dashboard, paste it here. Free plan: 1,000 searches/month.',
    stepsBn: 'কার্ড লাগবে না: app.tavily.com-এ ইমেইল দিয়ে অ্যাকাউন্ট খুলে ' +
      'dashboard থেকে API key কপি করে এখানে বসাও। মাসে ১,০০০ সার্চ ফ্রি।'
  },
  serper: {
    name: 'Serper — free credits, no card',
    short: 'Serper', url: 'https://serper.dev',
    site: 'serper.dev',
    steps: 'Sign up with your email (no card), copy the API key from the ' +
      'dashboard, paste it here. Starts with free credits.',
    stepsBn: 'কার্ড লাগবে না: serper.dev-এ ইমেইল দিয়ে অ্যাকাউন্ট খুলে ' +
      'dashboard থেকে API key কপি করে এখানে বসাও। শুরুতে ফ্রি ক্রেডিট থাকে।'
  },
  brave: {
    name: 'Brave Search API — may require a card',
    short: 'Brave Search API', url: 'https://api-dashboard.search.brave.com/',
    site: 'api-dashboard.search.brave.com',
    steps: 'Sign up, activate a plan (Brave may ask for a card), copy the ' +
      'API key, paste it here.',
    stepsBn: 'অ্যাকাউন্ট খুলে plan চালু করে key কপি করে এখানে বসাও। ' +
      'Brave কার্ড চাইতে পারে — কার্ড না থাকলে Tavily বা Serper নাও।'
  }
};
function wireSearchKeySettings(page, tab) {
  const status = page.querySelector('#api-key-status');
  const input = page.querySelector('#api-key-input');
  const remove = page.querySelector('#api-key-remove');
  const select = page.querySelector('#api-provider');
  const note = page.querySelector('#api-provider-note');
  const label = page.querySelector('#api-key-label');
  if (!status || !input || !select) return;
  let provider = select.value;
  const paint = () => {
    const meta = SEARCH_PROVIDERS[provider];
    if (label) label.textContent = meta.short + ' API key';
    if (note) {
      note.innerHTML = 'Full results in Vero\'s own UI use the official ' +
        esc(meta.short) + ' API with your own key. Get one: ' +
        '<button class="linklike" id="api-key-get">' + esc(meta.site) + '</button> — ' +
        esc(meta.steps) + ' ' + esc(meta.stepsBn) +
        ' Without a key, results are limited (DuckDuckGo + Wikipedia). ' +
        'The key stays on this PC, encrypted by Windows when available.';
      const get = note.querySelector('#api-key-get');
      if (get) get.addEventListener('click', () => navigate(tab, meta.url));
    }
  };
  const show = (st, extra) => {
    if (!status.isConnected) return;
    const mine = st && st.providers ? st.providers[provider] : null;
    status.textContent = extra || (mine && mine.builtIn
      ? 'Built-in search active — full results on, no setup needed. ' +
        'Paste your own key to use it instead.'
      : mine && mine.hasKey
        ? (mine.stored ? 'Your key saved (encrypted on this PC). Full results on.'
           : 'Your key active for this run only — Windows encryption unavailable.')
        : 'No ' + SEARCH_PROVIDERS[provider].short +
          ' key yet — limited results.');
    remove.classList.toggle('hidden', !(mine && mine.userKey));
  };
  const refresh = () => window.vantor.searchKeyStatus()
    .then((st) => {
      if (st && st.provider && SEARCH_PROVIDERS[st.provider]) {
        provider = st.provider; select.value = provider; paint();
      }
      show(st);
    }).catch(() => show(null));
  paint();
  refresh();
  select.addEventListener('change', async () => {
    provider = select.value; input.value = ''; paint();
    const r = await window.vantor.searchProviderSet(provider).catch(() => null);
    show(r && r.ok ? r : null);
    toast('Search provider: ' + SEARCH_PROVIDERS[provider].short);
  });
  page.querySelector('#api-key-save').addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) { toast('Paste the API key first'); input.focus(); return; }
    const r = await window.vantor.searchKeySet(provider, key).catch(() => null);
    if (r && r.ok) { input.value = ''; show(r); toast('API key saved'); }
    else toast('Key not saved — check it and try again');
  });
  page.querySelector('#api-key-test').addEventListener('click', async () => {
    status.textContent = 'Testing key…';
    const r = await window.vantor.searchKeyTest(provider, input.value.trim())
      .catch(() => null);
    if (r && r.ok) {
      status.textContent = 'Key works — ' + r.count + ' results returned.';
      toast('Key works');
    } else {
      const name = SEARCH_PROVIDERS[provider].short;
      status.textContent = r && r.error === 'invalid-key'
        ? 'Key rejected by ' + name + '. Copy it again from the dashboard.'
        : r && r.error === 'rate-limit'
          ? 'Key works but the free limit is reached for now.'
          : r && r.error === 'no-key' ? 'Paste a key first, or save one.'
          : 'Could not reach ' + name + '. Check connection.';
    }
  });
  remove.addEventListener('click', async () => {
    const r = await window.vantor.searchKeyClear(provider).catch(() => null);
    input.value = '';
    show(r && r.ok ? r : null);
    toast(provider === 'tavily' ? 'Your key removed — built-in search active' : 'API key removed');
  });
}
function renderSettings(page, tab) {
  const s = settings();
  const engineOptions = Object.entries(ENGINES).map(([id, e]) =>
    '<option value="' + id + '"' + (s.engine === id ? ' selected' : '') + '>' + e.name + '</option>').join('');
  page.innerHTML = pageHead('Settings') +
    '<div class="group" id="settings-search"><h2>Search</h2>' +
      setRow('Search engine', 'Results provider',
        '<select id="set-engine">' + engineOptions + '</select>') +
      setRow('New tab', '', '<select id="set-newtab">' +
        '<option value="search"' + (s.newTabPage !== 'home' ? ' selected' : '') + '>Vero Search</option>' +
        '<option value="home"' + (s.newTabPage === 'home' ? ' selected' : '') + '>Homepage</option></select>') +
      setRow('Address bar search', '', '<select id="set-search-exp">' +
        '<option value="vantor"' + (s.searchExperience === 'vantor' ? ' selected' : '') + '>Vero results (own UI)</option>' +
        '<option value="engine"' + (s.searchExperience !== 'vantor' ? ' selected' : '') + '>Engine page</option></select>') +
      setRow('Search suggestions', '', switchHtml('suggestions')) +
      setRow('Suggestions in private tabs', '', switchHtml('privateSuggestions')) +
      setRow('Results provider', 'For full results in own UI',
        '<select id="api-provider">' +
        Object.entries(SEARCH_PROVIDERS).map(([id, m]) =>
          '<option value="' + id + '">' + m.name + '</option>').join('') +
        '</select>') +
      '<div class="set-row api-key-row"><div class="grow">' +
        '<div class="label" id="api-key-label">Tavily API key</div>' +
        '<div class="hint" id="api-key-status">Checking…</div></div></div>' +
      '<div class="api-key-box">' +
        '<input type="password" id="api-key-input" placeholder="Paste free API key" autocomplete="off">' +
        '<button class="btn" id="api-key-save">Save</button>' +
        '<button class="btn ghost" id="api-key-test">Test key</button>' +
        '<button class="btn ghost hidden" id="api-key-remove">Remove</button>' +
      '</div>' +
      '<div class="settings-note" id="api-provider-note"></div>' +
    '</div>' +
    '<div class="group"><h2>Appearance</h2>' +
      setRow('Theme', '', '<select id="set-theme">' +
        ['dark', 'light', 'system'].map((t) => '<option value="' + t + '"' +
          (s.theme === t ? ' selected' : '') + '>' +
          { dark: 'Dark Obsidian', light: 'Soft light', system: 'System' }[t] + '</option>').join('') + '</select>') +
      setRow('Accent colour', '', '<div class="accents">' + ACCENTS.map((c) =>
        '<button class="accent-dot' + (s.accent === c ? ' sel' : '') + '" data-accent="' + c +
        '" style="background:' + c + '" title="' + c + '"></button>').join('') + '</div>') +
      setRow('Text size', 'Default page zoom for new tabs',
        '<select id="set-textsize">' + [80, 90, 100, 110, 125, 150].map((n) =>
          '<option value="' + n + '"' + (s.textSize === n ? ' selected' : '') + '>' + n + '%</option>').join('') + '</select>') +
      setRow('Force zoom', 'Allow zooming pages that block it', switchHtml('forceZoom')) +
    '</div>' +
    '<div class="group"><h2>Homepage</h2>' +
      setRow('Shortcuts', '', switchHtml('homeShortcuts')) +
      setRow('Frequently visited', '', switchHtml('homeFrequent')) +
      setRow('Recently visited', '', switchHtml('homeRecent')) +
      setRow('Top stories (BBC News)', 'Optional news section', switchHtml('homeNews')) +
      setRow('Privacy stats', '', switchHtml('homeStats')) +
      setRow('Background', '', '<div class="accents">' + BACKGROUNDS.map((b, i) =>
        '<button class="accent-dot' + (s.homeBackground === i ? ' sel' : '') + '" data-bg="' + i +
        '" style="background:' + b + '" title="Background ' + (i + 1) + '"></button>').join('') + '</div>') +
    '</div>' +
    '<div class="group"><h2>Browsing</h2>' +
      setRow('Continue where you left off', 'Reopen tabs from last time', switchHtml('restoreSession')) +
      setRow('Mobile site by default', 'New tabs request the mobile site', switchHtml('desktopDefault')) +
      setRow('Pop-ups', 'Allow sites to open pop-up windows', switchHtml('popups')) +
      setRow('Bookmarks bar', '', switchHtml('bookmarkBar')) +
      setRow('Import bookmarks and settings', 'HTML file from Chrome, Brave, Firefox or Edge',
        '<button class="btn ghost" id="import-bookmarks">Import</button>') +
      setRow('Sidebar', 'Quick tools and notes', switchHtml('sidebar')) +
      setRow('Force dark mode for web pages', '', switchHtml('forceDarkPages')) +
      setRow('Show download button on videos', '', switchHtml('videoDownloadButton')) +
      setRow('Hardware acceleration', 'Restart to apply', switchHtml('hardwareAcceleration')) +
    '</div>' +
    '<div class="group"><h2>Ad &amp; tracker blocking</h2>' +
      setRow('Shield blocking', '', switchHtml('adBlock')) +
      setRow('Strict blocking', '', switchHtml('strictBlock')) +
      setRow('Cosmetic filtering', '', switchHtml('cosmetic')) +
      setRow('Blocked in total', '',
        '<button class="btn ghost" id="reset-counter">Reset</button>') +
      setRow('Custom blocked domains', '',
        '<button class="btn ghost" id="edit-custom">Edit (' + S.customBlock.length + ')</button>') +
      setRow('Allowlisted sites', '',
        '<button class="btn ghost" id="edit-allow">Edit (' + S.allowlist.length + ')</button>') +
    '</div>' +
    '<div class="group"><h2>Privacy &amp; security</h2>' +
      setRow('HTTPS-first', '', switchHtml('httpsFirst')) +
      setRow('Do Not Track', '', switchHtml('doNotTrack')) +
      setRow('Cookies', '', switchHtml('cookies')) +
      setRow('Third-party cookies', '', switchHtml('thirdPartyCookies')) +
      setRow('JavaScript', '', switchHtml('javascript')) +
      setRow('Site permissions', '',
        '<button class="btn ghost" id="site-perms">Manage (' +
        Object.keys(S.sitePermissions).length + ')</button>') +
      setRow('Permission default', '',
        '<select id="set-permdefault"><option value="ask"' +
        (s.permissionDefault === 'ask' ? ' selected' : '') + '>Ask</option>' +
        '<option value="block"' + (s.permissionDefault === 'block' ? ' selected' : '') +
        '>Block</option></select>') +
      setRow('Passwords', 'Encrypted vault',
        '<button class="btn ghost" id="vault-open">Open vault</button>') +
      setRow('Clear browsing data', '',
        '<button class="btn danger" id="clear-data">Clear…</button>') +
    '</div>' +
    '<div class="group"><h2>Downloads</h2>' +
      setRow('Download folder', '',
        '<button class="btn ghost" id="open-downloads">Open list</button>') +
    '</div>' +
    '<div class="group" id="settings-extensions"><h2>Extensions</h2>' +
      '<div id="extensions-list"><div class="empty compact">Loading…</div></div>' +
      setRow('Unpacked extension', 'Chrome folder with manifest.json',
        '<button class="btn ghost" id="extension-add">Add</button>') +
      '<div class="settings-note">Content scripts and popups run in normal windows. ' +
      'Web Store install and some Chrome APIs are not supported by Electron.</div>' +
    '</div>' +
    '<div class="group" id="settings-sync"><h2>Sync</h2>' +
      '<div class="set-row"><div class="grow"><div class="label">Status</div>' +
      '<div class="hint" id="sync-meta"></div></div>' +
      '<span id="sync-status" class="status-text">Loading…</span></div>' +
      '<div class="button-row">' +
        '<button class="btn" id="sync-generate">Create code</button>' +
        '<button class="btn ghost" id="sync-connect">Enter code</button>' +
        '<button class="btn ghost" id="sync-show">Show code</button>' +
      '</div>' +
      '<div class="button-row">' +
        '<button class="btn ghost" id="sync-push">Push</button>' +
        '<button class="btn ghost" id="sync-pull">Pull</button>' +
        '<button class="btn ghost" id="sync-export">Export</button>' +
        '<button class="btn ghost" id="sync-import">Import</button>' +
        '<button class="btn ghost" id="sync-disconnect">Disconnect</button>' +
      '</div>' +
      setRow('History', '', '<button class="switch" id="sync-history" aria-label="Sync history"></button>') +
      setRow('Automatic sync', 'Cloud push after changes', '<button class="switch" id="sync-auto" aria-label="Automatic sync"></button>') +
      '<div class="settings-note">End-to-end encrypted. Private data never syncs.</div>' +
    '</div>' +
    '<div class="group"><h2>About</h2>' +
      '<div class="set-row"><img class="logo-img small" src="../../assets/icon.png" alt="Vero">' +
      '<div class="grow"><div class="label">Vero</div>' +
      '<div class="hint">Version <span id="app-ver"></span></div></div></div>' +
      setRow('Check for updates', '',
        '<button class="btn ghost" id="check-updates">Check now</button>') +
      setRow('Open-source licences', '',
        '<button class="btn ghost" id="licences">View</button>') +
    '</div></div>';
  window.vantor.appVersion().then((v) => {
    const el = page.querySelector('#app-ver'); if (el) el.textContent = v;
  });
  page.querySelector('#set-engine').addEventListener('change', (e) => {
    s.engine = e.target.value; persist(); toast('Search engine: ' + ENGINES[s.engine].name);
  });
  page.querySelector('#set-newtab').addEventListener('change', (e) => {
    s.newTabPage = e.target.value; persist();
  });
  page.querySelector('#set-search-exp').addEventListener('change', (e) => {
    s.searchExperience = e.target.value; persist();
  });
  page.querySelector('#extension-add').addEventListener('click', async () => {
    try {
      extensionRecords = await window.vantor.extensionsAdd();
      renderExtensionActions(); refreshExtensions(page, tab);
    } catch (e) { toast(String((e && e.message) || e)); }
  });
  refreshExtensions(page, tab);
  wireSyncSettings(page, tab);
  wireSearchKeySettings(page, tab);
  if (tab.settingsSection) {
    const target = page.querySelector('#settings-' + tab.settingsSection);
    if (target) setTimeout(() => target.scrollIntoView({ block: 'start' }), 30);
  }
  page.querySelector('#set-theme').addEventListener('change', (e) => {
    s.theme = e.target.value; persist(); applyTheme();
  });
  page.querySelector('#set-textsize').addEventListener('change', (e) => {
    s.textSize = Number(e.target.value); persist();
    for (const t of tabs) { t.zoom = s.textSize / 100; if (t.webview) { try { t.webview.setZoomFactor(t.zoom); } catch (err) { /* ignore */ } } }
  });
  page.querySelector('#set-permdefault').addEventListener('change', (e) => {
    s.permissionDefault = e.target.value; persist();
  });
  page.querySelectorAll('[data-accent]').forEach((el) => el.addEventListener('click', () => {
    s.accent = el.dataset.accent; persist(); applyTheme(); renderSettings(page, tab);
  }));
  page.querySelectorAll('[data-bg]').forEach((el) => el.addEventListener('click', () => {
    s.homeBackground = Number(el.dataset.bg); persist(); renderSettings(page, tab);
  }));
  page.querySelectorAll('[data-setting]').forEach((el) => el.addEventListener('click', () => {
    const key = el.dataset.setting;
    s[key] = !s[key]; el.classList.toggle('on', s[key]); persist();
    if (key === 'javascript') { for (const t of tabs) if (!t.internal && t.webview) recreateWebview(t); }
    if (key === 'bookmarkBar' || key === 'sidebar') syncChrome();
    if (key === 'forceDarkPages') { for (const t of tabs) reloadTab(t); }
    if (key === 'videoDownloadButton') {
      // Broadcast to every guest frame (iframes included) via main.
      window.vantor.videoButtonSetting(s[key]);
    }
    if (key === 'hardwareAcceleration') toast('Hardware acceleration ' + (s[key] ? 'on' : 'off') + ' — restart Vero to apply');
  }));
  page.querySelector('#reset-counter').addEventListener('click', () => {
    S.blockedTotal = 0; persist(); renderSettings(page, tab);
  });
  const editList = (title, list, apply) => {
    openModal(title, '<label>One domain per line</label>' +
      '<textarea id="list-edit" rows="10" style="width:100%;background:var(--surface2);border:1px solid var(--border);border-radius:11px;color:var(--text);padding:10px 12px;font:inherit">' +
      esc(list.join('\n')) + '</textarea>', (root) => {
        apply(root.querySelector('#list-edit').value.split(/\r?\n/)
          .map((d) => d.trim().toLowerCase()).filter(Boolean));
        persist(); renderSettings(page, tab);
      });
  };
  page.querySelector('#edit-custom').addEventListener('click', () =>
    editList('Custom blocked domains', S.customBlock, (v) => { S.customBlock = v; }));
  page.querySelector('#edit-allow').addEventListener('click', () =>
    editList('Allowlisted sites', S.allowlist, (v) => { S.allowlist = v; }));
  page.querySelector('#site-perms').addEventListener('click', () => {
    const entries = Object.entries(S.sitePermissions);
    openModal('Site permissions',
      entries.length ? entries.map(([k, v], i) =>
        '<div class="toggle-row"><div class="grow">' + esc(k.replace('|', ' — ')) +
        '<span class="hint">' + esc(v) + '</span></div>' +
        '<button class="btn ghost" data-perm="' + i + '">Remove</button></div>').join('')
        : '<p style="color:var(--muted)">No saved decisions yet. Sites will ask when they need camera, microphone or location.</p>',
      () => true, 'Done');
    document.querySelectorAll('[data-perm]').forEach((el) => el.addEventListener('click', () => {
      delete S.sitePermissions[entries[Number(el.dataset.perm)][0]];
      persist(); $('modal-root').innerHTML = ''; renderSettings(page, tab);
    }));
  });
  page.querySelector('#clear-data').addEventListener('click', () => openDeleteBrowsingData());
  page.querySelector('#open-downloads').addEventListener('click', () => navigate(tab, 'vantor://downloads'));
  page.querySelector('#import-bookmarks').addEventListener('click', () => importBookmarks());
  const updBtn = page.querySelector('#check-updates');
  const paintUpdate = (st) => {
    const label = page.querySelector('#update-status');
    if (!label || !updBtn) return;
    if (st.status === 'checking') { label.textContent = 'Checking for updates…'; updBtn.textContent = 'Checking…'; updBtn.disabled = true; }
    else if (st.status === 'available') { label.textContent = 'Vero ' + st.version + ' is available.'; updBtn.textContent = 'Download and install'; updBtn.disabled = false; }
    else if (st.status === 'downloading') { label.textContent = 'Downloading update… ' + st.percent + '% (' + fmtSize(st.received) + (st.total ? ' / ' + fmtSize(st.total) : '') + ')'; updBtn.textContent = 'Downloading…'; updBtn.disabled = true; }
    else if (st.status === 'ready') { label.textContent = 'Update ' + st.version + ' downloaded and ready to install.'; updBtn.textContent = 'Install update'; updBtn.disabled = false; }
    else if (st.status === 'uptodate') { label.textContent = 'Vero is up to date.'; updBtn.textContent = 'Check now'; updBtn.disabled = false; }
    else if (st.status === 'error') { label.textContent = st.error || 'Update check failed.'; updBtn.textContent = 'Check now'; updBtn.disabled = false; }
    else { label.textContent = 'Vero also checks automatically after launch'; updBtn.textContent = 'Check now'; updBtn.disabled = false; }
    updBtn.dataset.state = st.status;
  };
  window.vantor.updateStatus().then(paintUpdate).catch(() => {});
  window.__paintUpdate = paintUpdate;
  updBtn.addEventListener('click', () => {
    const st = updBtn.dataset.state;
    if (st === 'available' || st === 'ready') window.vantor.downloadUpdate();
    else window.vantor.checkUpdates();
  });
  page.querySelector('#vault-open').addEventListener('click', openVault);
  page.querySelector('#licences').addEventListener('click', () => {
    openModal('Open-source licences',
      '<p style="color:var(--muted);line-height:1.55">Vero for Windows is built with Electron and ' +
      'Chromium (BSD-style licences; full texts ship inside the app resources). The bundled ad &amp; ' +
      'tracker blocklist (' + blocklistSize + ' domains) is a curated compilation in the spirit of ' +
      'EasyList/EasyPrivacy (CC BY-SA 3.0) and Peter Lowe\u2019s ad server list. News headlines come ' +
      'from the public BBC News RSS feed. Search suggestions come from your chosen search provider.</p>',
      () => true, 'Close');
  });
}
function applyTheme() {
  const s = settings();
  const dark = s.theme === 'dark' ||
    (s.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.classList.toggle('light', !dark);
  document.documentElement.style.setProperty('--accent',
    IS_PRIVATE_WINDOW ? '#a78bfa' : s.accent);
}

/* ---------------- find in page ---------------- */
function openFind() {
  $('findbar').classList.remove('hidden');
  $('find-input').focus(); $('find-input').select();
}
function doFind(forward) {
  const tab = activeTab();
  const q = $('find-input').value;
  if (!tab || !tab.webview || !q) return;
  tab.webview.findInPage(q, { forward: forward !== false, findNext: true });
}
function closeFind() {
  $('findbar').classList.add('hidden');
  const tab = activeTab();
  if (tab && tab.webview) { try { tab.webview.stopFindInPage('clearSelection'); } catch (e) { /* ignore */ } }
}

/* ---------------- wiring ---------------- */
document.addEventListener('error', (e) => {
  const el = e.target;
  if (el && el.tagName === 'IMG') {
    if (el.dataset && el.dataset.letter) el.replaceWith(document.createTextNode(el.dataset.letter));
    else el.style.visibility = 'hidden';
  }
}, true);
async function init() {
  S = await window.vantor.getState();
  if (!S.quickLinks) {
    S.quickLinks = [
      { title: 'YouTube', url: 'https://www.youtube.com' },
      { title: 'Google', url: 'https://www.google.com' },
      { title: 'Wikipedia', url: 'https://www.wikipedia.org' },
      { title: 'GitHub', url: 'https://github.com' }
    ];
  }
  blocklistSize = await window.vantor.blocklistSize().catch(() => 766);
  GUEST_PRELOAD = await window.vantor.guestPreloadPath().catch(() => '');
  applyTheme();
  if (IS_PRIVATE_WINDOW) {
    document.title = 'Vero — Private';
    document.body.classList.add('private', 'private-window');
    $('new-private').classList.add('hidden');
    newTab({ private: true, url: INITIAL_URL || undefined });
  } else {
    const restore = settings().restoreSession && S.sessionTabs && S.sessionTabs.length;
    if (restore) {
      S.sessionTabs.slice(0, 12).forEach((url, i) =>
        newTab({ url, activate: i === 0, lazy: i > 0 }));
    } else newTab();
  }

  $('new-tab').addEventListener('click', () => newTab());
  $('new-private').addEventListener('click', () => window.vantor.openPrivateWindow());
  $('back').addEventListener('click', () => { const t = activeTab(); if (t.webview) t.webview.goBack(); });
  $('forward').addEventListener('click', () => { const t = activeTab(); if (t.webview) t.webview.goForward(); });
  $('reload').addEventListener('click', () => {
    const t = activeTab(); if (!t.webview) return;
    if (t.loading) t.webview.stop(); else t.webview.reload();
  });
  $('home').addEventListener('click', () => navigate(activeTab(), 'vantor://home'));
  $('shield').addEventListener('click', () => togglePanel('shield-panel', buildShield));
  $('menu').addEventListener('click', () => togglePanel('menu-panel', buildMenu));
  $('bookmark-star').addEventListener('click', toggleBookmark);
  $('media-download').addEventListener('click', () => downloadVideo(activeTab()));
  $('lock').addEventListener('click', () => {
    const t = activeTab();
    toast(t.internal ? 'Internal Vero page'
      : t.url.startsWith('https://') ? 'Connection is secure (HTTPS)' : 'Not secure (HTTP)');
  });
  const omni = $('omnibox');
  omni.addEventListener('focus', () => { omni.select(); updateSuggestions(); });
  omni.addEventListener('input', () => {
    $('omni-clear').style.visibility = omni.value ? 'visible' : 'hidden';
    updateSuggestions();
  });
  omni.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const item = sugSel >= 0 ? sugItems[sugSel] : null;
      submitOmnibox(item ? item.action : omni.value);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault(); selectSuggestion(Math.min(sugSel + 1, sugItems.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); selectSuggestion(Math.max(sugSel - 1, -1));
    } else if (e.key === 'Escape') { hideSuggestions(); omni.blur(); syncChrome(); }
  });
  $('omni-clear').addEventListener('click', () => { omni.value = ''; omni.focus(); updateSuggestions(); });
  $('find-input').addEventListener('input', () => doFind(true));
  $('find-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doFind(!e.shiftKey);
    if (e.key === 'Escape') closeFind();
  });
  $('find-next').addEventListener('click', () => doFind(true));
  $('find-prev').addEventListener('click', () => doFind(false));
  $('find-close').addEventListener('click', closeFind);

  document.addEventListener('keydown', (e) => handleShortcut(e, omni));
  // Shortcuts pressed while a page (webview guest) has focus arrive
  // from main's before-input-event forwarding.
  window.vantor.onShortcut((d) => handleShortcut({
    key: d.key, ctrlKey: d.ctrlKey, metaKey: d.metaKey,
    shiftKey: d.shiftKey, altKey: d.altKey, preventDefault() {}
  }, omni));
  window.vantor.onVpnStatus((st) => {
    vpnStatusCache = st;
    const t = activeTab();
    if (t && t.internal === 'vpn') renderVpn($('page'), t);
  });

  document.querySelectorAll('[data-side]').forEach((el) =>
    el.addEventListener('click', () => renderSidebar(el.dataset.side)));
  renderSidebar('notes');
  extensionRecords = await window.vantor.extensionsList().catch(() => []);
  renderExtensionActions();
  window.vantor.onExtensionsChanged((list) => {
    extensionRecords = list || [];
    renderExtensionActions();
    const tab = activeTab();
    if (tab && tab.internal === 'settings') refreshExtensions($('page'), tab);
  });
  window.vantor.onSyncStatus((st) => {
    const tab = activeTab();
    if (tab && tab.internal === 'settings') paintSyncStatus($('page'), st);
  });
  window.vantor.onBlocked(({ webContentsId, count, total }) => {
    const tab = tabs.find((t) => t.webContentsId === webContentsId);
    if (typeof total === 'number') S.blockedTotal = total;
    if (tab) {
      tab.blocked = count;
      if (tab.id === activeId) {
        // Badge only — a full syncChrome per batch is still wasteful.
        const badge = $('shield-badge');
        badge.textContent = tab.blocked > 99 ? '99+' : String(tab.blocked);
        badge.classList.toggle('hidden', !tab.blocked);
      }
    }
  });
  window.vantor.onTabCrashed(({ webContentsId }) => {
    const tab = tabs.find((t) => t.webContentsId === webContentsId);
    if (!tab || tab.internal === 'error') return;
    tab.loading = false;
    tab.errorInfo = { crashed: true, url: tab.url };
    tab.internal = 'error';
    tab.title = 'Tab crashed';
    renderedPageKey = '';
    renderTabs(); syncChrome();
    toast('A tab crashed and was stopped. Reload it to continue.');
  });
  window.vantor.onDownload((d) => {
    if (d.isPrivate) {
      // Private downloads are shown live but never persisted.
      const existing = S.downloads.findIndex((x) => x.id === d.id);
      if (d.state === 'progressing') {
        if (existing >= 0) S.downloads[existing] = d; else S.downloads.unshift(d);
      } else {
        if (existing >= 0) S.downloads.splice(existing, 1);
        toast(d.state === 'completed' ? 'Download finished: ' + d.filename : 'Download ' + d.state);
      }
    } else {
      const existing = S.downloads.findIndex((x) => x.id === d.id);
      if (existing >= 0) S.downloads[existing] = { ...S.downloads[existing], ...d };
      else S.downloads.unshift(d);
      if (d.state === 'completed') toast('Download finished: ' + d.filename);
      if (d.state !== 'progressing') persist();
    }
    const tab = activeTab();
    if (tab && tab.internal === 'downloads') {
      const now = Date.now();
      if (d.state !== 'progressing' || now - (window.__dlRenderAt || 0) > 500) {
        window.__dlRenderAt = now;
        renderDownloads($('page'), tab);
        if (d.state === 'completed') refreshDownloadsData(tab);
      }
    }
  });
  window.vantor.onUpdateStatus((st) => {
    if (window.__paintUpdate) window.__paintUpdate(st);
    if (st.status === 'available') toast('Vero ' + st.version + ' update available — Settings > About');
    if (st.status === 'ready') toast('Update downloaded and ready to install');
    if (st.status === 'error' && st.error) toast(st.error);
  });
  window.vantor.onDownloadManager((d) => {
    const i = managerDownloads.findIndex((x) => x.id === d.id);
    if (i >= 0) managerDownloads[i] = d; else managerDownloads.unshift(d);
    if (d.state === 'completed') toast('Download finished: ' + d.filename);
    if (d.state === 'interrupted') toast('Download failed: ' + d.filename);
    const tab = activeTab();
    if (tab && tab.internal === 'downloads') {
      const now = Date.now();
      if (d.state !== 'downloading' || now - (window.__dlRenderAt || 0) > 500) {
        window.__dlRenderAt = now;
        renderDownloads($('page'), tab);
        if (d.state === 'completed') refreshDownloadsData(tab);
      }
    }
  });
  window.vantor.onMediaDetected(({ webContentsId, items }) => {
    const tab = tabs.find((t) => t.webContentsId === webContentsId);
    if (!tab) return;
    tab.detectedMedia = (items || []).filter((m) => isDetectedMediaUrl(m.url));
    if (tab.id === activeId) scheduleChrome();
  });
  window.vantor.onMediaDownloadStarted((d) => {
    toast(d && d.filename
      ? 'Downloading ' + d.filename + ' — see Downloads'
      : (d && d.error) || 'That file cannot be downloaded directly');
  });
  window.vantor.onOpenTab(({ url }) => {
    const tab = activeTab();
    newTab({ url, private: !!(tab && tab.private) });
  });
}
function handleShortcut(e, omni) {
  const mod = e.ctrlKey || e.metaKey;
  const tab = activeTab();
  const key = String(e.key || '').toLowerCase();
  const done = () => { if (e.preventDefault) e.preventDefault(); };
  if (mod && e.shiftKey && key === 'n') { done(); window.vantor.openPrivateWindow(); }
  else if (mod && e.shiftKey && key === 't') { done(); reopenClosed(); }
  else if (mod && e.shiftKey && key === 'a') { done(); tabSearch(); }
  else if (mod && e.shiftKey && key === 'b') {
    done(); settings().bookmarkBar = !settings().bookmarkBar; persist(); syncChrome();
  }
  else if (mod && e.shiftKey && key === 'd') { done(); bookmarkAllTabs(); }
  else if (mod && e.shiftKey && key === 'o') { done(); navigate(tab, 'vantor://bookmarks'); }
  else if (mod && e.shiftKey && key === 'delete') { done(); openDeleteBrowsingData(); }
  else if (mod && key === 'tab') {
    done();
    const i = tabs.findIndex((t) => t.id === activeId);
    const next = tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length];
    if (next) activateTab(next.id);
  }
  else if (mod && key === 't') { done(); newTab(); }
  else if (mod && key === 'n') { done(); window.vantor.openNormalWindow(); }
  else if (mod && key === 'w') { done(); if (tab) closeTab(tab.id); }
  else if (mod && key === 'l') { done(); omni.focus(); omni.select(); }
  else if (mod && key === 'r') { done(); reloadTab(tab); }
  else if (mod && key === 'd') { done(); toggleBookmark(); }
  else if (mod && key === 'f') { done(); openFind(); }
  else if (mod && key === 'g') { done(); openFind(); doFind(!e.shiftKey); }
  else if (mod && key === 'h') { done(); navigate(tab, 'vantor://history'); }
  else if (mod && key === 'j') { done(); navigate(tab, 'vantor://downloads'); }
  else if (mod && key === 'p') { done(); printTab(tab); }
  else if (mod && (key === '=' || key === '+')) { done(); setZoom(tab, tab.zoom + 0.1); }
  else if (mod && key === '-') { done(); setZoom(tab, tab.zoom - 0.1); }
  else if (mod && key === '0') { done(); setZoom(tab, 1); }
  else if (mod && /^[1-9]$/.test(key)) {
    done();
    const target = key === '9' ? tabs[tabs.length - 1] : tabs[Number(key) - 1];
    if (target) activateTab(target.id);
  }
  else if (e.altKey && key === 'arrowleft') { if (tab && tab.webview) tab.webview.goBack(); }
  else if (e.altKey && key === 'arrowright') { if (tab && tab.webview) tab.webview.goForward(); }
  else if (key === 'f11') {
    done();
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
  else if (key === 'escape') {
    $('menu-panel').classList.add('hidden');
    $('shield-panel').classList.add('hidden');
    closeFind();
  }
}

/* ---------------- VPN (VPN Gate / OpenVPN + manual proxy) ---------------- */
let vpnStatusCache = null;
let vpnServersCache = null;
function renderVpn(page, tab) {
  const st = vpnStatusCache;
  const conn = st ? st.connection : { state: 'disconnected' };
  const proxy = (st && st.proxy) || { mode: 'off', host: '', port: 0 };
  const q = (renderVpn._q || '').toLowerCase();
  const servers = (vpnServersCache || []).filter((x) =>
    !q || (x.country + ' ' + x.countryShort + ' ' + x.hostName).toLowerCase().includes(q));
  const stateLabel = { disconnected: 'Not connected', connecting: 'Connecting…',
    connected: 'Connected', failed: 'Connection failed' }[conn.state] || conn.state;
  page.innerHTML = pageHead('VPN') +
    '<div class="group"><h2>Free public servers (VPN Gate)</h2>' +
    '<div class="settings-note">These are free OpenVPN servers run by volunteers ' +
    'around the world. The operator can see your traffic metadata — never use them ' +
    'for banking, passwords or anything sensitive. Vero only shows Connected when ' +
    'the real OpenVPN program on this PC confirms the tunnel is up; a connected ' +
    'tunnel covers normal and private windows.</div>' +
    '<div class="set-row"><div class="grow"><div class="label">' + esc(stateLabel) +
    (conn.country ? ' — ' + esc(conn.country) + ' (' + esc(conn.hostName) + ')' : '') +
    '</div><div class="hint">' +
    (st && !st.openvpnFound
      ? 'OpenVPN is not installed on this PC. Install it from openvpn.net to connect, or download a config below.'
      : st ? 'OpenVPN found: ' + esc(st.openvpnPath) : 'Checking…') +
    (conn.error ? '<br>' + esc(conn.error) : '') + '</div></div>' +
    (conn.state === 'connected' || conn.state === 'connecting'
      ? '<button class="btn danger" id="vpn-disconnect">Disconnect</button>' : '') +
    '</div>' +
    (conn.logTail && conn.logTail.length
      ? '<div class="settings-note" style="font-family:ui-monospace,monospace;white-space:pre-wrap">' +
        esc(conn.logTail.join('\n')) + '</div>' : '') +
    '<div class="search-box"><span>&#128269;</span><input id="vpn-q" ' +
    'placeholder="Search country or server" value="' + esc(renderVpn._q || '') + '"></div>' +
    '<div style="display:flex;gap:8px;margin-bottom:14px">' +
    '<button class="btn ghost" id="vpn-refresh">Refresh server list</button>' +
    (vpnServersCache ? '<span class="meta" style="align-self:center;color:var(--muted)">' +
      vpnServersCache.length + ' servers, fastest first</span>' : '') + '</div>' +
    (vpnServersCache === null
      ? '<div class="empty">Loading servers from VPN Gate…</div>'
      : servers.length ? servers.slice(0, 60).map((x) =>
        '<div class="list-row" style="cursor:default"><div class="grow">' +
        '<div class="title">' + esc(x.country) + ' (' + esc(x.countryShort) + ') · ' +
        esc(x.hostName) + '</div><div class="url">' +
        Math.round(x.speed / 100000) / 10 + ' Mbps · ping ' + x.ping + ' ms · ' +
        x.sessions + ' sessions · logs: ' + esc(x.logType || 'unknown') + '</div></div>' +
        '<button class="btn ghost" data-vpn-config="' + esc(x.id) + '">Config</button>' +
        '<button class="btn" data-vpn-connect="' + esc(x.id) + '">Connect</button></div>'
      ).join('') : '<div class="empty">No servers match. Refresh the list.</div>') +
    '</div>' +
    '<div class="group"><h2>Manual proxy</h2>' +
    '<div class="settings-note">Your own SOCKS5 or HTTP proxy, applied to normal ' +
    'and private windows in Vero only. This is a proxy, not a VPN.</div>' +
    '<div class="api-key-box">' +
    '<select id="proxy-mode">' +
    ['off', 'socks5', 'http'].map((m) => '<option value="' + m + '"' +
      (proxy.mode === m ? ' selected' : '') + '>' +
      { off: 'Off', socks5: 'SOCKS5', http: 'HTTP' }[m] + '</option>').join('') +
    '</select>' +
    '<input type="text" id="proxy-host" placeholder="Proxy host or IP" value="' +
    esc(proxy.host || '') + '">' +
    '<input type="text" id="proxy-port" placeholder="Port" style="max-width:110px" value="' +
    esc(proxy.port || '') + '">' +
    '<button class="btn" id="proxy-apply">Apply</button></div>' +
    '<div class="settings-note">' + (proxy.mode === 'off'
      ? 'Proxy is off.'
      : 'Proxy set for Vero sessions: ' + esc(proxy.mode) + '://' +
        esc(proxy.host) + ':' + esc(proxy.port)) + '</div></div></div>';
  const refresh = async (force) => {
    try {
      const r = await window.vantor.vpnServers(force);
      vpnServersCache = r.servers; vpnStatusCache = r.status;
    } catch (e) {
      vpnServersCache = vpnServersCache || [];
      toast('Could not load VPN Gate servers — check your connection');
    }
    const t = activeTab();
    if (t && t.internal === 'vpn') renderVpn($('page'), t);
  };
  if (!st) window.vantor.vpnStatus().then((x) => {
    vpnStatusCache = x;
    const t = activeTab();
    if (t && t.internal === 'vpn') renderVpn($('page'), t);
  }).catch(() => {});
  if (vpnServersCache === null && !renderVpn._loading) {
    renderVpn._loading = true;
    refresh(false).finally(() => { renderVpn._loading = false; });
  }
  page.querySelector('#vpn-refresh').addEventListener('click', () => refresh(true));
  const search = page.querySelector('#vpn-q');
  search.addEventListener('input', (e) => {
    renderVpn._q = e.target.value; renderVpn(page, tab);
    const input = page.querySelector('#vpn-q'); input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  const disc = page.querySelector('#vpn-disconnect');
  if (disc) disc.addEventListener('click', async () => {
    vpnStatusCache = await window.vantor.vpnDisconnect().catch(() => vpnStatusCache);
    renderVpn(page, tab); toast('VPN disconnected');
  });
  page.querySelectorAll('[data-vpn-connect]').forEach((el) =>
    el.addEventListener('click', async () => {
      const r = await window.vantor.vpnConnect(el.dataset.vpnConnect).catch(() => null);
      if (r && r.ok) { toast('Connecting…'); }
      else toast((r && r.error) || 'Could not start OpenVPN');
      vpnStatusCache = await window.vantor.vpnStatus().catch(() => vpnStatusCache);
      renderVpn(page, tab);
    }));
  page.querySelectorAll('[data-vpn-config]').forEach((el) =>
    el.addEventListener('click', async () => {
      const r = await window.vantor.vpnDownloadConfig(el.dataset.vpnConfig).catch(() => null);
      if (r && r.ok) toast('Config saved: ' + r.path);
      else if (r && !r.cancelled) toast(r.error || 'Could not save config');
    }));
  page.querySelector('#proxy-apply').addEventListener('click', async () => {
    const r = await window.vantor.proxySet({
      mode: page.querySelector('#proxy-mode').value,
      host: page.querySelector('#proxy-host').value,
      port: page.querySelector('#proxy-port').value
    }).catch(() => null);
    if (r && r.ok) {
      vpnStatusCache = r.status;
      toast(r.status.proxy.mode === 'off' ? 'Proxy off' : 'Proxy set for Vero sessions');
      renderVpn(page, tab);
    } else toast((r && r.error) || 'Could not set proxy');
  });
}
function toggleBookmark() {
  if (IS_PRIVATE_WINDOW) { toast('Bookmarks are not saved from a private window'); return; }
  const tab = activeTab();
  if (!tab || tab.internal || !/^https?:/.test(tab.url)) {
    toast('Open a website to bookmark it'); return;
  }
  if (tab.private) { toast('Bookmarks are not saved from a private tab'); return; }
  const existing = S.bookmarks.find((b) => b.url === tab.url);
  const folderOptions = (sel) => '<option value="">Bookmarks (no folder)</option>' +
    S.folders.map((f) => '<option' + (f === sel ? ' selected' : '') + '>' +
      esc(f) + '</option>').join('') +
    '<option value="__new__">New folder…</option>';
  openModal(existing ? 'Edit bookmark' : 'Bookmark this tab',
    '<label>Name</label><input id="bm-name" value="' +
    esc(existing ? existing.title : (tab.title || hostOf(tab.url))) + '">' +
    '<label>Folder</label><select id="bm-folder-sel">' +
    folderOptions(existing ? existing.folder : '') + '</select>' +
    '<div id="bm-new-folder" class="hidden"><label>New folder name</label>' +
    '<input id="bm-new-folder-name"></div>' +
    (existing ? '<div style="margin-top:16px"><button class="btn danger" id="bm-remove">Remove bookmark</button></div>' : ''),
    (root) => {
      let folder = root.querySelector('#bm-folder-sel').value;
      if (folder === '__new__') {
        folder = root.querySelector('#bm-new-folder-name').value.trim();
        if (!folder) { toast('Enter a folder name'); return false; }
        if (!S.folders.includes(folder)) S.folders.push(folder);
      }
      const title = root.querySelector('#bm-name').value.trim() || tab.title || hostOf(tab.url);
      if (existing) { existing.title = title; existing.folder = folder; }
      else S.bookmarks.unshift({ title, url: tab.url, folder, time: Date.now() });
      persist(); syncChrome();
      if (settings().sidebar) renderSidebar('bookmarks');
      toast(existing ? 'Bookmark updated' : 'Bookmarked');
    }, existing ? 'Save' : 'Done');
  const sel = document.querySelector('#bm-folder-sel');
  sel.addEventListener('change', () => {
    document.querySelector('#bm-new-folder')
      .classList.toggle('hidden', sel.value !== '__new__');
  });
  const remove = document.querySelector('#bm-remove');
  if (remove) remove.addEventListener('click', () => {
    S.bookmarks = S.bookmarks.filter((b) => b !== existing);
    persist(); syncChrome();
    $('modal-root').innerHTML = '';
    toast('Bookmark removed');
  });
}
function bookmarkAllTabs() {
  if (IS_PRIVATE_WINDOW) { toast('Bookmarks are not saved from a private window'); return; }
  const open = tabs.filter((t) => !t.private && !t.internal && /^https?:/.test(t.url));
  if (!open.length) { toast('No web tabs to bookmark'); return; }
  const stamp = new Date().toLocaleDateString(undefined,
    { day: 'numeric', month: 'short', year: 'numeric' });
  openModal('Bookmark all tabs',
    '<p style="color:var(--muted)">' + open.length + ' tab' +
    (open.length === 1 ? '' : 's') + ' will be saved in a folder.</p>' +
    '<label>Folder name</label><input id="bm-all-folder" value="Saved tabs — ' +
    esc(stamp) + '">',
    (root) => {
      const folder = root.querySelector('#bm-all-folder').value.trim();
      if (!folder) { toast('Enter a folder name'); return false; }
      if (!S.folders.includes(folder)) S.folders.push(folder);
      let added = 0;
      for (const t of open) {
        if (S.bookmarks.some((b) => b.url === t.url && b.folder === folder)) continue;
        S.bookmarks.unshift({ title: t.title || hostOf(t.url), url: t.url,
          folder, time: Date.now() });
        added++;
      }
      persist(); syncChrome();
      toast('Bookmarked ' + added + ' tab' + (added === 1 ? '' : 's') +
        ' in "' + folder + '"');
    }, 'Save');
}
init();

/* ---------------- Brave/Chrome-style extras ---------------- */
function showTabMenu(tab) {
  const panel = $('menu-panel');
  panel.innerHTML = '';
  menuRow(panel, '&#128204;', tab.pinned ? 'Unpin tab' : 'Pin tab', '', () => {
    tab.pinned = !tab.pinned;
    tabs.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    renderTabs();
  });
  menuRow(panel, '&#128263;', tab.muted ? 'Unmute tab' : 'Mute tab', '', () => {
    tab.muted = !tab.muted;
    if (tab.webview) { try { tab.webview.setAudioMuted(tab.muted); } catch (e) { /* ignore */ } }
    renderTabs();
  });
  menuRow(panel, '&#10697;', 'Duplicate tab', '', () =>
    newTab({ url: tab.url, private: tab.private, pinned: tab.pinned }));
  if (!tab.internal && /^https?:/.test(tab.url)) {
    menuRow(panel, '&#9734;', 'Bookmark this tab', 'Ctrl+D', () => {
      activateTab(tab.id); toggleBookmark();
    });
    menuRow(panel, '&#128214;', 'Add tab to reading list', '', () => addToReadingList(tab));
  }
  menuRow(panel, '&#9733;', 'Bookmark all tabs', 'Ctrl+Shift+D', () => bookmarkAllTabs());
  menuRow(panel, '&#8634;', 'Reopen closed tab', 'Ctrl+Shift+T', () => reopenClosed());
  menuRow(panel, '&times;', 'Close tab', 'Ctrl+W', () => closeTab(tab.id));
  panel.classList.remove('hidden');
}
function reopenClosed() {
  const item = closedTabs.shift();
  if (!item) { toast('No recently closed tabs'); return; }
  newTab({ url: item.url });
}
function tabSearch() {
  openModal('Search tabs',
    '<input id="ts-q" placeholder="Type to filter open tabs">' +
    '<div id="ts-list" style="margin-top:12px"></div>' +
    (closedTabs.length ? '<div class="day-head">Recently closed</div>' +
      closedTabs.map((c, i) => '<div class="list-row" data-closed="' + i + '">' +
        '<div class="grow"><div class="title">' + esc(c.title || c.url) + '</div>' +
        '<div class="url">' + esc(c.url) + '</div></div></div>').join('') : ''),
    () => true, 'Close');
  const render = () => {
    const q = document.querySelector('#ts-q').value.toLowerCase();
    const list = document.querySelector('#ts-list');
    list.innerHTML = tabs
      .filter((t) => !q || (t.title + t.url).toLowerCase().includes(q))
      .map((t) => '<div class="list-row" data-tab="' + t.id + '">' +
        '<div class="grow"><div class="title">' + (t.pinned ? '&#128204; ' : '') +
        esc(t.title) + (t.private ? ' (private)' : '') + '</div>' +
        '<div class="url">' + esc(t.url) + '</div></div></div>').join('') ||
      '<div class="empty">No matching tabs</div>';
    list.querySelectorAll('[data-tab]').forEach((el) => el.addEventListener('click', () => {
      activateTab(Number(el.dataset.tab));
      $('modal-root').innerHTML = '';
    }));
  };
  document.querySelector('#ts-q').addEventListener('input', render);
  document.querySelectorAll('[data-closed]').forEach((el) => el.addEventListener('click', () => {
    const item = closedTabs.splice(Number(el.dataset.closed), 1)[0];
    $('modal-root').innerHTML = '';
    if (item) newTab({ url: item.url });
  }));
  render();
}
let bookmarkBarSig = null;
function renderBookmarkBar() {
  const bar = $('bookmark-bar');
  const show = settings().bookmarkBar && !IS_PRIVATE_WINDOW;
  bar.classList.toggle('hidden', !show);
  if (!show) { bookmarkBarSig = null; return; }
  // syncChrome runs often; rebuilding chips (and refetching favicons)
  // every time was pure waste. Rebuild only when content changes.
  const sig = S.bookmarks.map((b) => b.url + ' ' + b.title + ' ' + (b.folder || '')).join('|') +
    '#' + S.folders.join(',') + '#' + (S.readingList || []).length;
  if (sig === bookmarkBarSig) return;
  bookmarkBarSig = sig;
  bar.innerHTML = '';
  const root = S.bookmarks.filter((b) => !b.folder).slice(0, 14);
  for (const b of root) {
    const el = document.createElement('button');
    el.className = 'bm-chip';
    el.innerHTML = '<img src="' + esc(faviconUrl(b.url)) + '" alt="">' + esc(b.title);
    el.title = b.url;
    el.addEventListener('click', () => navigate(activeTab(), b.url));
    bar.appendChild(el);
  }
  if (!S.bookmarks.length) {
    const hint = document.createElement('span');
    hint.className = 'bm-hint';
    hint.textContent = 'Bookmarks bar — press Ctrl+D to bookmark this tab';
    bar.appendChild(hint);
  }
  for (const folder of S.folders) {
    const items = S.bookmarks.filter((b) => b.folder === folder);
    if (!items.length) continue;
    const el = document.createElement('button');
    el.className = 'bm-chip';
    el.innerHTML = '&#128193; ' + esc(folder);
    el.addEventListener('click', () => {
      const panel = $('menu-panel');
      panel.innerHTML = '';
      for (const b of items) {
        menuRow(panel, '&#9733;', b.title, '', () => navigate(activeTab(), b.url));
      }
      panel.classList.remove('hidden');
    });
    bar.appendChild(el);
  }
  const rl = document.createElement('button');
  rl.className = 'bm-chip bm-reading';
  rl.innerHTML = '&#128214; Reading list' +
    ((S.readingList || []).filter((x) => !x.read).length
      ? ' (' + (S.readingList || []).filter((x) => !x.read).length + ')' : '');
  rl.addEventListener('click', () => openSidePanel('reading'));
  bar.appendChild(rl);
}
function renderSidebar(which) {
  document.querySelectorAll('[data-side]').forEach((el) =>
    el.classList.toggle('sel', el.dataset.side === which));
  const body = $('side-body');
  if (!body) return;
  const tab = activeTab();
  if (which === 'notes' && IS_PRIVATE_WINDOW) {
    body.innerHTML = '<h3 style="margin:4px 0 10px">Notes</h3>' +
      '<div class="empty">Notes are disabled in a private window so nothing is saved.</div>';
    return;
  }
  if (which === 'notes') {
    body.innerHTML = '<h3 style="margin:4px 0 10px">Notes</h3>' +
      '<textarea id="side-notes" placeholder="Write a note… saved on this PC only.">' +
      esc(S.notes || '') + '</textarea>';
    body.querySelector('#side-notes').addEventListener('input', (e) => {
      S.notes = e.target.value; persist();
    });
    return;
  }
  if (which === 'reading') {
    const list = S.readingList || [];
    body.innerHTML = '<h3 style="margin:4px 0 10px">Reading list</h3>' +
      '<div style="display:flex;gap:8px;margin-bottom:12px">' +
      '<button class="btn ghost" id="side-rl-add">Add this tab</button>' +
      '<button class="btn ghost" id="side-rl-open">Open list</button></div>' +
      (list.length ? list.map((x, i) =>
        '<div class="list-row" data-url="' + esc(x.url) + '"><div class="grow">' +
        '<div class="title"' + (x.read ? ' style="color:var(--muted)"' : '') + '>' +
        esc(x.title || x.url) + '</div><div class="url">' + esc(x.url) +
        (x.read ? ' &middot; Read' : '') + '</div></div>' +
        '<button class="icon-btn small" data-side-rl-del="' + i + '" title="Remove">&times;</button></div>'
      ).join('') : '<div class="empty">Nothing saved yet.</div>');
    body.querySelector('#side-rl-add').addEventListener('click', () => addToReadingList(activeTab()));
    body.querySelector('#side-rl-open').addEventListener('click', () =>
      navigate(activeTab(), 'vantor://reading-list'));
    body.querySelectorAll('[data-side-rl-del]').forEach((el) =>
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        S.readingList.splice(Number(el.dataset.sideRlDel), 1);
        persist(); renderSidebar('reading');
      }));
    if (tab) wireRows(body, tab);
    return;
  }
  if (which === 'bookmarks') {
    let html = '<h3 style="margin:4px 0 10px">Bookmarks</h3>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
      '<button class="btn ghost" id="side-bm-add">Bookmark tab</button>' +
      '<button class="btn ghost" id="side-bm-manager">Manager</button>' +
      '<button class="btn ghost" id="side-bm-import">Import</button></div>';
    if (!S.bookmarks.length) html += '<div class="empty">No bookmarks yet. Press Ctrl+D on a page.</div>';
    const group = (label, items) => {
      if (!items.length) return;
      html += '<div class="day-head">' + esc(label) + ' (' + items.length + ')</div>' +
        items.map((b) => rowHtml(b)).join('');
    };
    group('Bookmarks', S.bookmarks.filter((b) => !b.folder));
    for (const f of S.folders) group(f, S.bookmarks.filter((b) => b.folder === f));
    body.innerHTML = html;
    body.querySelector('#side-bm-add').addEventListener('click', () => toggleBookmark());
    body.querySelector('#side-bm-manager').addEventListener('click', () =>
      navigate(activeTab(), 'vantor://bookmarks'));
    body.querySelector('#side-bm-import').addEventListener('click', () => importBookmarks());
    if (tab) wireRows(body, tab);
    return;
  }
  const items = which === 'history' ? S.history.slice(0, 30) : S.downloads;
  body.innerHTML = '<h3 style="margin:4px 0 10px;text-transform:capitalize">' + which + '</h3>' +
    (items.length ? items.map((item) => which === 'downloads'
      ? '<div class="list-row" style="cursor:default"><div class="grow"><div class="title">' +
        esc(item.filename) + '</div><div class="url">' + esc(item.state) + '</div></div></div>'
      : rowHtml(item)).join('')
      : '<div class="empty">Nothing here yet.</div>');
  if (tab) wireRows(body, tab);
}
async function readerMode(tab) {
  if (!tab.webview || tab.internal) { toast('Open an article page first'); return; }
  const extract = `(function(){try{
    var clone=document.cloneNode(true);
    clone.querySelectorAll('script,style,nav,header,footer,aside,form,iframe,noscript').forEach(function(n){n.remove();});
    var best=null,bestScore=0;
    clone.querySelectorAll('article,main,[role=main],div,section').forEach(function(el){
      var ps=el.querySelectorAll('p');var len=0;
      ps.forEach(function(p){len+=p.textContent.trim().length;});
      if(len>bestScore){bestScore=len;best=el;}
    });
    var root=best||clone.body;
    var paras=[];root.querySelectorAll('h1,h2,h3,p,li,blockquote').forEach(function(n){
      var t=n.textContent.trim().replace(/\\s+/g,' ');
      if(t.length>40||/^H[123]$/.test(n.tagName))paras.push({tag:n.tagName.toLowerCase(),text:t});
    });
    return {title:document.title,paras:paras.slice(0,200)};
  }catch(e){return null;}})()`;
  let data = null;
  try { data = await tab.webview.executeJavaScript(extract); } catch (e) { /* ignore */ }
  if (!data || !data.paras.length) { toast('Reader mode found no article text here'); return; }
  tab.internal = 'reader';
  tab.readerData = data;
  renderTabs(); syncChrome();
}
function renderReader(page, tab) {
  const data = tab.readerData || { title: tab.title, paras: [] };
  page.innerHTML = '<div class="page-inner reader">' +
    '<button class="btn ghost" id="reader-close">&#8592; Back to page</button>' +
    '<h1>' + esc(data.title) + '</h1><p style="color:var(--muted)">' + esc(hostOf(tab.url)) + '</p>' +
    data.paras.map((p) => p.tag.startsWith('h')
      ? '<h2>' + esc(p.text) + '</h2>' : '<p>' + esc(p.text) + '</p>').join('') + '</div>';
  page.querySelector('#reader-close').addEventListener('click', () => {
    tab.internal = null; renderTabs(); syncChrome();
  });
}
async function screenshot(tab) {
  if (!tab.webview || tab.internal) { toast('Open a web page first'); return; }
  try {
    const image = await tab.webview.capturePage();
    const file = await window.vantor.saveScreenshot(image.toDataURL());
    toast(file ? 'Screenshot saved to Pictures' : 'Screenshot failed');
  } catch (e) { toast('Screenshot failed'); }
}
async function qrCode(tab) {
  if (tab.internal) { toast('Open a web page first'); return; }
  const dataUrl = await window.vantor.qrDataUrl(tab.url);
  openModal('QR code for this page',
    (dataUrl ? '<img class="qr-img" src="' + dataUrl + '" alt="QR code">' : '<p>Could not generate QR code.</p>') +
    '<p style="color:var(--muted);word-break:break-all;text-align:center">' + esc(tab.url) + '</p>',
    () => true, 'Close');
}
async function pictureInPicture(tab) {
  if (!tab.webview || tab.internal) { toast('Open a page with a video first'); return; }
  try {
    const ok = await tab.webview.executeJavaScript(
      "(async()=>{const v=document.querySelector('video');if(!v)return false;" +
      "try{await v.requestPictureInPicture();return true;}catch(e){return false;}})()");
    toast(ok ? 'Picture-in-picture started' : 'No playable video found on this page');
  } catch (e) { toast('Picture-in-picture not available here'); }
}
function translatePage(tab) {
  if (tab.internal || !/^https?:/.test(tab.url)) { toast('Open a web page first'); return; }
  const url = 'https://translate.google.com/translate?sl=auto&tl=en&u=' + encodeURIComponent(tab.url);
  newTab({ url, private: tab.private });
  toast('Opening Google Translate in a new tab');
}
function toggleSplit(tab) {
  if (tab.splitWith) { tab.splitWith = null; syncChrome(); return; }
  if (tab.internal) { toast('Open a web page first, then split view'); return; }
  const other = tabs.find((t) => t.id !== tab.id && !t.internal && t.id !== tab.splitWith);
  if (!other) {
    // Partner must be a real web tab, never an internal page (which
    // would leave the second pane blank).
    const created = newTab({ url: tab.url, private: tab.private, activate: false });
    tab.splitWith = created.id;
  } else tab.splitWith = other.id;
  if (!tab.webview && !tab.internal) ensureWebview(tab);
  const partner = tabs.find((t) => t.id === tab.splitWith);
  if (partner && !partner.webview && !partner.internal) {
    partner.pending = false; partner.lazy = false;
    const wv = ensureWebview(partner);
    wv.setAttribute('src', partner.url);
  }
  syncChrome();
  toast('Split view — menu again to close');
}
function injectForceDark(tab) {
  if (!tab.webview) return;
  const host = hostOf(tab.url);
  const on = settings().forceDarkPages || siteSetting(host, 'forceDark') === true;
  if (!on) return;
  const js = "(function(){try{if(document.getElementById('vantor-force-dark'))return;" +
    "var s=document.createElement('style');s.id='vantor-force-dark';" +
    "s.textContent='html{filter:invert(1) hue-rotate(180deg)!important;background:#111!important}" +
    "img,video,canvas,iframe{filter:invert(1) hue-rotate(180deg)!important}';" +
    "(document.head||document.documentElement).appendChild(s);}catch(e){}})()";
  tab.webview.executeJavaScript(js).catch(() => {});
}
async function openVault() {
  if (IS_PRIVATE_WINDOW) {
    openModal('Passwords',
      '<p style="color:var(--muted)">The password vault is not available in a private window.</p>',
      () => true, 'Close');
    return;
  }
  const available = await window.vantor.vaultAvailable();
  if (!available) {
    openModal('Passwords',
      '<p style="color:var(--muted)">OS-backed encryption is not available on this PC, ' +
      'so Vero will not store passwords. Plaintext storage is never used.</p>',
      () => true, 'Close');
    return;
  }
  const list = await window.vantor.vaultList();
  openModal('Password vault',
    '<p style="color:var(--muted)">Encrypted with Windows-backed safe storage. ' +
    'Manual vault only — no autofill yet.</p>' +
    (list.length ? list.map((v, i) =>
      '<div class="toggle-row"><div class="grow">' + esc(v.site) +
      '<span class="hint">' + esc(v.username) + '</span></div>' +
      '<button class="btn ghost" data-reveal="' + i + '">Copy password</button>' +
      '<button class="btn ghost" data-vdel="' + i + '">Delete</button></div>').join('')
      : '<p style="color:var(--muted)">No saved passwords yet.</p>') +
    '<label>Site</label><input id="v-site" placeholder="example.com">' +
    '<label>Username</label><input id="v-user">' +
    '<label>Password</label><input id="v-pass" type="password">',
    async (root) => {
      const site = root.querySelector('#v-site').value.trim();
      const username = root.querySelector('#v-user').value.trim();
      const password = root.querySelector('#v-pass').value;
      if (!site || !password) { toast('Enter a site and password'); return false; }
      await window.vantor.vaultAdd({ site, username, password });
      toast('Saved to encrypted vault');
    }, 'Add');
  document.querySelectorAll('[data-reveal]').forEach((el) => el.addEventListener('click', async () => {
    const pw = await window.vantor.vaultReveal(Number(el.dataset.reveal));
    if (pw) { navigator.clipboard.writeText(pw).catch(() => {}); toast('Password copied'); }
  }));
  document.querySelectorAll('[data-vdel]').forEach((el) => el.addEventListener('click', async () => {
    await window.vantor.vaultDelete(Number(el.dataset.vdel));
    $('modal-root').innerHTML = ''; openVault();
  }));
}

function privacyStatsHtml() {
  const blocked = S.blockedTotal || 0;
  // Honest estimates, labelled as such (Brave shows the same kind of
  // estimate): ~50 KB and ~0.1 s saved per blocked request on average.
  const dataMb = blocked * 0.05;
  const data = dataMb >= 1024 ? (dataMb / 1024).toFixed(1) + ' GB'
    : dataMb >= 1 ? dataMb.toFixed(1) + ' MB' : Math.round(blocked * 50) + ' KB';
  const secs = blocked * 0.1;
  const time = secs >= 3600 ? (secs / 3600).toFixed(1) + ' h'
    : secs >= 60 ? Math.round(secs / 60) + ' min' : Math.round(secs) + ' s';
  return '<div class="section" style="max-width:640px">' +
    '<div class="stat-grid">' +
    '<div class="stat"><b>' + blocked + '</b><span>blocked</span></div>' +
    '<div class="stat"><b>' + data + '</b><span>data saved*</span></div>' +
    '<div class="stat"><b>' + time + '</b><span>time saved*</span></div>' +
    '</div></div>';
}

/* ---------------- direct media download ----------------
 * Direct file links only (mp4/webm/mkv/mp3...). Streaming services
 * (YouTube etc.) and HLS/DASH manifests are never offered. */
const STREAMING_HOSTS = ['youtube.com', 'youtu.be', 'googlevideo.com', 'vimeo.com',
  'twitch.tv', 'netflix.com', 'hotstar.com', 'primevideo.com', 'disneyplus.com'];
function isStreamingHost(host) {
  host = (host || '').toLowerCase();
  return STREAMING_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}
// Detected-media URLs were already validated by main's sniffer
// (extension OR media content-type); extension-less files count too.
function isDetectedMediaUrl(url) {
  if (!/^https?:\/\//i.test(url || '')) return false;
  if (isStreamingHost(hostOf(url))) return false;
  if (/\.(m3u8|mpd)(\?|$)/i.test(url)) return false;
  return true;
}
function isDirectMediaUrl(url) {
  if (!/^https?:\/\//i.test(url || '')) return false;
  if (isStreamingHost(hostOf(url))) return false;
  if (/\.(m3u8|mpd)(\?|$)/i.test(url)) return false;
  return /\.(mp4|webm|mkv|mov|avi|mp3|m4a|ogg|wav|flac)(\?|$)/i.test(url);
}
async function startMediaDownload(tab, url, filename) {
  const res = await window.vantor.downloadStart({
    url, filename: filename || '', referer: tab.url, privateTab: !!tab.private
  }).catch(() => null);
  if (res) toast('Downloading ' + res.filename + ' — see Downloads');
  else toast('That file cannot be downloaded directly');
}
/* The floating IDM-style "Download this video" button now lives in
 * src/guest-preload.js, which runs in every frame (iframes included)
 * and reports clicks over ipc-message with a per-frame token. */
async function downloadVideo(tab) {
  if (!tab.webview || tab.internal) { toast('Open a page with a video first'); return; }
  if (isStreamingHost(hostOf(tab.url))) {
    toast('Video download is not available on streaming sites');
    return;
  }
  let found = [];
  try {
    found = await tab.webview.executeJavaScript(`(function(){
      var out=[];
      document.querySelectorAll('video,audio').forEach(function(v){
        if(v.currentSrc)out.push(v.currentSrc);
        if(v.src)out.push(v.src);
        v.querySelectorAll('source').forEach(function(s){if(s.src)out.push(s.src);});
      });
      document.querySelectorAll('a[href]').forEach(function(a){
        if(/\\.(mp4|webm|mkv|mov|mp3|m4a|ogg|wav)(\\?|$)/i.test(a.href))out.push(a.href);
      });
      return [...new Set(out)];
    })()`);
  } catch (e) { /* ignore */ }
  const items = [];
  for (const u of (found || []).filter(isDirectMediaUrl)) {
    let name = '';
    try { name = decodeURIComponent(u.split('/').pop().split('?')[0] || ''); } catch (e) { name = ''; }
    items.push({ url: u, filename: name });
  }
  // Plus whatever the network sniffer saw (iframe players, JS-loaded
  // files that never appear as a DOM source, extension-less files the
  // server labelled video/audio).
  for (const m of tab.detectedMedia || []) {
    if (isDetectedMediaUrl(m.url) && !items.some((x) => x.url === m.url)) {
      items.push({ url: m.url, filename: m.filename || '' });
    }
  }
  if (!items.length) { toast('No direct video file found on this page'); return; }
  if (items.length === 1) { startMediaDownload(tab, items[0].url, items[0].filename); return; }
  openModal('Download video',
    items.map((m, i) => '<div class="list-row" data-media="' + i + '">' +
      '<div class="grow"><div class="title">' +
      esc(m.filename || m.url) + '</div>' +
      '<div class="url">' + esc(m.url) + '</div></div></div>').join(''),
    () => true, 'Close');
  document.querySelectorAll('[data-media]').forEach((el) =>
    el.addEventListener('click', () => {
      $('modal-root').innerHTML = '';
      const m = items[Number(el.dataset.media)];
      startMediaDownload(tab, m.url, m.filename);
    }));
}
