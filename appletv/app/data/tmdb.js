/**
 * What TMDB says about titles and episodes, laid over what the provider says: better descriptions and pictures.
 * To ask little of it: one request for a title and one for a season, only for those being looked at, kept a week on
 * this Apple TV. The app asks TMDB directly with the key it's built with; without one, through the website (/api/tmdb).
 */
import { useEffect, useState } from 'react';
import { regionOf, tmdbFetch } from '../../../src/utils/discovery';
import { useVodStore } from '../../../src/store/useVodStore';
import { idbGet, idbSet } from '../shims/idbStorage';

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 7 * DAY_MS;
const AT_ONCE = 4;
const REST_MS = 60 * 1000; // after it says there were too many requests

const image = (path, size) => (path ? `https://image.tmdb.org/t/p/${size}${path}` : '');
const rating = (x) => (x.vote_average && x.vote_count > 4 ? Math.round(x.vote_average * 10) / 10 : null);

let restUntil = 0;
let running = 0;
const waiting = [];
const inTurn = async (work) => {
    if (running >= AT_ONCE) await new Promise((resolve) => { waiting.push(resolve); });
    running += 1;
    try { return await work(); } finally {
        running -= 1;
        waiting.shift()?.();
    }
};

const memory = new Map(); // key -> promise
let plainOnly = false; // the website said no to extras, being older than this: not asked again until the next start
const ask = async (path, extras) => {
    const key = (useVodStore.getState().discover.tmdbKey || '').trim();
    const plain = { language: 'en-US' };
    if (extras && !plainOnly) {
        try {
            return await tmdbFetch(key, path, { ...plain, append_to_response: extras, include_image_language: 'en,null' });
        } catch (err) {
            if (err.status !== 400) throw err;
            plainOnly = true;
        }
    }
    const data = await tmdbFetch(key, path, plain);
    return extras ? { ...data, plain: true } : data;
};

/**
 * What `read` makes of TMDB's answer, or null when it can't say. A failure isn't kept, except for what it doesn't have.
 * `extras`: what should come with it in the same request.
 */
const kept = (path, read, extras) => {
    if (memory.has(path)) return memory.get(path);
    const promise = (async () => {
        const saved = await idbGet(`tmdb3|${path}`).catch(() => null);
        // Without its extras it's asked for again sooner
        if (saved && Date.now() - saved.at < (extras && saved.value && !saved.value.full ? DAY_MS : KEEP_MS)) return saved.value;
        if (Date.now() < restUntil) { memory.delete(path); return saved?.value ?? null; }
        try {
            const value = read(await inTurn(() => ask(path, extras)));
            idbSet(`tmdb3|${path}`, { at: Date.now(), value }).catch(() => {});
            return value;
        } catch (err) {
            if (err.status === 404) {
                idbSet(`tmdb3|${path}`, { at: Date.now(), value: null }).catch(() => {});
                return null;
            }
            if (/429/.test(err.message)) restUntil = Date.now() + REST_MS;
            memory.delete(path);
            return saved?.value ?? null; // an old answer rather than none
        }
    })();
    memory.set(path, promise);
    return promise;
};

const isId = (id) => /^\d{1,9}$/.test(String(id || '')) && Number(id) > 0;

/** The title written in its own lettering, on a clear background: the best liked in English, or without words. */
const logoOf = (d) => {
    const [best] = (d.images?.logos || []).filter((l) => /\.png$/i.test(l.file_path || ''))
        .sort((a, b) => (b.iso_639_1 === 'en') - (a.iso_639_1 === 'en') || (b.vote_average || 0) - (a.vote_average || 0));
    return best ? { uri: image(best.file_path, 'w500'), shape: best.aspect_ratio || 3 } : null;
};

/** "PG-13", "TV-MA": in this country, or else in the US. */
const ageOf = (d) => {
    const home = regionOf(useVodStore.getState().discover);
    for (const country of [home, 'US']) {
        const film = d.release_dates?.results?.find((r) => r.iso_3166_1 === country)?.release_dates?.find((r) => r.certification)?.certification;
        const age = film || d.content_ratings?.results?.find((r) => r.iso_3166_1 === country)?.rating;
        if (age) return age;
    }
    return '';
};

const peopleOf = (d) => (d.aggregate_credits || d.credits)?.cast?.slice(0, 20).map((p) => ({
    id: p.id, name: p.name, role: p.character || p.roles?.[0]?.character || '', photo: image(p.profile_path, 'w185'),
})) || [];

export const tmdbTitle = (type, id) => (isId(id) ? kept(`/${type === 'series' ? 'tv' : 'movie'}/${id}`, (d) => ({
    plot: d.overview || '',
    tagline: d.tagline || '',
    genre: (d.genres || []).map((g) => g.name).join(', '),
    rating: rating(d),
    year: Number(String(d.release_date || d.first_air_date || '').slice(0, 4)) || null,
    durationSecs: d.runtime ? d.runtime * 60 : null,
    backdrop: image(d.backdrop_path, 'w1280'),
    poster: image(d.poster_path, 'w500'),
    network: d.networks?.[0]?.name || '',
    logo: logoOf(d),
    age: ageOf(d),
    people: peopleOf(d),
    full: !d.plain,
}), type === 'series' ? 'aggregate_credits,content_ratings,images' : 'credits,release_dates,images') : Promise.resolve(null));

/** A season's episodes: { [number]: { title, plot, image, durationSecs, aired, rating } }. */
const tmdbSeason = (id, season) => (isId(id) && season >= 0 ? kept(`/tv/${id}/season/${season}`, (d) => Object.fromEntries((d.episodes || []).map((e) => [e.episode_number, {
    title: e.name || '',
    plot: e.overview || '',
    image: image(e.still_path, 'w780'),
    durationSecs: e.runtime ? e.runtime * 60 : null,
    aired: e.air_date || '',
    rating: rating(e),
}]))) : Promise.resolve(null));

/** `info` with TMDB's details in place of its own, where it has them. */
export const withTmdb = (info, details) => {
    if (!info || !details) return info;
    const better = Object.fromEntries(Object.entries(details).filter(([, value]) => value));
    return { ...info, ...better };
};

/** The TMDB id of a title, from the library, its list or its provider. */
export const tmdbIdIn = (item, info) => [item?.tmdb, info?.tmdb, info?.media?.tmdb_id].find(isId) || null;

const useAnswer = (key, ask) => {
    const [answer, setAnswer] = useState({ key: null });
    useEffect(() => {
        if (!key) return undefined;
        let cancelled = false;
        ask().then((value) => !cancelled && setAnswer({ key, value }));
        return () => { cancelled = true; };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    return answer.key === key ? answer.value : null;
};
export const useTmdbTitle = (type, id) => useAnswer(id && `${type}|${id}`, () => tmdbTitle(type, id));
export const useTmdbSeason = (id, season) => useAnswer(id && season != null && `${id}|${season}`, () => tmdbSeason(id, season));
