/**
 * GET /api/sxm-channels  ->  [{ name, number, imageUrl, deeplink, genres }]
 *
 * SiriusXM channel names and artwork for the web app, from xmplaylist.com's public channel list,
 * because xmplaylist doesn't allow requests from web pages (no CORS). The desktop app asks it
 * directly. The list is unofficial and may change; see src/utils/siriusxm.js.
 * Only that one URL is ever fetched, so this can't be used as an open proxy.
 * Runs as a Vercel function, and in `vite` dev via vite.config.js.
 */
import { SXM_STATIONS_URL, slimChannels } from '../src/utils/siriusxm.js';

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
        const upstream = await fetch(SXM_STATIONS_URL, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(6000),
        });
        if (!upstream.ok) return send(res, 502, { error: `xmplaylist returned ${upstream.status}` });
        const channels = slimChannels(await upstream.json());
        if (!channels.length) return send(res, 502, { error: 'xmplaylist sent no channels' });
        // Channel artwork rarely changes: browsers keep it an hour, Vercel's cache a day
        return send(res, 200, channels, 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400');
    } catch {
        return send(res, 502, { error: 'xmplaylist could not be reached' });
    }
}
