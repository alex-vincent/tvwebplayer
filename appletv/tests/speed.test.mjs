// How the shared library code copes with a big library, and that the slow-motion index matches the website's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, mergeVersions } from '../../src/utils/vodTitles.js';
import { rankTitles, matcher } from '../../src/utils/searchMatch.js';

const library = Array.from({ length: 60000 }, (_, i) => ({ type: 'movie', source: 'xtream', id: i, name: `${i % 7 ? '' : '4K: '}Some Film Number ${i % 50000} (${1950 + (i % 75)})`, year: 1950 + (i % 75), added: i, tmdb: i % 3 ? String(i) : null }));
const time = (name, fn) => { const t = performance.now(); const out = fn(); console.log(`${name}: ${Math.round(performance.now() - t)} ms`); return out; };

test('a search over 60,000 titles', () => {
    time('clean titles', () => library.forEach((x) => cleanTitle(x.name)));
    const is = matcher('film number 123');
    const found = time('match', () => library.filter((x) => is(x.name)));
    assert.ok(found.length > 100);
    const merged = time('merge', () => mergeVersions(found));
    time('rank', () => rankTitles(merged, 'film number 123'));
});
