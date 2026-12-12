'use strict';
/*
 * Netscape bookmark-file parsing (the HTML format Chrome, Brave,
 * Firefox and Edge all export) plus merge/dedupe. Pure functions so
 * they can be unit-tested without Electron; main.js owns the file
 * dialog and the store.
 *
 * Format sketch:
 *   <DT><H3>Folder name</H3>
 *   <DL><p>
 *       <DT><A HREF="https://example.com" ADD_DATE="...">Title</A>
 *       <DT><H3>Subfolder</H3>
 *       <DL><p> ... </DL><p>
 *   </DL><p>
 * Folders are flat names in Vero's store, so nested folders become
 * "Parent / Child". The well-known top-level containers ("Bookmarks
 * bar", "Other bookmarks", ...) are not kept as folder names — their
 * contents land at the top level, like a Brave import.
 */
const CONTAINER_FOLDERS = new Set([
  'bookmarks bar', 'bookmarks toolbar', 'favorites bar', 'favourites bar',
  'other bookmarks', 'other favorites', 'other favourites',
  'mobile bookmarks', 'bookmarks', 'favorites', 'favourites'
]);

function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) => {
      const n = parseInt(hex, 16);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&#(\d+);/g, (m, dec) => {
      const n = Number(dec);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

function cleanText(html) {
  return decodeEntities(String(html || '').replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ').trim();
}

function parseBookmarkHtml(html) {
  const bookmarks = [];
  const folders = [];
  const seenFolders = new Set();
  const stack = []; // folder names, innermost last; '' = container level
  let pendingFolder = null; // <H3> seen, waiting for its <DL>
  const tokenRe =
    /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>|<(\/?)dl\b[^>]*>/gi;
  let m;
  while ((m = tokenRe.exec(String(html || ''))) !== null) {
    if (m[1] !== undefined) {
      pendingFolder = cleanText(m[1]);
    } else if (m[2] !== undefined || m[3] !== undefined || m[4] !== undefined) {
      const url = decodeEntities(m[2] || m[3] || m[4] || '').trim();
      if (!/^https?:\/\//i.test(url)) continue; // no javascript:/place:/data:
      const parts = stack.filter(Boolean);
      const folder = parts.join(' / ');
      if (folder && !seenFolders.has(folder)) {
        seenFolders.add(folder); folders.push(folder);
      }
      bookmarks.push({
        title: cleanText(m[5]) || url,
        url,
        folder,
        time: Date.now()
      });
      if (bookmarks.length >= 10000) break;
    } else if (m[6] !== undefined) {
      if (m[6] === '/') {
        stack.pop();
        pendingFolder = null;
      } else {
        let name = pendingFolder || '';
        if (name && CONTAINER_FOLDERS.has(name.toLowerCase())) name = '';
        stack.push(name);
        pendingFolder = null;
      }
    }
  }
  return { bookmarks, folders };
}

/* Merge imported bookmarks into the existing lists. Duplicates are
 * the same URL in the same folder; existing entries win. Returns the
 * new lists plus how many were actually added. */
function mergeBookmarks(existingBookmarks, existingFolders, imported) {
  const bookmarks = Array.isArray(existingBookmarks) ? [...existingBookmarks] : [];
  const folders = Array.isArray(existingFolders) ? [...existingFolders] : [];
  const key = (b) => String(b.url || '') + '\n' + String(b.folder || '');
  const seen = new Set(bookmarks.map(key));
  let added = 0;
  for (const b of (imported && imported.bookmarks) || []) {
    if (!b || !/^https?:\/\//i.test(b.url || '')) continue;
    if (seen.has(key(b))) continue;
    seen.add(key(b));
    bookmarks.push({ title: b.title || b.url, url: b.url,
      folder: b.folder || '', time: b.time || Date.now() });
    added++;
  }
  for (const f of (imported && imported.folders) || []) {
    if (f && !folders.includes(f)) folders.push(f);
  }
  for (const b of bookmarks) {
    if (b.folder && !folders.includes(b.folder)) folders.push(b.folder);
  }
  return { bookmarks: bookmarks.slice(0, 10000), folders, added };
}

module.exports = { parseBookmarkHtml, mergeBookmarks, decodeEntities };
