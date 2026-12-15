/**
 * Xtream providers with no https:// address, in the web app.
 *
 * Browsers refuse http:// requests from an https:// page, so with such a provider not even signing in
 * works. The relay (relay/ in this repo, see vodRelay.js) passes these on: the Xtream API, the guide,
 * live channels and catch-up. Links stay the provider's own everywhere in the app (saved channels,
 * favorites, "copy link"); they're changed only here, as they're loaded. The desktop app loads http://
 * itself and never comes here.
 */
import { httpsOnly, isInsecureUrl, insecureUrlMessage } from './urlPolicy';
import { relay } from './vodRelay';

const KEEP_MS = 24 * 60 * 60 * 1000; // the relay's account links last a week
const ASK_TIMEOUT_MS = 20 * 1000;
const accounts = new Map(); // "server user pass" -> { at, promise of the relay's address for it }

const API_PATH = /^(.*)\/(player_api\.php|xmltv\.php)$/;
const CHANNEL_PATH = /^(.*)\/(live|timeshift)\/([^/]+)\/([^/]+)\/((?:\d+\/[\d:-]+\/)?\d+\.m3u8)$/;

/** An Xtream link's parts: { url (the server), user, pass, rest (what's asked of it) }. Null for other links. */
const partsOf = (link) => {
    let url;
    try { url = new URL(link); } catch { return null; }
    const api = url.pathname.match(API_PATH);
    if (api) {
        const query = new URLSearchParams(url.search);
        const [user, pass] = [query.get('username'), query.get('password')];
        query.delete('username');
        query.delete('password');
        return user && pass ? { url: url.origin + api[1], user, pass, rest: api[2] + (query.size ? `?${query}` : '') } : null;
    }
    const channel = url.pathname.match(CHANNEL_PATH);
    if (!channel) return null;
    const [, path, type, user, pass, rest] = channel;
    try {
        return { url: url.origin + path, user: decodeURIComponent(user), pass: decodeURIComponent(pass), rest: `${type}/${rest}` };
    } catch {
        return null; // a stray % in the login
    }
};

/** Whether this page can't load the link itself. */
export const needsRelay = (url) => httpsOnly && isInsecureUrl(url);

/** Whether an Xtream server can be used at all: on https://, or on http:// with a relay. */
export const canUseServer = (url) => !needsRelay(url) || !!relay;

/** Whether the link can be played from this page, through the relay if need be. */
export const canLoad = (url) => !needsRelay(url) || (!!relay && !!partsOf(url));

const askRelay = async ({ url, user, pass }) => {
    let response;
    try {
        // Sent as text/plain, so the browser doesn't send a preflight request first
        response = await fetch(`${relay}/account`, {
            method: 'POST', body: JSON.stringify({ url, user, pass }), signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
        });
    } catch {
        throw new Error('This provider uses http://, and the relay that loads it here couldn\'t be reached. Try again later');
    }
    const answer = await response.json().catch(() => null);
    if (response.ok && answer?.path) return relay + answer.path;
    throw new Error(response.status === 404
        ? 'This provider uses http://, and the relay needs updating before it can load it'
        : (answer?.error || `The relay returned HTTP ${response.status}`).replace(/\.$/, ''));
};

/** The address to load a link from: itself, or the relay's for an Xtream link on http://. Rejects when there's none. */
export const loadableUrl = async (link, what) => {
    if (!needsRelay(link)) return link;
    const parts = relay && partsOf(link);
    if (!parts) throw new Error(insecureUrlMessage(what));
    const key = JSON.stringify([parts.url, parts.user, parts.pass]);
    let account = accounts.get(key);
    if (!account || Date.now() - account.at > KEEP_MS) {
        account = { at: Date.now(), promise: askRelay(parts) };
        accounts.set(key, account);
        account.promise.catch(() => accounts.delete(key));
    }
    return `${await account.promise}/${parts.rest}`;
};

/** fetch() for the Xtream API, through the relay when the server is on http://. */
export const fetchProvider = async (link) => {
    const url = await loadableUrl(link, 'The Xtream server URL');
    const response = await fetch(url);
    // The relay passes on only good answers: anything else is its own, saying what went wrong
    if (url !== link && !response.ok) {
        const answer = await response.json().catch(() => null);
        throw new Error((answer?.error || `The relay returned HTTP ${response.status}`).replace(/\.$/, ''));
    }
    return response;
};
