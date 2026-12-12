/**
 * POST /api/shazam  { signature: { uri, samplems }, timezone? }
 *
 * Passes a song fingerprint to Shazam for the web app, because Shazam's endpoint doesn't
 * allow requests from web pages (no CORS). The desktop app calls Shazam itself.
 * Only a Shazam signature is accepted and only Shazam's tag URL is called, so this can't be
 * used as an open proxy. Runs as a Vercel function, and in `vite` dev via vite.config.js.
 */
import { shazamTagUrl, shazamTagBody } from '../src/utils/shazam.js';

const SIGNATURE_PREFIX = 'data:audio/vnd.shazam.sig;base64,';
const MAX_URI_LENGTH = 100_000; // a 12-second signature is a few kB

const send = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

const readJson = async (req) => {
    if (req.body && typeof req.body === 'object') return req.body; // Vercel parses JSON already
    if (typeof req.body === 'string') return JSON.parse(req.body);
    let raw = '';
    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > MAX_URI_LENGTH * 2) throw new Error('Too large');
    }
    return JSON.parse(raw || '{}');
};

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return send(res, 405, { error: 'Use POST' });
    }
    let body;
    try {
        body = await readJson(req);
    } catch {
        return send(res, 400, { error: 'Bad request' });
    }
    const sig = body?.signature;
    if (!sig || typeof sig.uri !== 'string' || !sig.uri.startsWith(SIGNATURE_PREFIX) || sig.uri.length > MAX_URI_LENGTH
        || !/^[A-Za-z0-9+/=]+$/.test(sig.uri.slice(SIGNATURE_PREFIX.length)) || !Number.isFinite(sig.samplems)) {
        return send(res, 400, { error: 'Not a Shazam signature' });
    }
    const request = shazamTagBody({ uri: sig.uri, samplems: Math.max(0, Math.round(sig.samplems)) });
    if (typeof body.timezone === 'string' && /^[A-Za-z0-9_+\-/]{1,64}$/.test(body.timezone)) request.timezone = body.timezone;

    try {
        // Shazam often answers 429 (too many requests) to servers; a moment later it usually works
        for (let attempt = 0; ; attempt++) {
            const upstream = await fetch(shazamTagUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(request),
                signal: AbortSignal.timeout(5000),
            });
            if (upstream.status === 429 && attempt < 3) {
                await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
                continue;
            }
            const text = await upstream.text();
            return send(res, upstream.status, text || '{}');
        }
    } catch {
        return send(res, 502, { error: 'Shazam could not be reached' });
    }
}
