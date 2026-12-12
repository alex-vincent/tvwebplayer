import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { idbPersistStorage } from '../utils/idbStorage';
import { useStore } from './useStore';
import { vodKey } from '../utils/xtreamVod';

const MAX_PROGRESS_ENTRIES = 300;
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
            category: { movie: null, series: null }, // selected category id per type; null = home
            search: '',
            sort: 'default',
            detail: null, // { type, id, name, poster } of the open movie/series page
            playing: null, // what the VOD player is playing, see playVod
            vodMinimized: false, // playing in the bar at the bottom while you browse
            progress: {}, // { 'movie:1' | 'episode:9': { pos, dur, updated, ...title info } }
            myList: [], // [{ type, id, source, name, poster, year, rating }]
            mediaServers: [], // Jellyfin: { id, kind: 'jellyfin', name, url, userId, userName, token }; Silo: { id, kind: 'silo', name, url, userName, profileId, profileName, profileToken (PIN-locked profiles), accessToken, refreshToken }

            addMediaServer: (server) => set((s) => ({
                mediaServers: [...s.mediaServers.filter((x) => !(x.url === server.url && x.userId === server.userId)), server],
            })),
            removeMediaServer: (id) => set((s) => ({ mediaServers: s.mediaServers.filter((x) => x.id !== id) })),
            // Silo refreshes its tokens; keep the new ones without changing anything else
            updateMediaServer: (id, patch) => set((s) => ({ mediaServers: s.mediaServers.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),

            // Turning it off goes back to Live TV but keeps you on the Settings page
            setVodEnabled: (vodEnabled) => set(vodEnabled
                ? { vodEnabled }
                : { vodEnabled, section: 'live', detail: null, playing: null, search: '' }),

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
                set({ section, detail: null, search: '', vodMinimized: true });
            },

            setCategory: (type, id) => {
                useStore.getState().setForceShowPlaylistManager(false);
                set((s) => ({ category: { ...s.category, [type]: id }, detail: null, vodMinimized: true, search: '' }));
            },
            setSearch: (search) => set({ search, detail: null }),
            setSort: (sort) => set({ sort }),

            openDetail: (item) => set({ detail: { type: item.type, id: item.id, source: item.source || 'xtream', name: item.name, poster: item.poster, ext: item.ext } }),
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
                set({ section: playing.type === 'movie' ? 'movie' : 'series', vodMinimized: false, search: '' });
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
            clearProgress: () => set({ progress: {} }),

            toggleMyList: (item) => set((s) => {
                const key = vodKey(item.type, item.id);
                const exists = s.myList.some((x) => vodKey(x.type, x.id) === key);
                return {
                    myList: exists
                        ? s.myList.filter((x) => vodKey(x.type, x.id) !== key)
                        : [{ type: item.type, id: item.id, source: item.source || 'xtream', name: item.name, poster: item.poster, year: item.year, rating: item.rating, ext: item.ext }, ...s.myList],
                };
            }),
        }),
        {
            name: 'iptv-vod',
            storage: idbPersistStorage,
            partialize: (s) => ({
                vodEnabled: s.vodEnabled,
                sportsEnabled: s.sportsEnabled,
                radioEnabled: s.radioEnabled,
                section: s.section,
                category: s.category,
                sort: s.sort,
                progress: s.progress,
                myList: s.myList,
                mediaServers: s.mediaServers,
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

/** Unfinished titles, most recent first; one entry per series (its latest episode). */
export const continueWatching = (progress) => {
    const seen = new Set();
    return Object.entries(progress)
        .filter(([, e]) => e.dur && e.pos > 30 && e.pos / e.dur < WATCHED_AT)
        .sort((a, b) => b[1].updated - a[1].updated)
        .filter(([, e]) => {
            const group = e.series ? `series:${e.series.id}` : e.key;
            if (seen.has(group)) return false;
            seen.add(group);
            return true;
        })
        .map(([key, e]) => ({ ...e, key }));
};

/** Whether Movies & Series can be shown: enabled in settings, with an Xtream login or a media server. */
export const useVodAvailable = () => {
    const enabled = useVodStore((s) => s.vodEnabled);
    const hasServers = useVodStore((s) => s.mediaServers.length > 0);
    const hasXtream = useStore((s) => !!s.xtreamCredentials);
    return enabled && (hasXtream || hasServers);
};
