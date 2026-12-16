/** Sports: the day's games on your channels, with scores, and the teams you follow. */
import React, { memo, useMemo, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { useStore } from '../../../src/store/useStore';
import { useSportsStore } from '../../../src/store/useSportsStore';
import { LEAGUES, progressOf } from '../../../src/utils/sports';
import { catchupDays } from '../../../src/utils/catchup';
import { Bar, Button, Chip, Focusable, Icon, Message, outlined, Spinner, Txt, useEvent, useNow } from '../ui/kit';
import { Picture } from '../ui/poster';
import { color, PREVIEW, SAFE_X } from '../ui/theme';
import { DAYS_AHEAD, DAYS_BACK, dayAt, gameTitle, sides, teamLine, timeOf, useDay, useTeams, watchOn } from '../data/sports';
import { useGuideStatus } from '../data/guide';
import { nav } from '../nav';
import { playChannel } from './Live';

const GAP = 24;
const WIDTH = 1920 - SAFE_X * 2;
const widthFor = (columns) => (WIDTH - GAP * (columns - 1)) / columns;
const STAR = '#fbbf24';
const CHOICES = 40; // channels in a game's menu: a broadcaster can have hundreds

// Games still to come are grouped by when they start
const BANDS = [{ until: 12, label: 'Morning' }, { until: 17, label: 'Afternoon' }, { until: 21, label: 'Evening' }, { until: 24, label: 'Late night' }];
const STATUSES = [{ id: 'all', label: 'All' }, { id: 'live', label: 'Live' }, { id: 'upcoming', label: 'Upcoming' }, { id: 'results', label: 'Results' }];
const STATE_OF = { live: 'in', upcoming: 'pre', results: 'post' };

/* ---------- Watching ---------- */

const watch = (game, options, option) => {
    // The player can then switch between the game's channels
    useSportsStore.getState().setWatching({ id: game.id, title: gameTitle(game), channels: options.slice(0, CHOICES).map((o) => o.channel) });
    playChannel(option.channel);
};
const watchItems = (game, options) => (options || []).slice(0, CHOICES).map((o) => ({ title: o.name, detail: o.detail, icon: 'play', onPress: () => watch(game, options, o) }));

/** A long press: follow its teams, hide its league or the game. */
const gameMenu = (game, options) => {
    const { followed, toggleFollow, hideLeague, hideGame } = useSportsStore.getState();
    nav.menu(gameTitle(game), [
        ...watchItems(game, options).slice(0, 4),
        ...sides(game).map((t) => ({ title: `${followed.some((f) => f.key === t.key) ? 'Unfollow' : 'Follow'} ${t.name}`, icon: 'star', onPress: () => toggleFollow(t) })),
        { title: `Hide all ${game.league.label}`, detail: 'Bring it back at the bottom of the page', icon: 'hide', onPress: () => hideLeague(game.league.id) },
        { title: 'Hide this game', icon: 'hide', onPress: () => hideGame(game.id) },
    ]);
};

/** A press: plays it, or asks which channel when there are several. */
const openGame = (game, options) => {
    if (!options?.length) gameMenu(game, options);
    else if (options.length === 1) watch(game, options, options[0]);
    else nav.menu(gameTitle(game), watchItems(game, options));
};

/* ---------- Cards ---------- */

const channelsLine = (game, options) => {
    if (!options) return 'Finding channels…';
    if (!options.length) return game.state === 'post' ? '' : 'Not found on your channels';
    return `${game.state === 'post' ? 'Replay: ' : ''}${options[0].name}${options.length > 1 ? `  +${options.length - 1}` : ''}`;
};

const scoreOf = (team) => (team.sets?.length ? team.sets.map((s) => s.value).join('  ') : team.score ?? '');

const Team = ({ team, score, dim, followed, big }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, opacity: dim ? 0.55 : 1 }}>
        <Picture src={logoOf(team)} icon="trophy" fit="contain" iconSize={20} style={{ width: big ? 46 : 34, height: big ? 46 : 34, backgroundColor: 'transparent' }} />
        <Txt s={big ? 'body' : 'small'} bold numberOfLines={1} style={{ flexShrink: 1 }}>{team.short}</Txt>
        {followed && <Icon name="star" s={18} c={STAR} fill />}
        <View style={{ flex: 1 }} />
        {score !== '' && <Txt s={big ? 'heading' : 'small'} bold style={{ fontVariant: ['tabular-nums'] }}>{score}</Txt>}
    </View>
);

