// What the shared code expects from a browser and Hermes doesn't have. Imported before everything else.
import { randomUUID } from 'expo-crypto';
import { languageName, local, locale } from './native';

if (!global.crypto) global.crypto = {};
if (!global.crypto.randomUUID) global.crypto.randomUUID = randomUUID;

if (typeof global.localStorage === 'undefined') {
    // Too big for the 500 KB Apple allows, and quick to download again: only kept while the app runs
    const big = new Map();
    const BIG = new Set(['sxmChannels2']);
    global.localStorage = {
        getItem: (key) => (BIG.has(key) ? big.get(key) ?? null : local.get(key)),
        setItem: (key, value) => { if (BIG.has(key)) big.set(key, String(value)); else local.set(key, String(value)); },
        removeItem: (key) => { if (BIG.has(key)) big.delete(key); else local.set(key, null); },
    };
}

// Hermes on Android has no Intl.DisplayNames, which names the languages of sound and subtitles. Only languages are asked for
if (typeof Intl !== 'undefined' && !Intl.DisplayNames && languageName) {
    Intl.DisplayNames = class DisplayNames {
        of(code) { return languageName(String(code)) || undefined; }
    };
}

if (!global.navigator) global.navigator = {};
if (!global.navigator.language) {
    try { Object.defineProperty(global.navigator, 'language', { value: locale, configurable: true }); } catch { /* keep going without it */ }
}

if (typeof AbortSignal !== 'undefined' && !AbortSignal.timeout) {
    AbortSignal.timeout = (ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), ms);
        return controller.signal;
    };
}

// The shared code has the desktop app's main process download Google Drive and Dropbox playlists, to
// get round limits browsers have. There are none here, so they download directly.
const { parseCloudLink, cloudDownloadUrl, folderMessage, hostName } = require('../../src/utils/cloudPlaylist');
global.plexifyDesktop = {
    downloadCloudPlaylist: async (raw) => {
        const link = parseCloudLink(raw);
        if (!link) return { error: 'Only Google Drive and Dropbox file links can be loaded this way.' };
        if (link.folder) return { error: folderMessage(link) };
        try {
            const response = await fetch(String(cloudDownloadUrl(link)));
            const text = response.ok ? await response.text() : '';
            if (!response.ok || /^\s*<(!doctype|html)/i.test(text)) return { error: `${hostName(link)} didn't send the file. Check that anyone with the link can open it.` };
            return { text };
        } catch {
            return { error: `${hostName(link)} couldn't be reached. Check your internet connection.` };
        }
    },
};
