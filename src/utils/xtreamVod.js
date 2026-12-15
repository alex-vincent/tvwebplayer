/**
 * Xtream Codes movies (VOD) and series.
 *
 * Catalogs can be huge (100k+ movies, 40+ MB of JSON) and some providers take a minute to
 * answer get_vod_streams / get_series, so the whole catalog (normalized, a fraction of the raw
 * JSON) is also kept in IndexedDB: a reload shows the saved copy at once and, when that copy is
 * older than CATALOG_TTL, reads the provider again in the background (see useLibraryIndex).
 * Details (get_vod_info, get_series_info) are kept in memory for the session only.
 */
import { requireHttps } from './urlPolicy';
import { idbGet, idbSet, idbDel } from './idbStorage';

const enc = encodeURIComponent;

const apiUrl = (creds, params) => {
    requireHttps(creds.url, 'The Xtream server URL');
    const query = Object.entries(params).map(([k, v]) => `${k}=${enc(v)}`).join('&');
    return `${creds.url}/player_api.php?username=${enc(creds.user)}&password=${enc(creds.pass)}&${query}`;
};

const getJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    return response.json();
};

/* ---------- Normalizing ---------- */

const yearFrom = (...values) => {
    for (const v of values) {
        const text = String(v || '');
        // Prefer a bracketed year, as in "2001: A Space Odyssey (1968)"
        const m = text.match(/\((19\d{2}|20\d{2})\)/) || text.match(/\b(19\d{2}|20\d{2})\b/);
        if (m) return Number(m[1]);
    }
    return null;
};

const ratingFrom = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null;
};

const firstImage = (v) => (Array.isArray(v) ? v[0] : v) || '';

/** TMDB id as text, or null (providers send 0 or "" when they don't know it). */
const tmdbFrom = (v) => (v && String(v) !== '0' ? String(v) : null);

const normalizeMovie = (m) => ({
    type: 'movie',
    source: 'xtream',
    id: m.stream_id,
    name: m.name || 'Untitled',
    poster: m.stream_icon || '',
    rating: ratingFrom(m.rating),
    year: yearFrom(m.year, m.releaseDate, m.name),
    categoryId: String(m.category_id ?? ''),
    ext: m.container_extension || 'mp4',
    tmdb: tmdbFrom(m.tmdb_id ?? m.tmdb),
    added: Number(m.added) || 0,
    num: Number(m.num) || 0,
});

const normalizeSeries = (s) => ({
    type: 'series',
    source: 'xtream',
    id: s.series_id,
    name: s.name || 'Untitled',
    poster: s.cover || '',
    rating: ratingFrom(s.rating),
    year: yearFrom(s.year, s.releaseDate, s.name),
    categoryId: String(s.category_id ?? ''),
    tmdb: tmdbFrom(s.tmdb_id ?? s.tmdb),
    added: Number(s.last_modified) || 0,
    num: Number(s.num) || 0,
});

const normalize = (type, list) => (Array.isArray(list) ? list : []).map(type === 'movie' ? normalizeMovie : normalizeSeries);

/* ---------- Session cache ---------- */

const cache = new Map(); // key -> Promise
let cacheOwner = '';

const cached = (creds, key, load) => {
    const owner = `${creds.url}|${creds.user}`;
    if (owner !== cacheOwner) {
        cache.clear();
        episodeMedia.clear();
        // Other accounts' catalogs leave memory (they're large); they stay saved
        for (const k of savedCatalogs.keys()) if (!TYPES.some((type) => k === catalogKey(creds, type))) savedCatalogs.delete(k);
        cacheOwner = owner;
    }
    if (!cache.has(key)) {
        const promise = load().catch((err) => {
            cache.delete(key); // allow a retry
            throw err;
        });
        cache.set(key, promise);
    }
    return cache.get(key);
};

/* ---------- Saved catalogs ---------- */

