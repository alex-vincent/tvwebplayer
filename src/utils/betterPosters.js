/**
 * BetterPosters (https://btttr.cc): posters with tags on them (trending, genre, rating, age
 * rating), drawn by that service for any title it knows by IMDb id. Used for movies and series
 * in place of the library's own artwork when it's on in Settings; the library's poster stays as
 * the fallback for titles BetterPosters can't draw.
 *
 * Libraries mostly know titles by TMDB id, so the IMDb id comes from TMDB's external ids (through
 * the site's /api/tmdb, or straight to TMDB with the user's own key), looked up only for posters
 * on screen and kept on the device: IMDb ids don't change.
 */
import { useEffect, useState } from 'react';
import { useVodStore } from '../store/useVodStore';
import { idbGet, idbSet } from './idbStorage';
import { tmdbFetch } from './discovery';
import { TMDB_KIND } from './discoveryRows';

const ORIGIN = 'https://btttr.cc';

/** Settings defaults: off until turned on in Settings; the tags are the service's own defaults. */
export const BETTER_POSTERS_DEFAULTS = { on: false, trend: true, genre: true, rating: true, ratingSource: 'avg', age: false };

/** Rating sources the service offers (its codes). */
export const RATING_SOURCES = [
    ['avg', 'Average'], ['IM', 'IMDb'], ['TM', 'TMDB'], ['RT', 'Rotten Tomatoes'], ['MC', 'Metacritic'],
    ['TR', 'Trakt'], ['LB', 'Letterboxd'], ['RE', 'Roger Ebert'],
];

const IMDB = /^tt\d{5,10}$/;

/**
 * The poster address for an IMDb id, with the labels chosen in Settings. The service's routes:
 * poster (genre and rating), poster-g, poster-r or poster-n (neither), with "a" added for the
 * age rating (poster-a, poster-ga...).
 */
export const betterPosterUrl = (imdb, options = {}) => {
    const o = { ...BETTER_POSTERS_DEFAULTS, ...options };
    let route = o.genre && o.rating ? 'poster' : o.genre ? 'poster-g' : o.rating ? 'poster-r' : 'poster-n';
    if (o.age) route += route.includes('-') ? 'a' : '-a';
    const params = new URLSearchParams();
    if (!o.trend) params.set('tag', 'none');
    if (o.rating && o.ratingSource && o.ratingSource !== 'avg') params.set('rs', o.ratingSource);
    const query = params.toString();
    return `${ORIGIN}/${route}/imdb/poster-default/${imdb}.jpg${query ? `?${query}` : ''}`;
};

/* ---------- TMDB id -> IMDb id ---------- */

const STORE_KEY = 'betterposters|imdb';
const NONE_TTL = 30 * 24 * 60 * 60 * 1000; // titles TMDB had no IMDb id for: asked again after a month
const LIMIT = 6; // lookups at a time
const PAUSE = 5 * 60 * 1000; // after TMDB couldn't be asked (no key, offline, server trouble)
const paused = { until: 0, tmdbKey: '' }; // per key: adding your own key in Settings starts again
const isPaused = (tmdbKey) => Date.now() < paused.until && paused.tmdbKey === tmdbKey;

// `${type}|${tmdb}` -> 'tt…', or a number (when TMDB had none)
let known = null;
const loading = idbGet(STORE_KEY).then((saved) => { known = new Map(Object.entries(saved || {})); }, () => { known = new Map(); });

let saveTimer = null;
const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => idbSet(STORE_KEY, Object.fromEntries(known)).catch(() => {}), 2000);
};

/** The IMDb id if it's known, null if TMDB has none, undefined if it hasn't been looked up. */
const lookup = (key) => {
    if (!known) return undefined;
    const v = known.get(key);
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return Date.now() - v < NONE_TTL ? null : undefined;
    return undefined;
};

// Lookups wait their turn, newest first (the posters just scrolled to), and are dropped when
// nothing on screen wants them any more.
const queue = [];
const pending = new Map(); // key -> { waiting, listeners, started }
let active = 0;

