'use strict';
/* V browser Search data layer.
 * Results are rendered in V browser's own UI. Data comes only from official
 * APIs with the user's own key for full results — Tavily (free, no card),
 * Serper (free credits, no card) or Brave (may require a card) — or
 * DuckDuckGo Instant Answer + Wikipedia (no key) for a limited answer.
 * No HTML scraping, no invented results. Pure normalizers live here so
 * they can be unit-tested without Electron; main.js does the fetching. */

const CATEGORIES = ['all', 'images', 'videos', 'news', 'maps'];

function stripHtml(s) {
  return String(s == null ? '' : s)
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    // Markdown / citation artifacts (Tavily content is raw page markdown):
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')      // images -> alt text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')       // links -> link text
    .replace(/\(\s*#cite[^)]*\)/gi, '')            // (#cite_note-3)
    .replace(/\\?\[\\?\d+\\?\]/g, '')          // [3] and \[3\]
    .replace(/\[cite[^\]]*\]/gi, '')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')               // # / ## headings
    .replace(/\*\*([^*]+)\*\*/g, '$1')             // **bold**
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ').trim();
}
function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}
function faviconOf(url, provided) {
  if (provided && /^https?:\/\//.test(provided)) return provided;
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.origin + '/favicon.ico' : '';
  } catch (e) { return ''; }
}
function cleanUrl(url) {
  const u = String(url || '');
  return /^https?:\/\//i.test(u) ? u : '';
}

/* ---- Brave Search API ---- */
function braveEndpoint(category, query) {
  const q = encodeURIComponent(query);
  switch (category) {
    case 'images':
      return 'https://api.search.brave.com/res/v1/images/search?q=' + q +
        '&count=40&safesearch=moderate';
    case 'videos':
      return 'https://api.search.brave.com/res/v1/videos/search?q=' + q +
        '&count=20&safesearch=moderate';
    case 'news':
      return 'https://api.search.brave.com/res/v1/news/search?q=' + q +
        '&count=20&safesearch=moderate';
    default:
      return 'https://api.search.brave.com/res/v1/web/search?q=' + q +
        '&count=20&safesearch=moderate';
  }
}

function braveResult(r, category) {
  if (!r || typeof r !== 'object') return null;
  const url = cleanUrl(r.url);
  if (!url) return null;
  const profile = r.profile || {};
  const meta = r.meta_url || {};
  const thumb = (r.thumbnail && (r.thumbnail.src || r.thumbnail.original)) || '';
  const out = {
    title: stripHtml(r.title) || hostOf(url),
    url,
    site: stripHtml(profile.name) || meta.hostname || hostOf(url),
    host: meta.hostname || hostOf(url),
    favicon: faviconOf(url, meta.favicon || profile.img),
    snippet: stripHtml(r.description || (r.extra_snippets || []).join(' ')),
    thumbnail: cleanUrl(thumb),
    age: stripHtml(r.age || r.page_age || '')
  };
  if (category === 'images') {
    out.image = cleanUrl((r.properties && r.properties.url) || thumb);
    out.source = stripHtml(r.source) || out.site;
  }
  if (category === 'videos' && r.video) {
    out.duration = stripHtml(r.video.duration || '');
    out.views = r.video.views != null ? String(r.video.views) : '';
  }
  return out;
}

function normalizeBrave(root, category) {
  const out = { knowledge: null, results: [], related: [] };
  if (!root || typeof root !== 'object') return out;
  const bucket = category === 'all' ? root.web
    : category === 'images' ? root
    : category === 'videos' ? root
    : category === 'news' ? root : null;
  const list = bucket && Array.isArray(bucket.results) ? bucket.results : [];
  out.results = list.map((r) => braveResult(r, category)).filter(Boolean);

  if (category === 'all') {
    const info = root.infobox && Array.isArray(root.infobox.results)
      ? root.infobox.results[0] : null;
    if (info && (info.title || info.description)) {
      out.knowledge = {
        title: stripHtml(info.title),
        text: stripHtml(info.description),
        url: cleanUrl(info.url),
        image: cleanUrl(info.thumbnail && info.thumbnail.src),
        source: stripHtml(info.profile && info.profile.name) || hostOf(info.url || '')
      };
    }
    // FAQ questions make honest "related" prompts; main also merges
    // live suggestions. Never invent related searches.
    if (root.faq && Array.isArray(root.faq.results)) {
      out.related = root.faq.results
        .map((f) => stripHtml(f && f.question)).filter(Boolean).slice(0, 6);
    }
    // If web bucket empty but news/videos exist, surface them as results
    // rather than showing a blank page.
    if (!out.results.length) {
      for (const key of ['news', 'videos', 'discussions']) {
        const b = root[key];
        if (b && Array.isArray(b.results)) {
          out.results = b.results.map((r) => braveResult(r, 'all')).filter(Boolean);
          if (out.results.length) break;
        }
      }
    }
  }
  return out;
}


