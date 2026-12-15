/**
 * VOD relay: passes Xtream movies and episodes from http:// servers on to the web app over https://.
 *
 * Xtream providers usually redirect a movie's https:// link to an http:// streaming server, which
 * browsers refuse to load from an https:// page. The web app tries the link directly first and comes
 * here only when that's refused (src/utils/vodRelay.js). The desktop app has no such limit and never
 * uses this. Runs on a VPS behind Caddy, which adds the https:// (see README.md here).
 *
 *   POST /open { url }          ->  { url: "https://relay…/v/<token>/video.mkv" }, after checking it opens
 *   GET  /v/<token>/video.mkv   ->  the file, byte ranges included (seeking)
 *
 * Not an open proxy:
 *  - only Xtream movie/series links on PROVIDER_HOSTS (* for any) are accepted (their redirects may lead anywhere
 *    public), and /open only answers pages from ALLOWED_ORIGINS
 *  - the token is the link encrypted with RELAY_SECRET, good for 12 hours: nobody can make one for
 *    another address, and the login inside the link never shows in URLs or logs
 *  - private and local addresses are refused, whatever a name or a redirect points to
 *
 * Nothing is stored: bytes are passed on as they arrive. Who used how much is counted in memory for a
 * week, readable only on the VPS itself (usage.sh). No dependencies, only Node.
 */
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';

const list = (value) => String(value || '').split(',').map((v) => v.trim()).filter(Boolean);
/** "https://provider.com:443/" or "provider.com" -> "provider.com" */
const hostOf = (value) => {
    if (value === '*') return value;
    try { return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname; } catch { return null; }
};

const { PORT = '8080', USAGE_PORT = '8081', RELAY_SECRET = '', UPSTREAM_USER_AGENT = '' } = process.env;
const ORIGINS = new Set(list(process.env.ALLOWED_ORIGINS));
const HOSTS = new Set(list(process.env.PROVIDER_HOSTS).map(hostOf).filter(Boolean));
const MAX_STREAMS = Number(process.env.MAX_STREAMS) || 40;
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE === 'true'; // tests only

if (RELAY_SECRET.length < 32) { console.error('RELAY_SECRET must be at least 32 characters (setup.sh makes one).'); process.exit(1); }
if (!ORIGINS.size || !HOSTS.size) { console.error('ALLOWED_ORIGINS and PROVIDER_HOSTS must be set.'); process.exit(1); }

const TOKEN_MS = 12 * 60 * 60 * 1000;
const LOCATION_MS = 10 * 60 * 1000;
const ANSWER_TIMEOUT_MS = 15 * 1000;
const IDLE_TIMEOUT_MS = 10 * 60 * 1000; // a paused video stops reading for a while
const RETRY_DELAY_MS = 700;
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 8 * 1024;
const XTREAM_PATH = /\/(movie|series)\/[^/]+\/[^/]+\/[^/]+\.([a-z0-9]{2,5})$/i;

class RelayError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.status = status;
    }
}

/* ---------- Tokens ---------- */

const key = crypto.createHash('sha256').update(RELAY_SECRET).digest();

const makeToken = (url) => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify({ url, until: Date.now() + TOKEN_MS })), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
};

const readToken = (token) => {
    let data;
    try {
        const raw = Buffer.from(token, 'base64url');
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(raw.subarray(12, 28));
        data = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]));
    } catch {
        throw new RelayError('This link is not valid.', 403);
    }
    if (data.until < Date.now()) throw new RelayError('This link has expired.', 410);
    return data.url;
};

/* ---------- Addresses ---------- */

const privateAddresses = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([address, bits]) => privateAddresses.addSubnet(address, bits, 'ipv4'));
[['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
].forEach(([address, bits]) => privateAddresses.addSubnet(address, bits, 'ipv6'));

const refuseIfPrivate = (address) => {
    if (!ALLOW_PRIVATE && privateAddresses.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4')) {
        throw new RelayError('That address is not allowed.', 403);
    }
};

/** dns.lookup that refuses private addresses: checked on the very addresses then connected to. */
const safeLookup = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) { callback(err); return; }
        try {
            addresses.forEach((a) => refuseIfPrivate(a.address));
        } catch (refused) {
            callback(refused);
            return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
    });
};

