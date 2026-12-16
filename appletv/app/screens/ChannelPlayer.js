/** A channel (or an earlier programme of one) at full size. Up and down change channel; the middle shows the controls. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { useStore } from '../../../src/store/useStore';
import { zapBy, zapBack, canZapBack } from '../../../src/utils/zap';
import { canReplay, replayChannel, formatReplayTime } from '../../../src/utils/catchup';
import { formatClock } from '../../../src/utils/xtreamVod';
import { findProgrammes, formatProgramTime, getCurrentAndNextProgram } from '../shims/xmltvParser';
import VideoView from '../native/VideoView';
import { Bar, Button, Focusable, IconButton, Message, Txt, useEvent, useNow } from '../ui/kit';
import { Picture } from '../ui/poster';
import { useBack } from '../ui/layers';
import { useRemote } from '../ui/remote';
import { color, SAFE_X, SAFE_Y } from '../ui/theme';
import { nav } from '../nav';
import { Busy, Shade, engineFor, trackLabel, useControls, usePlayback } from './playerParts';

const STALL_MS = 15000; // a live channel with nothing to show for this long is loaded again
const TRIES = 4;

/** The ways to play a channel, in the order they're tried. */
export const waysToPlay = (url) => {
    const first = engineFor(url);
    return [
        { uri: url, engine: first },
        ...(first === 'av' ? [{ uri: url, engine: 'vlc' }] : []),
        // Some Xtream servers only give a channel as MPEG-TS
        ...(/\/live\/.+\.m3u8$/i.test(url) ? [{ uri: url.replace(/\.m3u8$/i, '.ts'), engine: 'vlc' }] : []),
    ];
};

export const ChannelPlayer = () => {
    const channel = useStore((s) => s.selectedChannel);
    // Started afresh by "Try again", and after a long pause
    const [start, setStart] = useState(0);
    if (!channel) return <View style={{ flex: 1, backgroundColor: '#000' }} />;
    return <Player key={`${channel.url}|${start}`} channel={channel} restart={() => setStart((n) => n + 1)} />;
};

