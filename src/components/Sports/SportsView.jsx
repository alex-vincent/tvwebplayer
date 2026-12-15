import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels } from '../../store/useStore';
import { useSportsStore, sameChannel } from '../../store/useSportsStore';
import { fetchDay, fetchAhead, followedLeagues, matchChannelsAsync, progressOf, isSoccer, isTennis, replayWindow, LEAGUES, DAY } from '../../utils/sports';
import { replayChannel, catchupDays } from '../../utils/catchup';
import { loadEPG } from '../../utils/xmltvParser';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { useSlidingIndicator, SLIDING_PILL_CLASS } from '../Shared/useSlidingIndicator';
import ScrollRow from '../Shared/ScrollRow';
import { useScrollMemory } from '../Shared/useScrollMemory';
import { showUndo } from '../Shared/Toast';
import { Trophy, Loader2, Tv, RefreshCw, CalendarX, MoreHorizontal, Star, EyeOff, X, History } from 'lucide-react';

const MINUTE = 60 * 1000;
// Results of the last few days: games on channels with catch-up can be played back from them
const DAYS_BACK = 3;
const DAYS_AHEAD = 7;

const STATUSES = [
    { id: 'all', label: 'All' },
    { id: 'live', label: 'Live' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'results', label: 'Results' },
];
const STATUS_IDS = STATUSES.map((s) => s.id).join();

// Upcoming games are grouped by when they start
const BANDS = [
    { until: 12, label: 'Morning' },
    { until: 17, label: 'Afternoon' },
    { until: 21, label: 'Evening' },
    { until: 24, label: 'Late night' },
];

const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Days are 23 or 25 hours long when the clocks change: land mid-morning, then go back to midnight
const dayAt = (today, offset) => startOfDay(today + offset * DAY + 2 * 60 * MINUTE);
const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const weekday = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short' });
const dateNumber = (ms) => new Date(ms).toLocaleDateString([], { day: 'numeric' });

/** "Today", "Tomorrow" or "Sun 13", for when a followed team plays next. */
const dayWord = (ms, today) => {
    const offset = Math.round((startOfDay(ms) - today) / DAY);
    if (offset === 0) return 'Today';
    if (offset === 1) return 'Tomorrow';
    return new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
};

/** Soccer and tennis say "A v B", home (or the first-named player) first; the rest "A at B", away first. */
const saysV = (game) => isSoccer(game) || isTennis(game);

/** The two teams in the order people say them: "Arsenal v Everton", "Sinner v Alcaraz", "Knicks at 76ers". */
const sides = (game) => (saysV(game) ? [...game.teams].reverse() : game.teams);

/** "Knicks at 76ers", "Arsenal v Everton", or the event's name. */
const gameTitle = (game) => {
    if (game.teams.length !== 2) return game.name;
    const [a, b] = sides(game);
    return `${a.short} ${saysV(game) ? 'v' : 'at'} ${b.short}`;
};

/** A tennis player's games in each set: "6 3 6⁵" (the tiebreak points of a tiebreak set they lost, raised). */
const SetScores = ({ team, className = '' }) => (
    <span className={`flex items-baseline gap-1.5 tabular-nums ${className}`}>
        {team.sets.map((s, i) => (
            <span key={i}>{s.value}{s.tiebreak != null && !s.won && <sup className="text-[0.6em] font-medium">{s.tiebreak}</sup>}</span>
        ))}
    </span>
);

/** "6–4  3–6  2–1": a tennis match's sets, first-named player first. */
const setLine = (game) => {
    const [a, b] = sides(game);
    return a.sets.map((s, i) => `${s.value}–${b.sets[i]?.value ?? 0}`).join('   ');
};

/**
 * Plays a channel showing the game in the video bar at the bottom, so Sports stays on screen.
 * The player can then switch to the game's other channels.
 */
const playChannel = (channel, game, channels) => {
    useSportsStore.getState().setWatching({ id: game.id, title: gameTitle(game), channels });
    useStore.getState().setSelectedChannel(channel);
};

const channelHint = ({ channel, how, programme, replay }) => (replay
    ? `Replay on ${channel.name}, from ${timeOf(replay.replay.startMs)}`
    : how === 'guide'
    ? `${channel.name}: ${programme.title}${programme.subTitle ? ` (${programme.subTitle})` : ''} at ${timeOf(programme.startMs)}`
    : how === 'event' ? `${channel.name}: event channel`
        : how === 'rights' ? `${channel.name}: has this competition in some countries` : `${channel.name}: broadcaster`);

/** The team's logo, or its abbreviation in a circle when there's none. */
const TeamLogo = ({ team, className, text = 'text-[0.625rem]' }) => {
    const [failed, setFailed] = useState(false);
    if (team.logo && !failed) {
        return <img src={team.logo} alt="" loading="lazy" onError={() => setFailed(true)} className={`${className} object-contain flex-shrink-0`} />;
    }
    return (
        <span className={`${className} ${text} rounded-full bg-tv-field border border-tv-border flex items-center justify-center font-bold text-tv-muted flex-shrink-0`} aria-hidden="true">
            {(team.abbr || team.name || '?').slice(0, 4)}
        </span>
    );
};

