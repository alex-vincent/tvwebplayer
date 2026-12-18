import { useCallback } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { idbPersistStorage } from '../utils/idbStorage';
import { useStore } from './useStore';
import { vodKey } from '../utils/xtreamVod';
import { versionRef } from '../utils/vodTitles';
import { STREMIO, hasStreams } from '../utils/stremio';

const MAX_PROGRESS_ENTRIES = 300;

/**
 * A title's copies with the Stremio addons' streams added as one more (last, so the library's
 * own copy stays the one played), when an addon has streams for it. That copy is the title on
 * TMDB ("tmdb:603"): details from there, streams asked for by its IMDb id (see vodSources).
 */
const withAddonCopy = (item, addons) => {
    const versions = item.versions || null;
    if ((item.source || 'xtream') === STREMIO || !item.tmdb) return versions;
    const id = `tmdb:${item.tmdb}`;
    if (!hasStreams(addons, item.type, id)) return versions;
    const copies = versions || [versionRef(item)];
    if (copies.some((v) => v.source === STREMIO)) return versions;
    return [...copies, {
        type: item.type, id, source: STREMIO, name: item.name, poster: item.poster, ext: null,
        year: item.year, rating: item.rating, tmdb: item.tmdb || null, imdb: item.imdb || null,
    }];
};

/**
 * Watch history and My list entries from the IPTV provider. Its ids only mean something on that
 * provider (movie 12 is another film on the next one), so they go with the playlist; those from
 * media servers and addons are the same whichever playlist is in use.
 */
const fromProvider = (x) => (x.series?.source || x.source || 'xtream') === 'xtream';

/** The playlist in use's part of the movies & series state, to keep while another is in use. */
export const providerVodData = (s) => ({
    progress: Object.fromEntries(Object.entries(s.progress).filter(([, e]) => fromProvider(e))),
    // Groups are "series:<source>:<id>", or a movie's progress key (see resumeGroup)
    hiddenResume: Object.fromEntries(Object.entries(s.hiddenResume).filter(([group]) => (group.startsWith('series:')
        ? group.startsWith('series:xtream:')
        : !s.progress[group] || fromProvider(s.progress[group])))),
    myList: s.myList, // whole, to put its titles back where they were
});

/** The media servers in use: those not turned off in Settings. */
export const serversOn = (servers) => (servers || []).filter((x) => !x.off);

/** Whether a title, play item or watch history entry comes from one of these sources. */
const isFrom = (x, sourceIds) => sourceIds.includes(x?.series?.source || x?.source || 'xtream');

/** Past this share of the runtime a title counts as watched. */
export const WATCHED_AT = 0.92;

/**
 * Movies & series state. Kept apart from the main store (and saved under its own key)
 * so saving watch progress during playback doesn't rewrite the whole channel list.
 */
