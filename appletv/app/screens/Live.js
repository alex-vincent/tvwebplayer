/**
 * Live TV, laid out as on the website (Sidebar.jsx, EPGGrid.jsx): the channel being watched, what has the focus described,
 * and the guide. Its categories are a panel on the left, there as the page opens and while the focus is in it: going to
 * the channels slides it away, and left from them brings it back, with everything else moving over.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import FocusGuide from '../ui/FocusGuide';
import { create } from 'zustand';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../../src/store/useStore';
import { findProgrammes, formatProgramTime } from '../shims/xmltvParser';
import { canReplay, catchupDays, replayChannel } from '../../../src/utils/catchup';
import { Bar, Button, Focusable, Icon, ListRow, Message, outlined, Spinner, Txt, useEvent, useNow } from '../ui/kit';
import { Picture } from '../ui/poster';
import { color, GUIDE_EDGE as EDGE, GUIDE_SHIFT, TABS_H } from '../ui/theme';
import { useRemote } from '../ui/remote';
import { focusNode, useLayer } from '../ui/layers';
import { away, shifted, slideAway, slideIn, slideTo, slidIn } from '../ui/slide';
import { GUIDE_HEAD as HEAD_H, ROW_CHOICES, setGuideRows, useGuideSize } from '../ui/guideSize';
import { useGuideStatus } from '../data/guide';
import { nav } from '../nav';
import { android } from '../device';

const SLOT = 30 * 60 * 1000;
const SLOTS = 5; // half hours across the guide
const AHEAD = 33 * 60 * 60 * 1000; // as far as the guide is loaded
const PANEL_W = GUIDE_SHIFT - 24;
const NAME_W = 320;
const GRID_W = 1920 - EDGE * 2 - NAME_W;
const PX = GRID_W / (SLOTS * SLOT);
const CLOCK_W = 190;

// The website's shades for the guide: what's on now stands out from what's later
const shade = { guide: '#161616', later: '#1e1e1e', now: '#2a2a2a', panel: '#1b1b1c', picked: 'rgba(237,237,237,0.1)', favorite: '#f59e0b' };

/** What the panel above the guide describes. Apart from the guide's own state, so moving around doesn't draw it all again. */
const useSpot = create(() => ({ channel: null, programme: null }));

const isOn = (p, now) => p.startMs <= now && p.endMs > now;

/* ---------- Playing ---------- */

export const playChannel = (channel) => {
    useStore.getState().setSelectedChannel(channel);
    nav.open('channel');
};

/** The menu for a channel (a long press): favorite, earlier programmes, hiding its category. */
export const channelMenu = (channel, programme) => {
    const s = useStore.getState();
    const now = Date.now();
    const favorite = s.favorites.includes(channel.name);
    const replay = programme && canReplay(channel, programme.startMs) && replayChannel(channel, programme.startMs, programme.endMs, programme.title);
    nav.menu(channel.name, [
        { title: 'Watch live', icon: 'play', onPress: () => playChannel(channel) },
        replay && { title: isOn(programme, now) ? `Start over: ${programme.title}` : `Watch ${programme.title}`, icon: 'back', onPress: () => playChannel(replay) },
        catchupDays(channel) > 0 && { title: 'Earlier programmes', icon: 'clock', onPress: () => nav.open('replays', { channel }) },
        { title: favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onPress: () => s.toggleFavorite(channel.name) },
        { title: `Hide the category "${channel.group}"`, detail: 'Bring it back in Settings', onPress: () => s.setGroupsHidden([channel.group], true) },
    ].filter(Boolean));
};

const openProgramme = (channel, programme, now) => {
    if (!programme || isOn(programme, now)) { playChannel(channel); return; }
    if (programme.endMs <= now) {
        const replay = replayChannel(channel, programme.startMs, programme.endMs, programme.title);
        if (replay) playChannel(replay);
        else playChannel(channel);
        return;
    }
    nav.menu(programme.title, [
        { title: `Watch ${channel.name} now`, icon: 'play', onPress: () => playChannel(channel) },
        { title: 'Close' },
    ], [`${dayLabel(programme.startMs)}${formatProgramTime(programme.startMs)} – ${formatProgramTime(programme.endMs)}`, programme.description].filter(Boolean).join('\n\n'));
};