/** A movie or episode link on one of the allowed providers. */
const checkEntry = (raw) => {
    let url;
    try { url = new URL(raw); } catch { throw new RelayError('That link is not valid.', 400); }
    if (!/^https?:$/.test(url.protocol) || !XTREAM_PATH.test(url.pathname)) {
        throw new RelayError('Only movie and episode links can be relayed.', 400);
    }
    if (!HOSTS.has('*') && !HOSTS.has(url.hostname)) throw new RelayError('The relay isn\'t set up for this provider.', 403);
    return url;
};

/* ---------- Asking the provider ---------- */

/**
 * One GET on a connection of its own (kept open for reuse, a provider would count it against the
 * viewer's limit), no redirects followed. Resolves with the answer's headers in; the body is left to read.
 */
const get = (url, headers, signal) => new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) refuseIfPrivate(host); // an address needs no lookup, so it's checked here
    const request = (url.protocol === 'https:' ? https : http).get(url, { headers, signal, lookup: safeLookup, agent: false });
    const timer = setTimeout(() => request.destroy(new RelayError('The provider\'s server didn\'t answer in time.', 504)), ANSWER_TIMEOUT_MS);
    request.on('error', (err) => { clearTimeout(timer); reject(err); });
    request.on('response', (response) => {
        clearTimeout(timer);
        response.on('error', () => {}); // cut off midway: pipeline() reports it
        response.setTimeout(IDLE_TIMEOUT_MS, () => response.destroy());
        resolve(response);
    });
});

// Where each link redirected to lately: a player makes many requests per title (header, index,
// every seek), and some providers count each visit to the first link as a new connection
const locations = new Map(); // link -> { url, at }
const rememberLocation = (link, url) => {
    locations.delete(link);
    locations.set(link, { url, at: Date.now() });
    if (locations.size > 500) locations.delete(locations.keys().next().value);
};

/** GET following redirects by hand, so every hop is checked. */
const follow = async (start, headers, signal) => {
    let url = new URL(start);
    for (let hop = 0; ; hop++) {
        const response = await get(url, headers, signal);
        const { location } = response.headers;
        if (response.statusCode < 300 || response.statusCode >= 400 || !location) return { response, url: url.href };
        response.destroy();
        if (hop >= MAX_REDIRECTS) throw new RelayError('The provider redirected too many times.');
        url = new URL(location, url);
        if (!/^https?:$/.test(url.protocol)) throw new RelayError('The provider redirected somewhere that can\'t be loaded.');
    }
};

const usable = (status) => status === 200 || status === 206 || status === 416;

/**
 * Opens a link's file. Tries where it led last time, then the link itself, then once more after a
 * moment: providers that allow one connection refuse a seek until they notice the last one closed.
 */
const openFile = async (link, { range, ifRange, userAgent }, signal) => {
    const headers = {
        Accept: '*/*',
        'Accept-Encoding': 'identity',
        'User-Agent': UPSTREAM_USER_AGENT || userAgent || 'Mozilla/5.0',
        ...(range ? { Range: range } : {}),
        ...(ifRange ? { 'If-Range': ifRange } : {}),
    };
    const known = locations.get(link);
    const starts = [...(known && Date.now() - known.at < LOCATION_MS ? [known.url] : []), link, link];
    let problem;
    for (let i = 0; i < starts.length; i++) {
        if (i === starts.length - 1) await wait(RETRY_DELAY_MS, null, { signal });
        try {
            const { response, url } = await follow(starts[i], headers, signal);
            if (usable(response.statusCode)) {
                const type = String(response.headers['content-type'] || '');
                if (/text\/html|json|mpegurl/i.test(type)) {
                    response.destroy();
                    throw new RelayError(/mpegurl/i.test(type)
                        ? 'The provider sends this as an HLS playlist, which the relay doesn\'t handle.'
                        : 'The provider sent a web page instead of the video.');
                }
                rememberLocation(link, url);
                return response;
            }
            response.destroy();
            problem = new RelayError(`The provider answered the relay with an error (HTTP ${response.statusCode}).`);
        } catch (err) {
            if (signal.aborted) throw err;
            problem = err instanceof RelayError ? err : new RelayError(`The provider's server couldn't be reached (${err.code || 'connection failed'}).`);
        }
        locations.delete(link);
        if (problem.status === 403) break; // a refused address stays refused
    }
    throw problem;
};