export const useVodStore = create(
    persist(
        (set, get) => ({
            vodEnabled: true, // Settings toggle: show Movies and Series
            sportsEnabled: true, // Settings toggle: show the Sports tab
            radioEnabled: true, // Settings toggle: show the Radio tab
            section: 'live', // 'live' | 'sports' | 'radio' | 'movie' | 'series'
            category: { movie: null, series: null }, // per type: null (home), MY_LIST, or a list opened in full ("discover:" + row id)
            search: '', // the search being shown (committed after a pause, 3+ characters)
            searchInput: '', // what's typed in the Movies/Series search box, kept here so it survives the view swapping under it
            sort: 'default',
            detail: null, // { type, id, name, poster } of the open movie/series page
            playing: null, // what the VOD player is playing, see playVod
            vodMinimized: false, // playing in the bar at the bottom while you browse
            playlistId: null, // the playlist that the provider's entries below belong to
            progress: {}, // { 'movie:1' | 'episode:9': { pos, dur, updated, ...title info } }
            myList: [], // [{ type, id, source, name, poster, year, rating }]
            hiddenResume: {}, // { 'series:12' | 'movie:3': time } taken off Continue watching (until watched again)
            // Movies & series home (see discovery.js). rows: chosen row ids per type, in order (null = the defaults);
            // customLists: [{ slug: 'user/name', title }] public MDBList lists
            discover: { tmdbKey: '', region: '', showMissing: false, showRecent: false, rows: { movie: null, series: null }, customLists: [] },
            stremioAddons: [], // Stremio addons, in the order they're asked: see utils/stremio.js (toAddon)
            stremioPresetsAdded: [], // manifest links from VITE_STREMIO_ADDONS already added once (see stremioPresets.js)
            mediaServers: [], // Jellyfin: { id, kind: 'jellyfin', name, url, userId, userName, token }; Silo: { id, kind: 'silo', name, url, userName, profileId, profileName, profileToken (PIN-locked profiles), accessToken, refreshToken }; off: true while turned off

            addMediaServer: (server) => set((s) => ({
                mediaServers: [...s.mediaServers.filter((x) => !(x.url === server.url && x.userId === server.userId)), server],
            })),
            setDiscover: (patch) => set((s) => ({ discover: { ...s.discover, ...patch } })),
            // BetterPosters artwork for movies and series (see utils/betterPosters.js); missing keys take its defaults
            betterPosters: {},
            setBetterPosters: (patch) => set((s) => ({ betterPosters: { ...s.betterPosters, ...patch } })),
            // Adding an addon that's already there (same id: e.g. configured again) replaces it in place
            addStremioAddon: (addon) => set((s) => ({
                stremioAddons: s.stremioAddons.some((a) => a.id === addon.id)
                    ? s.stremioAddons.map((a) => (a.id === addon.id ? addon : a))
                    : [...s.stremioAddons, addon],
            })),
            markStremioPresetsAdded: (urls) => set((s) => ({ stremioPresetsAdded: [...new Set([...s.stremioPresetsAdded, ...urls])] })),
            removeStremioAddon: (id) => set((s) => ({ stremioAddons: s.stremioAddons.filter((a) => a.id !== id) })),
            moveStremioAddon: (from, to) => set((s) => {
                if (to < 0 || to >= s.stremioAddons.length) return {};
                const list = [...s.stremioAddons];
                const [addon] = list.splice(from, 1);
                list.splice(to, 0, addon);
                return { stremioAddons: list };
            }),
            removeMediaServer: (id) => set((s) => ({ mediaServers: s.mediaServers.filter((x) => x.id !== id) })),
            // Off: kept, with its sign-in, but its titles are hidden. What's open or playing from it closes.
            setMediaServerOn: (id, on) => set((s) => {
                const from = [`server:${id}`];
                const open = s.detail && [s.detail, ...(s.detail.versions || [])].some((x) => isFrom(x, from));
                return {
                    mediaServers: s.mediaServers.map((x) => (x.id === id ? { ...x, off: !on } : x)),
                    ...(!on && open ? { detail: null } : {}),
                    ...(!on && s.playing && isFrom(s.playing, from) ? { playing: null, vodMinimized: false } : {}),
                };
            }),
            // Silo refreshes its tokens; keep the new ones without changing anything else
            updateMediaServer: (id, patch) => set((s) => ({ mediaServers: s.mediaServers.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),

            // Turning it off goes back to Live TV but keeps you on the Settings page
            setVodEnabled: (vodEnabled) => set(vodEnabled
                ? { vodEnabled }
                : { vodEnabled, section: 'live', detail: null, playing: null, search: '', searchInput: '' }),

            // Turning it off leaves the Sports page (if open) for Live TV
            setSportsEnabled: (sportsEnabled) => set((s) => (sportsEnabled || s.section !== 'sports'
                ? { sportsEnabled }
                : { sportsEnabled, section: 'live' })),

            // Turning it off stops the radio and leaves the Radio page (if open) for Live TV
            setRadioEnabled: (radioEnabled) => {
                if (!radioEnabled) useStore.getState().stopRadio();
                set((s) => (radioEnabled || s.section !== 'radio'
                    ? { radioEnabled }
                    : { radioEnabled, section: 'live' }));
            },

            // Whatever's playing keeps playing, in the bar at the bottom
            setSection: (section) => {
                useStore.getState().setForceShowPlaylistManager(false);
                set({ section, detail: null, search: '', searchInput: '', vodMinimized: true });
            },

            setCategory: (type, id) => {
                useStore.getState().setForceShowPlaylistManager(false);
                set((s) => ({ category: { ...s.category, [type]: id }, detail: null, vodMinimized: true, search: '', searchInput: '' }));
            },
            setSearch: (search) => set({ search, detail: null }),
            setSearchInput: (searchInput) => set({ searchInput }),
            // Show results for a search straight away, with it in the box (search screen's "Search for …")
            searchFor: (query) => set({ search: query, searchInput: query, detail: null }),
            setSort: (sort) => set({ sort }),

            // versions: other copies of the same title (see mergeVersions); tmdb: for "More like this"
            openDetail: (item) => set((s) => ({
                detail: {
                    type: item.type, id: item.id, source: item.source || 'xtream', name: item.name, poster: item.poster, ext: item.ext,
                    versions: withAddonCopy(item, s.stremioAddons), tmdb: item.tmdb || null, imdb: item.imdb || null,
                },
            })),
            // Another copy of the open title, keeping the list of copies
            switchVersion: (version) => set((s) => (s.detail
                ? { detail: { ...s.detail, ...version, source: version.source || 'xtream', versions: s.detail.versions } }
                : {})),
            closeDetail: () => set({ detail: null }),

            /**
             * item: { key, type: 'movie'|'episode', id, url, title, subtitle?, poster?, backdrop?,
             *         series?: { id, name, poster }, season?, episode?, next? (another item) }
             */
            // minimized: keep it in the bar (the next episode starting while you browse)
            playVod: (item, minimized = false) => set({ playing: item, vodMinimized: minimized }),
            stopVod: () => set({ playing: null, vodMinimized: false }),
            // Back from the bar to the full player, on the Movies or Series tab
            expandVod: () => {
                const { playing } = get();
                if (!playing) return;
                useStore.getState().setForceShowPlaylistManager(false);
                set({ section: playing.type === 'movie' ? 'movie' : 'series', vodMinimized: false, search: '', searchInput: '' });
            },

            saveProgress: (key, entry) => set((s) => {
                const progress = { ...s.progress, [key]: { ...s.progress[key], ...entry, updated: Date.now() } };
                const keys = Object.keys(progress);
                if (keys.length > MAX_PROGRESS_ENTRIES) {
                    keys.sort((a, b) => progress[a].updated - progress[b].updated)
                        .slice(0, keys.length - MAX_PROGRESS_ENTRIES)
                        .forEach((k) => delete progress[k]);
                }
                return { progress };
            }),
            removeProgress: (key) => set((s) => {
                const progress = { ...s.progress };
                delete progress[key];
                return { progress };
            }),
            /** Swaps the provider's history and My list titles for another playlist's (saved: its providerVodData, if any). */
            setPlaylist: (playlistId, saved) => set((s) => {
                if (!s.playlistId) return { playlistId }; // none was in use: it takes on the history from before signing out
                const mine = providerVodData(s);
                const without = (all, some) => Object.fromEntries(Object.entries(all).filter(([k]) => !(k in some)));
                const key = (x) => `${x.source || 'xtream'}|${vodKey(x.type, x.id)}`;
                const others = s.myList.filter((x) => !fromProvider(x));
                const keep = new Set(others.map(key));
                const list = (saved?.myList || []).filter((x) => fromProvider(x) || keep.has(key(x)));
                const listed = new Set(list.map(key));
                return {
                    playlistId,
                    progress: { ...without(s.progress, mine.progress), ...saved?.progress },
                    hiddenResume: { ...without(s.hiddenResume, mine.hiddenResume), ...saved?.hiddenResume },
                    myList: [...others.filter((x) => !listed.has(key(x))), ...list],
                    detail: null,
                };
            }),
            clearProgress: () => set({ progress: {}, hiddenResume: {} }),

            /** Marks titles watched: entries are play items (see playVod), saved as played to the end. */
            markWatched: (items) => set((s) => {
                const progress = { ...s.progress };
                const now = Date.now();
                // In order, so the last one counts as the latest (where a series picks up)
                items.forEach((item, i) => {
                    const { startAt, subtitleChoice, ...info } = item;
                    const dur = progress[item.key]?.dur || Math.floor(item.durationSecs || 0) || 1;
                    progress[item.key] = { ...progress[item.key], ...info, pos: dur, dur, updated: now + i };
                });
                return { progress };
            }),
            markUnwatched: (keys) => set((s) => {
                const progress = { ...s.progress };
                keys.forEach((k) => delete progress[k]);
                return { progress };
            }),
            /** Takes a movie or series off Continue watching until it's watched again. */
            hideResume: (group) => set((s) => ({ hiddenResume: { ...s.hiddenResume, [group]: Date.now() } })),
            unhideResume: (group) => set((s) => {
                const { [group]: _, ...hiddenResume } = s.hiddenResume;
                return { hiddenResume };
            }),

            toggleMyList: (item) => set((s) => {
                const key = vodKey(item.type, item.id);
                const exists = s.myList.some((x) => vodKey(x.type, x.id) === key);
                return {
                    myList: exists
                        ? s.myList.filter((x) => vodKey(x.type, x.id) !== key)
                        : [{ type: item.type, id: item.id, source: item.source || 'xtream', name: item.name, poster: item.poster, year: item.year, rating: item.rating, ext: item.ext, tmdb: item.tmdb || null, imdb: item.imdb || null }, ...s.myList],
                };
            }),
        }),
        {
            name: 'iptv-vod',
            storage: idbPersistStorage,
            // 1: the provider's and media servers' categories were taken out; one left open is the home page
            version: 1,
            migrate: (state, version) => {
                if (version < 1 && state?.category) {
                    const keep = (id) => (id === '__mylist' || String(id || '').startsWith('discover:') ? id : null);
                    state.category = { movie: keep(state.category.movie), series: keep(state.category.series) };
                }
                return state;
            },
            partialize: (s) => ({
                vodEnabled: s.vodEnabled,
                sportsEnabled: s.sportsEnabled,
                radioEnabled: s.radioEnabled,
                section: s.section,
                category: s.category,
                sort: s.sort,
                playlistId: s.playlistId,
                progress: s.progress,
                myList: s.myList,
                hiddenResume: s.hiddenResume,
                mediaServers: s.mediaServers,
                stremioAddons: s.stremioAddons,
                stremioPresetsAdded: s.stremioPresetsAdded,
                discover: s.discover,
                betterPosters: s.betterPosters,
            }),
        }
    )
);

/** Resolves once saved movies & series state has loaded. */
export const loadVodState = () => new Promise((resolve) => {
    if (useVodStore.persist.hasHydrated()) return resolve();
    const unsub = useVodStore.persist.onFinishHydration(() => { unsub(); resolve(); });
});

/** Fraction watched (0–1) for a progress entry. */
export const progressFraction = (entry) => (entry?.dur ? Math.min(1, entry.pos / entry.dur) : 0);

/** The Continue watching group of a progress entry: its series, or the movie. */
export const resumeGroup = (entry) => (entry.series ? `series:${entry.series.source || entry.source || 'xtream'}:${entry.series.id}` : entry.key);

const copyKey = (x) => `${x.source || 'xtream'}|${x.id}`;

/**
 * Whether a watch history entry is of `title` (a movie, with its `versions`), whichever of its copies
 * was played: they're the same film, so they share one place.
 */
export const isOfMovie = (title) => {
    const copies = new Set((title.versions?.length ? title.versions : [title]).map(copyKey));
    const tmdb = title.tmdb ? String(title.tmdb) : null;
    return (e) => e.type === 'movie'
        && (copies.has(copyKey(e)) || !!e.copies?.some((c) => copies.has(copyKey(c))) || (!!tmdb && String(e.tmdb || '') === tmdb));
};

/** A movie's place, `{ ...entry, key }`: the latest of any of its copies. Null when none has been played. */
export const movieEntry = (title, progress) => {
    const mine = isOfMovie(title);
    let latest = null;
    for (const [key, e] of Object.entries(progress)) {
        if (mine(e) && (!latest || e.updated > latest.updated)) latest = { ...e, key };
    }
    return latest;
};

/** Names an entry goes by in Continue watching: other copies of the same title are the same one. */
const sameAs = (e) => (e.series
    ? [resumeGroup(e), ...(e.series.copies || []).map((c) => `series:${copyKey(c).replace('|', ':')}`), e.series.tmdb && `series:tmdb:${e.series.tmdb}`]
    : [e.key, `movie:${copyKey(e)}`, ...(e.copies || []).map((c) => `movie:${copyKey(c)}`), e.tmdb && `movie:tmdb:${e.tmdb}`]
).filter(Boolean);

/**
 * Continue watching, most recent first, one entry per series: its latest episode. Unfinished
 * movies and episodes, plus series whose latest episode was finished (`finished: true`: the
 * home page looks up the next one). Titles taken off the row stay off until watched again.
 * A title played from several of its copies is there once, as the copy played last.
 */
export const continueWatching = (progress, hidden = {}) => {
    const seen = new Set();
    return Object.entries(progress)
        .map(([key, e]) => ({ ...e, key }))
        .filter((e) => e.dur)
        .sort((a, b) => b.updated - a.updated)
        .filter((e) => {
            const names = sameAs(e);
            if (names.some((n) => seen.has(n))) return false;
            names.forEach((n) => seen.add(n));
            return true;
        })
        .filter((e) => !(hidden[resumeGroup(e)] >= e.updated))
        .map((e) => ({ ...e, finished: e.pos / e.dur >= WATCHED_AT }))
        .filter((e) => (e.finished ? !!e.series : e.pos > 30));
};

/**
 * A filter for saved titles (My list, watch history) that leaves out those from media servers
 * turned off; they're back when the server is.
 */
export const useFromSourcesOn = () => {
    const off = useVodStore((s) => s.mediaServers.filter((x) => x.off).map((x) => `server:${x.id}`).join('|'));
    return useCallback((x) => !off || !isFrom(x, off.split('|')), [off]);
};

/** Whether Movies & Series can be shown: enabled in settings, with an Xtream login, a media server or a Stremio addon with streams. */
export const useVodAvailable = () => {
    const enabled = useVodStore((s) => s.vodEnabled);
    const hasServers = useVodStore((s) => serversOn(s.mediaServers).length > 0);
    const hasAddons = useVodStore((s) => s.stremioAddons.some((a) => a.resources?.some((r) => r.name === 'stream')));
    const hasXtream = useStore((s) => !!s.xtreamCredentials);
    return enabled && (hasXtream || hasServers || hasAddons);
};
