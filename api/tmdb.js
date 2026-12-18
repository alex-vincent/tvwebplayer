/**
 * GET /api/tmdb?path=/trending/movie/week&page=2  ->  TMDB's JSON for that request
 *
 * A fallback now: the web app has the site's TMDB key built in and asks TMDB directly (see
 * vite.config.js and src/utils/discovery.js). This is used only by pages built without a key, by
 * desktop builds that point here with VITE_API_BASE, and when TMDB refuses the built-in key.
 * Set TMDB_API_KEY in Vercel (a v3 API key or a v4 read access token). Without it this answers
 * 503 and the app asks people for a key.
 *
 * Only the list and title requests the home page makes are passed on, with a fixed set of
 * parameters, so this can't be used as an open proxy. Answers are the same for everyone, so
 * Vercel's cache keeps them for hours and TMDB sees few requests.
 * Runs as a Vercel function, and in `vite` dev via vite.config.js (key from .env.local).
 */
const PATHS = [
    /^\/configuration$/,
    /^\/trending\/(movie|tv)\/(day|week)$/,
    /^\/movie\/(popular|top_rated|now_playing|upcoming)$/,
    /^\/tv\/(popular|top_rated|on_the_air|airing_today)$/,
    /^\/discover\/(movie|tv)$/,
    /^\/(movie|tv)\/\d{1,9}$/,
    /^\/(movie|tv)\/\d{1,9}\/recommendations$/, // "More like this" on a title's page
    /^\/(movie|tv)\/\d{1,9}\/external_ids$/, // IMDb ids, for BetterPosters artwork and Stremio addons
    /^\/tv\/\d{1,9}\/season\/\d{1,4}$/, // a season's episodes, for series played from Stremio addons
];
const PARAMS = new Set([
    'page', 'language', 'region', 'watch_region', 'with_genres', 'without_genres', 'with_watch_providers',
    'with_original_language', 'sort_by', 'vote_count.gte', 'vote_average.gte',
]);
const VALUE = /^[\w.,|-]{1,64}$/;

// What can come along with a title, in the same request (append_to_response): for the Apple TV app
const TITLE = /^\/(movie|tv)\/\d{1,9}$/;
const EXTRAS = new Set(['credits', 'aggregate_credits', 'images', 'release_dates', 'content_ratings']);
const CAST_MAX = 20;

/** Those without what the app has no use for: they can be hundreds of people and pictures. */
const slim = (data) => {
    for (const name of ['credits', 'aggregate_credits']) {
        if (data[name]) data[name] = { cast: (data[name].cast || []).slice(0, CAST_MAX) };
    }
    if (data.images) data.images = { logos: data.images.logos || [] };
    return data;
};

const send = (res, status, body, cache = 'no-store') => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', cache);
    // The desktop app calls this from its own page (file://), so allow any origin. Nothing
    // here is private: the key is never sent back.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET');
        return send(res, 405, { error: 'Use GET' });
    }
    const key = (process.env.TMDB_API_KEY || '').trim();
    if (!key) return send(res, 503, { error: 'No TMDB key on this server' }, 'public, max-age=300');

    const query = new URL(req.url, 'http://localhost').searchParams;
    const path = query.get('path') || '';
    if (!PATHS.some((p) => p.test(path))) return send(res, 400, { error: 'Not a request this server passes on' });
    const params = new URLSearchParams();
    for (const [name, value] of query) {
        if (name === 'path') continue;
        if (name === 'append_to_response' || name === 'include_image_language') {
            const ok = TITLE.test(path) && (name === 'append_to_response' ? value.split(',').every((x) => EXTRAS.has(x)) : /^[a-z]{2}(,null)?$/.test(value));
            if (!ok) return send(res, 400, { error: `Parameter not allowed: ${name}` });
            params.set(name, value);
            continue;
        }
        if (!PARAMS.has(name) || !VALUE.test(value)) return send(res, 400, { error: `Parameter not allowed: ${name}` });
        params.set(name, value);
    }
    // v4 read access tokens (long JWTs) go in a header; v3 keys in the query
    const bearer = key.startsWith('eyJ');
    if (!bearer) params.set('api_key', key);

    try {
        const upstream = await fetch(`https://api.themoviedb.org/3${path}?${params}`, {
            headers: { Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${key}` } : {}) },
            signal: AbortSignal.timeout(8000),
        });
        if (upstream.status === 401) return send(res, 502, { error: 'TMDB didn’t accept this server’s key' });
        if (upstream.status === 404) return send(res, 404, { error: 'Not on TMDB' }, 'public, max-age=86400');
        if (!upstream.ok) return send(res, 502, { error: `TMDB returned ${upstream.status}` });
        const text = params.has('append_to_response') ? JSON.stringify(slim(await upstream.json())) : await upstream.text();
        // Titles barely change; lists a few times a day
        const title = /^\/(movie|tv)\/\d/.test(path) || path === '/configuration';
        return send(res, 200, text, title
            ? 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800'
            : 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400');
    } catch {
        return send(res, 502, { error: 'TMDB could not be reached' });
    }
}
