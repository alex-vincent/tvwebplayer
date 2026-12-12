/**
 * GET /api/sxm-now-playing  ->  { [deeplink]: { title, artist, art, at } }
 *
 * What each SiriusXM channel is playing, for the web app's Radio tab, from xmplaylist.com's play
 * feed, because xmplaylist doesn't allow requests from web pages (no CORS). The desktop app asks it
 * directly. Slims the 1.4 MB feed to the newest song per channel. See src/utils/sxmNowPlaying.js.
 * Only that one URL is ever fetched, so this can't be used as an open proxy.
 * Runs as a Vercel function, and in `vite` dev via vite.config.js.
 */
import { SXM_FEED_URL, slimFeed, secondsFresh } from '../src/utils/sxmNowPlaying.js';

const send = (res, status, body, cache = 'no-store') => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', cache);
    res.end(JSON.stringify(body));
};

export default async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET');
        return send(res, 405, { error: 'Use GET' });
    }
    try {
        const upstream = await fetch(SXM_FEED_URL, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
        });
        if (!upstream.ok) return send(res, 502, { error: `xmplaylist returned ${upstream.status}` });
        const plays = slimFeed(await upstream.json());
        if (!Object.keys(plays).length) return send(res, 502, { error: 'xmplaylist sent no plays' });
        // One answer serves everyone for as long as xmplaylist's own copy stays fresh (it caches the
        // feed two minutes), and no longer: then the next request fetches xmplaylist's new copy.
        // The app reads max-age and Age to ask again just then (src/utils/sxmNowPlaying.js).
        const fresh = Math.min(Math.max(secondsFresh(upstream.headers) ?? 60, 5), 120);
        return send(res, 200, plays, `public, max-age=${fresh}, s-maxage=${fresh}`);
    } catch {
        return send(res, 502, { error: 'xmplaylist could not be reached' });
    }
}
