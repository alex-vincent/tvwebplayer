/**
 * Title clean-up and duplicate merging for movies & series.
 *
 * Providers pack extra facts into names ("4K: The Odyssey (2026)", "SUB: Isekai Office Worker"),
 * and often carry the same title more than once (an HD and a 4K copy, plus the one on a media
 * server). `cleanTitle` splits the name into a plain title and tags; `mergeVersions` folds copies
 * of the same title into one item with `versions`.
 */

// Tags providers put in front of (or after) a name. Value: how it's shown.
const KNOWN_TAGS = {
    '4K': '4K', UHD: '4K', '2160P': '4K', '8K': '8K', FHD: 'HD', HD: 'HD', '1080P': 'HD', '720P': 'HD', SD: 'SD',
    HDR: 'HDR', DV: 'DV', DOVI: 'DV', HEVC: 'HEVC', '3D': '3D', IMAX: 'IMAX',
    SUB: 'SUB', SUBS: 'SUB', SUBBED: 'SUB', DUB: 'DUB', DUBBED: 'DUB', MULTI: 'MULTI', CAM: 'CAM',
    // Languages. Not "IT" (as in "IT: Chapter Two") or "US"/"IN"/"NO" (words that start titles)
    EN: 'EN', ENG: 'EN', KR: 'KR', KOR: 'KR', FR: 'FR', FRA: 'FR', DE: 'DE', GER: 'DE', ES: 'ES', ESP: 'ES', SPA: 'ES',
    LAT: 'LAT', PT: 'PT', BR: 'BR', NL: 'NL', PL: 'PL', TR: 'TR', AR: 'AR', RU: 'RU', HI: 'HI', JP: 'JP', JA: 'JP',
    CN: 'CN', ZH: 'CN', SE: 'SE', DK: 'DK', FI: 'FI', GR: 'GR', VOSE: 'VOSE',
};
/** Tags that say how good the picture is (shown as a poster badge). */
export const QUALITY_TAGS = new Set(['4K', '8K', 'HD', 'SD', 'HDR', 'DV', '3D', 'IMAX', 'CAM']);
const QUALITY_RANK = { '8K': 0, '4K': 1, HD: 3, SD: 4, CAM: 5 };

/**
 * The tags in a prefix: "4K" → ['4K'], "4KDV" or "4K HDR" → ['4K', 'DV'] / ['4K', 'HDR'];
 * null unless every part is a known tag.
 */
const tagsOf = (word) => {
    const text = String(word || '').toUpperCase().replace(/[\s+]+/g, '');
    if (!text) return null;
    if (KNOWN_TAGS[text]) return [KNOWN_TAGS[text]];
    return splitQuality(text);
};

/** Run-together picture tags ("4KDV", "4KHDR"); only those, so "HIDE" isn't Hindi + German. */
const splitQuality = (text) => {
    const quality = (t) => KNOWN_TAGS[t] && (QUALITY_TAGS.has(KNOWN_TAGS[t]) || KNOWN_TAGS[t] === 'HEVC');
    if (quality(text)) return [KNOWN_TAGS[text]];
    for (let i = text.length - 1; i > 0; i--) {
        const head = text.slice(0, i);
        const tail = quality(head) && splitQuality(text.slice(i));
        if (tail) return [KNOWN_TAGS[head], ...tail];
    }
    return null;
};

// "4K: ", "4K | ", "[4K] ", "4K - ", "SUB: " (a dash needs spaces round it: "Sub-Zero" stays whole)
const PREFIX = /^\s*(?:\[([^\]]{1,12})\]|([A-Za-z0-9]{1,6}(?:[ +][A-Za-z0-9]{1,6})?))(?:\s*[:|]\s*|\s+[–-]\s+|(?<=\])\s*)/;
// " (2026)", " [2026]", " - 2026" at the end
const TRAILING_YEAR = /\s*(?:[([]\s*((?:19|20)\d{2})\s*[)\]]|[-–]\s*((?:19|20)\d{2}))\s*$/;
// " (4K)", " [4K]", " 4K" at the end
const TRAILING_TAG = /\s*(?:[([]\s*([A-Za-z0-9]{1,6})\s*[)\]]|\s([A-Za-z0-9]{2,6}))\s*$/;

const memo = new Map();

/**
 * "4K: The Odyssey (2026)" → { title: 'The Odyssey', tags: ['4K'], year: 2026 }.
 * Only known tags are taken off, so titles like "$POSITIONS" or "9/11: Reunited" stay whole.
 */