const dayLabel = (ms) => {
    const day = new Date(ms).toDateString();
    if (day === new Date().toDateString()) return '';
    return `${new Date(ms).toLocaleDateString([], { weekday: 'long' })}, `;
};

/* ---------- The guide ---------- */

/** A channel's programmes between two times; gaps become "No information". */
const cellsFor = (programmes, from, to) => {
    const cells = [];
    let at = from;
    for (const p of programmes || []) {
        if (p.endMs <= at) continue;
        if (p.startMs >= to) break;
        if (p.startMs > at + 60000) cells.push({ key: `gap${at}`, startMs: at, endMs: p.startMs });
        cells.push({ key: String(p.startMs), startMs: Math.max(p.startMs, at), endMs: p.endMs, programme: p });
        at = p.endMs;
        if (at >= to) break;
    }
    if (at < to - 60000) cells.push({ key: `gap${at}`, startMs: at, endMs: to, empty: !cells.length });
    return cells;
};

const Cell = memo(({ index, rowH, channel, cell, from, to, now, onSpot }) => {
    const left = Math.max(0, cell.startMs - from) * PX;
    const width = (Math.min(cell.endMs, to) - Math.max(cell.startMs, from)) * PX;
    const p = cell.programme;
    const on = p ? isOn(p, now) : cell.startMs <= now && cell.endMs > now;
    if (width < 4) return null;
    return (
        <Focusable
            label={`${channel.name}: ${p?.title || 'No information'}`}
            outerStyle={{ position: 'absolute', left, width, top: 0, bottom: 0, padding: 3 }}
            onFocus={() => onSpot(channel, cell, index)}
            onPress={() => openProgramme(channel, p, Date.now())}
            onLongPress={() => channelMenu(channel, p)}
            style={(f) => ({
                height: rowH - 6, borderRadius: 12, justifyContent: 'center', paddingHorizontal: width > 60 ? 15 : 1, overflow: 'hidden',
                ...outlined(f, on ? shade.now : shade.later),
            })}
        >
            {(f) => (
                <>
                    {width > 50 && <Txt s={23} bold={on} c={p ? (on || f ? color.text : color.muted) : color.subtle} numberOfLines={1}>{p?.title || (cell.empty ? 'No guide information' : 'No information')}</Txt>}
                    {width > 120 && (p || cell.empty) && (
                        <Txt s={19} c={f ? color.muted : color.subtle} numberOfLines={1} style={{ marginTop: 2 }}>
                            {p ? `${formatProgramTime(p.startMs)} - ${formatProgramTime(p.endMs)}` : 'Select to watch live'}
                        </Txt>
                    )}
                    {/* How much of it has been on */}
                    {p && on && <Bar value={(now - p.startMs) / (p.endMs - p.startMs)} tint="rgba(237,237,237,0.6)" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, borderRadius: 0, backgroundColor: 'rgba(237,237,237,0.1)' }} />}
                </>
            )}
        </Focusable>
    );
});
Cell.displayName = 'Cell';

