import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels } from '../../store/useStore';
import { useVodStore } from '../../store/useVodStore';
import { fetchDay, matchChannelsAsync, DAY } from '../../utils/sports';
import { loadEPG } from '../../utils/xmltvParser';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { Trophy, Monitor, Loader2, Tv, RefreshCw, CalendarX, Radio } from 'lucide-react';

const MINUTE = 60 * 1000;
const DAYS_AHEAD = 7;
const FILTER_KEY = 'iptv-sports-mine';

const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const dayLabel = (dayStart, today) => {
    const offset = Math.round((dayStart - today) / DAY);
    if (offset === 0) return 'Today';
    if (offset === 1) return 'Tomorrow';
    return new Date(dayStart).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
};

const playChannel = (channel) => {
    useVodStore.getState().setSection('live');
    useStore.getState().setSelectedChannel(channel);
};

const Logo = ({ src, className, fallback: Fallback = Monitor, size = 14 }) => {
    const [failed, setFailed] = useState(false);
    return src && !failed
        ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={`${className} object-contain`} />
        : <Fallback size={size} className="text-tv-subtle" aria-hidden="true" />;
};

const Status = ({ game, now }) => {
    if (game.state === 'in') {
        return (
            <span className="flex items-center gap-1.5 font-semibold text-red-500 flex-shrink-0 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse flex-shrink-0" aria-hidden="true" />
                <span>LIVE{game.detail ? ` · ${game.detail}` : ''}</span>
            </span>
        );
    }
    if (game.state === 'post') return <span className="font-semibold text-tv-subtle flex-shrink-0 whitespace-nowrap">{game.detail || 'Final'}</span>;
    const soon = game.startMs - now;
    return (
        <span className="font-semibold text-tv-text whitespace-nowrap flex-shrink-0">
            {game.timeKnown ? timeOf(game.startMs) : 'Time TBD'}
            {game.timeKnown && soon > 0 && soon < 2 * 60 * MINUTE && (
                <span className="font-normal text-tv-subtle"> · in {Math.max(1, Math.round(soon / MINUTE))} min</span>
            )}
        </span>
    );
};

const TeamRow = ({ team, showScore, dim }) => (
    <div className={`flex items-center gap-2.5 min-w-0 ${dim ? 'opacity-60' : ''}`}>
        <span className="w-7 h-7 flex items-center justify-center flex-shrink-0">
            <Logo src={team.logo} className="w-7 h-7" fallback={Trophy} />
        </span>
        <span className="flex-1 min-w-0 truncate text-[0.9375rem] font-semibold text-tv-text" title={team.name}>{team.name}</span>
        {showScore && team.score != null && (
            <span className={`text-base tabular-nums ${team.winner ? 'font-bold text-tv-text' : 'font-semibold text-tv-muted'}`}>{team.score}</span>
        )}
    </div>
);

const ChannelChip = ({ match }) => {
    const { channel, how, programme } = match;
    const hint = how === 'guide'
        ? `${channel.name}: ${programme.title}${programme.subTitle ? ` (${programme.subTitle})` : ''} at ${timeOf(programme.startMs)}`
        : how === 'event' ? `${channel.name}: event channel`
            : how === 'rights' ? `${channel.name}: has this competition in some countries` : `${channel.name}: broadcaster`;
    return (
        <button
            onClick={() => playChannel(channel)}
            title={hint}
            className="flex items-center gap-1.5 max-w-full pl-1 pr-2.5 py-1 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover hover:border-tv-accent/60 transition text-left"
        >
            <span className="w-6 h-6 rounded bg-tv-bg/60 flex items-center justify-center flex-shrink-0 overflow-hidden">
                <Logo src={channel.logo} className="w-5 h-5" fallback={Tv} size={12} />
            </span>
            <span className="truncate text-xs font-medium text-tv-text">{channel.name}</span>
        </button>
    );
};

const CHIPS_SHOWN = 3;
// Found in the guide or the channel name; the rest are channels of the game's broadcasters
const CONFIRMED = new Set(['guide', 'event']);

