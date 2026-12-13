/**
 * GET /api/mdblist?list=user/name  ->  the public list's JSON, as mdblist.com/lists/user/name/json gives it
 *
 * For the Movies and Series home in the web app (see src/utils/discovery.js): mdblist.com doesn't
 * allow requests from web pages (no CORS). The desktop app asks it directly. Only public list
 * JSON on mdblist.com is ever fetched, so this can't be used as an open proxy.
 * Runs as a Vercel function, and in `vite` dev via vite.config.js.
 */
const SLUG = /^[a-z0-9_.-]{1,64}\/[a-z0-9_.-]{1,128}$/i;

const send = (res, status, body, cache = 'no-store') => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', cache);
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET');
        return send(res, 405, { error: 'Use GET' });
    }
    const list = new URL(req.url, 'http://localhost').searchParams.get('list') || '';
    if (!SLUG.test(list) || list.includes('..')) return send(res, 400, { error: 'Give a list as user/name' });
    try {
        const upstream = await fetch(`https://mdblist.com/lists/${list}/json`, {
            headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; Plexify)' },
            signal: AbortSignal.timeout(10000),
        });
        if (upstream.status === 404) return send(res, 404, { error: 'No such list' });
        if (!upstream.ok) return send(res, 502, { error: `MDBList returned ${upstream.status}` });
        const text = await upstream.text();
        if (!Array.isArray(JSON.parse(text))) return send(res, 502, { error: 'MDBList sent something unexpected' });
        // Lists change a few times a day: browsers keep them an hour, Vercel's cache six hours
        return send(res, 200, text, 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400');
    } catch {
        return send(res, 502, { error: 'MDBList could not be reached' });
    }
}
