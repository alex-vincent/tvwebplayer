/**
 * M3U playlists shared from Google Drive or Dropbox.
 *
 * What each host does when a web page fetch()es a file (checked Dec 2026):
 * - Google Drive: every download form (drive.google.com/file/d/ID/view, uc?export=download&id=ID,
 *   drive.usercontent.google.com/download?id=ID) answers a browser's cross-site fetch with 403 and no
 *   CORS header. Google refuses any request marked `Sec-Fetch-Mode: cors`, which browsers always
 *   send and pages can't remove, so there is no direct form that works. The same download from a
 *   server works and is sent with `Access-Control-Allow-Origin: *`. Missing and private files both
 *   answer 404.
 * - Dropbox: www.dropbox.com share links (?dl=0, ?dl=1, ?raw=1) redirect to a temporary
 *   *.dl.dropboxusercontent.com link without a CORS header, so the browser stops at the redirect.
 *   The same path on dl.dropboxusercontent.com is served with `Access-Control-Allow-Origin: *` and
 *   works from the page directly, except for some files, which it answers with 403.
 *
 * So Dropbox links are rewritten to dl.dropboxusercontent.com, and only Google Drive links (and Dropbox
 * files the direct host refuses) are downloaded by the app's own server: /api/playlist for the web
 * app, the main process for the desktop app. Electron's renderer skips CORS checks but still sends
 * `Sec-Fetch-Mode: cors`, so Google refuses it too.
 *
 * Shared by the browser (src/utils/m3uParser.js), the Vercel function (api/playlist.js) and the
 * Electron main process (electron/main.cjs), so it must not import anything.
 */

/** Most the web app's server passes on: Vercel streams function responses up to about 20 MB. */
export const WEB_MAX_BYTES = 20 * 1024 * 1024;
/** Most the desktop app downloads. */
export const DESKTOP_MAX_BYTES = 200 * 1024 * 1024;
export const TIMEOUT_MS = 25_000;

const DRIVE_HOSTS = new Set(['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com']);
const DROPBOX_HOSTS = new Set(['dropbox.com', 'www.dropbox.com', 'dl.dropbox.com', 'dl.dropboxusercontent.com']);
const DRIVE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;
// A Dropbox file link's path: /scl/fi/<id>/<file name> (current) or /s/<id>/<file name> (older)
const DROPBOX_FILE_PATH = /^\/(scl\/fi\/[A-Za-z0-9]{6,64}|s\/[A-Za-z0-9]{6,64})\/[A-Za-z0-9._~%!$&'()*+,;=:@-]{1,255}$/;

export const hostName = (link) => (link?.host === 'drive' ? 'Google Drive' : 'Dropbox');

/** An error whose message is meant for the user; `status` is the HTTP status the server answers with. */
export class CloudPlaylistError extends Error {
    constructor(message, status = 502) {
        super(message);
        this.name = 'CloudPlaylistError';
        this.status = status;
    }
}

/**
 * Recognises a Google Drive or Dropbox share link.
 * @returns {null | {host: 'drive', id: string, resourceKey?: string}
 *   | {host: 'dropbox', path: string, rlkey?: string} | {host: 'drive'|'dropbox', folder: true}}
 */
export const parseCloudLink = (raw) => {
    let u;
    try {
        u = new URL(String(raw ?? '').trim());
    } catch {
        return null;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();

    if (DRIVE_HOSTS.has(host)) {
        if (/\/(folders|folderview)\b/.test(u.pathname)) return { host: 'drive', folder: true };
        const id = u.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([^/]+)/)?.[1] || u.searchParams.get('id');
        if (!id || !DRIVE_ID.test(id)) return null;
        const resourceKey = u.searchParams.get('resourcekey');
        return { host: 'drive', id, ...(resourceKey && TOKEN.test(resourceKey) ? { resourceKey } : {}) };
    }

    if (DROPBOX_HOSTS.has(host)) {
        if (/^\/(scl\/fo|sh)\//.test(u.pathname)) return { host: 'dropbox', folder: true };
        if (!DROPBOX_FILE_PATH.test(u.pathname)) return null;
        const rlkey = u.searchParams.get('rlkey');
        return { host: 'dropbox', path: u.pathname.slice(1), ...(rlkey && TOKEN.test(rlkey) ? { rlkey } : {}) };
    }
    return null;
};

/** Where the server downloads the file from. `confirm=t` skips Drive's "can't scan for viruses" page. */
export const cloudDownloadUrl = (link) =>
    link.host === 'drive'
        ? `https://drive.usercontent.google.com/download?id=${link.id}&export=download&confirm=t${link.resourceKey ? `&resourcekey=${link.resourceKey}` : ''}`
        : `https://www.dropbox.com/${link.path}?dl=1${link.rlkey ? `&rlkey=${link.rlkey}` : ''}`;

/** The Dropbox address a web page can fetch itself (it allows CORS). */
export const dropboxDirectUrl = (link) =>
    `https://dl.dropboxusercontent.com/${link.path}?dl=1${link.rlkey ? `&rlkey=${link.rlkey}` : ''}`;

// Where a download may be redirected; anything else is refused, so the server only ever talks to these
const allowedHost = (link, h) =>
    link.host === 'drive'
        ? DRIVE_HOSTS.has(h) || h.endsWith('.googleusercontent.com')
        : h === 'www.dropbox.com' || h === 'dropbox.com' || h === 'dl.dropboxusercontent.com' || h.endsWith('.dl.dropboxusercontent.com');

export const folderMessage = (link) =>
    `That's a link to a ${hostName(link)} folder. Open the folder, and share the playlist file itself.`;

const notSharedMessage = (link) =>
    link.host === 'drive'
        ? 'Google Drive won\'t give out this file. Check the link, and that the file is shared as "Anyone with the link".'
        : 'Dropbox won\'t give out this file. Check the link, and that it hasn\'t been deleted or unshared.';

export const tooLargeMessage = (link, maxBytes) =>
    `This playlist is larger than ${Math.round(maxBytes / 1024 / 1024)} MB, the most the app loads from ${hostName(link)}.`
    + (maxBytes < DESKTOP_MAX_BYTES ? ' The desktop app can load larger playlists.' : '');

const statusError = (link, status) => {
    if (status === 401 || status === 403 || status === 404 || status === 410) return new CloudPlaylistError(notSharedMessage(link), 404);
    if (status === 429) return new CloudPlaylistError(`${hostName(link)} is limiting downloads of this file right now. Try again later.`, 429);
    return new CloudPlaylistError(`${hostName(link)} answered with an error (${status}). Try again later.`);
};

// A page from Drive instead of the file: its sign-in, download quota or "can't scan for viruses" page
const htmlError = (link, html) => {
    if (link.host === 'drive' && /too many users|quota/i.test(html)) {
        return new CloudPlaylistError('Too many people have downloaded this file from Google Drive recently, so Google has paused downloads of it for up to 24 hours. Try again later.', 429);
    }
    return new CloudPlaylistError(notSharedMessage(link), 404);
};

// Drive's "can't scan for viruses" page is a form that downloads the file when submitted
const driveConfirmUrl = (html, base) => {
    const form = html.match(/<form[^>]*id="download-form"[^>]*>([\s\S]*?)<\/form>/i);
    const action = form?.[0].match(/action="([^"]+)"/i)?.[1];
    if (!action) return null;
    const next = new URL(action.replace(/&amp;/g, '&'), base);
    for (const input of form[1].matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
        const name = input[0].match(/name="([^"]*)"/i)?.[1];
        const value = input[0].match(/value="([^"]*)"/i)?.[1] ?? '';
        if (name) next.searchParams.set(name, value);
    }
    return next;
};