/** matches is null while the channels are still being looked for. */
const GameCard = ({ game, matches, now }) => {
    const [expanded, setExpanded] = useState(false);
    const onYours = (matches || []).filter((m) => CONFIRMED.has(m.how));
    const list = onYours.length ? onYours : (matches || []);
    const shown = expanded ? list : list.slice(0, CHIPS_SHOWN);
    const final = game.state === 'post';
    const started = game.state !== 'pre';

    return (
        <article className={`rounded-xl border bg-tv-surface p-3.5 flex flex-col gap-3 ${game.state === 'in' ? 'border-red-500/40' : 'border-tv-border'}`}>
            <div className="flex items-center justify-between gap-3 text-xs">
                <Status game={game} now={now} />
                {game.broadcasts.length > 0 && (
                    <span className="text-tv-subtle truncate text-right min-w-0" title={`TV: ${game.broadcasts.join(', ')}`}>{game.broadcasts.join(' · ')}</span>
                )}
            </div>

            {game.teams.length === 2 ? (
                <div className="flex flex-col gap-1.5">
                    {game.teams.map((t) => (
                        <TeamRow key={t.id || t.name} team={t} showScore={started} dim={final && !t.winner && game.teams.some((x) => x.winner)} />
                    ))}
                </div>
            ) : (
                <div className="min-w-0">
                    <p className="text-[0.9375rem] font-semibold text-tv-text leading-snug">{game.name}</p>
                    {game.venue && <p className="text-xs text-tv-subtle truncate mt-0.5">{game.venue}</p>}
                </div>
            )}

            <div className="mt-auto pt-0.5">
                {!matches ? (
                    <p className="flex items-center gap-1.5 text-xs text-tv-subtle">
                        <Loader2 size={12} className="animate-spin flex-shrink-0" aria-hidden="true" /> Finding channels…
                    </p>
                ) : list.length === 0 ? (
                    <p className="text-xs text-tv-subtle">Not found on your channels</p>
                ) : (
                    <>
                        <p className="text-xs font-medium text-tv-subtle mb-1.5">
                            {onYours.length ? 'Watch on' : 'Broadcaster channels'}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                            {shown.map((m) => <ChannelChip key={m.channel.url || m.channel.name} match={m} />)}
                            {list.length > CHIPS_SHOWN && (
                                <button
                                    onClick={() => setExpanded((v) => !v)}
                                    className="px-2.5 py-1 rounded-lg text-xs font-medium text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                                >
                                    {expanded ? 'Show less' : `+${list.length - CHIPS_SHOWN} more`}
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </article>
    );
};

const Chip = ({ active, onClick, children }) => (
    <button
        onClick={onClick}
        aria-pressed={active}
        className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold transition border ${active
            ? 'bg-tv-accent text-tv-on-accent border-transparent'
            : 'bg-tv-field text-tv-muted border-tv-border hover:text-tv-text hover:bg-tv-hover'}`}
    >
        {children}
    </button>
);

/** Loads the TV guide if it isn't loaded yet, so games can be found on your channels. */
const useGuide = () => {
    const { xmltvData, customEpgUrl, xtreamCredentials } = useStore(useShallow((s) => ({
        xmltvData: s.xmltvData, customEpgUrl: s.customEpgUrl, xtreamCredentials: s.xtreamCredentials,
    })));
    const epgUrl = customEpgUrl || (xtreamCredentials?.url
        ? xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass)
        : null);
    const [state, setState] = useState({ loading: false, error: null });
    const started = useRef(false);

    const load = async () => {
        const { channels, setXmltvData } = useStore.getState();
        if (!epgUrl || !channels.length) return;
        setState({ loading: true, error: null });
        try {
            setXmltvData(await loadEPG(epgUrl, channels), Date.now());
            setState({ loading: false, error: null });
        } catch (err) {
            setState({ loading: false, error: err.message || 'Unknown error' });
        }
    };

    useEffect(() => {
        if (!xmltvData && epgUrl && !started.current) {
            started.current = true;
            load();
        }
    }, [xmltvData, epgUrl]); // eslint-disable-line react-hooks/exhaustive-deps

    return { hasGuide: !!xmltvData, canLoad: !!epgUrl, ...state, load };
};

/**
 * Finding the games on a big playlist and guide takes a moment, and this page is rebuilt every time
 * Sports is opened: keep the last result, so going back to Sports with the same games is instant.
 */
let lastMatch = null;

/**
 * For each game, the channels showing it. Worked out in the background (in slices, so opening Sports
 * and its tab animation stay smooth); until then the last result for these games, or null.
 */
const useMatches = (games, channels, xmltvData, favorites) => {
    // Matching only needs redoing when the set of games changes, not every score update
    const gamesKey = games.map((g) => g.id).join(',');
    const gamesRef = useRef(games);
    gamesRef.current = games;
    const [, setDone] = useState(0);

    const m = lastMatch;
    const sameGames = m?.gamesKey === gamesKey;
    const current = sameGames && m.channels === channels && m.xmltvData === xmltvData && m.favorites === favorites;

    useEffect(() => {
        if (!gamesKey || current) return undefined;
        const controller = new AbortController();
        matchChannelsAsync(gamesRef.current, channels, xmltvData, favorites, controller.signal).then((result) => {
            if (!result) return;
            lastMatch = { gamesKey, channels, xmltvData, favorites, result };
            setDone((n) => n + 1);
        });
        return () => controller.abort();
    }, [gamesKey, channels, xmltvData, favorites]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!gamesKey) return { matches: {}, finding: false };
    // A guide that just loaded refines the matches: keep showing the earlier ones meanwhile
    return { matches: sameGames ? m.result : null, finding: !current };
};

const SportsView = () => {
    const { channels, xmltvData, favorites } = useStore(useShallow((s) => ({
        channels: selectVisibleChannels(s), xmltvData: s.xmltvData, favorites: s.favorites,
    })));
    const guide = useGuide();
    const [now, setNow] = useState(() => Date.now());
    const today = startOfDay(now);
    const [dayStart, setDayStart] = useState(today);
    const [league, setLeague] = useState('all');
    const [onlyMine, setOnlyMine] = useState(() => localStorage.getItem(FILTER_KEY) === '1');
    const [data, setData] = useState({ day: null, games: [], loading: true, error: null, updatedAt: 0 });
    const scrollRef = useRef(null);

    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(t);
    }, []);

    // After midnight, "Today" moves on with the clock
    useEffect(() => { if (dayStart < today) setDayStart(today); }, [today, dayStart]);

    useEffect(() => {
        let cancelled = false;
        const isToday = dayStart === today;
        const load = async () => {
            setData((d) => ({ ...d, loading: true, error: null, ...(d.day !== dayStart ? { day: dayStart, games: [] } : {}) }));
            try {
                const games = await fetchDay(dayStart, { live: isToday });
                if (!cancelled) setData({ day: dayStart, games, loading: false, error: null, updatedAt: Date.now() });
            } catch (err) {
                if (!cancelled) setData((d) => ({ ...d, loading: false, error: err.message || 'Unknown error' }));
            }
        };
        load();
        // Today's scores and start times change: refresh every minute while this page is open
        const timer = isToday ? setInterval(load, MINUTE) : null;
        return () => { cancelled = true; if (timer) clearInterval(timer); };
    }, [dayStart, today]);

    useEffect(() => { setLeague('all'); scrollRef.current?.scrollTo({ top: 0 }); }, [dayStart]);
    useEffect(() => { localStorage.setItem(FILTER_KEY, onlyMine ? '1' : '0'); }, [onlyMine]);

    const games = data.games;
    const { matches, finding } = useMatches(games, channels, xmltvData, favorites);

    const isMine = (g) => (matches?.[g.id] || []).some((m) => CONFIRMED.has(m.how));
    const pool = onlyMine ? games.filter(isMine) : games;
    const live = pool.filter((g) => g.state === 'in');
    const leagues = [];
    for (const g of pool) if (!leagues.some((l) => l.id === g.league.id)) leagues.push(g.league);
    const leagueCount = (id) => pool.filter((g) => g.league.id === id).length;

    const visible = league === 'live' ? live : league === 'all' ? pool : pool.filter((g) => g.league.id === league);
    // Grouped by league, in the order they first play; live games first on "All"
    const groups = [];
    if (league === 'all' && live.length) groups.push({ id: 'live', label: 'Live now', games: live });
    for (const g of visible) {
        if (league === 'all' && g.state === 'in') continue;
        let group = groups.find((x) => x.id === g.league.id);
        if (!group) groups.push(group = { id: g.league.id, label: g.league.label, games: [] });
        group.games.push(g);
    }
    if (league === 'live') groups.splice(0, groups.length, { id: 'live', label: 'Live now', games: live });

    const days = Array.from({ length: DAYS_AHEAD }, (_, i) => today + i * DAY).map((d) => startOfDay(d + 2 * 60 * MINUTE));
    const foundCount = games.filter(isMine).length;

    return (
        <div ref={scrollRef} className="h-full overflow-y-auto thin-scrollbar">
            <div className="sticky top-0 z-10 bg-tv-bg/95 backdrop-blur border-b border-tv-border">
                <div className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-2.5 flex flex-col gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <Trophy size={20} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                        <h1 className="text-lg sm:text-xl font-bold text-tv-text">Sports</h1>
                        <span className="text-xs text-tv-subtle truncate">
                            {data.loading && !games.length ? 'Loading schedule…'
                                : `${games.length} ${games.length === 1 ? 'game' : 'games'}${!games.length ? ''
                                    : matches ? ` · ${foundCount} on your channels` : ' · finding them on your channels…'}`}
                        </span>
                        {(data.loading || finding) && games.length > 0 && <Loader2 size={14} className="animate-spin text-tv-subtle flex-shrink-0" aria-label="Updating" />}
                    </div>

                    <nav aria-label="Day" className="flex gap-1 overflow-x-auto no-scrollbar -mx-1 px-1">
                        {days.map((d) => (
                            <button
                                key={d}
                                onClick={() => setDayStart(d)}
                                aria-pressed={d === dayStart}
                                className={`px-3 py-1.5 rounded-lg text-[0.8125rem] font-semibold whitespace-nowrap transition ${d === dayStart
                                    ? 'bg-tv-hover text-tv-text'
                                    : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover/60'}`}
                            >
                                {dayLabel(d, today)}
                            </button>
                        ))}
                    </nav>

                    {games.length > 0 && (
                        <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
                            <Chip active={onlyMine} onClick={() => setOnlyMine((v) => !v)}>
                                <Tv size={13} aria-hidden="true" /> On my channels
                            </Chip>
                            <span className="w-px bg-tv-border mx-1 flex-shrink-0" aria-hidden="true" />
                            <Chip active={league === 'all'} onClick={() => setLeague('all')}>All {pool.length}</Chip>
                            {live.length > 0 && (
                                <Chip active={league === 'live'} onClick={() => setLeague('live')}>
                                    <Radio size={13} className={league === 'live' ? '' : 'text-red-500'} aria-hidden="true" /> Live {live.length}
                                </Chip>
                            )}
                            {leagues.map((l) => (
                                <Chip key={l.id} active={league === l.id} onClick={() => setLeague(l.id)}>{l.label} {leagueCount(l.id)}</Chip>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <div className="max-w-[1600px] mx-auto px-3 sm:px-6 py-4 flex flex-col gap-6">
                {!guide.hasGuide && (
                    <div className="flex items-center gap-3 rounded-xl border border-tv-border bg-tv-surface px-4 py-3 text-sm">
                        {guide.loading ? <Loader2 size={16} className="animate-spin text-tv-accent-fg flex-shrink-0" /> : <Tv size={16} className="text-tv-subtle flex-shrink-0" />}
                        <span className="flex-1 text-tv-muted">
                            {guide.loading ? 'Loading your TV guide to find which channels show each game…'
                                : guide.error ? `Couldn't load your TV guide (${guide.error}). Games are matched by channel name only.`
                                    : 'No TV guide yet: games are matched by channel name only.'}
                        </span>
                        {guide.canLoad && !guide.loading && (
                            <button onClick={guide.load} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-tv-field border border-tv-border text-xs font-semibold text-tv-text hover:bg-tv-hover">
                                <RefreshCw size={13} /> Load guide
                            </button>
                        )}
                    </div>
                )}

                {data.loading && !games.length ? (
                    <div className="flex items-center justify-center gap-2 py-20 text-tv-muted text-sm" role="status">
                        <Loader2 size={18} className="animate-spin text-tv-accent-fg" /> Loading the schedule…
                    </div>
                ) : onlyMine && games.length > 0 && !matches ? (
                    <div className="flex items-center justify-center gap-2 py-20 text-tv-muted text-sm" role="status">
                        <Loader2 size={18} className="animate-spin text-tv-accent-fg" /> Finding games on your channels…
                    </div>
                ) : groups.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-20 text-center">
                        <CalendarX size={28} className="text-tv-subtle" aria-hidden="true" />
                        <p className="text-sm font-semibold text-tv-text">
                            {data.error ? "Couldn't load the schedule" : onlyMine && games.length ? 'None of these games were found on your channels' : 'No games this day'}
                        </p>
                        {onlyMine && games.length > 0 && (
                            <button onClick={() => setOnlyMine(false)} className="text-xs font-semibold text-tv-accent-fg hover:underline">Show all games</button>
                        )}
                    </div>
                ) : groups.map((group) => (
                    <section key={group.id} aria-label={group.label}>
                        <h2 className="flex items-center gap-2 mb-2.5 text-sm font-semibold text-tv-text">
                            {group.id === 'live' && <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />}
                            {group.label}
                            <span className="font-semibold text-tv-subtle">{group.games.length}</span>
                        </h2>
                        <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                            {group.games.map((g) => <GameCard key={g.id} game={g} matches={matches ? matches[g.id] || [] : null} now={now} />)}
                        </div>
                    </section>
                ))}

                <p className="text-[0.6875rem] text-tv-subtle text-center pb-2">
                    Schedule and scores from ESPN. Channels are found from your TV guide, event channels and broadcaster names, so double-check the odd one.
                </p>
            </div>
        </div>
    );
};

export default SportsView;