/* ---- Search API providers (user's own key) ---- */
const PROVIDERS = {
  tavily: { name: 'Tavily', categories: ['all', 'images', 'news'] },
  serper: { name: 'Serper', categories: ['all', 'images', 'videos', 'news'] },
  brave: { name: 'Brave Search API', categories: ['all', 'images', 'videos', 'news'] }
};
function providerSupports(provider, category) {
  const p = PROVIDERS[provider];
  return !!p && p.categories.includes(category);
}

/* Tavily: POST https://api.tavily.com/search, Bearer key.
 * Free tier needs no card. No native video search. */
function tavilyRequest(query, category) {
  const body = {
    query, search_depth: 'basic', max_results: 20,
    include_answer: category === 'all',
    include_images: category === 'images',
    topic: category === 'news' ? 'news' : 'general'
  };
  return { url: 'https://api.tavily.com/search', body };
}
function normalizeTavily(root, category) {
  const out = { knowledge: null, results: [], related: [] };
  if (!root || typeof root !== 'object') return out;
  if (category === 'images') {
    const imgs = Array.isArray(root.images) ? root.images : [];
    out.results = imgs.map((im) => {
      const image = cleanUrl(typeof im === 'string' ? im : im && im.url);
      if (!image) return null;
      return {
        title: stripHtml(im && im.description) || hostOf(image),
        url: image, image, site: hostOf(image), host: hostOf(image),
        source: hostOf(image), favicon: faviconOf(image),
        snippet: '', thumbnail: image, age: ''
      };
    }).filter(Boolean);
    return out;
  }
  const list = Array.isArray(root.results) ? root.results : [];
  out.results = list.map((r) => {
    if (!r || typeof r !== 'object') return null;
    const url = cleanUrl(r.url);
    if (!url) return null;
    return {
      title: stripHtml(r.title) || hostOf(url), url,
      site: hostOf(url), host: hostOf(url), favicon: faviconOf(url),
      snippet: stripHtml(r.content), thumbnail: '',
      age: stripHtml(r.published_date || '')
    };
  }).filter(Boolean);
  if (category === 'all' && root.answer) {
    out.knowledge = {
      title: 'Answer', text: stripHtml(root.answer), url: '',
      image: '', source: 'Tavily'
    };
  }
  return out;
}

/* Serper: POST https://google.serper.dev/{search,images,videos,news},
 * X-API-KEY header. Free credits, no card to start. */
function serperRequest(query, category) {
  const path = category === 'images' ? 'images'
    : category === 'videos' ? 'videos'
    : category === 'news' ? 'news' : 'search';
  return {
    url: 'https://google.serper.dev/' + path,
    body: { q: query, num: 20 }
  };
}
function serperResult(r, category) {
  if (!r || typeof r !== 'object') return null;
  if (category === 'images') {
    const image = cleanUrl(r.imageUrl);
    const url = cleanUrl(r.link) || image;
    if (!url || !image) return null;
    return {
      title: stripHtml(r.title) || hostOf(url), url, image,
      site: stripHtml(r.source) || hostOf(url), host: hostOf(url),
      source: stripHtml(r.source) || hostOf(url),
      favicon: faviconOf(url), snippet: '', thumbnail: image, age: ''
    };
  }
  const url = cleanUrl(r.link);
  if (!url) return null;
  const out = {
    title: stripHtml(r.title) || hostOf(url), url,
    site: stripHtml(r.source) || hostOf(url), host: hostOf(url),
    favicon: faviconOf(url), snippet: stripHtml(r.snippet),
    thumbnail: cleanUrl(r.imageUrl), age: stripHtml(r.date || '')
  };
  if (category === 'videos') {
    out.duration = stripHtml(r.duration || '');
    out.views = '';
  }
  return out;
}
function normalizeSerper(root, category) {
  const out = { knowledge: null, results: [], related: [] };
  if (!root || typeof root !== 'object') return out;
  const list = category === 'images' ? root.images
    : category === 'videos' ? root.videos
    : category === 'news' ? root.news : root.organic;
  out.results = (Array.isArray(list) ? list : [])
    .map((r) => serperResult(r, category)).filter(Boolean);
  if (category === 'all') {
    const kg = root.knowledgeGraph;
    if (kg && (kg.title || kg.description)) {
      out.knowledge = {
        title: stripHtml(kg.title), text: stripHtml(kg.description),
        url: cleanUrl(kg.website), image: cleanUrl(kg.imageUrl),
        source: hostOf(kg.website || '') || 'Google'
      };
    }
    if (Array.isArray(root.relatedSearches)) {
      out.related = root.relatedSearches
        .map((r) => stripHtml(r && r.query)).filter(Boolean).slice(0, 6);
    }
    if (!out.related.length && Array.isArray(root.peopleAlsoAsk)) {
      out.related = root.peopleAlsoAsk
        .map((r) => stripHtml(r && r.question)).filter(Boolean).slice(0, 6);
    }
  }
  return out;
}

