// Engine layer: Electron <webview> guests when running in Electron,
// plain iframe fallback when running as a web app.
export const isElectron = typeof window !== 'undefined' && !!window.vero?.isElectron;
export const vero = isElectron ? window.vero : null;

const guests = new Map();   // tabId -> webview element
const pending = new Map();  // tabId -> url to load once dom-ready
const ready = new Set();
const wcToTab = new Map();  // webContentsId -> tabId (for media sniffing)
export const tabIdForWc = wcId => wcToTab.get(wcId) || null;

/* ---- direct-media download detection (hard boundary) ----
   Only plain media files over http(s). Streaming/DRM platforms and
   HLS/DASH manifests are never offered: no YouTube/googlevideo, Vimeo,
   Twitch, Netflix, Hotstar, Prime Video, Disney+, Hulu, Max etc.,
   no .m3u8/.mpd ripping, no blob:/MSE sources. */
const MEDIA_EXT = /\.(mp4|webm|mov|m4v|ogv|mkv|avi)(\?|#|$)/i;
const BLOCKED_MEDIA_HOSTS = ['youtube.com','youtu.be','googlevideo.com','vimeo.com',
  'twitch.tv','netflix.com','hotstar.com','primevideo.com','amazon.com/gp/video',
  'disneyplus.com','hulu.com','max.com','hbomax.com','peacocktv.com',
  'paramountplus.com','apple.com/tv','tv.apple.com','spotify.com','soundcloud.com'];
const hostBlocked = u => { try { const h = new URL(u).hostname.replace(/^www\./,'');
  return BLOCKED_MEDIA_HOSTS.some(b => h === b || h.endsWith('.' + b)); } catch { return true; } };
export function isDownloadableMedia(url, pageUrl = '') {
  if (!url || !/^https?:\/\//i.test(url)) return false;      // blob:/data:/MSE excluded
  if (/\.(m3u8|mpd)(\?|#|$)/i.test(url)) return false;       // no HLS/DASH ripping
  if (!MEDIA_EXT.test(url)) return false;
  if (hostBlocked(url) || (pageUrl && hostBlocked(pageUrl))) return false;
  return true;
}
export function mediaQualityLabel(m) {
  const h = m.height || 0;
  const res = h ? h + 'p' : (m.label || '');
  const hd = h >= 720 ? 'HD' : '';
  return [hd, res].filter(Boolean).join(' ') || 'Video';
}
if (typeof window !== 'undefined') window.__veroMedia = {isDownloadableMedia, mediaQualityLabel};

export function registerGuest(id, el) {
  if (!el) { guests.delete(id); ready.delete(id);
    for (const [wc, t] of wcToTab) if (t === id) wcToTab.delete(wc);
    return; }
  guests.set(id, el);
  el.addEventListener('dom-ready', () => {
    ready.add(id);
    try { wcToTab.set(el.getWebContentsId(), id); } catch {}
    const url = pending.get(id);
    if (url) { pending.delete(id); try { el.loadURL(url); } catch {} }
  }, {once: true});
}
export const guest = id => guests.get(id) || null;
const call = (id, fn) => { const el = guests.get(id); if (el && ready.has(id)) try { return fn(el); } catch {} };

export function guestNavigate(id, url) {
  const el = guests.get(id);
  if (!el) return false;               // PageView will mount with src=url
  if (!ready.has(id)) { pending.set(id, url); return true; }
  try { if (el.getURL() !== url) el.loadURL(url); } catch { pending.set(id, url); }
  return true;
}
export const guestBack = id => call(id, el => el.canGoBack() && el.goBack());
export const guestForward = id => call(id, el => el.canGoForward() && el.goForward());
export const guestReload = id => call(id, el => el.reload());
export const guestStop = id => call(id, el => el.stop());
export const guestZoom = (id, pct) => call(id, el => el.setZoomFactor(pct / 100));
export const guestMute = (id, muted) => call(id, el => el.setAudioMuted(muted));
export const guestPrint = id => call(id, el => el.print());
export const guestDevTools = id => call(id, el => el.openDevTools());
export const guestFind = (id, text, forward = true) =>
  call(id, el => text ? el.findInPage(text, {forward}) : el.stopFindInPage('clearSelection'));
export const guestStopFind = id => call(id, el => el.stopFindInPage('clearSelection'));
export const guestDownload = (id, url) => call(id, el => el.downloadURL(url));
export async function guestReaderText(id) {
  const el = guests.get(id);
  if (!el || !ready.has(id)) return null;
  try {
    return await el.executeJavaScript(`(() => {
      const pick = document.querySelector('article, main, [role=main]') || document.body;
      const clone = pick.cloneNode(true);
      clone.querySelectorAll('script,style,nav,header,footer,aside,form,iframe').forEach(n => n.remove());
      return {title: document.title, text: clone.innerText.replace(/\\n{3,}/g, '\\n\\n').slice(0, 60000)};
    })()`);
  } catch { return null; }
}

/* Scan the guest DOM for direct media files (video/audio elements and
   their <source> children). Returns [{url,width,height,label}]. */
export async function guestMediaScan(id) {
  const el = guests.get(id);
  if (!el || !ready.has(id)) return [];
  try {
    const found = await el.executeJavaScript(`(() => {
      const out = [];
      const label = u => { const m = String(u).match(/(\d{3,4})p\b/i); return m ? m[1] + 'p' : ''; };
      document.querySelectorAll('video, audio').forEach(v => {
        const w = v.videoWidth || 0, h = v.videoHeight || 0;
        const urls = [v.currentSrc, v.src,
          ...[...v.querySelectorAll('source')].map(s2 => s2.src)].filter(Boolean);
        urls.forEach(u => out.push({url: u, width: w, height: h, label: label(u)}));
      });
      document.querySelectorAll('a[href]').forEach(a => {
        if (/\.(mp4|webm|mov|m4v|ogv|mkv|avi)(\?|#|$)/i.test(a.href))
          out.push({url: a.href, width: 0, height: 0, label: label(a.href)});
      });
      return out;
    })()`);
    const pageUrl = (() => { try { return el.getURL(); } catch { return ''; } })();
    const seen = new Map();
    for (const m of found || []) {
      if (!isDownloadableMedia(m.url, pageUrl)) continue;
      const prev = seen.get(m.url);
      if (!prev || (m.height || 0) > (prev.height || 0)) seen.set(m.url, m);
    }
    return [...seen.values()];
  } catch { return []; }
}
