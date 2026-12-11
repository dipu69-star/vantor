// Engine layer: Electron <webview> guests when running in Electron,
// plain iframe fallback when running as a web app.
export const isElectron = typeof window !== 'undefined' && !!window.vero?.isElectron;
export const vero = isElectron ? window.vero : null;

const guests = new Map();   // tabId -> webview element
const pending = new Map();  // tabId -> url to load once dom-ready
const ready = new Set();

export function registerGuest(id, el) {
  if (!el) { guests.delete(id); ready.delete(id); return; }
  guests.set(id, el);
  el.addEventListener('dom-ready', () => {
    ready.add(id);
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