// One saved catalog per account and type, so switching between playlists doesn't read the whole
// list again. Dropped when the playlist is removed (see clearVodCache).
const CATALOG_TTL = 6 * 60 * 60 * 1000;
const TYPES = ['movie', 'series'];
const ownerOf = (creds) => `${creds.url}|${creds.user}`;
const oldCatalogKey = (type) => `xtream-catalog|${type}`; // when there was one for whichever account was in use
const catalogKey = (creds, type) => `${oldCatalogKey(type)}|${ownerOf(creds)}`;
const savedCatalogs = new Map(); // key -> Promise<{ at, owner, items } | null>, read once per session

/** The catalog saved under the old key, moved to its account's; null when it's another account's. */
const moveOldCatalog = async (creds, type) => {
    const old = await idbGet(oldCatalogKey(type));
    if (!old || old.owner !== ownerOf(creds)) return null;
    await idbSet(catalogKey(creds, type), old);
    await idbDel(oldCatalogKey(type));
    return old;
};

const readSavedCatalog = (creds, type) => {
    const key = catalogKey(creds, type);
    if (!savedCatalogs.has(key)) {
        savedCatalogs.set(key, idbGet(key)
            .then((v) => v || moveOldCatalog(creds, type))
            .then((v) => (Array.isArray(v?.items) ? v : null))
            .catch(() => null));
    }
    return savedCatalogs.get(key);
};

const saveCatalog = (creds, type, items) => {
    const value = { at: Date.now(), owner: ownerOf(creds), items };
    savedCatalogs.set(catalogKey(creds, type), Promise.resolve(value));
    idbSet(catalogKey(creds, type), value).catch((err) => console.warn('IPTV provider: could not save the catalog for next time:', err));
};

/** The catalog saved on an earlier visit for this account (any age), or null. */
export const savedAllItems = (creds, type) => readSavedCatalog(creds, type).then((v) => v?.items || null);

/** Drops everything loaded from an account, saved catalogs included (e.g. after signing in again). */
export const clearVodCache = (creds) => {
    if (ownerOf(creds) === cacheOwner) cache.clear();
    TYPES.forEach((type) => {
        savedCatalogs.set(catalogKey(creds, type), Promise.resolve(null));
        idbDel(catalogKey(creds, type)).catch(() => {});
        idbGet(oldCatalogKey(type)).then((old) => old?.owner === ownerOf(creds) && idbDel(oldCatalogKey(type))).catch(() => {});
    });
};

/* ---------- API ---------- */

const ACTIONS = {
    movie: { categories: 'get_vod_categories', list: 'get_vod_streams' },
    series: { categories: 'get_series_categories', list: 'get_series' },
};

/** [{ id, name }] in the provider's order. */
export const fetchCategories = (creds, type) => cached(creds, `${type}:categories`, async () => {
    const data = await getJson(apiUrl(creds, { action: ACTIONS[type].categories }));
    return (Array.isArray(data) ? data : []).map((c) => ({ id: String(c.category_id), name: c.category_name || 'Uncategorized' }));
});

/** Titles in one category. */
export const fetchCategoryItems = (creds, type, categoryId) => cached(creds, `${type}:cat:${categoryId}`, async () =>
    normalize(type, await getJson(apiUrl(creds, { action: ACTIONS[type].list, category_id: categoryId }))));

/** Every title (large). A saved copy younger than CATALOG_TTL counts as fresh. */
export const fetchAllItems = (creds, type) => cached(creds, `${type}:all`, async () => {
    const saved = await readSavedCatalog(creds, type);
    if (saved && Date.now() - saved.at < CATALOG_TTL) return saved.items;
    const items = normalize(type, await getJson(apiUrl(creds, { action: ACTIONS[type].list })));
    saveCatalog(creds, type, items);
    return items;
});

// What the provider says about each episode's file (its `info`: codecs…), by episode id, from fetchSeriesInfo
const episodeMedia = new Map();
/** The provider's description of an episode's file (see mediaInfo.fromXtream), once its series was loaded. */
export const episodeMediaOf = (id) => episodeMedia.get(String(id)) || null;