// ESPN has versions of its logos for dark backgrounds
const logoOf = (team) => team.logo?.replace(/(\/teamlogos\/(?:nfl|nba|nhl|mlb|wnba|ncaa))\/500\//, '$1/500-dark/');

const card = (width, height, edge) => (f) => ({
    width, height, borderRadius: 18, padding: 20, justifyContent: 'space-between', ...outlined(f, color.surface, edge || undefined),
});

const GameCard = memo(({ game, options, followed, big, width, now, first }) => {
    const live = game.state === 'in';
    const over = game.state === 'post';
    const decided = over && game.teams.some((t) => t.winner);
    const soon = game.startMs - now;
    const progress = big ? progressOf(game) : null;
    const when = live ? `LIVE${game.detail ? ` · ${game.detail}` : ''}` : over ? game.detail || 'Final'
        : !game.timeKnown ? 'Time TBD' : `${timeOf(game.startMs)}${soon > 0 && soon < 2 * 3600000 ? ` · in ${Math.max(1, Math.round(soon / 60000))} min` : ''}`;
    const fav = game.teams.some((t) => followed.has(t.key));
    return (
        <Focusable
            first={first} grow={1.04} label={`${gameTitle(game)}, ${when}`}
            onPress={() => openGame(game, options)} onLongPress={() => gameMenu(game, options)}
            style={card(width, big ? 236 : 206, fav ? 'rgba(251,191,36,0.45)' : live ? 'rgba(242,85,74,0.4)' : null)}
        >
            <View style={{ flexDirection: 'row', gap: 12 }}>
                <Txt s={19} bold c={live ? color.live : color.muted} numberOfLines={1} style={{ flexShrink: 0 }}>{when}</Txt>
                <Txt s={19} c={color.subtle} numberOfLines={1} style={{ flex: 1, textAlign: 'right' }}>{[game.league.label, game.tournament].filter(Boolean).join(' · ')}</Txt>
            </View>
            {game.teams.length === 2
                ? <View style={{ gap: big ? 8 : 6 }}>{sides(game).map((t) => <Team key={t.key} team={t} big={big} score={game.state === 'pre' ? '' : scoreOf(t)} dim={decided && !t.winner} followed={followed.has(t.key)} />)}</View>
                : <Txt s={big ? 'body' : 'small'} bold numberOfLines={2}>{game.name}</Txt>}
            <View style={{ gap: 10 }}>
                {progress != null && <Bar value={progress} tint={color.live} style={{ height: 5 }} />}
                <Txt s={19} c={options?.length ? color.muted : color.subtle} numberOfLines={1}>{channelsLine(game, options)}</Txt>
            </View>
        </Focusable>
    );
});
GameCard.displayName = 'GameCard';

const TeamCard = ({ team, game, options, today, width }) => {
    const line = teamLine(team, game, today);
    const unfollow = () => nav.menu(team.name, [...watchItems(game, options).slice(0, 4), { title: `Unfollow ${team.name}`, icon: 'star', onPress: () => useSportsStore.getState().toggleFollow(team) }]);
    return (
        <Focusable label={`${team.name}, ${line}`} grow={1.04} onPress={() => (options?.length ? openGame(game, options) : unfollow())} onLongPress={unfollow} style={card(width, 132)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, flex: 1 }}>
                <Picture src={logoOf(team)} icon="trophy" fit="contain" iconSize={34} style={{ width: 64, height: 64, backgroundColor: 'transparent' }} />
                <View style={{ flex: 1 }}>
                    <Txt s="small" bold numberOfLines={1}>{team.name}</Txt>
                    <Txt s={19} c={game?.state === 'in' ? color.live : color.muted} numberOfLines={1}>{line}</Txt>
                    {game && options?.length > 0 && <Txt s={19} c={color.subtle} numberOfLines={1}>{channelsLine(game, options)}</Txt>}
                </View>
            </View>
        </Focusable>
    );
};

/* ---------- The page ---------- */

const inRows = (list, columns) => Array.from({ length: Math.ceil(list.length / columns) }, (_, i) => list.slice(i * columns, (i + 1) * columns));