/* ---------- Usage ---------- */

const USAGE_DAYS = 7;
const MAX_VIEWERS_A_DAY = 5000;
const days = new Map(); // "2026-12-14" (UTC) -> { viewers: ip -> { bytes, titles, providers }, peak, busy, refused }
let streams = 0;

const today = () => {
    const date = new Date().toISOString().slice(0, 10);
    if (!days.has(date)) {
        days.set(date, { viewers: new Map(), peak: 0, busy: 0, refused: 0 });
        if (days.size > USAGE_DAYS) days.delete(days.keys().next().value);
    }
    return days.get(date);
};

/** The viewer's address: Caddy puts it in X-Forwarded-For, replacing whatever the viewer sent there. */
const viewerOf = (request) => String(request.headers['x-forwarded-for'] || request.socket.remoteAddress).split(',').pop().trim();

const usageOf = (ip) => {
    const { viewers } = today();
    const who = viewers.has(ip) || viewers.size < MAX_VIEWERS_A_DAY ? ip : 'others';
    if (!viewers.has(who)) viewers.set(who, { bytes: 0, titles: new Set(), providers: new Set() });
    return viewers.get(who);
};

const countTitle = (ip, link) => {
    const usage = usageOf(ip);
    // A short hash, so the report's memory holds no logins
    if (usage.titles.size < 1000) usage.titles.add(crypto.createHash('sha256').update(link).digest('base64url').slice(0, 12));
    if (usage.providers.size < 20) usage.providers.add(new URL(link).hostname);
};

const gigabytes = (bytes) => `${(bytes / 1e9).toFixed(bytes < 1e9 ? 2 : 1)} GB`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const usageReport = () => {
    today();
    const lines = [`Right now: ${plural(streams, 'stream')} (limit ${MAX_STREAMS}). Days are in UTC.`];
    [...days].reverse().forEach(([date, { viewers, peak, busy, refused }]) => {
        const top = [...viewers].sort(([, a], [, b]) => b.bytes - a.bytes);
        const total = top.reduce((sum, [, v]) => sum + v.bytes, 0);
        lines.push('', `${date}  ${gigabytes(total)}, ${plural(viewers.size, 'viewer')}, at most ${plural(peak, 'stream')} at once`
            + `${busy ? `, ${busy} turned away as busy` : ''}${refused ? `, ${refused} refused` : ''}`);
        top.slice(0, 15).forEach(([ip, v]) => {
            lines.push(`  ${ip.padEnd(16)} ${gigabytes(v.bytes).padStart(9)}  ${plural(v.titles.size, 'title').padStart(11)}  ${[...v.providers].join(', ')}`);
        });
        if (top.length > 15) lines.push(`  and ${top.length - 15} more`);
    });
    return `${lines.join('\n')}\n`;
};

/* ---------- Server ---------- */

const corsHeaders = (request) => {
    const { origin } = request.headers;
    return {
        Vary: 'Origin',
        ...(ORIGINS.has(origin) ? {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Range, If-Range, Content-Type',
            'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
            'Access-Control-Max-Age': '86400',
        } : {}),
    };
};