const Player = ({ channel, restart }) => {
    const guide = useStore((s) => s.xmltvData);
    const favorite = useStore((s) => s.favorites.includes(channel.name));
    const now = useNow(15000);
    const replay = channel.replay || null;
    const [attempt, setAttempt] = useState(0);
    const [paused, setPaused] = useState(false);
    const ways = useMemo(() => waysToPlay(channel.url), [channel.url]);
    const p = usePlayback();
    const failed = p.state === 'failed' && attempt >= TRIES;
    const controls = useControls(paused || failed);
    const resumeAt = useRef(0);

    const source = useMemo(() => ({
        ...ways[attempt % ways.length], live: !replay, startAt: replay ? resumeAt.current : 0, headers: {}, attempt,
    }), [ways, attempt, replay]);

    const { current, next } = getCurrentAndNextProgram(findProgrammes(guide, channel), now);

    const close = () => { nav.close(); useStore.getState().setSelectedChannel(null); };
    useBack(() => (controls.visible && !failed && p.state === 'playing' ? controls.hide() : close()));

    // Didn't open, or stopped: the next way of playing it, a few times over
    const retry = () => {
        if (replay) resumeAt.current = p.at.current.position;
        p.setState('loading');
        setAttempt((n) => n + 1);
    };
    useEffect(() => {
        if (p.state === 'ended' && replay) { close(); return undefined; }
        if (p.state !== 'failed' && p.state !== 'ended') return undefined;
        if (attempt >= TRIES) { if (p.state === 'ended') p.setState('failed'); return undefined; }
        const t = setTimeout(retry, attempt < ways.length ? 300 : 2500);
        return () => clearTimeout(t);
    }, [p.state, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (paused || (p.state !== 'loading' && p.state !== 'buffering')) return undefined;
        const t = setTimeout(() => (attempt >= TRIES ? p.setState('failed') : retry()), STALL_MS);
        return () => clearTimeout(t);
    }, [p.state, paused, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

    const pausedAt = useRef(0);
    const togglePause = () => {
        if (!paused) {
            pausedAt.current = Date.now();
            setPaused(true);
        } else if (!replay && Date.now() - pausedAt.current > 30000) {
            restart(); // the moment it was paused at is usually gone from the server: from now instead
        } else {
            setPaused(false);
        }
    };

    // Leaving the app stops it: a live channel carries on from now on the way back, a replay stays paused
    const left = useRef(false);
    const onAppState = useEvent((state) => {
        if (state !== 'active' && !paused) {
            left.current = true;
            setPaused(true);
        } else if (state === 'active' && left.current) {
            left.current = false;
            if (!replay) restart();
        }
    });
    useEffect(() => {
        const sub = AppState.addEventListener('change', onAppState);
        return () => sub.remove();
    }, [onAppState]);

    const skip = (seconds) => {
        const { position, duration } = p.at.current;
        const to = Math.max(0, Math.min(duration ? duration - 5 : Infinity, position + seconds));
        p.at.current = { ...p.at.current, position: to };
        p.setTime((t) => ({ ...t, position: to }));
        p.video.current?.seek(to);
    };

    const onBar = useRef(false); // the progress bar has the focus
    useRemote((button) => {
        if (failed) return;
        if (button === 'playPause') { togglePause(); controls.show(); return; }
        const sideways = button === 'left' || button === 'right';
        if (controls.visible) {
            controls.show(); // each press keeps them up
            if (replay && sideways && onBar.current) skip(button === 'left' ? -15 : 15);
        } else if (button === 'up' || button === 'pageUp') {
            zapBy(-1);
        } else if (button === 'down' || button === 'pageDown') {
            zapBy(1);
        } else if (replay && sideways) {
            skip(button === 'left' ? -15 : 15);
            controls.show();
        }
    });

    const tracksMenu = (kind) => {
        const list = p.tracks[kind];
        const pick = (id) => (kind === 'audio' ? p.video.current?.selectAudio(id) : p.video.current?.selectSubtitle(id));
        nav.menu(kind === 'audio' ? 'Audio' : 'Subtitles', [
            ...(kind === 'subtitles' ? [{ title: 'Off', selected: !list.some((t) => t.selected), onPress: () => pick(null) }] : []),
            ...list.map((t, i) => ({ title: trackLabel(t, i), selected: t.selected, onPress: () => pick(t.id) })),
        ]);
    };

    const select = (c) => useStore.getState().setSelectedChannel(c);
    const again = !replay && current && canReplay(channel, current.startMs) ? replayChannel(channel, current.startMs, current.endMs, current.title) : null;

    const loading = !failed && (p.state === 'loading' || p.state === 'buffering' || p.state === 'failed');
    const played = p.time.duration ? p.time.position / p.time.duration : 0;
    return (
        <View style={{ flex: 1, backgroundColor: '#000' }}>
            <VideoView {...p.handlers} source={source} paused={paused} style={StyleSheet.absoluteFill} />
            {failed && (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
                    <Message
                        title={`${channel.name} isn't playing`}
                        text={replay ? 'The provider may not have this programme any more.' : 'The channel may be off the air, or your provider may allow only one screen at a time.'}
                    >
                        <Button first icon="back" title="Try again" onPress={restart} />
                        <Button title="Close" onPress={close} />
                    </Message>
                </View>
            )}
            {loading && <Busy text={p.state === 'buffering' ? '' : channel.name} />}

            {!failed && !controls.visible && (
                // Holds the focus while only the picture shows
                <Focusable first label="Show controls" onPress={controls.show} onLongPress={controls.show} outerStyle={StyleSheet.absoluteFill} style={{ flex: 1 }} />
            )}
            {!failed && controls.visible && (
                <>
                    <Shade />
                    <View style={{ position: 'absolute', left: SAFE_X, right: SAFE_X, bottom: SAFE_Y }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 30, marginBottom: 14 }}>
                            <Picture src={channel.logo} icon="tv" fit="contain" iconSize={48} style={{ width: 170, height: 110, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.08)' }} />
                            <View style={{ flex: 1 }}>
                                <Txt s="small" c={color.muted} numberOfLines={1}>{channel.name}{replay ? `  ·  ${formatReplayTime(replay.startMs)}` : ''}</Txt>
                                <Txt s="heading" bold numberOfLines={1}>{(replay ? replay.title : current?.title) || channel.group}</Txt>
                                {!replay && next && <Txt s="small" c={color.subtle} numberOfLines={1}>Next at {formatProgramTime(next.startMs)}: {next.title}</Txt>}
                            </View>
                            {!replay && (
                                <View style={{ backgroundColor: color.live, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 4 }}>
                                    <Txt s="tiny" bold>LIVE</Txt>
                                </View>
                            )}
                        </View>
                        {replay ? (
                            <Focusable
                                first label="Progress" onPress={togglePause} style={{ paddingVertical: 14 }}
                                onFocus={() => { onBar.current = true; }} onBlur={() => { onBar.current = false; }}
                            >
                                {(f) => <Bar value={played} style={{ height: f ? 14 : 8, borderRadius: 7 }} tint="#fff" />}
                            </Focusable>
                        ) : current && <Bar value={(now - current.startMs) / (current.endMs - current.startMs)} style={{ height: 8, marginVertical: 14 }} tint={color.live} />}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 }}>
                            <Txt s="tiny" c={color.muted}>{replay ? formatClock(p.time.position) : current ? formatProgramTime(current.startMs) : ''}</Txt>
                            <Txt s="tiny" c={color.muted}>{replay ? (p.time.duration ? formatClock(p.time.duration) : '') : current ? formatProgramTime(current.endMs) : ''}</Txt>
                        </View>
                        <FocusGuide autoFocus style={{ flexDirection: 'row', gap: 26, height: 120 }}>
                            <IconButton first={!replay} icon={paused ? 'play' : 'pause'} on title={paused ? 'Play' : 'Pause'} onPress={togglePause} />
                            {again && <IconButton icon="back" title="Start over" onPress={() => select(again)} />}
                            {replay && <IconButton icon="tv" title="Go to live" onPress={() => select({ ...channel, url: replay.of, replay: undefined })} />}
                            <IconButton icon="star" on={favorite} title={favorite ? 'Remove from favorites' : 'Add to favorites'} onPress={() => useStore.getState().toggleFavorite(channel.name)} />
                            {canZapBack() && <IconButton icon="swap" title="Last channel" onPress={zapBack} />}
                            {p.tracks.audio.length > 1 && <IconButton icon="audio" title="Audio" onPress={() => tracksMenu('audio')} />}
                            {p.tracks.subtitles.length > 0 && <IconButton icon="captions" title="Subtitles" onPress={() => tracksMenu('subtitles')} />}
                        </FocusGuide>
                    </View>
                </>
            )}
        </View>
    );
};