export const cleanTitle = (name) => {
    const raw = String(name || '');
    const hit = memo.get(raw);
    if (hit) return hit;
    let title = raw.trim();
    const tags = [];
    let year = null;

    for (let i = 0; i < 3; i++) {
        const m = title.match(PREFIX);
        const found = m && tagsOf(m[1] || m[2]);
        if (!found) break;
        tags.push(...found);
        title = title.slice(m[0].length);
    }
    for (let i = 0; i < 3; i++) {
        const y = title.match(TRAILING_YEAR);
        if (y) {
            year = year || Number(y[1] || y[2]);
            title = title.slice(0, y.index);
            continue;
        }
        const t = title.match(TRAILING_TAG);
        const found = t && tagsOf(t[1] || t[2]);
        if (!found) break;
        tags.push(...found);
        title = title.slice(0, t.index);
    }
    title = title.trim() || raw.trim();
    const result = { title, tags: [...new Set(tags)], year };
    if (memo.size > 50000) memo.clear();
    memo.set(raw, result);
    return result;
};

/** The name to show. */
export const displayName = (name) => cleanTitle(name).title;

/** Picture-quality tags of a name ("4K", "HDR"…). */
export const qualityTags = (name) => cleanTitle(name).tags.filter((t) => QUALITY_TAGS.has(t));

// A tag in the words a file's details use ("DV" on a poster, "Dolby Vision" on its page)
const TAG_NAMES = { DV: 'Dolby Vision' };
export const tagName = (tag) => TAG_NAMES[tag] || tag;

/** "Adventure,Action,Fantasy" → "Adventure, Action, Fantasy" */
export const tidyList = (text) => String(text || '').split(/\s*[,/|]\s*/).filter(Boolean).join(', ');

/** Key two copies of one title share: plain lower-case letters and digits. */
export const titleKey = (title) => title
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, 'and')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '');

/** Lower is preferred as the version a merged poster opens first. */
const versionRank = (item) => {
    const tags = cleanTitle(item.name).tags;
    const quality = Math.min(...tags.map((t) => QUALITY_RANK[t] ?? 2), 2);
    // Media servers first (your own files, with full details), then the provider's plain copy, then 4K
    const server = item.source && item.source !== 'xtream' ? 0 : 1;
    return server * 10 + (quality <= 1 ? 3 : quality);
};

/**
 * Folds copies of the same title into one item: the preferred copy, with `versions` listing
 * every copy (preferred first) when there's more than one. Keeps the order of each title's
 * first appearance. Copies are the same title when they share a TMDB id, or (same type) the
 * same plain title with the same year, a year off by one (providers mix up release and
 * production years), or no year — the same rules the Movies and Series pages match by (see
 * libraryIndex.js), so a title found in several sources is one poster wherever it shows.
 */
