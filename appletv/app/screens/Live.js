/** Live TV: categories on the left, the guide beside them, and what's focused described on top. */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { create } from 'zustand';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../../src/store/useStore';
import { findProgrammes, formatProgramTime } from '../shims/xmltvParser';
import { canReplay, catchupDays, replayChannel } from '../../../src/utils/catchup';
import { Bar, Button, Focusable, Icon, ListRow, Message, Spinner, Txt, useEvent, useNow } from '../ui/kit';
import { Picture } from '../ui/poster';
import { color, PREVIEW, SAFE_X } from '../ui/theme';
import { useRemote } from '../ui/remote';
import { useGuideStatus } from '../data/guide';
import { nav } from '../nav';

const SLOT = 30 * 60 * 1000;
const SLOTS = 5; // half hours across the guide
const AHEAD = 33 * 60 * 60 * 1000; // as far as the guide is loaded
const GROUP_W = 360;
const NAME_W = 300;
const GRID_W = 1920 - SAFE_X * 2 - GROUP_W - 30 - NAME_W;
const PX = GRID_W / (SLOTS * SLOT);
const ROW_H = 92;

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
    if (at < to - 60000) cells.push({ key: `gap${at}`, startMs: at, endMs: to });
    return cells;
};

const Cell = memo(({ channel, cell, from, to, now, onSpot }) => {
    const left = Math.max(0, cell.startMs - from) * PX;
    const width = (Math.min(cell.endMs, to) - Math.max(cell.startMs, from)) * PX;
    const p = cell.programme;
    const on = p ? isOn(p, now) : cell.startMs <= now && cell.endMs > now;
    if (width < 4) return null;
    return (
        <Focusable
            label={`${channel.name}: ${p?.title || 'No information'}`}
            outerStyle={{ position: 'absolute', left, width, top: 0, bottom: 0, padding: 3 }}
            onFocus={() => onSpot(channel, cell)}
            onPress={() => openProgramme(channel, p, Date.now())}
            onLongPress={() => channelMenu(channel, p)}
            style={(f) => ({
                height: ROW_H - 6, borderRadius: 12, justifyContent: 'center', paddingHorizontal: width > 60 ? 18 : 4, overflow: 'hidden',
                backgroundColor: f ? color.focus : on ? color.hover : color.surface,
            })}
        >
            {(f) => (width > 50 ? (
                <>
                    <Txt s="small" bold={on} c={f ? color.onFocus : p ? color.text : color.subtle} numberOfLines={1}>{p?.title || 'No information'}</Txt>
                    {p && width > 170 && <Txt s={19} c={f ? '#555' : color.subtle} numberOfLines={1}>{formatProgramTime(p.startMs)} – {formatProgramTime(p.endMs)}</Txt>}
                </>
            ) : null)}
        </Focusable>
    );
});
Cell.displayName = 'Cell';

const Row = memo(({ channel, programmes, from, to, now, first, shifted, onSpot, number }) => {
    const cells = useMemo(() => cellsFor(programmes, from, to), [programmes, from, to]);
    return (
        <View style={{ height: ROW_H, flexDirection: 'row' }}>
            <Focusable
                first={first}
                disabled={shifted} // looking ahead, left goes back in time rather than to the names
                label={channel.name}
                outerStyle={{ width: NAME_W, padding: 3 }}
                onFocus={() => onSpot(channel, null)}
                onPress={() => playChannel(channel)}
                onLongPress={() => channelMenu(channel, programmes?.find((p) => isOn(p, Date.now())))}
                style={(f) => ({ height: ROW_H - 6, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, backgroundColor: f ? color.focus : 'transparent' })}
            >
                {(f) => (
                    <>
                        <Picture src={channel.logo} icon="tv" fit="contain" iconSize={28} style={{ width: 76, height: 56, borderRadius: 8, backgroundColor: channel.logo ? 'transparent' : color.field }} />
                        <Txt s={23} bold c={f ? color.onFocus : color.text} numberOfLines={2} style={{ flex: 1 }}>{channel.name || number}</Txt>
                    </>
                )}
            </Focusable>
            <View style={{ width: GRID_W }}>
                {cells.map((cell) => <Cell key={cell.key} channel={channel} cell={cell} from={from} to={to} now={now} onSpot={onSpot} />)}
            </View>
        </View>
    );
});
Row.displayName = 'Row';

const Spot = memo(({ now }) => {
    const { channel, programme } = useSpot();
    const guide = useStore((s) => s.xmltvData);
    const status = useGuideStatus();
    const watching = useStore((s) => !!s.selectedChannel);
    if (!channel) return <View style={{ height: 176 }} />;
    const p = programme || findProgrammes(guide, channel)?.find((x) => isOn(x, now));
    const on = p && isOn(p, now);
    return (
        <View style={{ height: 176, flexDirection: 'row', gap: 30 }}>
            <View style={{ flex: 1 }}>
                <Txt s="heading" bold numberOfLines={1}>{p?.title || channel.name}</Txt>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginTop: 4 }}>
                    <Txt s="small" c={color.subtle} numberOfLines={1}>
                        {[p && channel.name, p && `${dayLabel(p.startMs)}${formatProgramTime(p.startMs)} – ${formatProgramTime(p.endMs)}`].filter(Boolean).join('  ·  ') || channel.group}
                    </Txt>
                    {on && <Bar value={(now - p.startMs) / (p.endMs - p.startMs)} style={{ width: 220 }} tint={color.live} />}
                </View>
                {p?.description ? <Txt s="small" c={color.muted} numberOfLines={2} style={{ marginTop: 10 }}>{p.description}</Txt> : null}
            </View>
            {/* Room for the channel being watched, which plays in the corner (see ChannelPlayer) */}
            <View style={{ width: 330, alignItems: 'flex-end', marginRight: watching ? PREVIEW.width + 30 : 0 }}>
                <Txt s="heading" c={color.muted}>{formatProgramTime(now)}</Txt>
                {status.loading && <Txt s="tiny" c={color.subtle}>Loading the guide{status.percent ? ` ${status.percent}%` : '…'}</Txt>}
                {!status.loading && status.error && <Txt s="tiny" c={color.danger} numberOfLines={2} style={{ textAlign: 'right' }}>Couldn&apos;t load the guide. Try again in Settings.</Txt>}
            </View>
        </View>
    );
});
Spot.displayName = 'Spot';

