/**
 * Playing Xtream movies and episodes that sit on an http:// server, in the web app.
 *
 * Providers usually redirect a title's https:// link to an http:// streaming server, which the
 * browser refuses to load from this page. The relay (relay/ in this repo, on a VPS, set by
 * VITE_VOD_RELAY_URL at build time) fetches the file instead and passes it on over https://. Only
 * links the browser refuses go through it; the desktop app loads http:// itself and never does.
 */
import { isElectron, linkBlocked } from './urlPolicy';

/** The relay's address, or null without one (always in the desktop app). */
export const relay = (!isElectron && import.meta.env.VITE_VOD_RELAY_URL?.trim().replace(/\/+$/, '')) || null;

const OPEN_TIMEOUT_MS = 40 * 1000;
const KEEP_MS = 6 * 60 * 60 * 1000; // the relay's links last 12 hours: one kept this long still has a film's time left
const relayed = new Map(); // link -> { at, promise of the relay's link }

const askRelay = async (url) => {
    let response;
    try {
        // Sent as text/plain, so the browser doesn't send a preflight request first
        response = await fetch(`${relay}/open`, { method: 'POST', body: JSON.stringify({ url }), signal: AbortSignal.timeout(OPEN_TIMEOUT_MS) });
    } catch {
        throw new Error('The relay couldn\'t be reached.');
    }
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer?.path) throw new Error(answer?.error || `The relay returned HTTP ${response.status}.`);
    return relay + answer.path;
};

const throughRelay = (url) => {
    const kept = relayed.get(url);
    if (kept && Date.now() - kept.at < KEEP_MS) return kept.promise;
    const promise = askRelay(url).catch((err) => { relayed.delete(url); throw err; });
    relayed.set(url, { at: Date.now(), promise });
    return promise;
};

/**
 * The link this page can load the file from: { url } (the link itself, or the relay's), or
 * { url, blocked: true, reason } when it can't. `reason` is the relay's, null when there's none.
 */
export const reachableLink = async (url) => {
    if (!relayed.has(url) && !(await linkBlocked(url))) return { url };
    if (!relay) return { url, blocked: true, reason: null };
    try {
        return { url: await throughRelay(url) };
    } catch (err) {
        console.warn('Could not play it through the relay:', err.message);
        return { url, blocked: true, reason: err.message };
    }
};
