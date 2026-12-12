/**
 * SiriusXM channel details for radio stations: artwork for those the playlist gives no logo,
 * and the channel's number, genres and xmplaylist id (for what's on now, see sxmNowPlaying.js).
 *
 * Source: xmplaylist.com's public channel list. It is unofficial (SiriusXM has no public API),
 * so it may change or disappear; when it can't be reached, stations keep the plain radio icon.
 * The desktop app asks xmplaylist directly; the web app goes through /api/sxm-channels, because
 * xmplaylist doesn't allow requests from web pages (no CORS).
 */
import { isElectron, httpsOnly } from './urlPolicy.js';

export const SXM_STATIONS_URL = 'https://xmplaylist.com/api/station';

const CACHE_KEY = 'sxmChannels2'; // 2: channels carry deeplink and genres too
const OLD_CACHE_KEYS = ['sxmChannels'];
const CACHE_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;

// Same idea as RADIO_GROUP in the store: SiriusXM in the station's name or category
const SXM = /sirius\s?xm|\bsxm\b/i;
export const looksLikeSiriusXm = (station) => !!station && (SXM.test(station.name || '') || SXM.test(station.group || ''));

/**
 * Keeps what the app needs from xmplaylist's answer, https images only:
 * [{ name, number, imageUrl, deeplink, genres }]. deeplink is the channel's id in xmplaylist's
 * play feed; genres are its lower-case genre ids ("pop", "hiphop", ...).
 */
export const slimChannels = (json) => (Array.isArray(json?.results) ? json.results : [])
    .filter((c) => c && typeof c.name === 'string' && typeof c.imageUrl === 'string' && /^https:\/\//i.test(c.imageUrl))
    .map((c) => ({
        name: c.name,
        number: c.number == null ? null : String(c.number),
        imageUrl: c.imageUrl,
        deeplink: typeof c.deeplink === 'string' ? c.deeplink : null,
        genres: Array.isArray(c.genres) ? c.genres.filter((g) => typeof g === 'string' && g).slice(0, 4) : [],
    }));

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * "Radio: SiriusXM Hits 1" -> "siriusxmhits1". Drops labels providers put in front of the name
 * ("Radio:", "SXM |", "US:", ...) and an "(SXM)" style tag at the end.
 */
export const normalizeStationName = (name) => {
    let s = String(name || '').trim();
    for (let i = 0; i < 3; i++) {
        const next = s.replace(/^(?:radio|sirius\s?xm|sxm|xm|usa?|us\s*sxm|music)\s*[:|\-–]\s*/i, '');
        if (next === s) break;
        s = next;
    }
    s = s.replace(/\s*[([]\s*(?:sirius\s?xm|sxm|xm|radio)\s*[)\]]\s*$/i, '');
    return squash(s);
};

// "SiriusXM Hits 1" and "SXM Hits 1" both become "hits1", for providers that shorten the brand
const withoutBrand = (key) => key.replace(/^(?:siriusxm|sirius|sxm)/, '');

let index = null; // { exact, loose }: Maps of normalized name -> channel
let version = 0;
let loading = null;
const listeners = new Set();

const buildIndex = (channels) => {
    const exact = new Map();
    const loose = new Map();
    for (const c of channels) {
        const key = squash(c.name);
        if (!key) continue;
        if (!exact.has(key)) exact.set(key, c);
        const short = withoutBrand(key);
        // A shortened name that two channels share would be a guess, so it isn't used
        if (short) loose.set(short, loose.has(short) && loose.get(short)?.imageUrl !== c.imageUrl ? null : c);
    }
    index = { exact, loose };
    version++;
    listeners.forEach((l) => l());
};

const readCache = () => {
    try {
        const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        return saved && Array.isArray(saved.channels) ? saved : null;
    } catch {
        return null;
    }
};

const download = async () => {
    const response = isElectron
        ? await fetch(SXM_STATIONS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
        // ?v=2: answers browsers and Vercel kept from before channels carried ids and genres aren't reused
        : await fetch('/api/sxm-channels?v=2', { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`SiriusXM channel list: ${response.status}`);
    const json = await response.json();
    // The desktop app gets xmplaylist's full answer, the web function an already slim array
    return Array.isArray(json) ? slimChannels({ results: json }) : slimChannels(json);
};

// The SiriusXM logos the app showed, so the next start can load them before the tiles appear
const SHOWN_KEY = 'sxmShownLogos';
const MAX_SHOWN = 240; // the Radio tab draws 240 stations at a time
let shown = new Set();
let saveTimer = null;
const preloaded = []; // keeps the preloaded images alive

// Only in the app (the web function imports this file too):
if (typeof window !== 'undefined') {
    // Use the saved list from the first render, so logos don't pop in after the radio icons
    const cached = readCache();
    if (cached?.channels.length) buildIndex(cached.channels);
    // Start loading last time's logos now, while the playlist is still loading. Then they're
    // ready (and drawn at once) when the tiles appear. They're a couple of kB each and cached.
    try {
        const saved = JSON.parse(localStorage.getItem(SHOWN_KEY) || '[]');
        shown = new Set(saved.filter((url) => typeof url === 'string' && /^https:\/\//i.test(url)).slice(-MAX_SHOWN));
    } catch { /* nothing saved */ }
    for (const url of shown) {
        const img = new Image();
        img.src = url;
        preloaded.push(img);
    }
}

/** Remembers a SiriusXM logo that was shown, to preload it the next time the app starts. */
export const rememberSiriusXmLogo = (url) => {
    if (!url || shown.has(url)) return;
    shown.add(url);
    if (shown.size > MAX_SHOWN) shown = new Set([...shown].slice(-MAX_SHOWN));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        try { localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown])); } catch { /* storage full */ }
    }, 2000);
};

