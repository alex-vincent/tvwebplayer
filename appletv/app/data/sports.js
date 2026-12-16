/** The day's games and the channels showing them, like the website's SportsView.jsx. */
import { useEffect, useRef, useState } from 'react';
import { useStore, selectVisibleChannels } from '../../../src/store/useStore';
import { useSportsStore } from '../../../src/store/useSportsStore';
import { DAY, fetchAhead, fetchDay, followedLeagues, isSoccer, isTennis, matchChannelsAsync, replayWindow } from '../../../src/utils/sports';
import { replayChannel } from '../../../src/utils/catchup';

const MINUTE = 60 * 1000;
export const DAYS_BACK = 3;
export const DAYS_AHEAD = 7;

const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Days are 23 or 25 hours long when the clocks change: land mid-morning, then go back to midnight
export const dayAt = (today, offset) => startOfDay(today + offset * DAY + 2 * 60 * MINUTE);
export const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* ---------- What to call things ---------- */

/** Soccer and tennis say "A v B", home (or the first-named player) first; the rest "A at B", away first. */
const saysV = (game) => isSoccer(game) || isTennis(game);
export const sides = (game) => (saysV(game) ? [...game.teams].reverse() : game.teams);
export const gameTitle = (game) => {
    if (game.teams.length !== 2) return game.name;
    const [a, b] = sides(game);
    return `${a.short} ${saysV(game) ? 'v' : 'at'} ${b.short}`;
};

/** "LIVE · 2–1 v Everton", "Final · 2–1 at Knicks", "Tomorrow · 7:00 PM v Leafs": a followed team's game. */
export const teamLine = (team, game, today) => {
    if (!game) return 'No games in the next week';
    const me = game.teams.find((t) => t.key === team.key);
    const them = game.teams.find((t) => t.key !== team.key);
    const vs = `${me?.home || isTennis(game) ? 'v' : 'at'} ${them?.short || ''}`;
    const score = `${me?.score ?? 0}–${them?.score ?? 0}`;
    if (game.state === 'in') return `LIVE · ${score} ${vs}`;
    if (game.state === 'post') return `Final · ${score} ${vs}`;
    const days = Math.round((startOfDay(game.startMs) - today) / DAY);
    const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : new Date(game.startMs).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
    return `${day}${game.timeKnown ? ` · ${timeOf(game.startMs)}` : ''} ${vs}`;
};

/* ---------- The channels to watch a game on ---------- */

// Found in the guide or the channel's own name; the rest are channels of the game's broadcasters
const CONFIRMED = new Set(['guide', 'event']);

const hint = ({ channel, how, programme, replay }) => (replay ? `Replay from ${timeOf(replay.replay.startMs)}`
    : how === 'guide' ? `${programme.title}, at ${timeOf(programme.startMs)}`
        : how === 'event' ? 'Event channel'
            : how === 'rights' ? 'Has this competition in some countries' : `Broadcaster${channel.group ? ` · ${channel.group}` : ''}`);

/**
 * What a game can be watched on, best first: [{ name, detail, channel }]. Null while they're being looked for.
 * A game that's over is played back from the channels' catch-up, where they have it.
 */
export const watchOn = (game, matches, now) => {
    if (!matches) return null;
    let list = matches;
    if (game.state === 'post') {
        list = matches.flatMap((m) => {
            const { startMs, endMs } = replayWindow(game, m.programme);
            const replay = replayChannel(m.channel, startMs, endMs, gameTitle(game), now);
            return replay ? [{ ...m, replay }] : [];
        });
    }
    const confirmed = list.filter((m) => CONFIRMED.has(m.how));
    return (confirmed.length ? confirmed : list).map((m) => ({ name: m.channel.name, detail: hint(m), channel: m.replay || m.channel }));
};

/* ---------- Loading ---------- */

// Finding the games on a big playlist takes a moment, so the last result is kept for coming back to the tab
const lastMatch = {};

const useMatches = (games, slot) => {
    const channels = useStore(selectVisibleChannels);
    const guide = useStore((s) => s.xmltvData);
    const favorites = useStore((s) => s.favorites);
    // Only needed again when the games change, not at every score
    const key = games.map((g) => g.id).join(',');
    const latest = useRef(games);
    latest.current = games;
    const [, setDone] = useState(0);
    const last = lastMatch[slot];
    const same = last?.key === key;
    const current = same && last.channels === channels && last.guide === guide && last.favorites === favorites;
    useEffect(() => {
        if (!key || current) return undefined;
        const controller = new AbortController();
        matchChannelsAsync(latest.current, channels, guide, favorites, controller.signal).then((result) => {
            if (!result) return;
            lastMatch[slot] = { key, channels, guide, favorites, result };
            setDone((n) => n + 1);
        }).catch((err) => console.warn('Finding games on channels:', err));
        return () => controller.abort();
    }, [key, channels, guide, favorites]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!key) return {};
    return same ? last.result : null; // a guide that just loaded refines them: the earlier ones show meanwhile
};

/** The games on a day (an offset from today) and who shows them; today's are kept up to date. */
export const useDay = (today, offset) => {
    const start = dayAt(today, offset);
    const live = offset === 0;
    const [data, setData] = useState({ day: null, games: [], loading: true, error: null });
    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setData((d) => ({ ...d, loading: true, error: null, ...(d.day !== start ? { day: start, games: [] } : {}) }));
            try {
                const games = await fetchDay(start, { live });
                if (!cancelled) setData({ day: start, games, loading: false, error: null });
            } catch (err) {
                if (!cancelled) setData((d) => ({ ...d, loading: false, error: err.message || 'Unknown error' }));
            }
        };
        load();
        const t = live ? setInterval(load, MINUTE) : null;
        return () => { cancelled = true; clearInterval(t); };
    }, [start, live]);
    const games = data.day === start ? data.games : [];
    return { ...data, games, matches: useMatches(games, 'day') };
};

/** A team's game now, else today's next one, else today's result, else its next game this week. */
const nextGame = (key, games, today) => {
    const theirs = games.filter((g) => g.teams.some((t) => t.key === key));
    const isToday = (g) => g.startMs < today + DAY;
    return theirs.find((g) => g.state === 'in')
        || theirs.find((g) => g.state === 'pre' && isToday(g))
        || theirs.find(isToday)
        || theirs.find((g) => g.state === 'pre');
};

/** The teams you follow, each with its game: [{ team, game }], and the channels showing those. */
export const useTeams = (today) => {
    const followed = useSportsStore((s) => s.followed);
    const leagues = followedLeagues(followed).sort().join(',');
    const [games, setGames] = useState([]);
    useEffect(() => {
        if (!leagues) { setGames([]); return undefined; }
        let cancelled = false;
        const load = () => fetchAhead(leagues.split(','), today, DAYS_AHEAD).then((g) => !cancelled && setGames(g), () => {});
        load();
        const t = setInterval(load, MINUTE);
        return () => { cancelled = true; clearInterval(t); };
    }, [leagues, today]);
    const teams = followed.map((team) => ({ team, game: nextGame(team.key, games, today) }));
    const theirs = [...new Map(teams.filter((t) => t.game).map((t) => [t.game.id, t.game])).values()];
    return { teams, matches: useMatches(theirs, 'teams') };
};
