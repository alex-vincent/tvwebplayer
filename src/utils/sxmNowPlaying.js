/**
 * What every SiriusXM channel is playing now, for the Radio tab's station cards.
 *
 * Source: xmplaylist.com's play feed, the last 1,000 plays across all channels (about the last
 * 20 minutes), so one request covers nearly every channel. Like the channel list (siriusxm.js) it
 * is unofficial and may change; when it can't be reached, cards show the channel's genre instead.
 * xmplaylist allows 60 requests a minute and caches the feed for two minutes, so asking more often
 * only gets the same copy back. Instead it's asked again just after the copy it sent goes stale
 * (its Cache-Control max-age minus its Age), when xmplaylist makes a new one: so songs show up
 * at most about two minutes late, a minute on average, for one download every two minutes.
 * Only while the Radio tab is open and the window is visible.
 * The desktop app asks xmplaylist directly; the web app goes through /api/sxm-now-playing, which
 * also slims the 1.4 MB feed down to a few kB.
 */
import { isElectron } from './urlPolicy.js';
import { onPageVisibility, pageHidden } from './pageVisibility.js';

export const SXM_FEED_URL = 'https://xmplaylist.com/api/feed';

// Never sooner or later than this after a download, whatever the copy says about itself
const MIN_WAIT_MS = 15 * 1000;
const MAX_WAIT_MS = 2 * 60 * 1000;
// Asking a moment after the copy goes stale, so the cache in between has let it go too
const SLACK_MS = 3000;
const RETRY_MS = 60 * 1000;
const TIMEOUT_MS = 10000;
// A song older than this is probably over: the channel may be on a talk break or the feed behind
const CURRENT_MS = 12 * 60 * 1000;

/**
 * Seconds until a response's cached copy goes stale: its Cache-Control max-age less its Age
 * (how long a cache has held it), or null when it doesn't say. May be 0 or less.
 */
export const secondsFresh = (headers) => {
    const maxAge = /(?:^|[\s,])max-age=(\d+)/i.exec(headers.get('cache-control') || '');
    if (!maxAge) return null;
    const age = Number.parseInt(headers.get('age'), 10);
    return Number(maxAge[1]) - (Number.isFinite(age) ? age : 0);
};

const text = (s) => (typeof s === 'string' ? s.trim() : '');

/**
 * The newest play for each channel in xmplaylist's feed:
 * { [deeplink]: { title, artist, art, at } }, where at is when the song started (ms) and art
 * is a 300 px https cover, or null.
 */
export const slimFeed = (json) => {
    const byChannel = {};
    for (const play of Array.isArray(json?.results) ? json.results : []) {
        const channel = text(play?.channelId);
        const title = text(play?.track?.title);
        const at = Date.parse(play?.timestamp);
        if (!channel || !title || !Number.isFinite(at)) continue;
        if (byChannel[channel] && byChannel[channel].at >= at) continue;
        const artists = Array.isArray(play.track.artists) ? play.track.artists.map(text).filter(Boolean) : [];
        const art = text(play.spotify?.albumImageMedium);
        byChannel[channel] = { title, artist: artists.join(', '), art: /^https:\/\//i.test(art) ? art : null, at };
    }
    return byChannel;
};

let plays = {};
let version = 0;
const listeners = new Set();
let users = 0;
let timer = null;
let stopWatching = null;
let inFlight = null;
let nextAt = 0; // when the copy we have goes stale, so it's worth asking again

const download = async () => {
    const response = await fetch(isElectron ? SXM_FEED_URL : '/api/sxm-now-playing', { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`SiriusXM feed: ${response.status}`);
    const fresh = secondsFresh(response.headers);
    const json = await response.json();
    // The desktop app gets xmplaylist's full feed, the web function an already slim one
    return { next: Array.isArray(json?.results) ? slimFeed(json) : json, fresh };
};

const refresh = () => {
    if (inFlight || pageHidden() || Date.now() < nextAt) return inFlight;
    nextAt = Date.now() + RETRY_MS; // if it fails
    inFlight = download()
        .then(({ next, fresh }) => {
            const wait = fresh === null ? MAX_WAIT_MS : fresh * 1000 + SLACK_MS;
            nextAt = Date.now() + Math.min(Math.max(wait, MIN_WAIT_MS), MAX_WAIT_MS);
            if (!next || typeof next !== 'object') return;
            plays = next;
            version++;
            listeners.forEach((l) => l());
        })
        .catch(() => { /* xmplaylist is down or slow: keep what we have */ })
        .finally(() => { inFlight = null; });
    return inFlight;
};

// Refreshes when due, then waits for the next time it will be
const tick = () => {
    clearTimeout(timer);
    timer = null;
    if (!users || pageHidden()) return; // onVisible picks it up again
    Promise.resolve(refresh()).finally(() => {
        if (!users || pageHidden() || inFlight) return;
        clearTimeout(timer);
        timer = setTimeout(tick, Math.max(nextAt - Date.now(), 1000));
    });
};

const onVisible = () => { if (!pageHidden()) tick(); };

/** Starts keeping the feed fresh; the returned function stops it (once nothing else needs it). */
export const startSxmNowPlaying = () => {
    if (users++ === 0) {
        tick();
        stopWatching = onPageVisibility(onVisible);
    }
    return () => {
        if (--users > 0) return;
        clearTimeout(timer);
        timer = null;
        stopWatching?.();
    };
};

/** What a channel (by xmplaylist deeplink) is playing now, { title, artist, art, at }, or null. */
export const sxmNowPlayingFor = (deeplink) => {
    const play = deeplink ? plays[deeplink] : null;
    return play && Date.now() - play.at < CURRENT_MS ? play : null;
};

export const subscribeSxmNowPlaying = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
export const sxmNowPlayingVersion = () => version;
