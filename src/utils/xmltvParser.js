/**
 * EPG helpers: loading XMLTV (in a worker) and looking up programmes.
 */
import EpgWorker from './epgWorker.js?worker&inline';
import { requireHttps } from './urlPolicy';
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

/**
 * Download and parse an XMLTV file in a background worker.
 * Keeps only the given channels and programmes from 2h ago to 36h ahead (4 days ago for channels
 * with catch-up, whose past programmes can still be played).
 * @returns {Promise<Object>} { channelKey: [{ title, description, startMs, endMs }] }
 */
export const loadEPG = (url, channels = []) => {
    requireHttps(url, 'The EPG URL');

    const keys = [...new Set(channels.flatMap(channelKeys))];
    const pastKeys = [...new Set(channels.filter((c) => catchupDays(c) > 0).flatMap(channelKeys))];
    const now = Date.now();

    return new Promise((resolve, reject) => {
        const worker = new EpgWorker();
        worker.onmessage = (event) => {
            worker.terminate();
            if (event.data.ok) {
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
        worker.postMessage({ url, keys, from: now - 2 * HOUR, to: now + 36 * HOUR, pastKeys, pastFrom: now - CATCHUP_GUIDE_MS });
    });
};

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
