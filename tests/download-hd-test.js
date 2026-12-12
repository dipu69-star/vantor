'use strict';
/* Download HD picker tests: node tests/download-hd-test.js */
const assert = require('assert');
const q = require('../src/quality');

const c = (name, extra) => ({ url: 'https://cdn.example.com/v/' + name, filename: name, ...(extra || {}) });

// 1080 wins over 720/480; no menu, one pick.
assert.strictEqual(q.pickBest([c('movie_480.mp4'), c('movie_1080.mp4'), c('movie_720.mp4')]).quality, 1080);
// Falls back down the ladder.
assert.strictEqual(q.pickBest([c('movie_480.mp4'), c('movie_720.mp4')]).quality, 720);
assert.strictEqual(q.pickBest([c('movie_360.mp4'), c('movie_480.mp4')]).quality, 480);
// 4K not preferred over 1080; only-4K still downloads smallest above.
assert.strictEqual(q.pickBest([c('movie_2160.mp4'), c('movie_1080.mp4')]).quality, 1080);
assert.strictEqual(q.pickBest([c('movie_2160.mp4'), c('movie_1440.mp4')]).quality, 1440);
// Unknown quality beats known-low, loses to known HD; size breaks ties.
assert.strictEqual(q.pickBest([c('movie_480.mp4'), c('movie.mp4')]).filename, 'movie.mp4');
assert.strictEqual(q.pickBest([c('movie.mp4'), c('movie_720.mp4')]).quality, 720);
assert.strictEqual(q.pickBest([c('a.mp4', { size: 10 }), c('b.mp4', { size: 99 })]).filename, 'b.mp4');
// Real videoHeight + label parsing.
assert.strictEqual(q.pickBest([c('x.mp4', { height: 1072 }), c('y_720.mp4')]).filename, 'x.mp4');
assert.strictEqual(q.parseHeight('clip-1280x720.mp4'), 720);
assert.strictEqual(q.parseHeight('clip_fhd.mp4'), 1080);
assert.strictEqual(q.parseHeight('clip_hd.mp4'), 720);
// Clicked video: only its own quality variants compete.
const picked = q.pickBest(
  [c('cats_480.mp4'), c('dogs_1080.mp4'), c('cats_720.mp4')],
  'https://cdn.example.com/v/cats_480.mp4');
assert.strictEqual(picked.filename, 'cats_720.mp4');
// Audio never beats video; audio-only still works.
assert.strictEqual(q.pickBest([c('song.mp3'), c('clip_480.mp4')]).filename, 'clip_480.mp4');
assert.strictEqual(q.pickBest([c('song.mp3')]).filename, 'song.mp3');
assert.strictEqual(q.pickBest([]), null);
console.log('download-hd-test OK');