export const Sports = () => {
    const now = useNow();
    const today = dayAt(now, 0);
    const [offset, setOffset] = useState(0);
    const [pick, setStatus] = useState('all');
    const [league, setLeague] = useState(null); // a league's id, or 'following'
    const [showAll, setShowAll] = useState(false); // games that aren't on your channels too
    const { followed, hiddenLeagues, hiddenGames, showLeague, showGames } = useSportsStore();
    const { games, matches, loading, error } = useDay(today, offset);
    const { teams, matches: teamMatches } = useTeams(today);
    const hasGuide = useStore((s) => !!s.xmltvData);
    const guide = useGuideStatus();
    const watching = useStore((s) => !!s.selectedChannel);
    const noCatchup = useStore((s) => !s.channels.some((c) => catchupDays(c) > 0));
    const followedKeys = useMemo(() => new Set(followed.map((f) => f.key)), [followed]);
    const isToday = offset === 0;
    const status = isToday ? pick : 'all'; // only today mixes live, upcoming and finished games

    const isFav = (g) => g.teams.some((t) => followedKeys.has(t.key));
    // Rights holders (beIN, Canal+) have many games they don't show: they only count with no guide to check
    const isMine = (g) => (matches?.[g.id] || []).some((m) => m.how !== 'rights' || !hasGuide);
    const inLeague = (id, g) => (id === 'following' ? isFav(g) : g.league.id === id);
    const unhidden = games.filter((g) => !hiddenLeagues.includes(g.league.id) && !hiddenGames.includes(g.id));
    const mine = unhidden.filter(isMine);
    const pool = showAll ? unhidden : mine;
    const inStatus = (g) => status === 'all' || g.state === STATE_OF[status];
    const visible = pool.filter((g) => inStatus(g) && (!league || inLeague(league, g)));
    const favFirst = (list) => [...list.filter(isFav), ...list.filter((g) => !isFav(g))];
    const chips = [...(followed.length ? [{ id: 'following', label: 'Following' }] : []), ...LEAGUES]
        .filter((c) => c.id === league || pool.some((g) => inLeague(c.id, g)));
    const others = matches ? unhidden.length - mine.length : 0;
    const hiddenHere = hiddenGames.filter((id) => games.some((g) => g.id === id));

    const options = (game, from) => watchOn(game, from ? from[game.id] || [] : null, now);
    const rows = [];
    const section = (title, count, note) => rows.push({ key: `title ${title}`, kind: 'title', title, count, note, live: title === 'Live now' });
    const addGames = (name, list, columns, big) => inRows(list, columns).forEach((row, i) => rows.push({ key: `${name} ${i}`, kind: 'games', row, columns, big }));

    const waiting = !matches && !showAll && games.length > 0;
    if (!waiting) {
        const live = favFirst(visible.filter((g) => g.state === 'in'));
        if (live.length) { section('Live now', live.length); addGames('live', live, 3, true); }
        if (isToday && status === 'all' && teams.length && (!league || league === 'following')) {
            section('Your teams');
            inRows(teams, 4).forEach((row, i) => rows.push({ key: `teams ${i}`, kind: 'teams', row }));
        }
        const upcoming = visible.filter((g) => g.state === 'pre');
        const band = (g) => (g.timeKnown ? BANDS.find((b) => new Date(g.startMs).getHours() < b.until).label : 'Time TBD');
        for (const label of [...BANDS.map((b) => b.label), 'Time TBD']) {
            const list = favFirst(upcoming.filter((g) => band(g) === label));
            if (list.length) { section(isToday ? `Later today · ${label}` : label, list.length); addGames(label, list, 4); }
        }
        const over = favFirst(visible.filter((g) => g.state === 'post'));
        if (over.length) {
            section(isToday ? 'Finished' : 'Results', over.length, noCatchup ? 'Your provider has no catch-up, so these can\'t be replayed.' : '');
            addGames('over', over, 4);
        }
    }

    const renderItem = useEvent(({ item }) => {
        if (item.kind === 'title') {
            return (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 14, marginBottom: 16 }}>
                    {item.live && <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: color.live }} />}
                    <Txt bold>{item.title}</Txt>
                    {item.count ? <Txt c={color.subtle}>{item.count}</Txt> : null}
                    {item.note ? <Txt s="tiny" c={color.subtle}>{item.note}</Txt> : null}
                </View>
            );
        }
        return (
            <FocusGuide autoFocus style={{ flexDirection: 'row', gap: GAP, marginBottom: GAP }}>
                {item.kind === 'teams'
                    ? item.row.map(({ team, game }) => <TeamCard key={team.key} team={team} game={game} today={today} width={widthFor(4)} options={game ? options(game, teamMatches) : []} />)
                    : item.row.map((g) => <GameCard key={g.id} game={g} options={options(g, matches)} followed={followedKeys} big={item.big} width={widthFor(item.columns)} now={now} />)}
            </FocusGuide>
        );
    });

    const dayName = (o) => (o === 0 ? 'Today' : new Date(dayAt(today, o)).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }));
    const pickDay = () => nav.menu('Day', Array.from({ length: DAYS_BACK + DAYS_AHEAD }, (_, i) => i - DAYS_BACK).map((o) => ({ title: dayName(o), selected: o === offset, onPress: () => setOffset(o) })));
    const pickLeague = () => nav.menu('Leagues', [
        { title: 'All leagues', selected: !league, onPress: () => setLeague(null) },
        ...chips.map((c) => ({ title: c.label, value: String(pool.filter((g) => inLeague(c.id, g)).length), icon: c.id === 'following' ? 'star' : undefined, selected: league === c.id, onPress: () => setLeague(c.id) })),
    ]);

    const problem = loading && !games.length ? <Spinner text="Loading the schedule…" style={{ flex: 1 }} />
        : waiting ? <Spinner text="Finding games on your channels…" style={{ flex: 1 }} />
            : !visible.length && !rows.length ? (
                <Message
                    icon="trophy"
                    title={error && !games.length ? 'Couldn\'t load the schedule' : !games.length ? 'No games this day' : !pool.length ? `None of this day's ${unhidden.length} games were found on your channels` : 'Nothing matches these filters'}
                    style={{ paddingVertical: 80 }}
                >
                    {pool.length > 0 && <Button title="Clear filters" onPress={() => { setLeague(null); setStatus('all'); }} />}
                </Message>
            ) : null;

    return (
        <View style={{ flex: 1 }}>
            {/* The channel being watched plays in the corner, as over the guide */}
            <View style={{ height: watching ? 176 : 84, marginRight: watching ? PREVIEW.width + PREVIEW.right + 30 : 0 }}>
                <FocusGuide autoFocus>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingLeft: SAFE_X, paddingRight: SAFE_X }}>
                        <Chip more on title={dayName(offset)} onPress={pickDay} />
                        {(chips.length > 0 || league) && <Chip more on={!!league} icon={league === 'following' ? 'star' : undefined} title={chips.find((c) => c.id === league)?.label || 'All leagues'} onPress={pickLeague} />}
                        {isToday && <View style={{ width: 2, marginVertical: 12, marginHorizontal: 8, backgroundColor: color.border }} />}
                        {isToday && STATUSES.map((s) => (
                            <Chip
                                key={s.id} on={status === s.id} tint={s.id === 'live' ? color.live : undefined} onPress={() => setStatus(s.id)}
                                title={s.id === 'live' ? `Live ${pool.filter((g) => g.state === 'in').length}` : s.label}
                            />
                        ))}
                    </ScrollView>
                </FocusGuide>
                {watching && (
                    <View style={{ flex: 1, justifyContent: 'center', paddingLeft: SAFE_X }}>
                        <Txt s="heading" bold numberOfLines={1}>{new Date(dayAt(today, offset)).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</Txt>
                        {!waiting && games.length > 0 && <Txt s="small" c={color.subtle} numberOfLines={1}>{`${visible.length} ${visible.length === 1 ? 'game' : 'games'}${showAll ? '' : ' on your channels'}`}</Txt>}
                    </View>
                )}
            </View>
            <FocusGuide autoFocus style={{ flex: 1 }}>
                <FlatList
                    data={rows}
                    extraData={[matches, teamMatches, followedKeys, now]}
                    keyExtractor={(r) => r.key}
                    renderItem={(x) => renderItem(x)}
                    ListEmptyComponent={problem}
                    ListFooterComponent={games.length > 0 && !waiting ? (
                        <View style={{ alignItems: 'center', gap: 18, marginTop: 20 }}>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 20 }}>
                                {(showAll || others > 0) && <Button title={showAll ? 'Only games on your channels' : `Show ${others} more not on your channels`} onPress={() => setShowAll((v) => !v)} />}
                                {hiddenLeagues.map((id) => <Button key={id} icon="back" title={`Show ${LEAGUES.find((l) => l.id === id)?.label || id} again`} onPress={() => showLeague(id)} />)}
                                {hiddenHere.length > 0 && <Button icon="back" title={`Show ${hiddenHere.length} hidden ${hiddenHere.length === 1 ? 'game' : 'games'}`} onPress={() => showGames(hiddenHere)} />}
                            </View>
                            <Txt s="tiny" c={color.subtle} style={{ textAlign: 'center' }}>
                                {hasGuide ? '' : guide.loading ? 'Your TV guide is still loading, which finds more of them. ' : 'Without a TV guide, games are found by channel name only. '}
                                Hold the middle of the remote on a game to follow its teams. Schedule and scores from ESPN.
                            </Txt>
                        </View>
                    ) : null}
                    contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingBottom: 70, flexGrow: 1 }}
                    showsVerticalScrollIndicator={false}
                    initialNumToRender={6}
                    windowSize={5}
                    removeClippedSubviews={false}
                />
            </FocusGuide>
        </View>
    );
};
