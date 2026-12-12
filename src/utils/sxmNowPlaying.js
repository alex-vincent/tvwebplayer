/**
 * What every SiriusXM channel is playing now, for the Radio tab's station cards.
 *
 * Source: xmplaylist.com's play feed, the last 1,000 plays across all channels (about the last
 * 20 minutes), so one request covers nearly every channel. Like the channel list (siriusxm.js) it
 * is unofficial and may change; when it can't be reached, cards show the channel's genre instead.
 * xmplaylist allows 60 requests a minute and caches the feed for two minutes, so it's asked at
 * most every two minutes, and only while the Radio tab is open and the window is visible.
 * The desktop app asks xmplaylist directly; the web app goes through /api/sxm-now-playing, which
 * also slims the 1.4 MB feed down to a few kB.
 */
import { isElectron } from './urlPolicy.js';

export const SXM_FEED_URL = 'https://xmplaylist.com/api/feed';

const REFRESH_MS = 2 * 60 * 1000;
const TIMEOUT_MS = 10000;
// A song older than this is probably over: the channel may be on a talk break or the feed behind
const CURRENT_MS = 12 * 60 * 1000;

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
let inFlight = null;
let lastFetch = 0;

const download = async () => {
    const response = await fetch(isElectron ? SXM_FEED_URL : '/api/sxm-now-playing', { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`SiriusXM feed: ${response.status}`);
    const json = await response.json();
    // The desktop app gets xmplaylist's full feed, the web function an already slim one
    return Array.isArray(json?.results) ? slimFeed(json) : json;
};

const refresh = () => {
    if (inFlight || document.hidden || Date.now() - lastFetch < REFRESH_MS - 5000) return inFlight;
    lastFetch = Date.now();
    inFlight = download()
        .then((next) => {
            if (!next || typeof next !== 'object') return;
            plays = next;
            version++;
            listeners.forEach((l) => l());
        })
        .catch(() => { /* xmplaylist is down or slow: keep what we have */ })
        .finally(() => { inFlight = null; });
    return inFlight;
};

const onVisible = () => { if (!document.hidden) refresh(); };

/** Starts keeping the feed fresh; the returned function stops it (once nothing else needs it). */
export const startSxmNowPlaying = () => {
    if (users++ === 0) {
        refresh();
        timer = setInterval(refresh, REFRESH_MS);
        document.addEventListener('visibilitychange', onVisible);
    }
    return () => {
        if (--users > 0) return;
        clearInterval(timer);
        timer = null;
        document.removeEventListener('visibilitychange', onVisible);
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
