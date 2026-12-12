/**
 * POST /api/playlist  { url }  ->  the playlist file, as text
 *
 * Downloads an M3U playlist shared from Google Drive or Dropbox for the web app, because Google Drive
 * refuses downloads requested by web pages, and Dropbox share links redirect without allowing them
 * (see src/utils/cloudPlaylist.js). The desktop app downloads these in its main process instead.
 *
 * Not an open proxy: only Google Drive and Dropbox file links are accepted, the download address is
 * rebuilt from the file's id, and only redirects to those hosts are followed. Downloads are limited
 * in size and time. The link comes in the request body, not the address, so it isn't written to
 * request logs, and nothing here logs or keeps it (share links and playlists often hold logins).
 * Runs as a Vercel function, and in `vite` dev via vite.config.js.
 */
import { once } from 'node:events';
import {
    parseCloudLink, openCloudPlaylist, CloudPlaylistError, hostName, folderMessage, tooLargeMessage,
    WEB_MAX_BYTES, TIMEOUT_MS,
} from '../src/utils/cloudPlaylist.js';

const MAX_REQUEST_BYTES = 8 * 1024;

const sendError = (res, status, error) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error }));
};

const readJson = async (req) => {
    if (req.body && typeof req.body === 'object') return req.body; // Vercel parses JSON already
    if (typeof req.body === 'string') return JSON.parse(req.body);
    let raw = '';
    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > MAX_REQUEST_BYTES) throw new Error('Too large');
    }
    return JSON.parse(raw || '{}');
};

export default async function handler(req, res) {
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return sendError(res, 405, 'Use POST');
    }
    // Only for this app's own pages (other sites couldn't read the answer anyway)
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin') return sendError(res, 403, 'Not allowed');

    let body;
    try {
        body = await readJson(req);
    } catch {
        return sendError(res, 400, 'Bad request');
    }
    const link = typeof body?.url === 'string' && body.url.length < 2048 ? parseCloudLink(body.url) : null;
    if (!link) return sendError(res, 400, 'Only Google Drive and Dropbox file links can be loaded this way.');
    if (link.folder) return sendError(res, 400, folderMessage(link));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    res.on('close', () => controller.abort()); // the app stopped waiting
    try {
        const upstream = await openCloudPlaylist(link, { signal: controller.signal, maxBytes: WEB_MAX_BYTES });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        // Streamed, so the file needn't fit Vercel's 4.5 MB limit for whole responses
        let total = 0;
        for await (const chunk of upstream.body) {
            total += chunk.byteLength;
            if (total > WEB_MAX_BYTES) throw new CloudPlaylistError(tooLargeMessage(link, WEB_MAX_BYTES), 413);
            if (!res.write(chunk)) await once(res, 'drain');
        }
        res.end();
    } catch (err) {
        // Once the file has started, the only way left to say it failed is to cut the answer short
        if (res.headersSent) return res.destroy();
        if (err instanceof CloudPlaylistError) return sendError(res, err.status, err.message);
        return sendError(res, 502, controller.signal.aborted
            ? `${hostName(link)} took too long to send the playlist. Try again later.`
            : `${hostName(link)} couldn't be reached. Try again later.`);
    } finally {
        clearTimeout(timer);
    }
}
