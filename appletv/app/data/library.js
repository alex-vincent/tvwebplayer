/**
 * Every movie and series in the library, indexed for matching lists against it: the website's
 * src/utils/libraryIndex.js, kept for the whole app rather than one page, and built a little at a
 * time. A library can pass 50,000 titles, and an Apple TV would stop answering the remote meanwhile.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { buildSources } from '../../../src/utils/vodSources';
import { cleanTitle, mergeVersions, titleKey } from '../../../src/utils/vodTitles';
import { matcher, rankTitles } from '../../../src/utils/searchMatch';
import { useStore } from '../../../src/store/useStore';
import { useVodStore } from '../../../src/store/useVodStore';
import { breather } from '../slowly';

/**
 * Unlike the website's, only titles with no TMDB id are found by name: working out the plain names of a big library takes
 * many times longer than all the rest, and the lists have ids to find the others by.
 */
export const buildIndexSlowly = async (lists, cancelled = () => false) => {
    const byTmdb = new Map();
    const byTitle = new Map();
    const byKey = new Map();
    const items = lists.flat();
    const add = (map, key, item) => { const list = map.get(key); if (list) list.push(item); else map.set(key, [item]); };
    const pause = breather();
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        byKey.set(`${item.source || 'xtream'}|${item.id}`, item);
        if (item.tmdb) {
            add(byTmdb, item.tmdb, item);
        } else {
            const { title, year: nameYear } = cleanTitle(item.name);
            const year = item.year || nameYear;
            if (year) add(byTitle, `${titleKey(title)}|${year}`, item);
        }
        if (i % 50 === 0) {
            await pause();
            if (cancelled()) return null;
        }
    }
    return { byTmdb, byTitle, byKey, items, size: items.length };
};

const EMPTY = { index: null, loading: true, errors: [] };
const useLibraryStore = create(() => ({ movie: EMPTY, series: EMPTY, sources: [] }));

const signatureOf = (creds, servers, addons) => JSON.stringify([
    creds && [creds.url, creds.user, creds.pass],
    servers.map((s) => [s.id, s.url, !!s.off, s.profileId, s.userId]), // not the tokens: Silo renews those
    addons.map((a) => [a.id, a.updated]),
]);

const running = { movie: null, series: null }; // type -> { signature, at, savedOnly }
const STALE_MS = 6 * 60 * 60 * 1000;
const built = {}; // type -> { lists, index }: the same catalogs aren't indexed again

/** `savedOnly`: just what's on this Apple TV, with nothing asked of the provider or servers. */
const load = async (type, signature, savedOnly = false) => {
    const run = { signature, at: Date.now(), savedOnly };
    running[type] = run;
    const cancelled = () => running[type] !== run;
    const { sources } = useLibraryStore.getState();
    const lists = {};
    const errors = [];
    const waiting = new Set(sources.map((s) => s.id));
    const set = (patch) => !cancelled() && useLibraryStore.setState((s) => ({ [type]: { ...s[type], ...patch } }));
    set({ loading: waiting.size > 0, errors: [] });

    // One build at a time; what arrives meanwhile is in the next
    let building = false;
    let dirty = false;
    const rebuild = async () => {
        dirty = true;
        if (building) return;
        building = true;
        while (dirty && !cancelled()) {
            dirty = false;
            const now = sources.map((s) => lists[s.id]).filter(Boolean);
            const last = built[type];
            const same = last?.lists.length === now.length && now.every((l, i) => l === last.lists[i]);
            const index = same ? last.index : await buildIndexSlowly(now, cancelled);
            if (index) { built[type] = { lists: now, index }; set({ index }); }
        }
        building = false;
    };
    await Promise.all(sources.map(async (source) => {
        const saved = await source.saved?.(type).catch(() => null);
        if (saved && !lists[source.id]) { lists[source.id] = saved; waiting.delete(source.id); await rebuild(); set({ loading: waiting.size > 0 }); }
        if (savedOnly) return;
        try {
            const items = source.all ? await source.all(type) : [];
            if (items !== lists[source.id]) { lists[source.id] = items; await rebuild(); }
        } catch (err) {
            if (!saved) errors.push(`${source.label}: ${err.message || 'failed'}`);
        }
        waiting.delete(source.id);
        set({ loading: waiting.size > 0, errors: [...errors] });
    }));
};

/** { index, loading, errors, sources } for a type, loading it the first time it's asked for. */
export const useLibrary = (type) => {
    const creds = useStore((s) => s.xtreamCredentials);
    const servers = useVodStore((s) => s.mediaServers);
    const addons = useVodStore((s) => s.stremioAddons);
    useEffect(() => { ensureLibrary(type); }, [type, creds, servers, addons]);
    const state = useLibraryStore((s) => s[type]);
    const sources = useLibraryStore((s) => s.sources);
    return { ...state, sources };
};

/** The library as it is now, outside a component; null until it has loaded. */
export const libraryIndex = (type) => useLibraryStore.getState()[type].index;

let sourcesFor = null;
/** Has the sources of what's signed in to now; what was loaded from others goes. Gives their signature. */
const currentSources = () => {
    const { mediaServers, stremioAddons } = useVodStore.getState();
    const creds = useStore.getState().xtreamCredentials;
    const signature = signatureOf(creds, mediaServers, stremioAddons);
    if (signature !== sourcesFor) {
        sourcesFor = signature;
        running.movie = null;
        running.series = null;
        built.movie = null;
        built.series = null;
        useLibraryStore.setState({ sources: buildSources(creds, mediaServers, stremioAddons), movie: EMPTY, series: EMPTY });
    }
    return signature;
};

export const ensureLibrary = (type, force = false) => {
    const signature = currentSources();
    const now = running[type];
    if (!force && now?.signature === signature && !now.savedOnly && Date.now() - now.at < STALE_MS) return;
    load(type, signature);
};

/** Gets the saved libraries ready before their tabs are opened, one after the other. */
export const readyLibraries = async () => {
    for (const type of ['movie', 'series']) {
        if (running[type] || !useVodStore.getState().vodEnabled) continue;
        currentSources();
        await load(type, sourcesFor, true);
    }
};

/** Resolves with a type's index once there is one, or null when its sources have all failed. */
const whenIndexed = (type) => new Promise((resolve) => {
    ensureLibrary(type);
    const answer = ({ [type]: { index, loading } }) => {
        if (!index && loading) return false;
        resolve(index);
        return true;
    };
    if (answer(useLibraryStore.getState())) return;
    const stop = useLibraryStore.subscribe((s) => { if (answer(s)) stop(); });
});

const MOST = 600; // matches looked at: past that the search is too loose to be useful

/** The library's titles that fit a search, best first, looked through a little at a time. Null once `cancelled()`. */
export const searchLibrary = async (type, query, cancelled) => {
    const index = await whenIndexed(type);
    if (!index) return [];
    const fits = matcher(query);
    const found = [];
    const pause = breather();
    for (let i = 0; i < index.items.length && found.length < MOST; i++) {
        if (fits(index.items[i].name)) found.push(index.items[i]);
        if (i % 50 === 0) {
            await pause();
            if (cancelled()) return null;
        }
    }
    return rankTitles(mergeVersions(found), query);
};
