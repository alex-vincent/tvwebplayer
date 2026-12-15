/**
 * How every search box matches and orders names. Punctuation, accents and spacing don't count,
 * so "spiderman" finds "Spider-Man", "xmen" finds "X-Men" and "oceans eleven" finds
 * "Ocean's Eleven"; the words can come in any order.
 */
import { cleanTitle } from './vodTitles.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Plain words: "Fast & Furious" → fast, and, furious; "Ocean's" → oceans; "Spider-Man" → spider, man. */
const wordsOf = (s) => fold(s)
    .replace(/['’‘`´]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);

// Names prepared for matching, kept so a big library is only prepared once
const MEMO_MAX = 250000;
const memo = new Map(); // name -> { text: 'spider man', joined: 'spiderman' }
const prepare = (name) => {
    const key = String(name || '');
    let hit = memo.get(key);
    if (!hit) {
        const words = wordsOf(key);
        hit = { text: words.join(' '), joined: words.join('') };
        if (memo.size >= MEMO_MAX) memo.clear();
        memo.set(key, hit);
    }
    return hit;
};

const isDigit = (c) => c >= '0' && c <= '9';

/**
 * Where `run` (letters without spaces) reads across a name's words, starting at the start of
 * one: { word, whole, inNumber }, `whole` when it also stops at the end of one, `inNumber` when it
 * stops partway through a number ("tsn 5" in "TSN 50"). Null when it doesn't.
 * Starting mid-word doesn't count, or "erman" would find "Spider-Man".
 */
const runIn = ({ text, joined }, run) => {
    if (!run || !joined.includes(run)) return null;
    const words = text.split(' ');
    const ends = new Set();
    let length = 0;
    for (const w of words) { length += w.length; ends.add(length); }
    let partial = null;
    let at = 0;
    for (let i = 0; i < words.length; i++) {
        if (joined.startsWith(run, at)) {
            const end = at + run.length;
            if (ends.has(end)) return { word: i, whole: true };
            partial = partial || { word: i, whole: false, inNumber: isDigit(joined[end - 1]) && isDigit(joined[end]) };
        }
        at += words[i].length;
    }
    return partial;
};

/** A single letter or digit has to start a word, or a number ("sport 1" finds "SkySport1"): anywhere, it matches nearly every name. */
const startsSomething = (text, char) => {
    for (let i = text.indexOf(char); i >= 0; i = text.indexOf(char, i + 1)) {
        if (i === 0 || text[i - 1] === ' ' || (isDigit(char) && !isDigit(text[i - 1]))) return true;
    }
    return false;
};

const hasToken = (name, token) => {
    if (token.length === 1) return startsSomething(name.text, token);
    if (name.text.includes(token)) return true;
    // Read across words, a few letters that stop mid-word are a coincidence ("her" in "He Ran")
    const run = runIn(name, token);
    return !!run && (run.whole || token.length >= 4);
};

const parse = (query) => ({
    // What's typed as one word stays one: "spider-man" is "spiderman", not "spider" and "man"
    tokens: String(query || '').trim().split(/\s+/).map((w) => wordsOf(w).join('')).filter(Boolean),
    joined: wordsOf(query).join(''),
    raw: fold(query).trim(),
});

/**
 * A test for a search: (...names) => whether each word is in one of the names (a channel's name
 * and its category, say), or one of them reads as the whole search without its spaces.
 */
export const matcher = (query) => {
    const { tokens, joined, raw } = parse(query);
    // Only punctuation typed ("???"): look for exactly that
    if (!tokens.length) return (...names) => !raw || names.some((n) => fold(n).includes(raw));
    return (...names) => {
        const prepared = names.filter(Boolean).map(prepare);
        return tokens.every((t) => prepared.some((n) => hasToken(n, t)))
            || (tokens.length > 1 && joined.length > 2 && prepared.some((n) => runIn(n, joined)));
    };
};

const withoutThe = (joined, text) => (text.startsWith('the ') ? joined.slice(3) : joined);

/**
 * How well a name fits a search; lower is better: 0 the title itself ("The" and the year don't
 * matter; 0.5 when the spaces differ, "A Lien" for "alien"), 1 starts with it, 2 starts with it
 * mid-word ("star" in "Stargate"), 3 and 4 the same further in, 5 has all its words, 6 found some
 * other way (its category, a server's own search).
 */
export const ranker = (query) => {
    const { joined } = parse(query);
    const text = wordsOf(query).join(' ');
    const wanted = withoutThe(joined, text);
    const matches = matcher(query);
    return (name, itemYear) => {
        const { title, year: nameYear } = cleanTitle(name);
        const plain = prepare(title);
        const year = itemYear || nameYear;
        const bare = withoutThe(plain.joined, plain.text);
        if (wanted && (bare === wanted || (year && `${bare}${year}` === wanted))) {
            return plain.text.replace(/^the /, '') === text.replace(/^the /, '') ? 0 : 0.5;
        }
        const run = runIn(plain, joined);
        if (run) {
            if (run.inNumber) return 4;
            const first = run.word === 0 || (run.word === 1 && plain.text.startsWith('the '));
            return (first ? 1 : 3) + (run.whole ? 0 : 1);
        }
        return matches(name) ? 5 : 6;
    };
};

const sortByRank = (items, rankOf, ties = () => 0) => items
    .map((item) => ({ item, rank: rankOf(item) }))
    .sort((a, b) => a.rank - b.rank || ties(a.item, b.item))
    .map((x) => x.item);

/** Movies or series, best match first; equal matches newest first, then highest rated. */
export const rankTitles = (items, query) => {
    const rank = ranker(query);
    const years = new Map(items.map((x) => [x, Number(x.year) || cleanTitle(x.name).year || 0]));
    return sortByRank(
        items,
        // Copies of one title can be named differently; the best-fitting name counts
        (x) => Math.min(...(x.versions || [x]).map((v) => rank(v.name, v.year))),
        (a, b) => years.get(b) - years.get(a) || (Number(b.rating) || 0) - (Number(a.rating) || 0),
    );
};

// The country or service providers put in front of a channel: "US: ", "Amazon US: ", "CA | "
const CHANNEL_LABEL = /^\s*[\p{L} ]{2,12}\s*[:|]\s*/u;

/** Channels, best match first, with or without the label in front; equal matches keep the playlist's order. */
export const rankChannels = (channels, query) => {
    const rank = ranker(query);
    return sortByRank(channels, ({ name }) => {
        const bare = String(name || '').replace(CHANNEL_LABEL, '');
        return bare && bare !== name ? Math.min(rank(name), rank(bare)) : rank(name);
    });
};