/** Movie details: plot, cast, backdrop, duration… (`media`: the provider's description of the file, for fromXtream) */
export const fetchMovieInfo = (creds, id) => cached(creds, `movie:info:${id}`, async () => {
    const data = await getJson(apiUrl(creds, { action: 'get_vod_info', vod_id: id }));
    const info = data.info || {};
    const movie = data.movie_data || {};
    return {
        name: info.name || movie.name,
        poster: info.movie_image || info.cover_big || '',
        backdrop: firstImage(info.backdrop_path) || info.backdrop || '',
        plot: info.plot || info.description || '',
        genre: info.genre || '',
        cast: info.cast || info.actors || '',
        director: info.director || '',
        rating: ratingFrom(info.rating),
        year: yearFrom(info.releasedate, info.releaseDate, info.name, movie.name),
        durationSecs: Number(info.duration_secs) || null,
        trailer: info.youtube_trailer || '',
        ext: movie.container_extension || null,
        media: info,
    };
});

/** Series details with seasons and episodes. */
export const fetchSeriesInfo = (creds, id) => cached(creds, `series:info:${id}`, async () => {
    const data = await getJson(apiUrl(creds, { action: 'get_series_info', series_id: id }));
    const info = data.info || {};
    const seasonMeta = new Map((data.seasons || []).map((s) => [String(s.season_number), s]));
    const episodesBySeason = data.episodes && typeof data.episodes === 'object' ? data.episodes : {};

    const seasons = Object.keys(episodesBySeason)
        .sort((a, b) => Number(a) - Number(b))
        .map((number) => {
            const meta = seasonMeta.get(String(number)) || {};
            const episodes = (episodesBySeason[number] || [])
                .map((e) => (episodeMedia.set(String(e.id), e.info || null), {
                    id: e.id,
                    season: Number(e.season ?? number),
                    episode: Number(e.episode_num) || 0,
                    title: e.title || `Episode ${e.episode_num}`,
                    plot: e.info?.plot || '',
                    image: e.info?.movie_image || '',
                    durationSecs: Number(e.info?.duration_secs) || null,
                    ext: e.container_extension || 'mp4',
                }))
                .sort((a, b) => a.episode - b.episode);
            return {
                number: Number(number),
                name: meta.name || `Season ${number}`,
                poster: meta.cover || '',
                episodes,
            };
        });

    return {
        name: info.name || '',
        poster: info.cover || '',
        backdrop: firstImage(info.backdrop_path),
        plot: info.plot || '',
        genre: info.genre || '',
        cast: info.cast || '',
        director: info.director || '',
        rating: ratingFrom(info.rating),
        year: yearFrom(info.releaseDate, info.name),
        trailer: info.youtube_trailer || '',
        seasons,
    };
});

/* ---------- Stream URLs ---------- */

export const movieUrl = (creds, id, ext) => `${creds.url}/movie/${enc(creds.user)}/${enc(creds.pass)}/${id}.${ext || 'mp4'}`;
export const episodeUrl = (creds, id, ext) => `${creds.url}/series/${enc(creds.user)}/${enc(creds.pass)}/${id}.${ext || 'mp4'}`;

/* ---------- Helpers for the UI ---------- */

export const SORTS = [
    { id: 'default', label: 'Provider order' },
    { id: 'added', label: 'Recently added' },
    { id: 'name', label: 'A–Z' },
    { id: 'rating', label: 'Top rated' },
    { id: 'year', label: 'Newest' },
];

export const sortItems = (items, sort) => {
    if (sort === 'default') return items;
    const list = [...items];
    if (sort === 'added') list.sort((a, b) => b.added - a.added);
    else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'rating') list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    else if (sort === 'year') list.sort((a, b) => (b.year || 0) - (a.year || 0));
    return list;
};

/** "1h 34m" */
export const formatDuration = (secs) => {
    if (!secs) return '';
    const h = Math.floor(secs / 3600);
    const m = Math.round((secs % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
};

/** "1:02:05" / "4:05" */
export const formatClock = (secs) => {
    if (!Number.isFinite(secs) || secs < 0) return '0:00';
    const s = Math.floor(secs % 60);
    const m = Math.floor((secs / 60) % 60);
    const h = Math.floor(secs / 3600);
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

/** Key for watch progress and My list entries. */
export const vodKey = (type, id) => `${type}:${id}`;
