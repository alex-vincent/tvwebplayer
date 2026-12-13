import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { idbPersistStorage } from '../utils/idbStorage';
import { useStore } from './useStore';
import { teamKey } from '../utils/sports';

const MAX_HIDDEN_GAMES = 300;

/** Sports tab: teams you follow, and the leagues and games you've hidden. Saved under its own key. */
export const useSportsStore = create(
    persist(
        (set) => ({
            followed: [], // [{ key: 'soccer:359', league: 'epl', id, name, short, abbr, logo }], key: see teamKey
            hiddenLeagues: [], // league ids, as in LEAGUES
            hiddenGames: [], // game ids ('epl:740123'), newest last
            // The game last played from Sports and the channels showing it, so the player can switch
            // between them: { id, title, channels: [channel] } or null. For a game that's over, the
            // channels are replays from their catch-up (channel.replay). Not saved.
            watching: null,

            toggleFollow: (team) => set((s) => ({
                followed: s.followed.some((f) => f.key === team.key)
                    ? s.followed.filter((f) => f.key !== team.key)
                    : [...s.followed, {
                        key: team.key, league: team.league, id: team.id,
                        name: team.name, short: team.short, abbr: team.abbr, logo: team.logo,
                    }],
            })),
            hideLeague: (id) => set((s) => ({ hiddenLeagues: s.hiddenLeagues.includes(id) ? s.hiddenLeagues : [...s.hiddenLeagues, id] })),
            showLeague: (id) => set((s) => ({ hiddenLeagues: s.hiddenLeagues.filter((x) => x !== id) })),
            hideGame: (id) => set((s) => ({ hiddenGames: [...s.hiddenGames.filter((x) => x !== id), id].slice(-MAX_HIDDEN_GAMES) })),
            showGames: (ids) => set((s) => ({ hiddenGames: s.hiddenGames.filter((x) => !ids.includes(x)) })),
            setWatching: (watching) => set({ watching }),
        }),
        {
            name: 'iptv-sports',
            storage: idbPersistStorage,
            // IndexedDB can't store the actions: save the data only
            partialize: (s) => ({ followed: s.followed, hiddenLeagues: s.hiddenLeagues, hiddenGames: s.hiddenGames }),
            // 1: soccer teams are followed in every competition ('epl:359' became 'soccer:359')
            version: 1,
            migrate: (saved, version) => {
                if (version < 1 && Array.isArray(saved?.followed)) {
                    const seen = new Set();
                    saved.followed = saved.followed
                        .map((f) => ({ ...f, key: teamKey(f.league, f.id) }))
                        .filter((f) => !seen.has(f.key) && seen.add(f.key));
                }
                return saved;
            },
        }
    )
);

/**
 * Whether two channels are the same stream. Replays (see utils/catchup.js) are the same when they
 * replay the same channel from the same time: their URLs can differ by the time they were made.
 */
export const sameChannel = (a, b) => {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a.replay || b.replay) return !!a.replay && !!b.replay && a.replay.of === b.replay.of && a.replay.startMs === b.replay.startMs;
    return a.url ? a.url === b.url : a.name === b.name;
};

// Playing a channel that isn't showing the game (picked from the guide, say) ends it
useStore.subscribe((s, prev) => {
    const { watching, setWatching } = useSportsStore.getState();
    if (!watching || s.selectedChannel === prev.selectedChannel) return;
    if (!s.selectedChannel || !watching.channels.some((c) => sameChannel(c, s.selectedChannel))) setWatching(null);
});

/**
 * The game played from Sports while `channel` is one of the channels showing it:
 * { id, title, channels, index (of `channel`), next (the channel after it) }. Otherwise null.
 */
export const useGameStreams = (channel) => {
    const watching = useSportsStore((s) => s.watching);
    if (!watching || !channel) return null;
    const index = watching.channels.findIndex((c) => sameChannel(c, channel));
    if (index < 0) return null;
    const { channels } = watching;
    return { ...watching, index, next: channels.length > 1 ? channels[(index + 1) % channels.length] : null };
};