const Guide = ({ channels, listKey }) => {
    const now = useNow();
    const base = Math.floor(now / SLOT) * SLOT;
    const guide = useStore((s) => s.xmltvData);
    const [ahead, setAhead] = useState(0); // how far the guide has been moved on, in ms
    const from = base + ahead;
    const to = from + SLOTS * SLOT;
    const spot = useRef(null); // { channel, cell } with the focus
    const list = useRef(null);
    const inside = useRef(false);

    useEffect(() => { setAhead(0); list.current?.scrollToOffset({ offset: 0, animated: false }); }, [listKey]);

    const onSpot = useEvent((channel, cell) => {
        spot.current = { channel, cell, at: Date.now() };
        useSpot.setState({ channel, programme: cell?.programme || null });
    });

    // Past the last programme showing, the guide moves on; before the first, back
    useRemote((button) => {
        const s = spot.current;
        if (!inside.current || !s?.cell || Date.now() - s.at < 80) return; // the press that brought the focus here
        if (button === 'right' && s.cell.endMs >= to && to < base + AHEAD) {
            setAhead((a) => Math.min(AHEAD - SLOTS * SLOT, a + 2 * SLOT));
        } else if (button === 'left' && s.cell.startMs <= from && ahead > 0) {
            setAhead((a) => Math.max(0, a - 2 * SLOT));
        }
    });

    const renderItem = useCallback(({ item, index }) => (
        <Row channel={item} programmes={findProgrammes(guide, item)} from={from} to={to} now={now} shifted={ahead > 0} onSpot={onSpot} number={index + 1} />
    ), [guide, from, to, now, ahead, onSpot]);

    return (
        <FocusGuide
            autoFocus
            trapFocusLeft={ahead > 0} // back in time first, then out to the categories
            trapFocusRight
            style={{ flex: 1 }}
            onFocusEnter={() => { inside.current = true; }}
            onFocusLeave={() => { inside.current = false; }}
        >
            <View style={{ flexDirection: 'row', height: 44, marginLeft: NAME_W }}>
                {Array.from({ length: SLOTS }, (_, i) => (
                    <Txt key={i} s="tiny" c={color.subtle} style={{ width: SLOT * PX, paddingLeft: 10 }}>
                        {i === 0 ? dayLabel(from + i * SLOT) : ''}{formatProgramTime(from + i * SLOT)}
                    </Txt>
                ))}
            </View>
            <View style={{ flex: 1 }}>
                <FlatList
                    ref={list}
                    data={channels}
                    keyExtractor={(c, i) => `${c.url || c.name}|${i}`}
                    renderItem={renderItem}
                    getItemLayout={(_, index) => ({ length: ROW_H, offset: ROW_H * index, index })}
                    initialNumToRender={9}
                    maxToRenderPerBatch={6}
                    windowSize={5}
                    removeClippedSubviews={false}
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ paddingBottom: 60 }}
                />
                {ahead === 0 && (
                    <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: NAME_W + (now - from) * PX, width: 3, backgroundColor: color.live }} />
                )}
            </View>
        </FocusGuide>
    );
};

/* ---------- The page ---------- */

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
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);

    const names = useMemo(() => {
        const off = new Set(hidden);
        return [...(favorites.length ? ['Favorites'] : []), ...groups.filter((g) => !off.has(g))];
    }, [groups, hidden, favorites.length]);
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
    const list = useMemo(() => filterGuideChannels(channels, group, favoriteSet, ''), [channels, group, favoriteSet]);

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
        <View style={{ flex: 1, paddingHorizontal: SAFE_X }}>
            <Spot now={now} />
            <View style={{ flex: 1, flexDirection: 'row', gap: 30 }}>
                <FocusGuide autoFocus style={{ width: GROUP_W }}>
                    <FlatList
                        data={names}
                        keyExtractor={(g) => g}
                        extraData={group}
                        renderItem={({ item }) => (
                            <ListRow
                                title={item === 'All' ? 'All channels' : item}
                                selected={item === group}
                                // Its channels show as the focus settles on it
                                onFocus={() => { clearTimeout(timer.current); timer.current = setTimeout(() => setGroup(item), 350); }}
                                onBlur={() => clearTimeout(timer.current)}
                                onPress={() => { clearTimeout(timer.current); setGroup(item); }}
                            />
                        )}
                        showsVerticalScrollIndicator={false}
                        initialNumToRender={12}
                        windowSize={7}
                        removeClippedSubviews={false}
                        contentContainerStyle={{ paddingTop: 44, paddingBottom: 60 }}
                    />
                </FocusGuide>
                {list.length
                    ? <Guide channels={list} listKey={group} />
                    : <Message icon="star" title="Nothing here" text="Hold the middle of the remote on a channel to add it to your favorites." />}
            </View>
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
