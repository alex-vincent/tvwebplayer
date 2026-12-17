/**
 * The website's src/utils/idbStorage.js for Apple TV. Everything is a JSON file in the caches
 * folder, which tvOS may empty when it needs room. So the parts of the saved state that can't be
 * downloaded again are kept twice: logins in the keychain, favorites and history in UserDefaults,
 * and put back when the file is gone. Channels, guides and catalogs then load again from the provider.
 */
import { files, local, secret } from '../native';
import { breather } from '../slowly';

// A movie library can be 130,000 titles, which would stop the app for a moment to read or write in one go. Something with
// that many `items` is a file of lines instead: this mark, the rest of it, then its items some at a time
const IN_LINES = '#lines';
const LINE = 1000; // items

const readLines = async (text) => {
    const pause = breather();
    let at = IN_LINES.length + 1;
    const next = () => {
        const end = text.indexOf('\n', at);
        const line = text.slice(at, end < 0 ? text.length : end);
        at = end < 0 ? text.length : end + 1;
        return JSON.parse(line);
    };
    const { count, ...value } = next();
    const items = [];
    while (at < text.length) {
        for (const item of next()) items.push(item);
        await pause();
    }
    if (items.length !== count) throw new Error('cut short');
    return { ...value, items };
};

const writeLines = async ({ items, ...value }) => {
    const pause = breather();
    const lines = [IN_LINES, JSON.stringify({ ...value, count: items.length })];
    for (let i = 0; i < items.length; i += LINE) {
        lines.push(JSON.stringify(items.slice(i, i + LINE)));
        await pause();
    }
    return lines.join('\n');
};

export const idbGet = async (key) => {
    const text = await files.read(key);
    if (text == null) return undefined;
    try { return text.startsWith(IN_LINES) ? await readLines(text) : JSON.parse(text); } catch { return undefined; } // cut short: as if it weren't there
};
export const idbSet = async (key, value) => files.write(key, value?.items?.length > LINE ? await writeLines(value) : JSON.stringify(value));
export const idbDel = (key) => files.remove(key);

const pick = (state, keys) => Object.fromEntries(keys.filter((k) => state[k] !== undefined).map((k) => [k, state[k]]));

// Per saved store: what's kept for good, and where
const KEPT = {
    'iptv-player-storage': {
        secrets: ['playlists', 'activePlaylistId', 'xtreamCredentials', 'stalkerCredentials', 'customEpgUrl'],
        plain: ['favorites', 'hiddenGroups', 'groupOrder', 'radioFavorites', 'radioRecent'],
    },
    'iptv-vod': {
        secrets: ['mediaServers', 'stremioAddons'],
        plain: ['playlistId', 'progress', 'myList', 'hiddenResume', 'discover', 'betterPosters', 'vodEnabled', 'sportsEnabled', 'radioEnabled'],
    },
    'iptv-sports': { secrets: [], plain: ['followed', 'hiddenLeagues', 'hiddenGames'] },
};
const PLAIN_MAX = 180 * 1024; // of the 500 KB Apple allows the whole app

/** Plain parts as text, with the oldest watch history left out when it's too much. */
const plainText = (parts) => {
    let text = JSON.stringify(parts);
    while (text.length > PLAIN_MAX && Object.keys(parts.progress || {}).length) {
        const entries = Object.entries(parts.progress).sort(([, a], [, b]) => b.updated - a.updated);
        parts = { ...parts, progress: Object.fromEntries(entries.slice(0, Math.floor(entries.length / 2))) };
        text = JSON.stringify(parts);
    }
    return text.length <= PLAIN_MAX ? text : null;
};

const lastKept = new Map(); // key -> text, so an unchanged part isn't written again
const keep = (name, { state, version }) => {
    const kept = KEPT[name];
    if (!kept) return;
    const write = (key, text, to) => {
        if (text == null || lastKept.get(key) === text) return;
        lastKept.set(key, text);
        to.set(key, text);
    };
    write(`kept|${name}`, JSON.stringify({ version, state: pick(state, kept.secrets) }), secret);
    write(`kept|${name}`.concat('|plain'), plainText(pick(state, kept.plain)), local);
};

/** The parts kept for good, as a saved state; null on a first start. */
const restore = (name) => {
    if (!KEPT[name]) return null;
    try {
        const saved = JSON.parse(secret.get(`kept|${name}`) || 'null');
        const plain = JSON.parse(local.get(`kept|${name}|plain`) || 'null');
        return saved || plain ? { version: saved?.version, state: { ...plain, ...saved?.state } } : null;
    } catch {
        return null;
    }
};

const pending = new Map();
let flushTimer = null;

// Every change to a store asks to save it, most of them to parts that aren't saved (the channel playing, the
// category shown). Writing out 20,000 channels each time would make changing channel stutter.
const lastAsked = new Map(); // name -> state
const unchanged = (name, state) => {
    const last = lastAsked.get(name);
    lastAsked.set(name, state);
    return !!last && Object.keys(state).every((k) => Object.is(state[k], last[k]));
};

export const flushPersistStorage = async () => {
    clearTimeout(flushTimer);
    flushTimer = null;
    const entries = [...pending.entries()];
    pending.clear();
    await Promise.all(entries.map(([name, value]) => {
        keep(name, value);
        return idbSet(name, value).catch((err) => console.warn('Failed to save state:', err));
    }));
};

export const idbPersistStorage = {
    getItem: async (name) => {
        try {
            const value = await idbGet(name);
            if (value != null) return value;
        } catch (err) {
            console.warn('Failed to load saved state:', err);
        }
        return restore(name);
    },
    setItem: (name, value) => {
        if (unchanged(name, value.state)) return;
        pending.set(name, value);
        clearTimeout(flushTimer);
        flushTimer = setTimeout(flushPersistStorage, 600);
    },
    removeItem: async (name) => {
        pending.delete(name);
        await idbDel(name).catch(() => {});
    },
};

export const requestPersistentStorage = async () => false;
export const isStoragePersistent = async () => null;
