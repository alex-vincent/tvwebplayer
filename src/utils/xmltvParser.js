/**
 * EPG helpers: loading XMLTV (in a worker) and looking up programmes.
 */
import EpgWorker from './epgWorker.js?worker&inline';
import { isElectron } from './urlPolicy';
import { loadableUrl } from './providerRelay';
import { catchupDays } from './catchup';

const HOUR = 60 * 60 * 1000;
// Channels with catch-up keep this much of their past guide, so earlier games can be found on them
const CATCHUP_GUIDE_MS = 4 * 24 * HOUR;

/** Keys a channel may be listed under in an XMLTV file. */
const channelKeys = (channel) => {
    const keys = [];
    if (channel.epgId) keys.push(String(channel.epgId));
    if (channel.id != null && channel.id !== '') keys.push(String(channel.id));
    if (channel.tvgName) keys.push(channel.tvgName); // M3U tvg-name
    if (channel.name) keys.push(channel.name, channel.name.toLowerCase(), channel.name.toUpperCase());
    return keys;
};

// The guide's size last time, per guide URL, so the next download's percent can go by it
// (servers that compress as they send only give the compressed size)
const SIZE_KEY = 'epg-download-size';
const urlHash = (url) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(36);
};
const readSizes = () => {
    try { return JSON.parse(localStorage.getItem(SIZE_KEY)) || {}; } catch { return {}; }
};
const saveSize = (url, bytes) => {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify({ ...readSizes(), [urlHash(url)]: bytes })); } catch { /* private mode */ }
};

// Guides whose server doesn't let this site read them, so they're fetched by the app's server
// (api/epg.js) straight away next time, per guide URL
const VIA_SERVER_KEY = 'epg-via-server';
const readViaServer = () => {
    try { return JSON.parse(localStorage.getItem(VIA_SERVER_KEY)) || {}; } catch { return {}; }
};
const saveViaServer = (url, on) => {
    const all = readViaServer();
    if (!!all[urlHash(url)] === on) return;
    if (on) all[urlHash(url)] = 1;
    else delete all[urlHash(url)];
    try { localStorage.setItem(VIA_SERVER_KEY, JSON.stringify(all)); } catch { /* private mode */ }
};

// The web app's guide fetcher, a Cloudflare Worker (workers/epg-proxy) set by VITE_EPG_PROXY_URL at
// build time. The desktop app reads any server directly, so it never uses it.
const proxyUrl = () => (!isElectron && import.meta.env.VITE_EPG_PROXY_URL) || null;

/**
 * Download and parse an XMLTV file in a background worker.
 * Keeps only the given channels and programmes from 2h ago to 36h ahead (4 days ago for channels
 * with catch-up, whose past programmes can still be played).
 * @param {(progress: { percent: number }) => void} [onProgress] called as it downloads and reads
 * @returns {Promise<Object>} { channelKey: [{ title, description, startMs, endMs }] }
 */
export const loadEPG = async (url, channels = [], onProgress) => {
    const from = await loadableUrl(url, 'The EPG URL');
    const relayed = from !== url;

    const keys = [...new Set(channels.flatMap(channelKeys))];
    const pastKeys = [...new Set(channels.filter((c) => catchupDays(c) > 0).flatMap(channelKeys))];
    const now = Date.now();

    return new Promise((resolve, reject) => {
        const worker = new EpgWorker();
        worker.onmessage = (event) => {
            if (event.data.progress) {
                onProgress?.(event.data.progress);
                return;
            }
            worker.terminate();
            // Remember the route that worked; forget it when it failed, so next time tries direct again
            if (!relayed) saveViaServer(url, !!event.data.proxied && !!event.data.ok);
            if (event.data.ok) {
                if (event.data.bytes) saveSize(url, event.data.bytes);
                console.log(`EPG loaded: ${Object.keys(event.data.data).length} channels, ${event.data.programmes} programmes`);
                resolve(event.data.data);
            } else {
                reject(new Error(event.data.error));
            }
        };
        worker.onerror = (event) => {
            worker.terminate();
            reject(new Error(event.message || 'EPG worker failed'));
        };
        worker.postMessage({
            url: from, keys, from: now - 2 * HOUR, to: now + 36 * HOUR, pastKeys, pastFrom: now - CATCHUP_GUIDE_MS,
            expectedBytes: readSizes()[urlHash(url)] || 0,
            proxyUrl: relayed ? null : proxyUrl(), viaServer: !!readViaServer()[urlHash(url)],
        });
    });
};

/** A loadEPG progress report as "42%". */
export const formatEpgProgress = (progress) => (progress ? `${Math.min(100, progress.percent)}%` : '');

/** Finds a channel's programmes using the same keys the loader keeps. */
export const findProgrammes = (xmltvData, channel) => {
    if (!xmltvData) return null;
    for (const key of channelKeys(channel)) {
        const list = xmltvData[key];
        if (list && list.length) return list;
    }
    return null;
};

/**
 * Get current and next programmes from a sorted programme list.
 * @returns {{ current: object|null, next: object|null }}
 */
export const getCurrentAndNextProgram = (programmes, now = Date.now()) => {
    if (!programmes || programmes.length === 0) {
        return { current: null, next: null };
    }

    for (let i = 0; i < programmes.length; i++) {
        const p = programmes[i];
        if (p.startMs <= now && p.endMs > now) {
            return { current: p, next: programmes[i + 1] || null };
        }
        if (p.startMs > now) {
            return { current: null, next: p };
        }
    }
    return { current: null, next: null };
};

/** Formats epoch ms as a local time, e.g. "10:30 PM". */
export const formatProgramTime = (ms) =>
    Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
