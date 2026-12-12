'use strict';
/* Bookmark HTML import tests: node tests/bookmarks-test.js */
const assert = require('assert');
const b = require('../src/bookmarks');

const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/" ADD_DATE="1700000001">Example &amp; Co</A>
        <DT><H3>News</H3>
        <DL><p>
            <DT><A HREF="https://news.example.org/a?x=1&amp;y=2">Daily &#8212; News</A>
            <DT><H3>World</H3>
            <DL><p>
                <DT><A HREF='https://world.example.org/'>World</A>
            </DL><p>
        </DL><p>
        <DT><A HREF="javascript:alert(1)">Bad</A>
        <DT><A HREF="place:folder=123">Place</A>
    </DL><p>
    <DT><H3>Other bookmarks</H3>
    <DL><p>
        <DT><A HREF="https://other.example.net/">Other</A>
    </DL><p>
</DL><p>`;

const parsed = b.parseBookmarkHtml(html);
assert.strictEqual(parsed.bookmarks.length, 4, 'only http(s) bookmarks kept');
assert.deepStrictEqual(parsed.bookmarks.map((x) => [x.title, x.folder]), [
  ['Example & Co', ''],
  ['Daily — News', 'News'],
  ['World', 'News / World'],
  ['Other', '']
], 'containers dropped, nested folders joined');
assert.strictEqual(parsed.bookmarks[1].url, 'https://news.example.org/a?x=1&y=2');
assert.deepStrictEqual(parsed.folders, ['News', 'News / World']);

const merged = b.mergeBookmarks(
  [{ title: 'Old', url: 'https://example.com/', folder: '', time: 1 }],
  ['Existing'], parsed);
assert.strictEqual(merged.added, 3, 'duplicate url+folder skipped');
assert.strictEqual(merged.bookmarks.length, 4);
assert.deepStrictEqual(merged.folders, ['Existing', 'News', 'News / World']);

// Same URL in a different folder is a different bookmark.
const again = b.mergeBookmarks(merged.bookmarks, merged.folders,
  { bookmarks: [{ title: 'X', url: 'https://example.com/', folder: 'News' }],
    folders: [] });
assert.strictEqual(again.added, 1);

assert.deepStrictEqual(b.parseBookmarkHtml(''), { bookmarks: [], folders: [] });
assert.deepStrictEqual(b.parseBookmarkHtml('<p>no bookmarks</p>'),
  { bookmarks: [], folders: [] });

console.log('bookmarks tests passed');
