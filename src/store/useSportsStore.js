import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { idbPersistStorage } from '../utils/idbStorage';

const MAX_HIDDEN_GAMES = 300;

/** Sports tab: teams you follow, and the leagues and games you've hidden. Saved under its own key. */
export const useSportsStore = create(
    persist(
        (set) => ({
            followed: [], // [{ key: 'epl:359', league: 'epl', id, name, short, abbr, logo }]
            hiddenLeagues: [], // league ids, as in LEAGUES
            hiddenGames: [], // game ids ('epl:740123'), newest last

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
        }),
        {
            name: 'iptv-sports',
            storage: idbPersistStorage,
            // IndexedDB can't store the actions: save the data only
            partialize: (s) => ({ followed: s.followed, hiddenLeagues: s.hiddenLeagues, hiddenGames: s.hiddenGames }),
        }
    )
);
