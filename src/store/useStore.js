import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { idbPersistStorage, idbGet, idbSet, idbDel } from '../utils/idbStorage';
import { matcher } from '../utils/searchMatch';

const OLD_EPG_KEY = 'iptv-epg'; // before there could be several playlists
/** Where a playlist's guide is saved. */
export const epgKey = (playlistId) => `iptv-epg|${playlistId}`;
const RADIO_RECENT_MAX = 12; // recently played stations kept for the Radio tab's "Jump back in" row

const groupsIn = (channels) => [...new Set(channels.map((c) => c.group))];

/**
 * Puts categories, and their channels, in the saved order. Categories missing from it (new
 * ones from the provider) follow in the playlist's own order. Channels keep their order
 * within a category.
 */
const orderByGroups = (channels, groupOrder, providerGroups) => {
    const present = new Set(channels.map((c) => c.group));
    const ordered = [...new Set([...(groupOrder || []), ...(providerGroups || []), ...present])].filter((g) => present.has(g));
    const rank = new Map(ordered.map((g, i) => [g, i]));
    const sorted = channels
        .map((c, i) => [c, i])
        .sort((a, b) => rank.get(a[0].group) - rank.get(b[0].group) || a[1] - b[1])
        .map(([c]) => c);
    return { channels: sorted, groups: ['All', ...ordered] };
};

/** A playlist's channels as the store keeps them: radio stations apart, the rest in the chosen category order. */
export const sortChannels = (all, groupOrder) => {
    const channels = all.filter((c) => !c.radio);
    const providerGroups = groupsIn(channels);
    return { ...orderByGroups(channels, groupOrder, providerGroups), providerGroups, radioStations: all.filter((c) => c.radio) };
};

/**
 * What each playlist has of its own, with its empty values. The store holds the one in use; the
 * others wait in IndexedDB and are swapped in when you switch (see playlists.js). The guide
 * (epgKey) and the provider's watch history (useVodStore) are per playlist too.
 */
export const PLAYLIST_DATA = {
    channels: [], groups: [], providerGroups: [], radioStations: [],
    favorites: [], hiddenGroups: [], groupOrder: [], customEpgUrl: '', radioFavorites: [], radioRecent: [],
};