const sendJson = (request, response, status, body) => {
    response.writeHead(status, { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(body));
};

const readBody = async (request) => {
    let text = '';
    for await (const chunk of request) {
        text += chunk;
        if (text.length > MAX_BODY_BYTES) throw new RelayError('Bad request', 413);
    }
    try { return JSON.parse(text); } catch { throw new RelayError('Bad request', 400); }
};

const handleOpen = async (request, response, signal) => {
    if (!ORIGINS.has(request.headers.origin)) throw new RelayError('Not allowed', 403);
    const url = checkEntry((await readBody(request))?.url);
    // Check that it opens from here, so the app can say why when it doesn't
    const file = await openFile(url.href, { range: 'bytes=0-0', userAgent: request.headers['user-agent'] }, signal);
    file.destroy();
    const ext = url.pathname.match(XTREAM_PATH)[2].toLowerCase();
    sendJson(request, response, 200, { path: `/v/${makeToken(url.href)}/video.${ext}` });
};

const PASSED_ON = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

const handleFile = async (request, response, token, signal) => {
    const link = checkEntry(readToken(token)).href; // checked again: the provider list may have changed
    if (streams >= MAX_STREAMS) { today().busy++; throw new RelayError('The relay is busy. Try again in a moment.', 503); }
    streams++;
    const viewer = viewerOf(request);
    countTitle(viewer, link);
    const day = today();
    day.peak = Math.max(day.peak, streams);
    try {
        const { range, 'if-range': ifRange, 'user-agent': userAgent } = request.headers;
        const file = await openFile(link, { range, ifRange, userAgent }, signal);
        const headers = {
            ...corsHeaders(request),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
            // Whatever a server sends as a "movie", opened as a page it can't run anything on this domain
            'Content-Security-Policy': "default-src 'none'; sandbox",
        };
        PASSED_ON.forEach((name) => { if (file.headers[name]) headers[name] = file.headers[name]; });
        headers['content-type'] ||= 'application/octet-stream';
        response.writeHead(file.statusCode, headers);
        // At the viewer's pace; a closed tab closes the provider's side too
        await pipeline(file, async function* count(chunks) {
            for await (const chunk of chunks) {
                usageOf(viewer).bytes += chunk.length;
                yield chunk;
            }
        }, response);
    } finally {
        streams--;
    }
};

const server = http.createServer(async (request, response) => {
    const abort = new AbortController();
    response.on('close', () => abort.abort());
    const { pathname } = new URL(request.url, 'http://relay');
    const token = pathname.match(/^\/v\/([\w-]+)\/video\.\w+$/)?.[1];
    try {
        if (request.method === 'OPTIONS') { response.writeHead(204, corsHeaders(request)).end(); return; }
        if (request.method === 'POST' && pathname === '/open') await handleOpen(request, response, abort.signal);
        else if (request.method === 'GET' && token) await handleFile(request, response, token, abort.signal);
        else if (request.method === 'GET' && pathname === '/') sendJson(request, response, 200, { ok: true });
        else throw new RelayError('Not found', 404);
    } catch (err) {
        if (response.destroyed || abort.signal.aborted) return; // the viewer left or seeked
        if (response.headersSent) { response.destroy(); return; } // cut off midway: the player asks again from there
        const status = err instanceof RelayError ? err.status : 500;
        if (status === 403) today().refused++;
        if (status >= 500) console.error(`${pathname === '/open' ? 'open' : 'file'}: ${err.message}`); // never the link: it holds a login
        sendJson(request, response, status, { error: err instanceof RelayError ? err.message : 'The relay had a problem.' });
    }
});

// Only for the VPS's owner: a port of its own that Caddy doesn't pass on and nothing outside the container can reach
const usageServer = http.createServer((request, response) => response.end(usageReport()));
usageServer.listen(Number(USAGE_PORT), '127.0.0.1', () => {
    server.listen(Number(PORT), () => console.log(`VOD relay on port ${server.address().port}, for ${[...HOSTS].join(', ')} (usage on ${usageServer.address().port})`));
});
process.on('SIGTERM', () => process.exit(0));