const pump = () => {
    while (active < LIMIT && queue.length) {
        const job = queue.pop();
        if (!job.waiting) { pending.delete(job.key); continue; }
        if (isPaused(job.tmdbKey)) {
            pending.delete(job.key);
            job.listeners.forEach((fn) => fn(undefined));
            continue;
        }
        job.started = true;
        active += 1;
        tmdbFetch(job.tmdbKey, `/${TMDB_KIND[job.type]}/${job.tmdb}/external_ids`)
            .then((data) => IMDB.test(data?.imdb_id || '') ? data.imdb_id : null, (err) => {
                if (err?.status === 404) return null; // not on TMDB
                Object.assign(paused, { until: Date.now() + PAUSE, tmdbKey: job.tmdbKey }); // couldn't ask: the library's posters for now
                return undefined;
            })
            .then((imdb) => {
                if (imdb !== undefined) {
                    known.set(job.key, imdb || Date.now());
                    save();
                }
                return imdb;
            })
            .then((imdb) => {
                active -= 1;
                pending.delete(job.key);
                job.listeners.forEach((fn) => fn(imdb));
                pump();
            });
    }
};

/**
 * A title's IMDb id from its TMDB id, kept on this device: 'tt…', or null when it can't be found
 * (also used to ask Stremio addons, which know titles by IMDb id).
 */
export const imdbIdFor = async (type, tmdb, tmdbKey = '') => {
    await loading;
    const have = lookup(`${type}|${tmdb}`);
    if (have !== undefined) return have;
    return new Promise((resolve) => { resolveImdb(type, tmdb, tmdbKey.trim(), (imdb) => resolve(imdb ?? null)); });
};

/** Looks up a title's IMDb id; `done(id | null | undefined)` unless cancelled first. Returns cancel. */
const resolveImdb = (type, tmdb, tmdbKey, done) => {
    const key = `${type}|${tmdb}`;
    if (isPaused(tmdbKey)) { done(undefined); return () => {}; }
    let job = pending.get(key);
    if (!job) {
        job = { key, type, tmdb, tmdbKey, waiting: 0, listeners: new Set(), started: false };
        pending.set(key, job);
        queue.push(job);
    } else if (!job.started) {
        // wanted again: move it to the front
        queue.splice(queue.indexOf(job), 1);
        queue.push(job);
    }
    job.waiting += 1;
    job.listeners.add(done);
    pump();
    return () => {
        job.waiting -= 1;
        job.listeners.delete(done);
    };
};

/* ---------- Hook ---------- */

const imdbOf = (item) => (IMDB.test(item?.imdb || '') ? item.imdb : null);

/**
 * The BetterPosters address for a movie or series, when it's on and the title's IMDb id is known.
 * `{ src, waiting, topTag }`: src is null when there's none (use the library's poster); `waiting`
 * while the id is being looked up, so the library's poster doesn't flash first; `topTag` when the
 * poster may carry a tag across its top (so badges drawn over it move out of the way).
 */
export const useBetterPoster = (item) => {
    const settings = useVodStore((s) => s.betterPosters);
    const tmdbKey = useVodStore((s) => s.discover.tmdbKey);
    const options = { ...BETTER_POSTERS_DEFAULTS, ...settings };
    const type = item?.type === 'series' ? 'series' : item?.type === 'movie' ? 'movie' : null;
    const tmdb = item?.tmdb ? String(item.tmdb) : null;
    const direct = imdbOf(item);
    const key = type && tmdb ? `${type}|${tmdb}` : null;
    const enabled = options.on && !!type && (!!direct || !!tmdb);

    const [found, setFound] = useState(() => ({ key, imdb: key ? lookup(key) : undefined }));
    const [ready, setReady] = useState(known !== null);

    useEffect(() => {
        if (ready) return undefined;
        let cancelled = false;
        loading.then(() => !cancelled && setReady(true));
        return () => { cancelled = true; };
    }, [ready]);

    useEffect(() => {
        if (!enabled || direct || !key || !ready) return undefined;
        const have = lookup(key);
        if (have !== undefined) { setFound({ key, imdb: have }); return undefined; }
        setFound({ key, imdb: undefined });
        return resolveImdb(type, tmdb, (tmdbKey || '').trim(), (imdb) => setFound({ key, imdb: imdb === undefined ? null : imdb }));
    }, [enabled, direct, key, type, tmdb, tmdbKey, ready]);

    const result = (imdb) => ({ src: imdb ? betterPosterUrl(imdb, options) : null, waiting: imdb === undefined, topTag: !!imdb && options.trend });
    if (!enabled) return result(null);
    if (direct) return result(direct);
    return result(found.key === key ? found.imdb : lookup(key));
};
