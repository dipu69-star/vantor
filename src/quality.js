'use strict';
/* Vero "Download HD" quality picker.
 * One button, no quality menu: from every direct-file candidate we
 * automatically take the best quality up to 1080p (1080 > 720 > 480
 * > ...). Only-4K pages still download (smallest above 1080).
 * UMD: renderer global, main/guest require, node tests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VeroQuality = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const HEIGHTS = [2160, 1440, 1080, 720, 576, 480, 360, 240, 144];
  function parseHeight(text) {
    const s = String(text || '').toLowerCase();
    let m = s.match(/(?:^|[^0-9])(2160|1440|1080|720|576|480|360|240|144)\s*p(?:[^a-z0-9]|$)/);
    if (m) return Number(m[1]);
    m = s.match(/(?:1920|1280|854|640|426|2560|3840)\s*[x×]\s*(1080|720|480|360|240|1440|2160)/);
    if (m) return Number(m[1]);
    m = s.match(/(?:height|quality|res(?:olution)?)[=_/-]?(2160|1440|1080|720|576|480|360|240)/);
    if (m) return Number(m[1]);
    if (/(?:^|[^a-z])fhd(?:[^a-z]|$)|full[\s_-]?hd/.test(s)) return 1080;
    if (/(?:^|[^a-z])hd(?:[^a-z]|$)/.test(s)) return 720;
    if (/(?:^|[^a-z])sd(?:[^a-z]|$)/.test(s)) return 480;
    // Bare number token in filename, e.g. movie_720.mp4 / movie-1080.mkv
    m = s.match(/[_.\-/ ](2160|1440|1080|720|480|360|240)(?:[_.\-/ ]|$)/);
    if (m) return Number(m[1]);
    return 0;
  }
  function stemOf(url, filename) {
    let name = filename || '';
    if (!name) {
      try { name = decodeURIComponent(String(url || '').split('?')[0].split('/').pop() || ''); }
      catch (e) { name = String(url || '').split('/').pop() || ''; }
    }
    return name.toLowerCase()
      .replace(/\.[a-z0-9]{2,5}$/, '')
      .replace(/(2160|1440|1080|720|576|480|360|240|144)p?/g, '')
      .replace(/(?:1920|1280|854|640|426|2560|3840)[x×](?:1080|720|480|360|240|1440|2160)/g, '')
      .replace(/full[\s_-]?hd|fhd|hd|sd/g, '')
      .replace(/[^a-z0-9]+/g, '');
  }
  function isAudio(c) {
    return /\.(mp3|m4a|ogg|wav|flac)(\?|$)/i.test(c.url || c.filename || '');
  }
  function heightOf(c) {
    const h = Number(c.height) || 0;
    if (HEIGHTS.includes(h)) return h;
    if (h > 0) { // snap real videoHeight (e.g. 1072) to nearest rung
      let best = 0;
      for (const r of HEIGHTS) if (!best || Math.abs(r - h) < Math.abs(best - h)) best = r;
      return best;
    }
    return parseHeight((c.filename || '') + ' ' + (c.label || '') + ' ' + (c.url || ''));
  }
  /* candidates: [{url, filename?, height?, size?, label?, playing?}]
   * clickedUrl: when the user tapped a specific video's pill, only
   * same-stem quality variants compete, so a different video on the
   * page is never downloaded instead. */
  function pickBest(candidates, clickedUrl) {
    let list = (candidates || []).filter((c) => c && c.url);
    if (!list.length) return null;
    const videos = list.filter((c) => !isAudio(c));
    if (videos.length) list = videos;
    if (clickedUrl) {
      const stem = stemOf(clickedUrl);
      const same = stem ? list.filter((c) => stemOf(c.url, c.filename) === stem) : [];
      if (same.length) list = same;
      else {
        const exact = list.filter((c) => c.url === clickedUrl);
        if (exact.length) list = exact;
      }
    }
    const scored = list.map((c) => ({ ...c, quality: heightOf(c) }));
    const tier = (c) => {
      if (c.quality >= 720 && c.quality <= 1080) return 0; // HD sweet spot
      if (!c.quality) return 1;                            // unknown: may be HD
      if (c.quality < 720) return 2;                       // known low
      return 3;                                            // >1080 only as last resort
    };
    scored.sort((a, b) => {
      if (!!b.playing !== !!a.playing && tier(a) === tier(b) &&
          a.quality === b.quality) return b.playing ? 1 : -1;
      if (tier(a) !== tier(b)) return tier(a) - tier(b);
      if (tier(a) === 3) { if (a.quality !== b.quality) return a.quality - b.quality; }
      else if (a.quality !== b.quality) return b.quality - a.quality;
      return (Number(b.size) || 0) - (Number(a.size) || 0);
    });
    const best = scored[0];
    best.qualityLabel = best.quality ? best.quality + 'p' : 'HD';
    return best;
  }
  return { parseHeight, stemOf, heightOf, pickBest };
});
