/**
 * GET /api/discover?type=movie&region=US  ->  { tmdb, rows: { [row id]: packed entries }, errors }
 *
 * Every default row of the Movies or Series home in one answer (see src/utils/discoveryRows.js
 * for the rows and how entries are packed), so a visit costs one request instead of dozens.
 * Answers are the same for everyone in a country, so Vercel's cache keeps them for hours and
 * TMDB and MDBList are asked only when that copy runs out.
 *
 * TMDB rows need TMDB_API_KEY (a v3 API key or a v4 read access token). Without it (or if TMDB
 * refuses it) the answer holds only MDBList rows and says `tmdb: false`, and the app asks
 * people for their own key.
 * Rows the user added (or turned on) beyond the defaults are fetched one by one through
 * /api/tmdb and /api/mdblist.
 * Runs as a Vercel function, and in `vite` dev via vite.config.js (key from .env.local).
 */
import {
    ROWS, HOME_PAGES, BUNDLE_LIST_CAP, fromTmdb, fromMdblist, packEntry, tmdbRequest,
} from '../src/utils/discoveryRows.js';

const PARALLEL = 8; // requests at a time, well under TMDB's limit

const send = (res, status, body, cache = 'no-store') => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', cache);
    // The desktop app calls this from its own page (file://); nothing here is private
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(JSON.stringify(body));
};

/** Runs `tasks` (functions returning promises) a few at a time; settles like Promise.allSettled. */
const pool = async (tasks, size) => {
    const results = new Array(tasks.length);
    let next = 0;
    const worker = async () => {
        while (next < tasks.length) {
            const i = next++;
            try { results[i] = { status: 'fulfilled', value: await tasks[i]() }; } catch (reason) { results[i] = { status: 'rejected', reason }; }
        }
    };
    await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
    return results;
};

const tmdbPage = async (key, path, params) => {
    const bearer = key.startsWith('eyJ');
    const query = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: key }) });
    const response = await fetch(`https://api.themoviedb.org/3${path}?${query}`, {
        headers: { Accept: 'application/json', ...(bearer ? { Authorization: `Bearer ${key}` } : {}) },
        signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401) throw new Error('TMDB didn’t accept this server’s key');
    if (!response.ok) throw new Error(`TMDB returned ${response.status}`);
    return response.json();
};

const mdblist = async (slug) => {
    const response = await fetch(`https://mdblist.com/lists/${slug}/json`, {
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Plexify)' },
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`MDBList returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('MDBList sent something unexpected');
    return data;
};

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET');
        return send(res, 405, { error: 'Use GET' });
    }
    const query = new URL(req.url, 'http://localhost').searchParams;
    const type = query.get('type');
    const region = (query.get('region') || '').toUpperCase();
    if (!ROWS[type]) return send(res, 400, { error: 'type is movie or series' });
    if (!/^[A-Z]{2}$/.test(region)) return send(res, 400, { error: 'region is a two-letter country code' });

    const key = (process.env.TMDB_API_KEY || '').trim();
    const rows = ROWS[type].filter((r) => r.on && (r.source === 'mdblist' || key));

    // One task per TMDB page and per list; rows are put back together below
    const tasks = [];
    const parts = []; // [row id, page] per task
    for (const row of rows) {
        if (row.source === 'mdblist') {
            tasks.push(() => mdblist(row.slug));
            parts.push([row.id, 0]);
        } else {
            const { path, params } = tmdbRequest(row, region);
            for (let page = 1; page <= HOME_PAGES; page++) {
                tasks.push(() => tmdbPage(key, path, { ...params, page }));
                parts.push([row.id, page]);
            }
        }
    }
    const results = await pool(tasks, PARALLEL);

    const out = {};
    const errors = {};
    rows.forEach((row) => {
        const mine = results.filter((_, i) => parts[i][0] === row.id);
        const failed = mine.find((r) => r.status === 'rejected');
        if (row.source === 'mdblist') {
            if (failed) { errors[row.id] = failed.reason?.message || 'failed'; return; }
            out[row.id] = mine[0].value.map(fromMdblist).filter((e) => e.type === type).slice(0, BUNDLE_LIST_CAP).map(packEntry);
        } else {
            // A later page failing (or not existing) still leaves a row; the first one failing doesn't
            if (mine[0].status === 'rejected') { errors[row.id] = mine[0].reason?.message || 'failed'; return; }
            out[row.id] = mine.filter((r) => r.status === 'fulfilled')
                .flatMap((r) => r.value.results || []).map(fromTmdb(type)).map(packEntry);
        }
    });

    if (!Object.keys(out).length) return send(res, 502, { error: Object.values(errors)[0] || 'Nothing could be loaded', errors });
    // Lists change a few times a day: Vercel's cache keeps the answer six hours (and serves the
    // old one while it fetches anew), browsers an hour; the app keeps its own copy too
    const cache = Object.keys(errors).length
        ? 'public, max-age=300, s-maxage=600'
        : 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400';
    // TMDB rows work only if TMDB answered (a key it refuses means none)
    const tmdb = rows.some((r) => r.source === 'tmdb' && out[r.id]);
    return send(res, 200, { type, region, tmdb, at: Date.now(), rows: out, errors }, cache);
}