export const mergeVersions = (items) => {
    const groups = new Map(); // "type|title|year" -> items
    const order = [];
    for (const item of items) {
        if (!item) continue;
        const year = item.year || cleanTitle(item.name).year;
        const key = `${item.type}|${titleKey(cleanTitle(item.name).title)}|${year || ''}`;
        if (!groups.has(key)) { groups.set(key, []); order.push(key); }
        groups.get(key).push(item);
    }

    // Groups joined into titles (union-find over group keys)
    const parent = new Map(order.map((k) => [k, k]));
    const root = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
    const ids = new Map(order.map((k) => [k, new Set(groups.get(k).map((x) => x.tmdb).filter(Boolean))])); // root -> TMDB ids
    // Two groups whose copies name different TMDB ids are different films of the same name
    const clash = (a, b) => {
        const x = ids.get(root(a));
        const y = ids.get(root(b));
        return x.size > 0 && y.size > 0 && ![...x].some((id) => y.has(id));
    };
    const join = (a, b) => {
        const ra = root(a);
        const rb = root(b);
        if (ra === rb) return;
        // The earlier group stays the root, so the title keeps its first place
        const [keep, drop] = order.indexOf(ra) < order.indexOf(rb) ? [ra, rb] : [rb, ra];
        parent.set(drop, keep);
        for (const id of ids.get(drop)) ids.get(keep).add(id);
    };

    // The same TMDB id is the same title, whatever its name or year
    const byId = new Map(); // "type|tmdb" -> first group key
    for (const key of order) {
        const type = key.slice(0, key.indexOf('|'));
        for (const item of groups.get(key)) {
            if (!item.tmdb) continue;
            const idKey = `${type}|${item.tmdb}`;
            if (byId.has(idKey)) join(byId.get(idKey), key);
            else byId.set(idKey, key);
        }
    }

    const byTitle = new Map(); // "type|title" -> group keys
    for (const key of order) {
        const base = key.slice(0, key.lastIndexOf('|'));
        if (!byTitle.has(base)) byTitle.set(base, []);
        byTitle.get(base).push(key);
    }
    for (const keys of byTitle.values()) {
        const yearOf = (k) => Number(k.slice(k.lastIndexOf('|') + 1));
        const dated = keys.filter((k) => !k.endsWith('|')).sort((a, b) => yearOf(a) - yearOf(b));
        // A year off by one is the same title, unless their TMDB ids say otherwise
        for (let i = 1; i < dated.length; i++) {
            if (yearOf(dated[i]) - yearOf(dated[i - 1]) <= 1 && !clash(dated[i], dated[i - 1])) join(dated[i], dated[i - 1]);
        }
        // A copy with no year joins the only title with one, if there's exactly one
        const undated = keys.find((k) => k.endsWith('|'));
        const titles = new Set(dated.map(root));
        if (undated && titles.size === 1) {
            const only = [...titles][0];
            if (!clash(undated, only)) join(undated, only);
        }
    }

    const titles = new Map(); // root -> items, in order of first appearance
    for (const key of order) {
        const r = root(key);
        if (!titles.has(r)) titles.set(r, []);
        titles.get(r).push(...groups.get(key));
    }
    const out = [];
    for (const group of titles.values()) {
        // The same item twice (it's in two categories) is one copy
        const seen = new Set();
        const copies = group.filter((x) => { const k = `${x.source}|${x.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
        for (const cluster of byTmdb(copies)) out.push(mergeCopies(cluster));
    }
    return out;
};

/**
 * Two films can share a title and year ("The Odyssey (2026)"): copies with different TMDB ids
 * stay apart. A copy with no id joins when there's a single id to join, or when its rating
 * matches only one of them; else it stays alone (better a duplicate than the wrong film).
 */
const byTmdb = (copies) => {
    if (copies.length === 1) return [copies];
    const ids = new Map();
    const unknown = [];
    for (const c of copies) {
        if (!c.tmdb) unknown.push(c);
        else { if (!ids.has(c.tmdb)) ids.set(c.tmdb, []); ids.get(c.tmdb).push(c); }
    }
    if (ids.size <= 1) return [copies];
    // An unknown copy whose rating matches exactly one id's (ratings come from TMDB) joins that one
    const clusters = [...ids.values()];
    const alone = [];
    for (const c of unknown) {
        const fits = c.rating ? clusters.filter((cl) => cl.some((x) => x.rating === c.rating)) : [];
        if (fits.length === 1) fits[0].push(c);
        else alone.push([c]);
    }
    return [...clusters, ...alone];
};

/** Copies of one title as one item: the preferred copy, with `versions` when there are several. */
export const mergeCopies = (copies) => {
    if (copies.length === 1) return copies[0];
    const sorted = [...copies].sort((a, b) => versionRank(a) - versionRank(b));
    const best = sorted[0];
    return {
        ...best,
        year: best.year || sorted.find((x) => x.year)?.year || null,
        rating: best.rating || sorted.find((x) => x.rating)?.rating || null,
        poster: best.poster || sorted.find((x) => x.poster)?.poster || '',
        tmdb: best.tmdb || sorted.find((x) => x.tmdb)?.tmdb || null,
        imdb: best.imdb || sorted.find((x) => x.imdb)?.imdb || null,
        added: Math.max(...copies.map((x) => x.added || 0)),
        versions: sorted.map(versionRef),
    };
};

/** What a title page needs to open one copy. */
export const versionRef = (item) => ({
    type: item.type, id: item.id, source: item.source || 'xtream', name: item.name, poster: item.poster, ext: item.ext,
    year: item.year, rating: item.rating, tmdb: item.tmdb || null, imdb: item.imdb || null,
});

/** "4K · IPTV provider", "KR · IPTV provider", or just "Silo", for a version picker; `fallback` when that's nothing. */
export const versionLabel = (version, sourceLabel, fallback = 'Standard') => {
    const tags = cleanTitle(version.name).tags.map(tagName);
    return [...tags, sourceLabel].filter(Boolean).join(' · ') || fallback;
};