/** Loads the channel list once per session: from a cache under a day old, otherwise from the web. */
export const loadSiriusXmChannels = () => {
    if (loading) return loading;
    loading = (async () => {
        const cached = readCache();
        if (!index && cached?.channels.length) buildIndex(cached.channels);
        if (cached && Date.now() - cached.at < CACHE_MS) return;
        try {
            const channels = await download();
            if (!channels.length) return;
            buildIndex(channels);
            // A web function answer cached before channels carried ids isn't kept, so it's asked again next time
            if (!channels.some((c) => c.deeplink)) return;
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), channels }));
                OLD_CACHE_KEYS.forEach((k) => localStorage.removeItem(k));
            } catch { /* storage full */ }
        } catch {
            // xmplaylist is down or slow: keep the older list if there is one, else the radio icons stay
        }
    })();
    return loading;
};

/**
 * The SiriusXM channel a station plays, { name, number, imageUrl, deeplink, genres }, or null
 * (not SiriusXM, no match, or the list isn't loaded).
 */
export const siriusXmChannelFor = (station) => {
    if (!index || !looksLikeSiriusXm(station)) return null;
    const key = normalizeStationName(station.name);
    if (!key) return null;
    return index.exact.get(key) || index.loose.get(withoutBrand(key)) || null;
};

/** The SiriusXM artwork for a station, or null. */
export const siriusXmLogoFor = (station) => siriusXmChannelFor(station)?.imageUrl || null;

/**
 * The logos to try for a station, best first: the playlist's own, then the SiriusXM artwork.
 * On the web an http:// logo goes last, when there's SiriusXM artwork to show instead: browsers
 * switch it to https://, which providers' SiriusXM image server doesn't support, so it fails
 * first and the artwork only arrives after it (a few tiles at a time).
 */
export const stationLogos = (station, sxmLogo) => {
    const own = station?.logo;
    if (sxmLogo && own && httpsOnly && /^http:\/\//i.test(own)) return [sxmLogo, own];
    return [own, sxmLogo].filter(Boolean);
};

// xmplaylist's genre ids, as the Radio tab shows them
const GENRE_LABELS = {
    pop: 'Pop', rock: 'Rock', hiphop: 'Hip-Hop', country: 'Country', dance: 'Dance', jazz: 'Jazz',
    world: 'World', canadian: 'Canadian', comedy: 'Comedy', christian: 'Christian', kids: 'Kids', holiday: 'Holiday',
};
export const genreLabel = (id) => GENRE_LABELS[id] || String(id).replace(/^./, (c) => c.toUpperCase());

export const subscribeSiriusXm = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};
export const siriusXmVersion = () => version;
