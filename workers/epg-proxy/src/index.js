/**
 * Cloudflare Worker: POST { url }  ->  the XMLTV guide at that address
 *
 * Downloads a TV guide for the web app when the guide's server doesn't let web pages read it (no
 * Access-Control-Allow-Origin header). Many Xtream servers send that header on player_api.php, so
 * their channels load, but not on xmltv.php. src/utils/epgWorker.js tries the guide directly first
 * and comes here only when the browser refuses it. The desktop app turns off that check, so it never
 * needs this.
 *
 * It runs on Cloudflare rather than Vercel because guides are big (often 50–100 MB) and Cloudflare
 * doesn't charge for bandwidth: the free plan's 100,000 requests a day covers about 30,000 people a
 * day at the app's 8-hour refresh. The body is passed on by the runtime without going through
 * JavaScript, so it stays well inside the free plan's 10 ms of CPU per request.
 *
 * Not an open proxy: only https:// addresses are fetched (Workers can't reach private networks),
 * only a reply that is an XMLTV file (XML or a .gz file) is passed on, and browsers only let pages
 * from ALLOWED_ORIGINS read the answer. The address comes in the request body, not the URL, so it
 * isn't in request logs, and nothing here logs or keeps it (Xtream guide addresses hold the login).
 *
 * The body is sent as text/plain so browsers don't send a preflight request first, which would
 * double the request count.
 */

const MAX_REQUEST_BYTES = 8 * 1024;
const MAX_REDIRECTS = 4;

const allowedOrigin = (request, env) => {
    const origin = request.headers.get('Origin');
    if (!origin) return null;
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);
    if (allowed.includes(origin)) return origin;
    // Local development
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) && env.ALLOW_LOCALHOST === 'true') return origin;
    return null;
};

const corsHeaders = (origin) => ({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'X-Guide-Length',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
});

const sendError = (origin, status, error) =>
    new Response(JSON.stringify({ error }), {
        status,
        headers: { ...(origin ? corsHeaders(origin) : {}), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

class GuideError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.status = status;
    }
}

const checkAddress = (raw) => {
    let url;
    try {
        url = new URL(raw);
    } catch {
        throw new GuideError('That guide address is not valid.', 400);
    }
    if (url.protocol !== 'https:') throw new GuideError('Only https:// guide addresses can be loaded this way.', 400);
    return url;
};

/** GET with redirects followed by hand, so each hop is checked like the first. */
const openGuide = async (raw) => {
    let url = checkAddress(raw);
    for (let hop = 0; ; hop++) {
        const response = await fetch(url, {
            redirect: 'manual',
            headers: { Accept: 'application/xml, text/xml, */*', 'User-Agent': 'Mozilla/5.0' },
        });
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400 && location) {
            if (hop >= MAX_REDIRECTS) throw new GuideError('The guide server redirected too many times.');
            url = checkAddress(new URL(location, url).href);
            continue;
        }
        if (!response.ok) throw new GuideError(`EPG server returned HTTP ${response.status}`);
        if (!response.body) throw new GuideError('The guide server sent an empty guide.');
        return response;
    }
};

// An XMLTV file (possibly after a byte-order mark and spaces), or a gzip file; not a web page
const looksLikeGuide = (bytes) => {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) return true;
    const start = new TextDecoder().decode(bytes.subarray(0, 64)).replace(/^﻿/, '').trimStart();
    return /^<(\?xml|tv[\s>]|!DOCTYPE\s+tv)/i.test(start);
};

export default {
    async fetch(request, env, ctx) {
        const origin = allowedOrigin(request, env);
        if (request.method === 'OPTIONS') {
            return origin ? new Response(null, { status: 204, headers: corsHeaders(origin) }) : new Response(null, { status: 403 });
        }
        if (request.method !== 'POST') return sendError(origin, 405, 'Use POST');
        // Only the app's own pages (other sites couldn't read the answer anyway, so this just saves the download)
        if (!origin) return sendError(null, 403, 'Not allowed');

        let body;
        try {
            const raw = await request.text();
            if (raw.length > MAX_REQUEST_BYTES) throw new Error('Too large');
            body = JSON.parse(raw || '{}');
        } catch {
            return sendError(origin, 400, 'Bad request');
        }
        if (typeof body?.url !== 'string' || !body.url || body.url.length > 2048) return sendError(origin, 400, 'Bad request');

        let upstream;
        let first;
        try {
            upstream = await openGuide(body.url);
            const reader = upstream.body.getReader();
            ({ value: first } = await reader.read());
            if (!first?.length) throw new GuideError('The guide server sent an empty guide.');
            if (!looksLikeGuide(first)) throw new GuideError("The guide address didn't send a TV guide.");
            reader.releaseLock();
        } catch (err) {
            upstream?.body?.cancel().catch(() => {});
            if (err instanceof GuideError) return sendError(origin, err.status, err.message);
            return sendError(origin, 502, "The guide server couldn't be reached. Try again later.");
        }

        // The first piece, then the rest piped by the runtime itself (no JavaScript per piece)
        const { readable, writable } = new IdentityTransformStream();
        ctx.waitUntil((async () => {
            const writer = writable.getWriter();
            await writer.write(first);
            writer.releaseLock();
            await upstream.body.pipeTo(writable);
        })().catch(() => {}));

        const headers = {
            ...corsHeaders(origin),
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        };
        // The file's size, for the app's progress bar (unknown when the server zipped it to send)
        const length = upstream.headers.get('content-length');
        if (length && !upstream.headers.get('content-encoding')) headers['X-Guide-Length'] = length;
        return new Response(readable, { headers });
    },
};