export const useStore = create(
    persist(
        (set, get) => ({
            channels: [],
            groups: [],
            favorites: [],
            hiddenGroups: [], // Live TV categories hidden from the sidebar, guide, search and Sports
            groupOrder: [], // Live TV categories in the order chosen in Settings ([] = the playlist's order)
            providerGroups: [], // categories in the playlist's own order, to go back to
            selectedChannel: null,
            isSidebarOpen: true,
            currentGroup: 'All',
            searchQuery: '',
            isSyncing: false,
            forceShowPlaylistManager: false,
            // Saved playlists: { id, kind: 'xtream' | 'm3u' | 'stalker', name ('' = its server's name), url,
            // user, pass (Xtream), mac (Stalker), channelCount }. Changed through playlists.js.
            playlists: [],
            activePlaylistId: null,
            switchingPlaylist: null, // id of the playlist being switched to
            xtreamCredentials: null, // the playlist in use's login, when it's an Xtream one
            stalkerCredentials: null,
            xmltvData: null, // Parsed EPG data: { channelKey: [{ title, description, startMs, endMs }] }
            xmltvLastRefresh: null, // Timestamp of last EPG refresh
            customEpgUrl: '', // Custom EPG URL provided by user
            radioStations: [], // stations the playlist marks as radio (kept out of Live TV)
            radioFavorites: [], // station URLs
            radioRecent: [], // station URLs, last played first
            radioPlaying: null, // { station, queue } while the radio bar is open
            radioPaused: false,
            radioTrack: null, // the song on now, see utils/radioTrack.js
            radioLyricsOpen: false,
            theme: 'system', // 'system' | 'dark' | 'light' | 'oled'
            accent: 'neutral', // see ACCENTS in theme.js
            uiScale: 'compact', // see UI_SCALES in theme.js
            look: 'apple', // see LOOKS in theme.js

            setIsSyncing: (val) => set({ isSyncing: val }),
            setForceShowPlaylistManager: (val) => set({ forceShowPlaylistManager: val }),
            // playlistId: the playlist the guide was loaded for. A guide takes a while to load, so you may
            // have switched since: then it's only saved, for when you switch back.
            setXmltvData: (data, timestamp, playlistId) => {
                const { playlists, activePlaylistId } = get();
                if (!playlists.some((p) => p.id === playlistId)) return; // removed meanwhile
                if (playlistId === activePlaylistId) set({ xmltvData: data, xmltvLastRefresh: timestamp });
                // Stored separately from the main state so it's only written when the EPG changes
                idbSet(epgKey(playlistId), { data, timestamp }).catch((err) => console.warn('Failed to save EPG:', err));
            },
            setCustomEpgUrl: (url) => set({ customEpgUrl: url }),
            setAppearance: (changes) => set(changes), // { look?, theme?, accent?, uiScale? }

            // Radio stations go to the Radio tab; everything else is Live TV
            setChannels: (all) => set((state) => sortChannels(all, state.groupOrder)),

            // Starts a station; queue is the list it was picked from, for next/previous
            playRadio: (station, queue) => set((state) => ({
                radioPlaying: { station, queue: queue || state.radioPlaying?.queue || [station] },
                radioRecent: [station.url, ...state.radioRecent.filter((u) => u !== station.url)].slice(0, RADIO_RECENT_MAX),
                radioPaused: false,
                radioTrack: state.radioPlaying?.station.url === station.url ? state.radioTrack : null,
            })),
            setRadioPaused: (radioPaused) => set({ radioPaused }),
            stopRadio: () => set({ radioPlaying: null, radioPaused: false, radioTrack: null, radioLyricsOpen: false }),
            setRadioTrack: (radioTrack) => set({ radioTrack }),
            setRadioLyricsOpen: (radioLyricsOpen) => set({ radioLyricsOpen }),

            toggleRadioFavorite: (url) => set((state) => ({
                radioFavorites: state.radioFavorites.includes(url)
                    ? state.radioFavorites.filter((u) => u !== url)
                    : [...state.radioFavorites, url],
            })),

            // Reorder categories (and their channels); [] goes back to the playlist's order
            setGroupOrder: (groupOrder) => set((state) => {
                // Saved before the first reorder (older saves don't have it), while channels are still in the playlist's order
                const providerGroups = state.providerGroups?.length ? state.providerGroups : groupsIn(state.channels);
                return { groupOrder, providerGroups, ...orderByGroups(state.channels, groupOrder, providerGroups) };
            }),

            setFavorites: (favorites) => set({ favorites }),

            // Hide or show categories; leaving one you're viewing goes back to All
            setGroupsHidden: (groupList, hidden) => set((state) => {
                const next = new Set(state.hiddenGroups);
                for (const g of groupList) (hidden ? next.add(g) : next.delete(g));
                return {
                    hiddenGroups: [...next],
                    currentGroup: hidden && next.has(state.currentGroup) ? 'All' : state.currentGroup,
                };
            }),

            toggleFavorite: (channelName) => set((state) => {
                const isFav = state.favorites.includes(channelName);
                const newFavs = isFav
                    ? state.favorites.filter(n => n !== channelName)
                    : [...state.favorites, channelName];
                return { favorites: newFavs };
            }),

            setSelectedChannel: (channel) => set({ selectedChannel: channel }),

            toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),

            // Opens the sidebar and asks it to focus its search box (bumped on each request)
            searchFocusRequest: 0,
            // Search: full screen on phones, a modal on tablets and larger (see SearchScreen)
            searchOpen: false,
            // On small screens the sidebar overlays the page, so close it; on desktop leave it be
            openSearch: () => set(window.innerWidth < 1024 ? { searchOpen: true, isSidebarOpen: false } : { searchOpen: true }),
            closeSearch: () => set({ searchOpen: false }),
            requestSearchFocus: () => set((state) => ({ isSidebarOpen: true, searchFocusRequest: state.searchFocusRequest + 1 })),

            setCurrentGroup: (group) => set({ currentGroup: group, searchQuery: '' }),

            setSearchQuery: (query) => set({ searchQuery: query }),

            clearCache: () => {
                set({
                    channels: [],
                    groups: [],
                    favorites: [],
                    radioStations: [],
                    radioPlaying: null,
                    selectedChannel: null,
                    xmltvData: null,
                    xmltvLastRefresh: null
                });
                idbDel(epgKey(get().activePlaylistId)).catch(() => {});
            },

            // Forget the last playlist's login, channels and guide. Favorites and appearance stay, so
            // signing back in to the same playlist brings the favorites back.
            signOutPlaylist: () => {
                set({
                    playlists: [],
                    activePlaylistId: null,
                    channels: [],
                    groups: [],
                    radioStations: [],
                    radioPlaying: null,
                    selectedChannel: null,
                    currentGroup: 'All',
                    searchQuery: '',
                    xtreamCredentials: null,
                    stalkerCredentials: null,
                    xmltvData: null,
                    xmltvLastRefresh: null,
                });
            },

            resetStore: () => set({
                channels: [],
                groups: [],
                radioStations: [],
                radioPlaying: null,
                favorites: [],
                selectedChannel: null,
                currentGroup: 'All',
                searchQuery: '',
                forceShowPlaylistManager: false,
                isSyncing: false,
                customEpgUrl: ''
            }),
        }),
        {
            name: 'iptv-player-storage',
            storage: idbPersistStorage,
            partialize: (state) => ({
                channels: state.channels,
                groups: state.groups,
                favorites: state.favorites,
                hiddenGroups: state.hiddenGroups,
                groupOrder: state.groupOrder,
                providerGroups: state.providerGroups,
                isSidebarOpen: state.isSidebarOpen,
                playlists: state.playlists,
                activePlaylistId: state.activePlaylistId,
                xtreamCredentials: state.xtreamCredentials,
                stalkerCredentials: state.stalkerCredentials,
                customEpgUrl: state.customEpgUrl,
                radioStations: state.radioStations,
                radioFavorites: state.radioFavorites,
                radioRecent: state.radioRecent,
                theme: state.theme,
                accent: state.accent,
                uiScale: state.uiScale,
                look: state.look,
                // EPG data is saved under its own key (see setXmltvData)
            }),
        }
    )
);

