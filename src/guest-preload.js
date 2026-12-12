'use strict';
/*
 * Vero guest preload — runs in EVERY frame of every tab (main frame
 * and iframes, where most embed players live), in an isolated world
 * the page cannot reach. It shows the floating "Download HD"
 * pill over <video>/<audio> elements that have a direct media file
 * source, and reports clicks to the browser chrome via
 * ipcRenderer.sendToHost with a per-frame validation token the page
 * cannot forge (it has no access to ipcRenderer).
 *
 * Hard boundary: never on streaming-service hosts (YouTube etc.),
 * never for blob:/MSE/HLS/DASH streams — no direct file, no button.
 */
const { ipcRenderer } = require('electron');

const BLOCKED_HOSTS = ['youtube.com', 'youtu.be', 'googlevideo.com', 'vimeo.com',
  'twitch.tv', 'netflix.com', 'hotstar.com', 'primevideo.com', 'disneyplus.com'];
const EXT = /\.(mp4|webm|mkv|mov|avi|mp3|m4a|ogg|wav|flac)(\?|$)/i;

function hostBlocked(host) {
  host = (host || '').toLowerCase();
  return BLOCKED_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}

let cfg = null; // {enabled, accent, private, topBlocked} from main
const token = Math.random().toString(36).slice(2) +
  Math.random().toString(36).slice(2) + Date.now().toString(36);