/* ---- No-key fallback: DuckDuckGo Instant Answer + Wikipedia ---- */
function ddgEndpoint(query) {
  return 'https://api.duckduckgo.com/?q=' + encodeURIComponent(query) +
    '&format=json&no_html=1&skip_disambig=1&t=vantor';
}
function wikiLang(query) {
  return /[\u0980-\u09FF]/.test(query) ? 'bn' : 'en';
}
function wikiSearchEndpoint(query) {
  return 'https://' + wikiLang(query) +
    '.wikipedia.org/w/api.php?action=opensearch&search=' +
    encodeURIComponent(query) + '&limit=8&namespace=0&format=json';
}
function wikiSummaryEndpoint(query, title) {
  return 'https://' + wikiLang(query) +
    '.wikipedia.org/api/rest_v1/page/summary/' +
    encodeURIComponent(String(title || '').replace(/ /g, '_'));
}

function ddgTopic(t) {
  if (!t || typeof t !== 'object') return null;
  const url = cleanUrl(t.FirstURL);
  const text = stripHtml(t.Text);
  if (!url || !text) return null;
  const dash = text.indexOf(' - ');
  let title = dash > 0 ? text.slice(0, dash) : text.slice(0, 90);
  if (/^(official site|official website|website|home ?page)$/i.test(title)) {
    title = hostOf(url);
  }
  return {
    title,
    url,
    site: hostOf(url),
    host: hostOf(url),
    favicon: faviconOf(url, t.Icon && t.Icon.URL),
    snippet: dash > 0 ? text.slice(dash + 3) : '',
    thumbnail: '', age: ''
  };
}

function normalizeFallback(ddg, wikiOpen, wikiSummary) {
  const out = { knowledge: null, results: [], related: [] };
  const seen = new Set();
  const push = (r) => {
    if (!r || !r.url) return;
    let key = r.url;
    try {
      const u = new URL(r.url);
      key = u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '');
    } catch (e) { /* keep raw */ }
    if (seen.has(key)) return;
    seen.add(key);
    out.results.push(r);
  };

  if (ddg && typeof ddg === 'object') {
    if (ddg.AbstractText) {
      out.knowledge = {
        title: stripHtml(ddg.Heading),
        text: stripHtml(ddg.AbstractText),
        url: cleanUrl(ddg.AbstractURL),
        image: cleanUrl(ddg.Image),
        source: stripHtml(ddg.AbstractSource) || hostOf(ddg.AbstractURL || '')
      };
    }
    if (Array.isArray(ddg.Results)) ddg.Results.forEach((r) => push(ddgTopic(r)));
    const walk = (topics) => {
      for (const t of topics || []) {
        if (t && Array.isArray(t.Topics)) walk(t.Topics);
        else push(ddgTopic(t));
        if (out.results.length >= 14) return;
      }
    };
    walk(ddg.RelatedTopics);
  }

  // Wikipedia opensearch: [query, [titles], [descriptions], [urls]]
  if (Array.isArray(wikiOpen) && Array.isArray(wikiOpen[1])) {
    const titles = wikiOpen[1], descs = wikiOpen[2] || [], urls = wikiOpen[3] || [];
    titles.forEach((title, i) => {
      const url = cleanUrl(urls[i]);
      if (!url) return;
      push({
        title: stripHtml(title), url, site: 'Wikipedia', host: hostOf(url),
        favicon: faviconOf(url), snippet: stripHtml(descs[i]),
        thumbnail: '', age: ''
      });
    });
  }

  if (!out.knowledge && wikiSummary && wikiSummary.extract) {
    out.knowledge = {
      title: stripHtml(wikiSummary.title),
      text: stripHtml(wikiSummary.extract),
      url: cleanUrl(wikiSummary.content_urls && wikiSummary.content_urls.desktop &&
        wikiSummary.content_urls.desktop.page),
      image: cleanUrl(wikiSummary.thumbnail && wikiSummary.thumbnail.source),
      source: 'Wikipedia'
    };
  } else if (out.knowledge && !out.knowledge.image &&
             wikiSummary && wikiSummary.thumbnail) {
    out.knowledge.image = cleanUrl(wikiSummary.thumbnail.source);
  }
  out.results = out.results.slice(0, 14);
  return out;
}

module.exports = {
  CATEGORIES, PROVIDERS, providerSupports, stripHtml, hostOf,
  braveEndpoint, normalizeBrave, tavilyRequest, normalizeTavily,
  serperRequest, normalizeSerper,
  ddgEndpoint, wikiLang, wikiSearchEndpoint, wikiSummaryEndpoint,
  normalizeFallback
};