/** A mark on the corner of a channel's logo: a favorite, or one with earlier programmes to watch. */
const Badge = ({ icon, tint, fill, style }) => (
    <View style={[{ position: 'absolute', right: -8, width: 26, height: 26, borderRadius: 13, backgroundColor: shade.guide, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Icon name={icon} s={16} c={tint} fill={fill} />
    </View>
);

const Logo = ({ channel, favorite, size = 60 }) => (
    <View style={{ width: size, height: size, borderRadius: 13, backgroundColor: color.field, alignItems: 'center', justifyContent: 'center' }}>
        <Picture src={channel.logo} icon="tv" fit="contain" iconSize={26} style={{ width: size - 12, height: size - 12, backgroundColor: 'transparent' }} />
        {favorite && <Badge icon="star" tint={shade.favorite} fill style={{ top: -8 }} />}
        {catchupDays(channel) > 0 && <Badge icon="back" tint={color.subtle} style={{ bottom: -8 }} />}
    </View>
);

const Dot = () => <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color.live }} />;

/** `watching`: it's the channel playing: 'live', or 'replay' for an earlier programme of it. */
const Row = memo(({ at, rowH, channel, programmes, from, to, now, first, shifted, onSpot, number, favorite, watching }) => {
    const cells = useMemo(() => cellsFor(programmes, from, to), [programmes, from, to]);
    return (
        <View style={{ height: rowH, flexDirection: 'row' }}>
            <Focusable
                ref={at}
                first={first}
                disabled={shifted} // looking ahead, left goes back in time rather than to the names
                label={channel.name}
                outerStyle={{ width: NAME_W, padding: 3 }}
                onFocus={() => onSpot(channel, null, number - 1)}
                onPress={() => playChannel(channel)}
                onLongPress={() => channelMenu(channel, programmes?.find((p) => isOn(p, Date.now())))}
                style={(f) => ({ height: rowH - 6, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 13, ...outlined(f, watching ? shade.now : 'transparent') })}
            >
                {(f) => (
                    <>
                        <Logo channel={channel} favorite={favorite} />
                        <View style={{ flex: 1 }}>
                            <Txt s={22} bold={!!watching} c={f || watching ? color.text : color.muted} numberOfLines={watching && rowH < 88 ? 1 : 2} style={{ lineHeight: 27 }}>{channel.name || number}</Txt>
                            {watching && (
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                    {watching === 'live' ? <Dot /> : <Icon name="back" s={16} c={color.subtle} />}
                                    <Txt s={18} c={color.subtle}>{watching === 'live' ? 'Watching' : 'Replay'}</Txt>
                                </View>
                            )}
                        </View>
                    </>
                )}
            </Focusable>
            <View style={{ width: GRID_W }}>
                {cells.map((cell) => <Cell key={cell.key} index={number - 1} rowH={rowH} channel={channel} cell={cell} from={from} to={to} now={now} onSpot={onSpot} />)}
            </View>
        </View>
    );
});
Row.displayName = 'Row';

/** Over the guide: where the channel being watched plays (see ChannelPlayer), and what has the focus described. */
const Spot = memo(({ now, open }) => {
    const { preview } = useGuideSize();
    const { channel, programme } = useSpot();
    const guide = useStore((s) => s.xmltvData);
    const favorite = useStore((s) => !!channel && s.favorites.includes(channel.name));
    const p = channel && (programme || findProgrammes(guide, channel)?.find((x) => isOn(x, now)));
    const on = p && isOn(p, now);
    const room = 1920 - EDGE * 2 - preview.width - 30;
    const big = room - GUIDE_SHIFT < 600;
    const wide = open && !big ? room - GUIDE_SHIFT : room; // for what's on a line of its own: all there is, with the categories away
    const lines = Math.max(1, Math.floor((preview.height - 198) / 31)); // of its description
    const minutes = on && Math.max(1, Math.round((p.endMs - now) / 60000));
    return (
        <View style={{ height: preview.height, flexDirection: 'row', gap: 30 }}>
            <View style={{ width: preview.width, height: preview.height, borderRadius: 16, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', gap: 14, paddingHorizontal: 110 }}>
                <Icon name="tv" s={56} c={color.subtle} />
                <Txt s={23} c={color.subtle} style={{ textAlign: 'center' }}>Pick a channel from the guide below to start watching</Txt>
            </View>
            {channel && (
                // As wide as it can be with the categories in, so the description's words don't move about as they come and
                // go. Beside a big picture that's no room at all: there it fades as they do come
                <Animated.View key={big} style={{ width: big ? room : room - GUIDE_SHIFT, opacity: big ? away : 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, width: wide, paddingRight: CLOCK_W }}>
                        <Logo channel={channel} size={76} />
                        <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                                <Txt s={32} bold numberOfLines={big || open ? 2 : 1} style={{ flexShrink: 1, lineHeight: 34 }}>{channel.name}</Txt>
                                {favorite && <Icon name="star" s={24} c={shade.favorite} fill />}
                            </View>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                {(on || !p) && <Dot />}
                                {(on || !p) && <Txt s={20} bold style={{ marginRight: 8 }}>Live</Txt>}
                                <Txt s={20} c={color.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{channel.group}</Txt>
                            </View>
                        </View>
                    </View>
                    {p ? (
                        <>
                            <Txt s={20} c={color.subtle} style={{ marginTop: 18 }}>{on ? 'On now' : p.startMs > now ? `On later${dayLabel(p.startMs) && `  ·  ${dayLabel(p.startMs).replace(', ', '')}`}` : 'Earlier'}</Txt>
                            <Txt s={31} bold numberOfLines={big ? 2 : 1} style={{ width: wide }}>{p.title}</Txt>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 4 }}>
                                <Txt s={20} c={color.muted}>{formatProgramTime(p.startMs)}{on ? '' : ` - ${formatProgramTime(p.endMs)}`}</Txt>
                                {on && <Bar value={(now - p.startMs) / (p.endMs - p.startMs)} style={{ width: 280, flexShrink: 1 }} tint="rgba(237,237,237,0.7)" />}
                                {on && <Txt s={20} c={color.muted}>{formatProgramTime(p.endMs)}<Txt s={20} c={color.subtle}>{`  ·  ${minutes} min left`}</Txt></Txt>}
                            </View>
                            {p.description ? <Txt s={23} c={color.muted} numberOfLines={Math.min(big ? 7 : 5, lines)} style={{ marginTop: 12, lineHeight: 31 }}>{p.description}</Txt> : null}
                        </>
                    ) : <Txt s={21} c={color.subtle} style={{ marginTop: 18 }}>No guide information</Txt>}
                </Animated.View>
            )}
        </View>
    );
});
Spot.displayName = 'Spot';

/** The time, in the corner of the screen: it stays there as the rest moves over. */
const Clock = ({ now }) => {
    const status = useGuideStatus();
    return (
        <View pointerEvents="none" style={{ position: 'absolute', top: 14, right: EDGE, width: CLOCK_W, alignItems: 'flex-end' }}>
            <Txt s={32} c={color.muted}>{formatProgramTime(now)}</Txt>
            {!status.loading && status.error && <Txt s={18} c={color.danger} numberOfLines={3} style={{ textAlign: 'right' }}>Couldn&apos;t load the guide. Try again in Settings.</Txt>}
        </View>
    );
};

/** The guide's corner: the category, how many channels it has, and how far the guide has got while it loads. */
const Corner = ({ name, count, open, sizes }) => {
    const status = useGuideStatus();
    return (
        <View style={{ width: NAME_W, height: HEAD_H - 8, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 18, paddingRight: 10, borderRadius: 12 }}>
            {status.loading && <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${status.percent || 0}%`, borderRadius: 12, backgroundColor: 'rgba(237,237,237,0.12)', borderRightWidth: 2, borderColor: color.text }} />}
            {/* The way to the categories, while they're away */}
            <Icon name={open ? 'clock' : 'left'} s={26} c={open ? color.subtle : color.text} />
            <View style={{ flex: 1 }}>
                <Txt s={23} bold numberOfLines={1}>{name}</Txt>
                <Txt s={18} c={color.subtle} numberOfLines={1}>{status.loading ? `Updating guide${status.percent ? ` · ${status.percent}%` : '…'}` : `${count.toLocaleString()} channel${count === 1 ? '' : 's'}`}</Txt>
            </View>
            {sizes}
        </View>
    );
};

/** How many rows the guide shows: a little list by its corner. `on`: the focus may come to it. */
const Sizes = ({ on, onFocus }) => {
    const { rows, top } = useGuideSize();
    const choose = () => {
        const y = TABS_H + top; // the guide's, on the screen: the list goes over it when there's no room under
        const under = y + HEAD_H + ROW_CHOICES.length * 54 + 30 < 1080;
        nav.dropdown(
            { left: EDGE + NAME_W - 230, width: 220, ...(under ? { top: y + HEAD_H - 4 } : { bottom: 1080 - y - 4 }) },
            ROW_CHOICES.map((n) => ({ title: `${n} rows`, selected: n === rows, onPress: () => setGuideRows(n) })),
        );
    };
    return (
        <Focusable
            label="Rows in the guide" disabled={!on} onFocus={onFocus} onPress={choose} grow={1.06}
            style={(f) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: f ? color.focus : 'transparent' })}
        >
            {(f) => <Icon name="down" s={26} c={f ? color.onFocus : color.muted} />}
        </Focusable>
    );
};

const Guide = ({ channels, name, favorites, at, open, within, firstRow, onEnter, onLeave, onLeft }) => {
    const now = useNow();
    const { rows, rowH } = useGuideSize();
    const base = Math.floor(now / SLOT) * SLOT;
    const guide = useStore((s) => s.xmltvData);
    const playing = useStore((s) => s.selectedChannel);
    const [ahead, setAhead] = useState(0); // how far the guide has been moved on, in ms
    const from = base + ahead;
    const to = from + SLOTS * SLOT;
    const spot = useRef(null); // { channel, cell } with the focus
    const list = useRef(null);
    const inside = useRef(false);

    useEffect(() => { setAhead(0); list.current?.scrollToOffset({ offset: 0, animated: false }); }, [name]);

    // The TV scrolls what has the focus to about the middle, which cuts rows through: they're brought to where a whole
    // number of them shows
    const settle = useRef(null);
    useEffect(() => () => clearTimeout(settle.current), []);
    const keepWhole = (index) => {
        clearTimeout(settle.current);
        const top = Math.max(0, Math.min(channels.length - rows, index - Math.floor((rows - 1) / 2)));
        const go = () => list.current?.scrollToOffset({ offset: top * rowH, animated: true });
        go();
        settle.current = setTimeout(go, 120); // after the TV's own, which starts with the focus
    };

    const onSpot = useEvent((channel, cell, index) => {
        keepWhole(index);
        spot.current = { channel, cell, at: Date.now() };
        useSpot.setState({ channel, programme: cell?.programme || null });
    });

    // Past the last programme showing, the guide moves on; before the first, back
    useRemote((button) => {
        const s = spot.current;
        if (!inside.current || !s || Date.now() - s.at < 80) return; // the press that brought the focus here
        // From a channel's name: usually the focus has gone to the categories' door by now (see Live)
        if (!s.cell) { if (button === 'left') onLeft(); return; }
        if (button === 'right' && s.cell.endMs >= to && to < base + AHEAD) {
            setAhead((a) => Math.min(AHEAD - SLOTS * SLOT, a + 2 * SLOT));
        } else if (button === 'left' && s.cell.startMs <= from && ahead > 0) {
            setAhead((a) => Math.max(0, a - 2 * SLOT));
        }
    });

    const playingUrl = playing?.replay?.of ?? playing?.url;
    const replaying = !!playing?.replay;
    const renderItem = useCallback(({ item, index }) => (
        <Row
            channel={item} programmes={findProgrammes(guide, item)} from={from} to={to} now={now} shifted={ahead > 0} onSpot={onSpot} number={index + 1}
            favorite={name !== 'Favorites' && favorites.has(item.name)} // in there, every one is
            at={index === 0 ? firstRow : undefined} rowH={rowH}
            watching={playingUrl && item.url === playingUrl ? (replaying ? 'replay' : 'live') : null}
        />
    ), [guide, from, to, now, ahead, onSpot, favorites, name, playingUrl, replaying, firstRow, rowH]);

    const nowX = NAME_W + (now - from) * PX;
    return (
        <FocusGuide
            ref={at}
            autoFocus
            trapFocusLeft={ahead > 0} // back in time first, then out to the categories
            trapFocusRight
            style={{ flex: 1 }}
            onFocusEnter={() => { inside.current = true; onEnter(); }}
            onFocusLeave={() => { inside.current = false; onLeave(); }}
        >
            <View style={{ flexDirection: 'row', alignItems: 'center', height: HEAD_H, zIndex: 1 }}>
                <Corner name={name} count={channels.length} open={open} sizes={<Sizes on={within && ahead === 0} onFocus={() => { spot.current = null; }} />} />
                {Array.from({ length: SLOTS }, (_, i) => {
                    const at = from + i * SLOT;
                    const day = (i === 0 || new Date(at).getHours() + new Date(at).getMinutes() === 0) && dayLabel(at);
                    return <Txt key={i} s="tiny" c={color.subtle} numberOfLines={1} style={{ width: SLOT * PX, paddingLeft: 18 }}>{day || ''}{formatProgramTime(at)}</Txt>;
                })}
                {ahead === 0 && <View pointerEvents="none" style={{ position: 'absolute', bottom: -5, left: nowX - 6, width: 12, height: 12, borderRadius: 6, backgroundColor: color.live }} />}
            </View>
            <View style={{ flex: 1 }}>
                <FlatList
                    ref={list}
                    data={channels}
                    keyExtractor={(c, i) => `${c.url || c.name}|${i}`}
                    renderItem={renderItem}
                    getItemLayout={(_, index) => ({ length: rowH, offset: rowH * index, index })}
                    initialNumToRender={9}
                    maxToRenderPerBatch={6}
                    windowSize={5}
                    removeClippedSubviews={false}
                    showsVerticalScrollIndicator={false}
                />
                {ahead === 0 && <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: nowX - 1, width: 2, height: Math.min(rows, channels.length) * rowH, backgroundColor: color.live }} />}
            </View>
        </FocusGuide>
    );
};

/* ---------- The page ---------- */

const CATEGORY_H = 62;

const Category = memo(({ name, count, picked, onPick, open, at }) => (
    <Focusable
        ref={at} disabled={!open} label={name} onPress={() => onPick(name)}
        style={(f) => ({ height: CATEGORY_H, marginBottom: 2, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 17, borderRadius: 13, ...outlined(f, picked ? shade.picked : 'transparent') })}
    >
        {(f) => (
            <>
                <Txt s={24} bold={picked} c={f || picked ? color.text : color.muted} numberOfLines={1} style={{ flex: 1 }}>{name}</Txt>
                <Txt s={20} c={color.subtle} style={{ fontVariant: ['tabular-nums'] }}>{count}</Txt>
            </>
        )}
    </Focusable>
));
Category.displayName = 'Category';

const HEADING_H = 32;

/**
 * The website's glass panel: its edge catches the light at the top left, and again at the bottom right. Android looks for
 * where the focus goes by where things were laid out, not where they've been moved to: away, it would still be in the way.
 * `fromPicked`: those over the picked one can't have the focus. Coming down from the tabs, the TV goes to the first that can.
 */
const Categories = ({ names, counts, hidden, picked, onPick, open, pickedRow, fromPicked, onEnter, onLeave }) => {
    const list = useRef(null);
    const start = useRef(Math.max(0, names.indexOf(picked) * (CATEGORY_H + 2) - 300)).current; // the picked one in sight as it opens
    // Once it's away: back to the picked one, for the next time
    useEffect(() => {
        if (open) return undefined;
        const t = setTimeout(() => list.current?.scrollToOffset({ offset: Math.max(0, names.indexOf(picked) * (CATEGORY_H + 2) - 300), animated: false }), 320);
        return () => clearTimeout(t);
    }, [open, picked, names]);
    return (
        <Animated.View style={{ position: 'absolute', left: EDGE, top: 0, bottom: 28, width: PANEL_W, transform: [{ translateX: slidIn(PANEL_W + EDGE + 10) }] }}>
            <LinearGradient
                colors={['rgba(255,255,255,0.5)', 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0.3)']} locations={[0, 0.28, 0.64, 1]}
                start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, borderRadius: 30, padding: 1.5 }}
            >
                <FocusGuide autoFocus {...(android && { focusable: open })} onFocusEnter={onEnter} onFocusLeave={onLeave} style={{ flex: 1, borderRadius: 28.5, backgroundColor: shade.panel, overflow: 'hidden' }}>
                    <FlatList
                        ref={list}
                        contentOffset={{ x: 0, y: start }}
                        data={names}
                        keyExtractor={(g) => g}
                        extraData={[picked, counts, open, fromPicked]}
                        renderItem={({ item, index }) => <Category name={item} count={counts.get(item) || 0} picked={item === picked} at={item === picked ? pickedRow : undefined} onPick={onPick} open={open && (!fromPicked || index >= names.indexOf(picked))} />}
                        ListHeaderComponent={<Txt s={19} c={color.subtle} style={{ height: HEADING_H, marginLeft: 20 }}>Categories</Txt>}
                        ListFooterComponent={hidden > 0 && (
                            <Focusable disabled={!open} label="Hidden categories" onPress={() => nav.open('categories')} style={(f) => ({ height: CATEGORY_H, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 17, borderRadius: 13, ...outlined(f) })}>
                                <Icon name="hide" s={22} c={color.subtle} />
                                <Txt s={20} c={color.subtle}>{hidden} hidden · Manage</Txt>
                            </Focusable>
                        )}
                        showsVerticalScrollIndicator={false}
                        initialNumToRender={Math.max(16, Math.ceil(start / (CATEGORY_H + 2)) + 16)} // as far as the picked one
                        windowSize={7}
                        removeClippedSubviews={false}
                        contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 20, paddingBottom: 24 }}
                    />
                </FocusGuide>
            </LinearGradient>
        </Animated.View>
    );
};

export const Live = () => {
    const channels = useStore(selectVisibleChannels);
    const groups = useStore((s) => s.groups);
    const hidden = useStore((s) => s.hiddenGroups);
    const favorites = useStore((s) => s.favorites);
    const group = useStore((s) => s.currentGroup);
    const setGroup = useStore((s) => s.setCurrentGroup);
    const syncing = useStore((s) => s.isSyncing);
    const bootError = useStore((s) => s.bootError);
    const now = useNow();
    const [guide, setGuide] = useState(null); // its view
    const names = useMemo(() => {
        const off = new Set(hidden);
        return ['All', 'Favorites', ...groups.filter((g) => g !== 'All' && !off.has(g))];
    }, [groups, hidden]);
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
    const list = useMemo(() => filterGuideChannels(channels, group, favoriteSet, ''), [channels, group, favoriteSet]);
    const counts = useMemo(() => {
        const all = new Map([['All', channels.length], ['Favorites', favoriteSet.size]]);
        for (const c of channels) all.set(c.group, (all.get(c.group) || 0) + 1);
        return all;
    }, [channels, favoriteSet]);

    /* ---------- Showing the categories ---------- */

    const { active } = useLayer();
    const top = useGuideSize((s) => s.top);
    const [open, setOpen] = useState(true);
    const inPanel = useRef(false);
    const [arrived, setArrived] = useState(false); // the focus has come down from the tabs
    // What's reached by going left from the channels. Only from there, or coming down from the tabs would find it too;
    // and until the categories have the focus, as without it the focus would go back to the guide
    const [door, setDoor] = useState(false);
    const atDoor = useRef(false);
    const leftGuide = useEvent(() => {
        if (!active) return; // for a page over this one: it comes back to the same place
        setTimeout(() => { if (!atDoor.current) setDoor(false); }, 50);
    });
    const pickedRow = useRef(null);
    const firstRow = useRef(null);
    const toGuide = useRef(false); // a category was picked: the focus goes to its channels once they're there
    const show = useEvent((to) => { if (to !== open) { setOpen(to); slideTo(to); } });
    useLayoutEffect(() => { slideIn(); return slideAway; }, []);
    // Nothing in the category (no favorites yet): the panel is all there is to go to
    useEffect(() => { if (!list.length) show(true); }, [list, show]);
    const opening = useRef(true);
    useEffect(() => {
        const first = opening.current;
        opening.current = false;
        if (first || !open || !list.length) return undefined; // as the page opens, the focus stays on the tabs
        // Asked for until it's there: it can't have the focus while it's still off the screen
        const tries = [40, 110, 180, 260, 350].map((ms) => setTimeout(() => { if (!inPanel.current) focusNode(pickedRow.current); }, ms));
        return () => tries.forEach(clearTimeout);
    }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
    const pick = useEvent((name) => {
        if (!counts.get(name)) { setGroup(name); return; }
        toGuide.current = true;
        if (name === group) { toGuide.current = false; focusNode(firstRow.current || guide); } else setGroup(name);
    });
    useEffect(() => {
        if (!toGuide.current) return undefined;
        toGuide.current = false;
        const t = setTimeout(() => focusNode(firstRow.current), 60);
        return () => clearTimeout(t);
    }, [list]);

    // The guide describes the first channel until something has the focus
    useEffect(() => { if (list[0]) useSpot.setState({ channel: list[0], programme: null }); }, [list]);

    if (!channels.length) {
        if (syncing) return <Spinner text="Loading your channels…" style={{ flex: 1 }} />;
        return (
            <Message icon="tv" title="No channels" text={bootError ? `Your channels couldn't be loaded. ${bootError}` : 'This playlist has no channels to show.'}>
                <Button title="Open Settings" onPress={() => nav.open('playlists')} />
            </Message>
        );
    }
    return (
        <View style={{ flex: 1 }}>
            <Animated.View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 1920, transform: [{ translateX: shifted }] }}>
                <View style={{ position: 'absolute', left: EDGE, right: EDGE, top: 0 }}><Spot now={now} open={open} /></View>
                <View style={{ position: 'absolute', left: 0, right: 0, top, bottom: 0, paddingLeft: EDGE, backgroundColor: shade.guide, borderTopWidth: 1, borderColor: color.border }}>
                    {list.length
                        ? <Guide channels={list} name={group} favorites={favoriteSet} at={setGuide} open={open} within={door} firstRow={firstRow} onEnter={() => { setArrived(true); setDoor(true); show(false); }} onLeave={leftGuide} onLeft={() => show(true)} />
                        : <Message style={{ paddingLeft: 60, paddingRight: 60 + GUIDE_SHIFT }} icon="star" title="Nothing here" text="Hold the middle of the remote on a channel to add it to your favorites." />}
                </View>
            </Animated.View>
            <Clock now={now} />
            <Categories
                names={names} counts={counts} hidden={hidden.length} picked={group} onPick={pick} open={open} pickedRow={pickedRow} fromPicked={!arrived}
                onEnter={() => { inPanel.current = true; setArrived(true); setDoor(false); }}
                onLeave={() => { inPanel.current = false; if (active && list.length) show(false); }} // not as a page opens over this one
            />
            {open && (
                // The first categories are beside the video, not the guide: going right from them leads down to it. Only
                // as wide as the gap, or going up from the guide would come back to it too
                <FocusGuide destinations={guide ? [guide] : undefined} style={{ position: 'absolute', left: EDGE + PANEL_W + 4, width: 16, top: 0, height: top }} />
            )}
            {/* Unseen, at the edge of the screen */}
            {door && <Focusable label="Categories" onFocus={() => { atDoor.current = true; show(true); }} onBlur={() => { atDoor.current = false; }} outerStyle={{ position: 'absolute', left: 4, width: 36, top, bottom: 0 }} style={{ flex: 1 }} />}
        </View>
    );
};

