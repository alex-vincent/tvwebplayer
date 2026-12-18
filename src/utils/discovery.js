/**
 * Discovery lists for the Movies and Series home: rows like "Trending this week", "IMDb Top 250"
 * or "Popular on Netflix", matched against the library (see libraryIndex.js) so each row only
 * shows what can be played. The rows on offer are in discoveryRows.js.
 *
 *  - The home page's default rows come in one request per tab from the site's /api/discover,
 *    the same answer for everyone in a country, so Vercel's cache serves nearly all of them.
 *  - Other rows, See all and title pages ask one by one: TMDB straight from the browser, with a key
 *    the user entered or the one built into the app (the site's TMDB_API_KEY, see vite.config.js),
 *    and through the site's /api/tmdb only when there is neither or TMDB refuses the built-in one;
 *    MDBList lists through /api/mdblist (mdblist.com doesn't allow requests from web pages).
 *  - The desktop app has no /api of its own: it uses the website's when built with VITE_API_BASE
 *    (the site's address); otherwise it asks MDBList directly and needs a TMDB key in Settings.
 *
 * Everything is kept in IndexedDB for hours, so the home page opens without waiting.
 */
import { useEffect, useState } from 'react';
import { idbGet, idbSet } from './idbStorage';
import { isElectron } from './urlPolicy';
import {
    ROWS, HOME_PAGES, TMDB_KIND, defaultRowIds, mdbRow, mdblistTitle, fromTmdb, fromMdblist, unpackEntry, tmdbImage, tmdbRequest,
} from './discoveryRows';

export { ROWS, defaultRowIds, mdblistTitle };

/** Where the site's functions are: this site, or (desktop app) the website named at build time. */
const API_BASE = isElectron ? (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '') || null : '';

const TMDB = 'https://api.themoviedb.org/3';
/** A key built into the app (vite.config.js; appletv/babel.config.js on Apple TV): TMDB counts requests per IP address, so it's asked directly. */
const APP_KEY = (import.meta.env.VITE_APP_TMDB_KEY || '').trim();
let appKeyRefused = false; // TMDB no longer takes it: the site's is used until the next start
const LIST_TTL = 6 * 60 * 60 * 1000;
const POSTER_TTL = 30 * 24 * 60 * 60 * 1000;
const BUNDLE_TTL = 24 * 60 * 60 * 1000; // the home page's rows, kept a day on each device

/* ---------- Cache ---------- */

const memory = new Map(); // key -> { at, promise }

/** `load()` once per `ttl`, kept in memory and IndexedDB; a stale copy is used if loading fails. */
const cached = (key, ttl, load) => {
    const hit = memory.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.promise;
    const promise = (async () => {
        const saved = await idbGet(`discover|${key}`).catch(() => null);
        if (saved && Date.now() - saved.at < ttl) return saved.value;
        try {
            const value = await load();
            idbSet(`discover|${key}`, { at: Date.now(), value }).catch(() => {});
            return value;
        } catch (err) {
            if (saved) return saved.value;
            throw err;
        }
    })();
    promise.catch(() => memory.delete(key));
    memory.set(key, { at: Date.now(), promise });
    return promise;
};

/* ---------- TMDB ---------- */

/**
 * A TMDB request: with the user's own key, or the app's, straight to TMDB (v4 read access tokens, long
 * JWTs, go in a header; v3 keys in the query), else through the site's /api/tmdb and its key.
 */