/**
 * Channels outside hidden categories (favorites always stay). Returns the same array until
 * channels, hidden categories or favorites change, so it's safe as a store selector.
 */
let visibleMemo = { channels: null, hidden: null, favorites: null, result: [] };
export const selectVisibleChannels = (s) => {
    if (!s.hiddenGroups?.length) return s.channels;
    if (visibleMemo.channels === s.channels && visibleMemo.hidden === s.hiddenGroups && visibleMemo.favorites === s.favorites) {
        return visibleMemo.result;
    }
    const hidden = new Set(s.hiddenGroups);
    const favorites = new Set(s.favorites);
    const result = s.channels.filter((c) => !hidden.has(c.group) || favorites.has(c.name));
    visibleMemo = { channels: s.channels, hidden: s.hiddenGroups, favorites: s.favorites, result };
    return result;
};

// Live TV categories that are really audio: radio, satellite radio and cable music services
const RADIO_GROUP = /\bradio\b|sirius\s?xm|\bsxm\b|music choice|stingray music|\bdmx\b/i;
export const isRadioGroup = (group) => RADIO_GROUP.test(group || '');

/**
 * Everything the Radio tab lists: stations the playlist marks as radio, then Live TV channels
 * in radio and music categories (many providers put radio there). Same array until either changes.
 */
let radioMemo = { stations: null, channels: null, hidden: null, result: [] };
export const selectRadioStations = (s) => {
    if (radioMemo.stations === s.radioStations && radioMemo.channels === s.channels && radioMemo.hidden === s.hiddenGroups) {
        return radioMemo.result;
    }
    const hidden = new Set(s.hiddenGroups || []);
    const seen = new Set();
    const result = [];
    for (const c of [...(s.radioStations || []), ...s.channels.filter((c) => isRadioGroup(c.group) && !hidden.has(c.group))]) {
        if (!c.url || seen.has(c.url)) continue;
        seen.add(c.url);
        result.push(c);
    }
    radioMemo = { stations: s.radioStations, channels: s.channels, hidden: s.hiddenGroups, result };
    return result;
};

/** The channels the TV guide and sidebar list for a category and search, in guide order. */
export const filterGuideChannels = (channels, currentGroup, favoriteSet, searchQuery) => {
    let base = channels;
    if (currentGroup === 'Favorites') {
        base = channels.filter(c => favoriteSet.has(c.name));
    } else if (currentGroup !== 'All') {
        base = channels.filter(c => c.group === currentGroup);
    }
    if (searchQuery) {
        const matches = matcher(searchQuery);
        base = base.filter((c) => matches(c.name, c.group));
    }
    return base;
};

export const newPlaylistId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

/** Lists the one playlist saved before there could be several, and keeps its guide under its own key. */
const adoptSavedPlaylist = async () => {
    const s = useStore.getState();
    if (s.playlists.length) return;
    const count = s.channels.length + (s.radioStations?.length || 0);
    const { url, user, pass } = s.xtreamCredentials || {};
    const source = url ? { kind: 'xtream', url, user, pass }
        : s.stalkerCredentials?.url ? { kind: 'stalker', url: s.stalkerCredentials.url, mac: s.stalkerCredentials.mac }
        : count ? { kind: 'm3u', url: '' } // its link wasn't saved back then
        : null;
    if (!source) return;
    const id = newPlaylistId();
    useStore.setState({ playlists: [{ id, name: '', channelCount: count, ...source }], activePlaylistId: id });
    const epg = await idbGet(OLD_EPG_KEY);
    if (epg) await idbSet(epgKey(id), epg);
    await idbDel(OLD_EPG_KEY);
};

/** Resolves once saved state (channels, settings and EPG) has been loaded from IndexedDB. */
export const loadSavedState = async () => {
    await new Promise((resolve) => {
        if (useStore.persist.hasHydrated()) return resolve();
        const unsub = useStore.persist.onFinishHydration(() => { unsub(); resolve(); });
    });
    try {
        await adoptSavedPlaylist();
        const epg = await idbGet(epgKey(useStore.getState().activePlaylistId));
        if (epg?.data) {
            useStore.setState({ xmltvData: epg.data, xmltvLastRefresh: epg.timestamp });
        }
    } catch (err) {
        console.warn('Failed to load saved EPG:', err);
    }
};