const FollowStar = ({ size = 12 }) => (
    <Star size={size} fill="currentColor" className="text-amber-500 flex-shrink-0" aria-label="Following" role="img" />
);

/** ⋯ on a game: follow its teams, hide its league or the game. */
const GameMenu = ({ game, className = '' }) => {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const { followed, toggleFollow, hideLeague, hideGame, showLeague, showGames } = useSportsStore(useShallow((s) => ({
        followed: s.followed, toggleFollow: s.toggleFollow, hideLeague: s.hideLeague, hideGame: s.hideGame,
        showLeague: s.showLeague, showGames: s.showGames,
    })));

    useEffect(() => {
        if (!open) return undefined;
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [open]);

    const item = (key, Icon, label, onClick) => (
        <li key={key} role="none">
            <button
                role="menuitem"
                onClick={() => { onClick(); setOpen(false); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-tv-hover"
            >
                <Icon size={15} className="text-tv-muted flex-shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
            </button>
        </li>
    );

    return (
        <div ref={ref} className={`relative flex-shrink-0 ${className}`} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
            <button
                onClick={() => setOpen(!open)}
                aria-label={`More for ${game.name}`}
                aria-haspopup="menu"
                aria-expanded={open}
                className="w-8 h-8 rounded-md flex items-center justify-center text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
            >
                <MoreHorizontal size={16} aria-hidden="true" />
            </button>
            {open && (
                <ul role="menu" className="menu-in origin-top-right absolute z-30 right-0 top-full mt-1 w-64 py-1.5 rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl">
                    {sides(game).map((t) => {
                        const on = followed.some((f) => f.key === t.key);
                        return item(t.key, Star, `${on ? 'Unfollow' : 'Follow'} ${t.name}`, () => toggleFollow(t));
                    })}
                    {item('league', EyeOff, `Hide all ${game.league.label}`, () => {
                        hideLeague(game.league.id);
                        showUndo(`${game.league.label} hidden`, () => showLeague(game.league.id));
                    })}
                    {item('game', EyeOff, 'Hide this game', () => {
                        hideGame(game.id);
                        showUndo(`${gameTitle(game)} hidden`, () => showGames([game.id]));
                    })}
                </ul>
            )}
        </div>
    );
};

// Found in the guide or the channel's own name; the rest are channels of the game's broadcasters
const CONFIRMED = new Set(['guide', 'event']);

/**
 * The channels a finished game can be played back from, with their catch-up: the matches that have
 * it, each with `replay`, the channel to play. Those found in the guide or by name if there are any.
 */
const replaysFor = (game, matches, now) => {
    if (game.state !== 'post' || !matches?.length) return [];
    const list = matches.flatMap((m) => {
        const { startMs, endMs } = replayWindow(game, m.programme);
        const replay = replayChannel(m.channel, startMs, endMs, gameTitle(game), now);
        return replay ? [{ ...m, replay }] : [];
    });
    const confirmed = list.filter((m) => CONFIRMED.has(m.how));
    return confirmed.length ? confirmed : list;
};

const ChannelLogo = ({ src }) => {
    const [failed, setFailed] = useState(false);
    return src && !failed
        ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="w-5 h-5 object-contain" />
        : <Tv size={12} className="text-tv-subtle" aria-hidden="true" />;
};

/** A channel showing the game, with its logo: plays it. playing: it's the one in the video bar. */
const ChannelChip = ({ match, onPlay, playing }) => (
    <button
        onClick={() => { if (!playing) onPlay(match); }}
        title={playing ? `Playing ${match.channel.name}` : channelHint(match)}
        aria-current={playing ? 'true' : undefined}
        className={`flex items-center gap-1.5 min-w-0 max-w-full pl-1 pr-2.5 py-1 rounded-lg border transition text-left ${playing
            ? 'bg-tv-accent/15 border-tv-accent/70 cursor-default'
            : 'bg-tv-field border-tv-border hover:bg-tv-hover hover:border-tv-accent/60'}`}
    >
        <span className="w-6 h-6 rounded bg-tv-bg/60 flex items-center justify-center flex-shrink-0 overflow-hidden">
            <ChannelLogo src={match.channel.logo} />
        </span>
        <span className="truncate text-xs font-medium text-tv-text">{match.channel.name}</span>
        {playing && <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${match.replay ? 'bg-tv-accent-fg' : 'bg-tv-live animate-pulse'}`} aria-hidden="true" />}
    </button>
);

/**
 * The channels showing a game, best first, as small chips with their logos. When the guide or an event
 * channel names the game, only those: a broadcaster has many channels that aren't showing it.
 * matches is null while they're being looked for. replays (from replaysFor): the game is over and
 * these play it back from the channels' catch-up.
 */
const Watch = ({ game, matches, replays = null, shownCount = 2 }) => {
    const [expanded, setExpanded] = useState(false);
    // The channel playing in the video bar, when it was started from this game
    const playing = useStore((s) => s.selectedChannel);
    const watchingThis = useSportsStore((s) => s.watching?.id === game.id);
    if (!matches && !replays) {
        return (
            <p className="flex items-center gap-1.5 text-xs text-tv-subtle">
                <Loader2 size={12} className="animate-spin flex-shrink-0" aria-hidden="true" /> Finding channels…
            </p>
        );
    }
    const confirmed = replays ? [] : matches.filter((m) => CONFIRMED.has(m.how));
    const list = replays || (confirmed.length ? confirmed : matches);
    if (!list.length) return replays ? null : <p className="text-xs text-tv-subtle">Not found on your channels</p>;

    const streamOf = (m) => m.replay || m.channel;
    const isPlaying = (m) => watchingThis && sameChannel(streamOf(m), playing);
    // Keep the playing channel in view even when it's past the first few
    const shown = expanded ? list : list.filter((m, i) => i < shownCount || isPlaying(m));
    const play = (m) => playChannel(streamOf(m), game, list.map(streamOf));
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            {replays && (
                <span className="flex items-center gap-1 pr-0.5 text-[0.6875rem] font-semibold text-tv-muted">
                    <History size={12} aria-hidden="true" /> Replay
                </span>
            )}
            {shown.map((m) => <ChannelChip key={m.channel.url || m.channel.name} match={m} onPlay={play} playing={isPlaying(m)} />)}
            {list.length > shown.length || expanded ? (
                <button
                    onClick={() => setExpanded((v) => !v)}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                >
                    {expanded ? 'Show less' : `+${list.length - shown.length} more`}
                </button>
            ) : null}
        </div>
    );
};

const LiveSide = ({ team, followed }) => (
    <div className="flex flex-col items-center gap-2 text-center min-w-0">
        <TeamLogo team={team} className="w-12 h-12" text="text-xs" />
        <span className="flex items-center gap-1 max-w-full font-semibold text-[0.9375rem] leading-tight">
            <span className="truncate" title={team.name}>{team.short}</span>
            {followed && <FollowStar />}
        </span>
    </div>
);

/** A big card for a game being played now: score, how far in, and a Watch button. */
const LiveCard = ({ game, matches, followedKeys }) => {
    const progress = progressOf(game);
    const [a, b] = sides(game);
    const fav = game.teams.some((t) => followedKeys.has(t.key));
    return (
        <article className={`rounded-2xl border bg-tv-surface p-4 sm:p-[1.125rem] flex flex-col gap-4 ${fav ? 'border-amber-400/40' : 'border-tv-live/40'}`}>
            <div className="flex items-center gap-2 text-xs min-w-0">
                <span className="font-semibold text-tv-live whitespace-nowrap">LIVE{game.detail ? ` · ${game.detail}` : ''}</span>
                <span className="flex-1" />
                <span className="text-tv-subtle truncate" title={game.round || undefined}>
                    {game.tournament ? `${game.league.label} · ${game.tournament}` : game.league.label}
                </span>
                <GameMenu game={game} className="-my-2 -mr-2" />
            </div>
            {game.teams.length === 2 ? (
                <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
                    <LiveSide team={a} followed={followedKeys.has(a.key)} />
                    <span className="text-3xl sm:text-4xl font-bold tabular-nums tracking-tight whitespace-nowrap">{a.score ?? 0} – {b.score ?? 0}</span>
                    <LiveSide team={b} followed={followedKeys.has(b.key)} />
                    {isTennis(game) && a.sets.length > 0 && (
                        <p className="col-span-3 -mt-1 text-center text-sm text-tv-muted tabular-nums whitespace-pre" aria-label="Games in each set">{setLine(game)}</p>
                    )}
                </div>
            ) : (
                <div className="min-w-0">
                    <p className="text-base font-semibold text-tv-text leading-snug">{game.name}</p>
                    {game.venue && <p className="text-xs text-tv-subtle truncate mt-0.5">{game.venue}</p>}
                </div>
            )}
            {progress != null && (
                <div
                    role="progressbar"
                    aria-label="How far into the game"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress * 100)}
                    className="h-1 rounded-full bg-tv-hover overflow-hidden"
                >
                    <div className="h-full bg-tv-live" style={{ width: `${progress * 100}%` }} />
                </div>
            )}
            <div className="mt-auto"><Watch game={game} matches={matches} shownCount={3} /></div>
        </article>
    );
};

/** A small card for a game later on, or one that's over. */
const GameTile = ({ game, matches, now, followedKeys }) => {
    const final = game.state === 'post';
    const replays = final ? replaysFor(game, matches, now) : null;
    const soon = game.startMs - now;
    const fav = game.teams.some((t) => followedKeys.has(t.key));
    const when = final ? (game.detail || 'Final') : game.timeKnown ? timeOf(game.startMs) : 'Time TBD';
    const hasWinner = game.teams.some((t) => t.winner);
    return (
        <article className={`rounded-xl border bg-tv-surface p-3 flex flex-col gap-2.5 ${fav ? 'border-amber-400/40' : 'border-tv-border'}`}>
            <div className="flex items-center gap-2 text-[0.6875rem] text-tv-subtle min-w-0">
                <span className="truncate">
                    {game.league.label} · <span className="font-semibold text-tv-muted">{when}</span>
                    {!final && game.timeKnown && soon > 0 && soon < 2 * 60 * MINUTE && ` · in ${Math.max(1, Math.round(soon / MINUTE))} min`}
                </span>
                <span className="flex-1" />
                <GameMenu game={game} className="-my-2 -mr-1.5" />
            </div>
            {game.teams.length === 2 ? (
                <div className="flex flex-col gap-1.5">
                    {sides(game).map((t) => (
                        <div key={t.key} className={`flex items-center gap-2 min-w-0 ${final && hasWinner && !t.winner ? 'opacity-60' : ''}`}>
                            <TeamLogo team={t} className="w-5 h-5" text="text-[0.5rem]" />
                            <span className="truncate text-[0.8125rem] font-semibold text-tv-text" title={t.name}>{t.short}</span>
                            {followedKeys.has(t.key) && <FollowStar size={11} />}
                            <span className="flex-1" />
                            {final && (t.sets
                                ? <SetScores team={t} className="text-[0.8125rem] font-bold" />
                                : t.score != null && <span className="text-[0.8125rem] font-bold tabular-nums">{t.score}</span>)}
                        </div>
                    ))}
                    {game.tournament && (
                        <p className="text-[0.6875rem] text-tv-subtle truncate">{[game.tournament, game.round].filter(Boolean).join(' · ')}</p>
                    )}
                </div>
            ) : (
                <p className="text-[0.8125rem] font-semibold text-tv-text leading-snug">{game.name}</p>
            )}
            {(!final || replays.length > 0) && <div className="mt-auto pt-0.5"><Watch game={game} matches={matches} replays={replays} /></div>}
        </article>
    );
};

/** A team you follow and its game now, today or next. */
const TeamCard = ({ team, game, matches, today, now, editing, onUnfollow }) => {
    let line = 'No games in the next week';
    let tone = 'text-tv-subtle';
    // A game that's over: played back from catch-up, if its channels have it
    const replays = game?.state === 'post' ? replaysFor(game, matches, now) : null;
    if (game) {
        const me = game.teams.find((t) => t.key === team.key);
        const them = game.teams.find((t) => t.key !== team.key);
        const vs = `${me?.home || isTennis(game) ? 'v' : 'at'} ${them?.short || ''}`;
        const score = `${me?.score ?? 0}–${them?.score ?? 0}`;
        if (game.state === 'in') { line = `LIVE · ${score} ${vs}`; tone = 'text-tv-live font-semibold'; }
        else if (game.state === 'post') line = `Final · ${score} ${vs}`;
        else { line = `${dayWord(game.startMs, today)}${game.timeKnown ? ` · ${timeOf(game.startMs)}` : ''} ${vs}`; tone = 'text-tv-text'; }
    }
    return (
        <article className="flex items-start gap-3 rounded-xl border border-tv-border bg-tv-surface px-3.5 py-3 min-w-0">
            <TeamLogo team={team} className="w-9 h-9" />
            <div className="flex-1 min-w-0 flex flex-col gap-1">
                <span className="font-semibold text-tv-text truncate">{team.name}</span>
                <span className={`text-xs truncate ${tone}`}>{line}</span>
                {game && (!replays || replays.length > 0) && <div className="pt-1"><Watch game={game} matches={matches} replays={replays} /></div>}
            </div>
            {editing && (
                <button
                    onClick={onUnfollow}
                    aria-label={`Unfollow ${team.name}`}
                    className="w-8 h-8 -mr-1.5 rounded-md flex items-center justify-center text-tv-muted hover:text-tv-text hover:bg-tv-hover flex-shrink-0"
                >
                    <X size={16} aria-hidden="true" />
                </button>
            )}
        </article>
    );
};

const Section = ({ title, count, dot = false, icon = null, action = null, children }) => (
    <section aria-label={title}>
        <h2 className="flex items-center gap-2 mb-3 text-sm font-semibold text-tv-text">
            {dot && <span className="w-2 h-2 rounded-full bg-tv-live animate-pulse" aria-hidden="true" />}
            {icon}
            {title}
            {count != null && <span className="text-tv-subtle">{count}</span>}
            {action && <span className="ml-auto">{action}</span>}
        </h2>
        {children}
    </section>
);

const LinkButton = ({ onClick, children }) => (
    <button onClick={onClick} className="font-semibold text-tv-accent-fg hover:underline">{children}</button>
);

const Chip = ({ active, onClick, children }) => (
    <button
        onClick={onClick}
        aria-pressed={active}
        className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold transition border flex-shrink-0 ${active
            ? 'bg-tv-accent text-tv-on-accent border-transparent'
            : 'bg-tv-field text-tv-muted border-tv-border hover:text-tv-text hover:bg-tv-hover'}`}
    >
        {children}
    </button>
);

/** Loads the TV guide if it isn't loaded yet, so games can be found on your channels. */
const useGuide = () => {
    const { playlistId, xmltvData, customEpgUrl, xtreamCredentials } = useStore(useShallow((s) => ({
        playlistId: s.activePlaylistId, xmltvData: s.xmltvData, customEpgUrl: s.customEpgUrl, xtreamCredentials: s.xtreamCredentials,
    })));
    const epgUrl = customEpgUrl || (xtreamCredentials?.url
        ? xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass)
        : null);
    const [state, setState] = useState({ loading: false, error: null });
    const started = useRef(null); // the playlist whose guide was asked for

    const load = async () => {
        const { channels, setXmltvData } = useStore.getState();
        if (!epgUrl || !channels.length) return;
        // After switching playlists, this one's result isn't the one to report
        const current = () => useStore.getState().activePlaylistId === playlistId;
        setState({ loading: true, error: null });
        try {
            setXmltvData(await loadEPG(epgUrl, channels), Date.now(), playlistId);
            if (current()) setState({ loading: false, error: null });
        } catch (err) {
            if (current()) setState({ loading: false, error: err.message || 'Unknown error' });
        }
    };

    useEffect(() => {
        if (started.current !== playlistId) setState({ loading: false, error: null });
        if (!xmltvData && epgUrl && started.current !== playlistId) {
            started.current = playlistId;
            load();
        }
    }, [xmltvData, epgUrl, playlistId]); // eslint-disable-line react-hooks/exhaustive-deps

    return { hasGuide: !!xmltvData, canLoad: !!epgUrl, ...state, load };
};

/**
 * Finding the games on a big playlist and guide takes a moment, and this page is rebuilt every time
 * Sports is opened: keep the last result of each list (the day's games, your teams' next games),
 * so going back to Sports with the same games is instant.
 */
const lastMatch = {};

/**
 * For each game, the channels showing it. Worked out in the background (in slices, so opening Sports
 * and its tab animation stay smooth); until then the last result for these games, or null.
 */
const useMatches = (games, channels, xmltvData, favorites, slot) => {
    // Matching only needs redoing when the set of games changes, not every score update
    const gamesKey = games.map((g) => g.id).join(',');
    const gamesRef = useRef(games);
    gamesRef.current = games;
    const [, setDone] = useState(0);

    const m = lastMatch[slot];
    const sameGames = m?.gamesKey === gamesKey;
    const current = sameGames && m.channels === channels && m.xmltvData === xmltvData && m.favorites === favorites;

    useEffect(() => {
        if (!gamesKey || current) return undefined;
        const controller = new AbortController();
        matchChannelsAsync(gamesRef.current, channels, xmltvData, favorites, controller.signal).then((result) => {
            if (!result) return;
            lastMatch[slot] = { gamesKey, channels, xmltvData, favorites, result };
            setDone((n) => n + 1);
        });
        return () => controller.abort();
    }, [gamesKey, channels, xmltvData, favorites]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!gamesKey) return { matches: {}, finding: false };
    // A guide that just loaded refines the matches: keep showing the earlier ones meanwhile
    return { matches: sameGames ? m.result : null, finding: !current };
};

/** The coming week's games in the leagues of the teams you follow (every soccer competition for a soccer team). */
const useTeamGames = (followed, today) => {
    const leagueKey = followedLeagues(followed).sort().join(',');
    const [games, setGames] = useState([]);
    useEffect(() => {
        if (!leagueKey) { setGames([]); return undefined; }
        let cancelled = false;
        const load = () => fetchAhead(leagueKey.split(','), today, DAYS_AHEAD).then((g) => { if (!cancelled) setGames(g); });
        load();
        const timer = setInterval(load, MINUTE);
        return () => { cancelled = true; clearInterval(timer); };
    }, [leagueKey, today]);
    return games;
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

const SportsView = () => {
    const { channels, xmltvData, favorites } = useStore(useShallow((s) => ({
        channels: selectVisibleChannels(s), xmltvData: s.xmltvData, favorites: s.favorites,
    })));
    const { followed, hiddenLeagues, hiddenGames, toggleFollow, showLeague, showGames } = useSportsStore(useShallow((s) => ({
        followed: s.followed, hiddenLeagues: s.hiddenLeagues, hiddenGames: s.hiddenGames,
        toggleFollow: s.toggleFollow, showLeague: s.showLeague, showGames: s.showGames,
    })));
    const guide = useGuide();
    const [now, setNow] = useState(() => Date.now());
    const today = startOfDay(now);
    // Days from today: after midnight "Today" moves on with the clock
    const [offset, setOffset] = useState(0);
    const dayStart = dayAt(today, offset);
    const isToday = offset === 0;
    // Only today mixes live, upcoming and finished games: on another day (all results, or all
    // still to come) All / Live / Upcoming / Results is hidden and everything shows
    const [statusPick, setStatus] = useState('all');
    const status = isToday ? statusPick : 'all';
    // The pill follows the mouse, as in the top bar: it leaves the picked tab for the one pointed at
    // and slides back on the way out. Mouse only, so a tap on a phone doesn't leave it stuck.
    const [statusHover, setStatusHover] = useState(null);
    const statusLit = statusHover || status;
    const statusPill = useSlidingIndicator(statusLit, STATUS_IDS);
    const [picked, setPicked] = useState([]); // league ids, and 'following'
    const [showAll, setShowAll] = useState(false); // games that aren't on your channels too
    const [editingTeams, setEditingTeams] = useState(false);
    const [data, setData] = useState({ day: null, games: [], loading: true, error: null });
    const scrollRef = useRef(null);

    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(t);
    }, []);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setData((d) => ({ ...d, loading: true, error: null, ...(d.day !== dayStart ? { day: dayStart, games: [] } : {}) }));
            try {
                const games = await fetchDay(dayStart, { live: isToday });
                if (!cancelled) setData({ day: dayStart, games, loading: false, error: null });
            } catch (err) {
                if (!cancelled) setData((d) => ({ ...d, loading: false, error: err.message || 'Unknown error' }));
            }
        };
        load();
        // Today's scores and start times change: refresh every minute while this page is open
        const timer = isToday ? setInterval(load, MINUTE) : null;
        return () => { cancelled = true; if (timer) clearInterval(timer); };
    }, [dayStart, isToday]);

    useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }); }, [dayStart]);
    // The page as it opens; a day or filter picked here isn't kept when you leave
    useScrollMemory(scrollRef, isToday && status === 'all' && !picked.length && !showAll ? 'sports' : null);

    const games = data.games;
    const { matches, finding } = useMatches(games, channels, xmltvData, favorites, 'day');

    const followedKeys = new Set(followed.map((f) => f.key));
    const isFav = (g) => g.teams.some((t) => followedKeys.has(t.key));
    // On your channels: found in the guide, an event channel or a broadcaster ESPN lists. A rights
    // holder (beIN, Canal+) has many games it doesn't show: it only counts when there's no guide to check.
    const isMine = (g) => (matches?.[g.id] || []).some((m) => m.how !== 'rights' || !guide.hasGuide);

    const unhidden = games.filter((g) => !hiddenLeagues.includes(g.league.id) && !hiddenGames.includes(g.id));
    const mine = matches ? unhidden.filter(isMine) : [];
    const pool = showAll ? unhidden : mine;
    const inStatus = (g) => status === 'all'
        || (status === 'live' ? g.state === 'in' : status === 'upcoming' ? g.state === 'pre' : g.state === 'post');
    const inPick = (id, g) => (id === 'following' ? isFav(g) : g.league.id === id);
    const inPicked = (g) => !picked.length || picked.some((id) => inPick(id, g));
    const visible = pool.filter((g) => inStatus(g) && inPicked(g));
    const favFirst = (list) => [...list.filter(isFav), ...list.filter((g) => !isFav(g))];

    const live = favFirst(visible.filter((g) => g.state === 'in'));
    const upcoming = visible.filter((g) => g.state === 'pre');
    const finished = favFirst(visible.filter((g) => g.state === 'post'));
    const bands = [...BANDS.map((b) => ({ label: b.label, games: [] })), { label: 'Time TBD', games: [] }];
    for (const g of upcoming) {
        const hour = new Date(g.startMs).getHours();
        bands[g.timeKnown ? BANDS.findIndex((b) => hour < b.until) : BANDS.length].games.push(g);
    }

    // A chip for each league playing this day, in the order of LEAGUES: they stay put when
    // All / Live / Upcoming / Results changes, only their counts do
    const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const chips = [
        ...(followed.length ? [{ id: 'following', label: 'Following', star: true }] : []),
        ...LEAGUES.map((l) => ({ id: l.id, label: l.label })),
    ]
        .filter((c) => pool.some((g) => inPick(c.id, g)) || picked.includes(c.id))
        .map((c) => ({ ...c, n: pool.filter((g) => inStatus(g) && inPick(c.id, g)).length }));
    const liveCount = pool.filter((g) => g.state === 'in' && inPicked(g)).length;

    // Your teams: what's on now, today or next, whichever day you're looking at
    const teamGames = useTeamGames(followed, today);
    const teams = followed.map((team) => ({ team, game: nextGame(team.key, teamGames, today) }));
    const teamGameList = [...new Map(teams.filter((t) => t.game).map((t) => [t.game.id, t.game])).values()];
    const { matches: teamMatches } = useMatches(teamGameList, channels, xmltvData, favorites, 'teams');
    const showTeams = isToday && status === 'all' && followed.length > 0 && picked.every((id) => id === 'following');

    const others = matches ? unhidden.length - mine.length : 0;
    const replayable = matches ? mine.filter((g) => replaysFor(g, matches[g.id], now).length > 0).length : 0;
    // Finished games are replayed from the channels' catch-up: say so when the provider keeps none
    const noCatchup = useStore((s) => !s.channels.some((c) => catchupDays(c) > 0));
    const hiddenHere = hiddenGames.filter((id) => games.some((g) => g.id === id));
    const days = Array.from({ length: DAYS_BACK + DAYS_AHEAD }, (_, i) => i - DAYS_BACK);
    const nothing = !live.length && !upcoming.length && !finished.length;
    const waiting = !matches && !showAll && games.length > 0;
    const tileGrid = 'grid gap-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5';

    return (
        <div ref={scrollRef} data-page-scroll className="h-full overflow-y-auto thin-scrollbar">
            <div className="sticky top-0 z-20 bg-tv-bg/95 backdrop-blur border-b border-tv-border">
                <div className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-3 flex flex-col gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <Trophy size={20} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                        <h1 className="text-lg sm:text-xl font-bold text-tv-text">Sports</h1>
                        <span className="text-xs text-tv-subtle truncate">
                            {data.loading && !games.length ? 'Loading the schedule…'
                                : !games.length ? ''
                                    : !matches ? 'Finding games on your channels…'
                                        : `${mine.length} ${mine.length === 1 ? 'game' : 'games'} on your channels${replayable ? ` · ${replayable} to replay` : ''}`}
                        </span>
                        {(data.loading || finding) && games.length > 0 && <Loader2 size={14} className="animate-spin text-tv-subtle flex-shrink-0" aria-label="Updating" />}
                    </div>

                    <ScrollRow as="nav" aria-label="Day" className="flex gap-1.5 -mx-1 px-1">
                        {days.map((o) => {
                            const d = dayAt(today, o);
                            const on = o === offset;
                            return (
                                <button
                                    key={o}
                                    onClick={() => setOffset(o)}
                                    aria-pressed={on}
                                    aria-label={new Date(d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
                                    className={`flex flex-col items-center min-w-[3.75rem] px-2.5 py-1.5 rounded-xl border transition flex-shrink-0 ${on
                                        ? 'bg-tv-hover border-tv-border text-tv-text'
                                        : 'border-transparent text-tv-muted hover:text-tv-text hover:bg-tv-hover/60'}`}
                                >
                                    <span className="text-[0.6875rem] font-medium">{o === 0 ? 'Today' : weekday(d)}</span>
                                    <span className="text-[0.9375rem] font-bold leading-tight">{dateNumber(d)}</span>
                                </button>
                            );
                        })}
                    </ScrollRow>

                    {/* Always one line of leagues, however many play: on phones under the status tabs (only on Today),
                        on anything wider beside them. What doesn't fit scrolls sideways; Clear stays in view. */}
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-0 min-w-0">
                        <div ref={statusPill.navRef} role="group" aria-label="Show" onPointerLeave={() => setStatusHover(null)} className={`relative ${isToday ? 'flex' : 'hidden'} gap-0.5 flex-shrink-0 p-[3px] rounded-[0.625rem] bg-tv-field border border-tv-border [&>button]:flex-1 [&>button]:justify-center sm:[&>button]:flex-none`}>
                            <span
                                ref={statusPill.pillRef}
                                aria-hidden="true"
                                className={`${SLIDING_PILL_CLASS} rounded-[0.4375rem] ${statusLit === 'live' ? 'bg-tv-live/15' : 'bg-tv-hover'}`}
                            />
                            {STATUSES.map((s) => {
                                const on = status === s.id;
                                const lit = statusLit === s.id;
                                const isLive = s.id === 'live';
                                return (
                                    <button
                                        key={s.id}
                                        ref={statusPill.tabRef(s.id)}
                                        onClick={() => setStatus(s.id)}
                                        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setStatusHover(s.id); }}
                                        aria-pressed={on}
                                        className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-[0.4375rem] text-xs font-semibold whitespace-nowrap transition-colors duration-300 ${lit
                                            ? (isLive ? 'text-tv-live' : 'text-tv-text')
                                            : 'text-tv-muted'}`}
                                    >
                                        {isLive && <span className="w-[7px] h-[7px] rounded-full bg-tv-live" aria-hidden="true" />}
                                        {s.label}{isLive && ` ${liveCount}`}
                                    </button>
                                );
                            })}
                        </div>
                        {chips.length > 0 && isToday && <span className="hidden sm:block w-px h-5 bg-tv-border mx-3 flex-shrink-0" aria-hidden="true" />}
                        {(chips.length > 0 || picked.length > 0) && (
                            <div className="flex items-center min-w-0 flex-1">
                                <ScrollRow role="group" aria-label="Leagues" className="flex items-center gap-1.5 min-w-0 flex-1 -mx-1 px-1 py-0.5">
                                    {chips.map((c) => (
                                        <Chip key={c.id} active={picked.includes(c.id)} onClick={() => togglePick(c.id)}>
                                            {c.star && <Star size={12} fill="currentColor" className={picked.includes(c.id) ? '' : 'text-amber-500'} aria-hidden="true" />}
                                            {c.label} <span className="opacity-70">{c.n}</span>
                                        </Chip>
                                    ))}
                                </ScrollRow>
                                {picked.length > 0 && (
                                    <button onClick={() => setPicked([])} className="ml-1 px-2.5 py-1.5 text-xs font-semibold text-tv-accent-fg hover:underline whitespace-nowrap flex-shrink-0">
                                        Clear{picked.length > 1 ? ` ${picked.length}` : ''}
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <div className="max-w-[1600px] mx-auto px-3 sm:px-6 py-5 flex flex-col gap-7">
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
                ) : waiting ? (
                    <div className="flex items-center justify-center gap-2 py-20 text-tv-muted text-sm" role="status">
                        <Loader2 size={18} className="animate-spin text-tv-accent-fg" /> Finding games on your channels…
                    </div>
                ) : (
                    <>
                        {status === 'all' || status === 'live' ? live.length > 0 && (
                            <Section title="Live now" count={live.length} dot>
                                <div className="grid gap-3 grid-cols-1 md:grid-cols-2 xl:grid-cols-3">
                                    {live.map((g) => <LiveCard key={g.id} game={g} matches={matches?.[g.id] || []} followedKeys={followedKeys} />)}
                                </div>
                            </Section>
                        ) : null}

                        {showTeams && (
                            <Section
                                title="Your teams"
                                icon={<Star size={14} fill="currentColor" className="text-amber-500" aria-hidden="true" />}
                                action={<LinkButton onClick={() => setEditingTeams((v) => !v)}>{editingTeams ? 'Done' : 'Edit'}</LinkButton>}
                            >
                                <div className="grid gap-2.5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                                    {teams.map(({ team, game }) => (
                                        <TeamCard
                                            key={team.key}
                                            team={team}
                                            game={game}
                                            matches={game && teamMatches ? teamMatches[game.id] || [] : null}
                                            today={today}
                                            now={now}
                                            editing={editingTeams}
                                            onUnfollow={() => toggleFollow(team)}
                                        />
                                    ))}
                                </div>
                            </Section>
                        )}

                        {upcoming.length > 0 && (
                            <Section title={isToday ? 'Later today' : 'Games'} count={upcoming.length}>
                                <div className="flex flex-col gap-5">
                                    {bands.filter((b) => b.games.length).map((b) => (
                                        <div key={b.label}>
                                            <h3 className="mb-2 text-[0.6875rem] font-bold uppercase tracking-wider text-tv-subtle">{b.label}</h3>
                                            <div className={tileGrid}>
                                                {favFirst(b.games).map((g) => <GameTile key={g.id} game={g} matches={matches ? matches[g.id] || [] : null} now={now} followedKeys={followedKeys} />)}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </Section>
                        )}

                        {finished.length > 0 && (
                            <Section title={isToday ? 'Finished' : 'Results'} count={finished.length}>
                                {noCatchup && (
                                    <p className="-mt-1.5 mb-3 flex items-center gap-1.5 text-xs text-tv-subtle">
                                        <History size={12} className="flex-shrink-0" aria-hidden="true" />
                                        Your provider doesn't offer catch-up on any channel, so finished games can't be replayed.
                                    </p>
                                )}
                                <div className={tileGrid}>
                                    {finished.map((g) => <GameTile key={g.id} game={g} matches={matches ? matches[g.id] || [] : null} now={now} followedKeys={followedKeys} />)}
                                </div>
                            </Section>
                        )}

                        {nothing && (
                            <div className="flex flex-col items-center gap-2 py-16 text-center">
                                <CalendarX size={28} className="text-tv-subtle" aria-hidden="true" />
                                <p className="text-sm font-semibold text-tv-text">
                                    {data.error && !games.length ? "Couldn't load the schedule"
                                        : !games.length ? 'No games this day'
                                            : !pool.length ? `None of this day's ${unhidden.length} games were found on your channels`
                                                : 'Nothing matches these filters'}
                                </p>
                                {pool.length > 0 && (picked.length > 0 || status !== 'all') && (
                                    <LinkButton onClick={() => { setPicked([]); setStatus('all'); }}>Clear filters</LinkButton>
                                )}
                            </div>
                        )}
                    </>
                )}

                <div className="flex flex-col items-center gap-1.5 pt-1 text-xs text-tv-subtle text-center">
                    {matches && (showAll || others > 0) && (
                        <p>
                            {showAll
                                ? <>Showing games that aren’t on your channels too · <LinkButton onClick={() => setShowAll(false)}>Hide them</LinkButton></>
                                : <>{others} more {others === 1 ? 'game isn’t' : 'games aren’t'} on your channels · <LinkButton onClick={() => setShowAll(true)}>Show them</LinkButton></>}
                        </p>
                    )}
                    {(hiddenLeagues.length > 0 || hiddenHere.length > 0) && (
                        <p className="flex flex-wrap justify-center gap-x-4 gap-y-1">
                            {hiddenLeagues.map((id) => (
                                <span key={id}>
                                    Hidden: {LEAGUES.find((l) => l.id === id)?.label || id} · <LinkButton onClick={() => showLeague(id)}>Show again</LinkButton>
                                </span>
                            ))}
                            {hiddenHere.length > 0 && (
                                <span>
                                    {hiddenHere.length} hidden {hiddenHere.length === 1 ? 'game' : 'games'} this day · <LinkButton onClick={() => showGames(hiddenHere)}>Show</LinkButton>
                                </span>
                            )}
                        </p>
                    )}
                    <p className="text-[0.6875rem]">
                        Schedule and scores from ESPN. Channels are found from your TV guide, event channels and broadcaster names, so double-check the odd one.
                    </p>
                </div>
            </div>
        </div>
    );
};

export default SportsView;
