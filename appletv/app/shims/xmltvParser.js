/** The website's src/utils/xmltvParser.js for Apple TV: the guide is downloaded and read natively (GuideParser.swift). */
import { loadGuide } from '../native';
import { catchupDays } from '../../../src/utils/catchup';

const HOUR = 60 * 60 * 1000;
const CATCHUP_GUIDE_MS = 4 * 24 * HOUR;
const SIZE_KEY = 'epg-download-size';

/** Keys a channel may be listed under in an XMLTV file. */
const channelKeys = (channel) => {
    const keys = [];
    if (channel.epgId) keys.push(String(channel.epgId));
    if (channel.id != null && channel.id !== '') keys.push(String(channel.id));
    if (channel.tvgName) keys.push(channel.tvgName);
    if (channel.name) keys.push(channel.name, channel.name.toLowerCase(), channel.name.toUpperCase());
    return keys;
};

export const loadEPG = async (url, channels = [], onProgress) => {
    const now = Date.now();
    const { data, bytes } = await loadGuide({
        url,
        keys: [...new Set(channels.flatMap(channelKeys))],
        from: now - 2 * HOUR,
        to: now + 36 * HOUR,
        pastKeys: [...new Set(channels.filter((c) => catchupDays(c) > 0).flatMap(channelKeys))],
        pastFrom: now - CATCHUP_GUIDE_MS,
        expectedBytes: Number(localStorage.getItem(SIZE_KEY)) || 0,
    }, onProgress);
    localStorage.setItem(SIZE_KEY, String(bytes));
    return data;
};

export const findProgrammes = (xmltvData, channel) => {
    if (!xmltvData) return null;
    for (const key of channelKeys(channel)) {
        const list = xmltvData[key];
        if (list && list.length) return list;
    }
    return null;
};

export const getCurrentAndNextProgram = (programmes, now = Date.now()) => {
    for (let i = 0; i < (programmes?.length || 0); i++) {
        const p = programmes[i];
        if (p.startMs <= now && p.endMs > now) return { current: p, next: programmes[i + 1] || null };
        if (p.startMs > now) return { current: null, next: p };
    }
    return { current: null, next: null };
};

export const formatProgramTime = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