function qualityOf(u, label) {
  const s = ((label || '') + ' ' + u).toLowerCase();
  let m = s.match(/(?:^|[^0-9])(2160|1440|1080|720|576|480|360|240)\s*p(?:[^a-z0-9]|$)/);
  if (m) return Number(m[1]);
  m = s.match(/[_\-./ ](2160|1440|1080|720|480|360|240)(?:[_\-./ ]|$)/);
  if (m) return Number(m[1]);
  if (/fhd|full[\s_-]?hd/.test(s)) return 1080;
  if (/(?:^|[^a-z])hd(?:[^a-z]|$)/.test(s)) return 720;
  return 0;
}
function mediaUrl(v) {
  const cands = [];
  const push = (raw, label) => {
    let u = raw || '';
    if (!u) return;
    try { u = new URL(u, location.href).toString(); } catch (e) { return; }
    if (!/^https?:\/\//i.test(u)) return;
    if (/\.(m3u8|mpd)(\?|$)/i.test(u)) return;
    if (!EXT.test(u)) return;
    let uh = '';
    try { uh = new URL(u).hostname.toLowerCase(); } catch (e) { return; }
    if (hostBlocked(uh)) return;
    if (!cands.some((c) => c.url === u)) cands.push({ url: u, q: qualityOf(u, label) });
  };
  push(v.currentSrc, v.videoHeight ? v.videoHeight + 'p' : '');
  push(v.src, '');
  push(v.getAttribute && v.getAttribute('data-src'), '');
  const sources = v.querySelectorAll ? v.querySelectorAll('source') : [];
  for (let i = 0; i < sources.length; i++) {
    const label = (sources[i].getAttribute('label') || '') + ' ' +
      (sources[i].getAttribute('data-quality') || '') + ' ' +
      (sources[i].getAttribute('data-height') || '');
    push(sources[i].src, label);
    push(sources[i].getAttribute && sources[i].getAttribute('data-src'), label);
  }
  if (!cands.length) return '';
  // Best quality up to 1080p, automatically — no quality menu.
  const tier = (c) => (c.q >= 720 && c.q <= 1080) ? 0 : (!c.q ? 1 : (c.q < 720 ? 2 : 3));
  cands.sort((a, b) => tier(a) - tier(b) ||
    (tier(a) === 3 ? a.q - b.q : b.q - a.q));
  return cands[0].url;
}

function init() {
  try {
    if (document.getElementById('vantor-dl-btn')) return; // no duplicates
    if (hostBlocked(location.hostname)) return;
    if (cfg && (cfg.topBlocked || !cfg.enabled)) return;

    const accent = (cfg && cfg.accent) || '#38bdf8';
    const hostEl = document.createElement('div');
    hostEl.id = 'vantor-dl-btn';
    hostEl.style.cssText = 'position:fixed;z-index:2147483647;display:none;' +
      'margin:0;padding:0;border:0;background:transparent;';
    const shadow = hostEl.attachShadow({ mode: 'open' });
    shadow.innerHTML =
      '<style>' +
      '.pill{display:flex;align-items:center;gap:7px;background:rgba(10,16,28,.92);' +
      'color:#e8eef7;border:1px solid ' + accent + ';border-radius:7px;' +
      'padding:6px 8px 6px 11px;font:600 13px/1.2 system-ui,-apple-system,' +
      '"Segoe UI",sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.45);cursor:pointer;' +
      'user-select:none;-webkit-user-select:none;white-space:nowrap}' +
      '.pill:hover{background:rgba(16,26,44,.97)}' +
      '.play{width:0;height:0;border-left:10px solid ' + accent + ';' +
      'border-top:6px solid transparent;border-bottom:6px solid transparent;flex:none}' +
      '.x{flex:none;width:18px;height:18px;display:flex;align-items:center;' +
      'justify-content:center;border-radius:4px;color:#9fb2c8;font-size:14px}' +
      '.x:hover{background:rgba(255,255,255,.14);color:#fff}' +
      '</style>' +
      '<div class="pill" role="button" title="Download HD — best quality up to 1080p">' +
      '<span class="play"></span><span class="label">Download HD</span>' +
      '<span class="x" title="Hide">&times;</span></div>';
    const pill = shadow.querySelector('.pill');
    const label = shadow.querySelector('.label');
    const closeBtn = shadow.querySelector('.x');
    let current = null;
    let hideTimer = null;
    let hoveringBtn = false;
    const attached = new WeakSet();
    const dismissed = new WeakMap();

    function bigEnough(r) { return r.width >= 72 && r.height >= 40; }
    function place() {
      if (!current || !document.contains(current)) { hide(); return; }
      const r = current.getBoundingClientRect();
      if (!bigEnough(r) || r.bottom < 0 || r.top > innerHeight ||
          r.right < 0 || r.left > innerWidth) { hide(); return; }
      hostEl.style.display = 'block';
      const bw = hostEl.offsetWidth || 190;
      hostEl.style.top = Math.max(4, r.top + 8) + 'px';
      hostEl.style.left = Math.min(innerWidth - bw - 4,
        Math.max(4, r.right - bw - 8)) + 'px';
    }
    function show(v) {
      if (cfg && !cfg.enabled) return;
      const url = mediaUrl(v);
      if (!url || dismissed.get(v) === url) return;
      current = v;
      label.textContent = v.tagName === 'AUDIO'
        ? 'Download audio' : 'Download HD';
      place();
    }
    function hide() {
      hostEl.style.display = 'none';
      current = null;
    }
    function scheduleHide(ms) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!hoveringBtn) hide(); }, ms);
    }
    pill.addEventListener('mouseenter', () => {
      hoveringBtn = true; clearTimeout(hideTimer);
    });
    pill.addEventListener('mouseleave', () => {
      hoveringBtn = false; scheduleHide(350);
    });
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      if (current) dismissed.set(current, mediaUrl(current));
      hide();
    });
    pill.addEventListener('click', (e) => {
      e.stopPropagation(); e.preventDefault();
      if (!current) return;
      const url = mediaUrl(current);
      if (!url) { hide(); return; }
      try {
        // Re-register first in case the initial hello raced host setup;
        // IPC ordering guarantees the chrome sees hello before click.
        ipcRenderer.sendToHost('vantor-media-hello', { t: token });
        ipcRenderer.sendToHost('vantor-media-download', { t: token, url });
      } catch (err) { /* host gone */ }
      label.textContent = 'Downloading…';
      scheduleHide(1600);
    });
    function attach(v) {
      if (attached.has(v)) return;
      attached.add(v);
      // Late-loaded player that is already playing (or autoplayed
      // before we attached): its play event already fired, so show
      // the button briefly now instead of waiting for a hover.
      if (mediaUrl(v) && !v.paused && !v.ended) {
        show(v);
        if (current === v) scheduleHide(4500);
      }
      v.addEventListener('mouseenter', () => {
        clearTimeout(hideTimer); show(v);
      });
      v.addEventListener('mouseleave', () => scheduleHide(450));
      // Noticeability: briefly show when playback starts, not only on
      // hover — many players swallow hover or start fullscreen-ish.
      v.addEventListener('play', () => {
        show(v);
        if (current === v) scheduleHide(4500);
      });
      v.addEventListener('loadedmetadata', () => scan(false));
    }
    const seenMedia = new WeakSet();
    function scan(briefShow) {
      const els = document.querySelectorAll('video,audio');
      let first = null;
      let fresh = null;
      els.forEach((v) => {
        attach(v);
        if (mediaUrl(v) && !seenMedia.has(v)) {
          seenMedia.add(v);
          if (!fresh) fresh = v;
        }
        if (!first && mediaUrl(v)) {
          const r = v.getBoundingClientRect();
          if (bigEnough(r) && r.bottom > 0 && r.top < innerHeight) first = v;
        }
      });
      if (current && !document.contains(current)) hide();
      else if (current) place();
      // Brief show on load and whenever a new media element appears
      // late (SPA/embed players), so users actually notice it.
      const target = briefShow ? first : fresh;
      if (target && !current) {
        show(target);
        if (current) scheduleHide(4000);
      }
    }
    let scanTimer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(scanTimer);
      scanTimer = setTimeout(() => scan(false), 300);
    });
    function start() {
      (document.body || document.documentElement).appendChild(hostEl);
      scan(true);
      observer.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['src', 'data-src']
      });
      // Late-loaded players: a few extra scans in the first seconds.
      [1000, 2500, 5000].forEach((ms) => setTimeout(() => scan(false), ms));
    }
    document.addEventListener('scroll', () => { if (current) place(); },
      { capture: true, passive: true });
    window.addEventListener('resize', () => { if (current) place(); });
    document.addEventListener('fullscreenchange', () => {
      const fs = document.fullscreenElement;
      if (fs && current && fs.contains(current)) fs.appendChild(hostEl);
      else if (document.body) document.body.appendChild(hostEl);
      if (current) place();
    });

    // Live setting toggle, broadcast by main to every guest frame.
    ipcRenderer.on('vantor-dl-config', (e, next) => {
      cfg = { ...(cfg || {}), ...(next || {}) };
      if (!cfg.enabled) hide();
      else scan(true);
    });

    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  } catch (e) { /* never break the page */ }
}

// Register the validation token with the chrome (the page cannot send
// IPC, so this hello is trustworthy), then fetch config from main:
// setting toggle, accent, private?, top-page streaming-host check.
try {
  ipcRenderer.sendToHost('vantor-media-hello', { t: token });
} catch (e) { /* host not ready yet; click validation also accepts
                 first-seen token from a hello-less frame only if it
                 matches a later hello — chrome handles ordering */ }
ipcRenderer.invoke('vantor-guest-config')
  .then((c) => { cfg = c || {}; init(); })
  .catch(() => { cfg = { enabled: true, accent: '#38bdf8' }; init(); });