/* ---------- Earlier programmes ---------- */

export const Replays = ({ channel }) => {
    const guide = useStore((s) => s.xmltvData);
    const now = useNow();
    const list = useMemo(() => (findProgrammes(guide, channel) || [])
        .filter((p) => p.startMs < now && canReplay(channel, p.startMs, now)).reverse(), [guide, channel, now]);
    return (
        <View style={{ flex: 1, backgroundColor: color.bg, paddingHorizontal: 300, paddingTop: 70 }}>
            <Txt s="heading" bold>{channel.name}</Txt>
            <Txt c={color.subtle} style={{ marginBottom: 24 }}>Earlier programmes</Txt>
            {list.length ? (
                <FlatList
                    data={list}
                    keyExtractor={(p) => String(p.startMs)}
                    renderItem={({ item: p, index }) => (
                        <ListRow
                            first={index === 0}
                            icon={isOn(p, now) ? 'back' : 'play'}
                            title={p.title}
                            detail={p.description}
                            value={`${new Date(p.startMs).toLocaleDateString([], { weekday: 'short' })} ${formatProgramTime(p.startMs)}`}
                            onPress={() => {
                                const replay = replayChannel(channel, p.startMs, p.endMs, p.title);
                                if (replay) { nav.close(); playChannel(replay); }
                            }}
                        />
                    )}
                    contentContainerStyle={{ paddingBottom: 60 }}
                />
            ) : <Message icon="clock" text="The guide has no earlier programmes for this channel."><Button title="Close" first onPress={nav.close} /></Message>}
        </View>
    );
};