/** Reads a response as text, failing once it passes maxBytes. */
export const readTextCapped = async (response, maxBytes, onTooLarge) => {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let text = '';
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw onTooLarge();
        }
        text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
};

/**
 * Starts the download of a share link and checks what came back, following only redirects to the
 * link's own host. Resolves with the file's response, whose body is not read yet.
 * Server-side only (the browser can't read these responses).
 */
export const openCloudPlaylist = async (link, { signal, maxBytes, fetchImpl = fetch } = {}) => {
    let url = new URL(cloudDownloadUrl(link));
    let confirmed = false;
    for (let hop = 0; hop < 6; hop++) {
        const response = await fetchImpl(url, { redirect: 'manual', signal, headers: { Accept: '*/*' } });

        if (response.status >= 300 && response.status < 400) {
            await response.body?.cancel().catch(() => {});
            const location = response.headers.get('location');
            const next = location ? new URL(location, url) : null;
            if (!next || next.hostname === 'accounts.google.com' || /^\/login\b/.test(next.pathname)) {
                throw new CloudPlaylistError(notSharedMessage(link), 404);
            }
            if (next.protocol !== 'https:' || !allowedHost(link, next.hostname)) {
                throw new CloudPlaylistError(`${hostName(link)} sent the download somewhere unexpected, so it wasn't followed.`);
            }
            url = next;
            continue;
        }
        if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw statusError(link, response.status);
        }
        const length = Number(response.headers.get('content-length'));
        if (length > maxBytes) {
            await response.body?.cancel().catch(() => {});
            throw new CloudPlaylistError(tooLargeMessage(link, maxBytes), 413);
        }
        if (/text\/html/i.test(response.headers.get('content-type') || '')) {
            const html = await readTextCapped(response, 2 * 1024 * 1024, () => htmlError(link, ''));
            const next = link.host === 'drive' && !confirmed ? driveConfirmUrl(html, url) : null;
            if (next && next.protocol === 'https:' && allowedHost(link, next.hostname)) {
                confirmed = true;
                url = next;
                continue;
            }
            throw htmlError(link, html);
        }
        return response;
    }
    throw new CloudPlaylistError(`${hostName(link)} redirected too many times.`);
};

/** Downloads a share link's file as text (desktop app main process). */
export const downloadCloudPlaylistText = async (rawUrl, { maxBytes = DESKTOP_MAX_BYTES } = {}) => {
    const link = parseCloudLink(rawUrl);
    if (!link) throw new CloudPlaylistError('Only Google Drive and Dropbox file links can be loaded this way.', 400);
    if (link.folder) throw new CloudPlaylistError(folderMessage(link), 400);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
        const response = await openCloudPlaylist(link, { signal, maxBytes });
        return await readTextCapped(response, maxBytes, () => new CloudPlaylistError(tooLargeMessage(link, maxBytes), 413));
    } catch (err) {
        if (err instanceof CloudPlaylistError) throw err;
        throw new CloudPlaylistError(signal.aborted
            ? `${hostName(link)} took too long to send the playlist. Try again later.`
            : `${hostName(link)} couldn't be reached. Check your internet connection.`);
    }
};