export const tmdbFetch = async (ownKey, path, params = {}) => {
    const key = ownKey || (appKeyRefused ? '' : APP_KEY);
    if (!key) {
        if (API_BASE == null) throw new Error('Add a TMDB API key in Settings.');
        const response = await fetch(`${API_BASE}/api/tmdb?${new URLSearchParams({ path, ...params })}`, { headers: { Accept: 'application/json' } });
        if (!response.ok) {
            const err = new Error((await response.json().catch(() => null))?.error || `TMDB returned ${response.status}`);
            err.status = response.status;
            throw err;
        }
        return response.json();
    }
    const bearer = key.startsWith('eyJ');
    const query = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: key }) });
    const response = await fetch(`${TMDB}${path}?${query}`, {
        headers: { Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${key}` } : {}) },
    });
    if (response.status === 401 && !ownKey) {
        appKeyRefused = true;
        return tmdbFetch('', path, params);
    }
    if (response.status === 401) throw new Error('TMDB didn’t accept the API key. Check it in Settings.');
    if (!response.ok) throw Object.assign(new Error(`TMDB returned ${response.status}`), { status: response.status });
    return response.json();
};

/** Checks a key with one small request; resolves when it works. */
export const testTmdbKey = (key) => tmdbFetch(key.trim(), '/configuration');

/* ---------- The home page's bundle ---------- */

const unpacked = new WeakMap(); // bundle -> { [row id]: entries }

/**
 * Every default row of a tab in one request (/api/discover), the same for everyone in a
 * country, so Vercel's cache answers nearly all of them; kept a day on the device. null where
 * there is no site to ask (the desktop app built without VITE_API_BASE).
 */
const homeBundle = (type, region) => {
    if (API_BASE == null) return Promise.resolve(null);
    return cached(`bundle|${type}|${region}`, BUNDLE_TTL, async () => {
        const response = await fetch(`${API_BASE}/api/discover?${new URLSearchParams({ type, region })}`, { headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || `The server returned ${response.status}`);
        return response.json();
    });
};

/** A row's entries from the bundle, or null when it isn't in there. */
const bundledEntries = async (row, type, region) => {
    const bundle = await homeBundle(type, region).catch(() => null);
    if (!bundle?.rows?.[row.id]) return null;
    if (!unpacked.has(bundle)) unpacked.set(bundle, {});
    const rows = unpacked.get(bundle);
    rows[row.id] ??= bundle.rows[row.id].map(unpackEntry(type));
    return rows[row.id];
};

/** Whether the site has a TMDB key (the bundle says so). */
const siteHasTmdb = (region) => homeBundle('movie', region).then((b) => !!b?.tmdb, () => false);

/**
 * Whether TMDB rows can load: the user's own key, the app's, or the site's. null while finding out
 * (a quick request the first time), so the page doesn't ask for a key it may not need.
 */
export const useTmdbReady = (settings) => {
    const own = !!settings.tmdbKey || !!APP_KEY;
    const region = regionOf(settings);
    const [site, setSite] = useState(null);
    useEffect(() => {
        if (own) return undefined;
        let cancelled = false;
        siteHasTmdb(region).then((ok) => !cancelled && setSite(ok));
        return () => { cancelled = true; };
    }, [own, region]);
    return own ? true : site;
};

/** Whether the site provides a TMDB key (for Settings): true, false, or null while checking. */
export const useSiteTmdb = (settings) => {
    const region = regionOf(settings);
    const [site, setSite] = useState(null);
    useEffect(() => {
        let cancelled = false;
        siteHasTmdb(region).then((ok) => !cancelled && setSite(ok));
        return () => { cancelled = true; };
    }, [region]);
    return site;
};

/** Poster of one title, for rows that show titles not in the library (MDBList lists have none). */
export const tmdbPoster = (key, type, id) => cached(`poster|${type}|${id}`, POSTER_TTL, async () => {
    const data = await tmdbFetch(key, `/${TMDB_KIND[type]}/${id}`, { language: 'en-US' });
    return tmdbImage(data.poster_path);
});

/**
 * TMDB's recommendations for a title ("More like this"): one page of 20, as list entries.
 * Kept for hours on the device, and for days in Vercel's cache.
 */
export const recommendedEntries = (type, tmdbId, settings) => cached(`recs|${type}|${tmdbId}`, LIST_TTL, async () => {
    const data = await tmdbFetch(settings.tmdbKey.trim(), `/${TMDB_KIND[type]}/${tmdbId}/recommendations`, { language: 'en-US', page: 1 });
    return (data.results || []).map(fromTmdb(type));
});

/* ---------- A title's details ---------- */

const yearOf = (date) => Number(String(date || '').slice(0, 4)) || null;

/**
 * A movie's details from TMDB, in the shape sources give (see xtreamVod.js movieInfo), for
 * titles played from Stremio addons rather than the library. Kept for hours on the device.
 */
export const tmdbMovieInfo = (settings, id) => cached(`title|movie|${id}`, LIST_TTL, async () => {
    const d = await tmdbFetch(settings.tmdbKey.trim(), `/movie/${id}`, { language: 'en-US' });
    return {
        name: d.title || d.original_title || '',
        poster: tmdbImage(d.poster_path, 'w500'),
        backdrop: tmdbImage(d.backdrop_path, 'w1280'),
        plot: d.overview || '',
        genre: (d.genres || []).map((g) => g.name).join(', '),
        cast: '',
        director: '',
        rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
        year: yearOf(d.release_date),
        durationSecs: d.runtime ? d.runtime * 60 : null,
        trailer: '',
        ext: null,
        tmdb: String(id),
        imdb: d.imdb_id || null,
    };
});

/**
 * A series' details and episodes from TMDB (seriesInfo's shape), for series played from Stremio
 * addons. Episodes not out yet are left out: nothing streams them. Episode ids are
 * "tmdb:{series}:{season}:{episode}".
 */
export const tmdbSeriesInfo = (settings, id) => cached(`title|series|${id}`, LIST_TTL, async () => {
    const key = settings.tmdbKey.trim();
    const d = await tmdbFetch(key, `/tv/${id}`, { language: 'en-US' });
    const today = new Date().toISOString().slice(0, 10);
    const seasons = await Promise.all((d.seasons || []).filter((s) => s.episode_count > 0).map(async (s) => {
        const data = await tmdbFetch(key, `/tv/${id}/season/${s.season_number}`, { language: 'en-US' }).catch(() => null);
        return {
            number: s.season_number,
            name: s.season_number === 0 ? 'Specials' : s.name || `Season ${s.season_number}`,
            poster: tmdbImage(s.poster_path),
            episodes: (data?.episodes || [])
                .filter((e) => !e.air_date || e.air_date <= today)
                .map((e) => ({
                    id: `tmdb:${id}:${s.season_number}:${e.episode_number}`,
                    season: s.season_number,
                    episode: e.episode_number,
                    title: e.name || `Episode ${e.episode_number}`,
                    plot: e.overview || '',
                    image: tmdbImage(e.still_path, 'w300'),
                    durationSecs: e.runtime ? e.runtime * 60 : null,
                    ext: null,
                })),
        };
    }));
    return {
        name: d.name || d.original_name || '',
        poster: tmdbImage(d.poster_path, 'w500'),
        backdrop: tmdbImage(d.backdrop_path, 'w1280'),
        plot: d.overview || '',
        genre: (d.genres || []).map((g) => g.name).join(', '),
        cast: '',
        director: '',
        rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
        year: yearOf(d.first_air_date),
        trailer: '',
        tmdb: String(id),
        seasons: seasons.filter((s) => s.episodes.length).sort((a, b) => a.number - b.number),
    };
});

/* ---------- MDBList ---------- */

/** "https://mdblist.com/lists/user/name" or "user/name" -> "user/name"; null if it isn't one. */
export const mdblistSlug = (text) => {
    const m = String(text || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:mdblist\.com\/lists\/)?([a-z0-9_.-]+)\/([a-z0-9_.-]+)\/?(?:json\/?)?(?:[?#].*)?$/i);
    return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
};

const fetchMdblist = async (slug) => {
    const url = isElectron
        ? `https://mdblist.com/lists/${slug}/json`
        : `/api/mdblist?list=${encodeURIComponent(slug)}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (response.status === 404) throw new Error('MDBList has no list at that address.');
    if (!response.ok) throw new Error(`MDBList returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error(data?.error || 'MDBList sent something unexpected.');
    return data;
};

/** Every entry of a public MDBList list, both movies and shows, in the list's order. */
export const mdblistEntries = (slug) => cached(`mdblist|${slug}`, LIST_TTL, async () => (await fetchMdblist(slug)).map(fromMdblist));

/* ---------- Rows ---------- */

/**
 * Rows for a type: the chosen ones (or the defaults) in order, plus the user's own lists.
 * TMDB rows only when `tmdbReady` (a key of the user's or the site's, see useTmdbReady).
 */
export const rowsFor = (type, settings, tmdbReady) => {
    const custom = (settings.customLists || []).map((l) => mdbRow(l.slug, l.title || mdblistTitle(l.slug), 'Your lists', { custom: true }));
    const all = [...ROWS[type], ...custom];
    const byId = new Map(all.map((r) => [r.id, r]));
    const chosen = settings.rows?.[type];
    const ids = chosen || [...defaultRowIds(type), ...custom.map((r) => r.id)];
    const month = new Date().getMonth() + 1;
    return ids
        .map((id) => byId.get(id))
        .filter((r) => r && (!r.months || r.months.includes(month)) && (r.source !== 'tmdb' || tmdbReady));
};

/** Every row on offer for a type (for Settings), the user's own lists included. */
export const allRows = (type, settings) => [
    ...ROWS[type],
    ...(settings.customLists || []).map((l) => mdbRow(l.slug, l.title || mdblistTitle(l.slug), 'Your lists', { custom: true })),
];

/** The row behind a "discover:" category id, for See all. */
export const findRow = (type, settings, id) => allRows(type, settings).find((r) => r.id === id) || null;

/** Country for streaming-service rows: Settings, or the browser's language ("en-GB" -> GB). */
export const regionOf = (settings) => (settings.region
    || (typeof navigator !== 'undefined' && (navigator.language || '').split('-')[1]) || 'US').toUpperCase();

/**
 * A row's entries for one type, in order. On the home page (`pages` = HOME_PAGES) default rows
 * come from the bundle; other rows, and See all (more pages, whole lists), ask one by one.
 * TMDB rows read `pages` pages of 20 (a library holds only some of each page).
 */
export const rowEntries = async (row, type, settings, pages = HOME_PAGES) => {
    if (pages <= HOME_PAGES) {
        const bundled = await bundledEntries(row, type, regionOf(settings));
        if (bundled) return bundled;
    }
    if (row.source === 'mdblist') return (await mdblistEntries(row.slug)).filter((e) => e.type === type);
    const key = settings.tmdbKey.trim();
    const { path, params } = tmdbRequest(row, regionOf(settings));
    const load = (page) => cached(`tmdb|${row.path}|${params.watch_region || ''}|${page}`, LIST_TTL, async () => {
        const data = await tmdbFetch(key, path, { ...params, page });
        return { results: (data.results || []).map(fromTmdb(type)), totalPages: data.total_pages || 1 };
    });
    const first = await load(1);
    const rest = await Promise.allSettled(
        Array.from({ length: Math.min(pages, first.totalPages) - 1 }, (_, i) => load(i + 2)),
    );
    return [first, ...rest.filter((r) => r.status === 'fulfilled').map((r) => r.value)].flatMap((p) => p.results);
};
