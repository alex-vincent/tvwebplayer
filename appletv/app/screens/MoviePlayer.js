/** A movie or episode at full size. Left and right skip; the middle pauses and shows the controls. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { useVodStore } from '../../../src/store/useVodStore';
import { formatClock } from '../../../src/utils/xtreamVod';
import { getSource, findAddonSubtitles } from '../../../src/utils/vodSources';
import { languageLabel } from '../../../src/utils/mkvSubtitles';
import VideoView from '../native/VideoView';
import { Bar, Button, Focusable, IconButton, Message, Txt, useEvent } from '../ui/kit';
import { useBack } from '../ui/layers';
import { useRemote } from '../ui/remote';
import { color, SAFE_X, SAFE_Y } from '../ui/theme';
import { nav } from '../nav';
import { nextEpisode } from '../data/playItems';
import { Busy, Shade, engineFor, trackLabel, useControls, usePlayback } from './playerParts';

const SUBTITLE_KEY = 'iptv-subtitle-lang'; // the language last chosen, or 'off' (as on the website)
const SAVE_EVERY = 10; // seconds
const START_TIMEOUT_MS = 45000;
const COUNTDOWN = 10;

export const MoviePlayer = ({ item }) => {
    const sourceId = item.source || item.series?.source;
    const p = usePlayback();
    const [file, setFile] = useState(null); // { uri, engine, startAt, attempt }
    const [error, setError] = useState(null);
    const [paused, setPaused] = useState(false);
    const [next, setNext] = useState(null);
    const [countdown, setCountdown] = useState(null);
    const [extraSubtitles, setExtraSubtitles] = useState([]); // from Stremio addons
    const [target, setTarget] = useState(null); // where skipping has got to, before it's asked for
    const tried = useRef(new Set());
    const controls = useControls(paused || !!error || countdown != null, 4500);

    /* ---------- The file ---------- */

    // Some servers' links are short-lived, so a new one is asked for each time
    const open = useEvent(async (engine, startAt) => {
        setError(null);
        p.setState('loading');
        try {
            const source = getSource(sourceId);
            if (!source) throw new Error('This title\'s source has been removed, or is turned off in Settings.');
            const uri = await source.streamUrl(item.type === 'movie' ? 'movie' : 'episode', item.id, item.ext, item.fileId);
            if (!uri) throw new Error('The server gave no address for it.');
            setFile((f) => ({ uri, engine: engine || engineFor(uri, item.ext), startAt, attempt: (f?.attempt || 0) + 1 }));
        } catch (err) {
            setError(err.message || 'Network error');
        }
    });
    useEffect(() => { open(null, item.startAt || 0); }, [open, item]);

    const source = useMemo(() => file && { ...file, live: false, headers: {} }, [file]);
    const here = () => (p.at.current.position > 5 ? p.at.current.position : file?.startAt || 0);

    // Didn't play: the other player once, then say so
    const giveUp = useEvent((message) => {
        if (file) tried.current.add(file.engine);
        const other = file?.engine === 'av' ? 'vlc' : 'av';
        if (file && !tried.current.has(other)) open(other, here());
        else setError(message || 'The video couldn\'t be played.');
    });
    useEffect(() => { if (p.state === 'failed') giveUp(p.message); }, [p.state, p.message, giveUp]);
    useEffect(() => {
        if (p.state !== 'loading' || error || !file) return undefined;
        const t = setTimeout(() => giveUp('It didn\'t start. The server may be busy, or the title unavailable.'), START_TIMEOUT_MS);
        return () => clearTimeout(t);
    }, [p.state, error, file, giveUp]);

    /* ---------- Watch history ---------- */

    const lastSaved = useRef(0);
    const save = useEvent(() => {
        const { position, duration } = p.at.current;
        if (!(duration > 0) || position < 1) return;
        const { startAt, finished, updated, ...info } = item;
        useVodStore.getState().saveProgress(item.key, { ...info, pos: Math.floor(position), dur: Math.floor(duration) });
        lastSaved.current = position;
    });
    useEffect(() => { if (Math.abs(p.time.position - lastSaved.current) >= SAVE_EVERY) save(); }, [p.time.position, save]);
    useEffect(() => {
        const sub = AppState.addEventListener('change', (state) => { if (state !== 'active') { save(); setPaused(true); } });
        return () => { sub.remove(); save(); };
    }, [save]);

    /* ---------- What's next ---------- */

    useEffect(() => {
        if (item.type !== 'episode') return undefined;
        let cancelled = false;
        nextEpisode(item).then((n) => !cancelled && setNext(n), () => {});
        return () => { cancelled = true; };
    }, [item]);
    const playNext = useEvent(() => { save(); nav.replace('movie', { item: next }); });
    const finish = useEvent(() => {
        const { duration } = p.at.current;
        if (duration) p.at.current = { ...p.at.current, position: duration };
        save();
        if (next) setCountdown(COUNTDOWN);
        else nav.close();
    });
    useEffect(() => { if (p.state === 'ended') finish(); }, [p.state, finish]);
    useEffect(() => {
        if (countdown == null) return undefined;
        if (countdown <= 0) { playNext(); return undefined; }
        const t = setTimeout(() => setCountdown((n) => n - 1), 1000);
        return () => clearTimeout(t);
    }, [countdown, playNext]);

    /* ---------- Subtitles ---------- */

    useEffect(() => {
        let cancelled = false;
        findAddonSubtitles(item).then((list) => !cancelled && setExtraSubtitles(list || []), () => {});
        return () => { cancelled = true; };
    }, [item]);
    const wanted = useRef(null); // a subtitle file to add once VLC's player has started
    const applied = useRef(null); // the attempt whose subtitles have been chosen
    const { subtitles } = p.tracks;
    useEffect(() => {
        if (p.state !== 'playing' || !file) return;
        if (wanted.current && file.engine === 'vlc') {
            p.video.current?.addSubtitle(wanted.current);
            wanted.current = null;
            applied.current = file.attempt;
            return;
        }
        // The language chosen last time, or none
        if (applied.current === file.attempt || !subtitles.length) return;
        applied.current = file.attempt;
        const lang = localStorage.getItem(SUBTITLE_KEY);
        const same = (t) => t.language === lang || (!!t.language && languageLabel(t.language) === languageLabel(lang));
        const match = lang && lang !== 'off' ? subtitles.find(same) : null;
        if (match) {
            if (!match.selected) p.video.current?.selectSubtitle(match.id);
        } else if (subtitles.some((t) => t.selected)) {
            p.video.current?.selectSubtitle(null);
        }
    }, [p.state, subtitles, file]); // eslint-disable-line react-hooks/exhaustive-deps

    const pickSubtitle = (track) => {
        localStorage.setItem(SUBTITLE_KEY, track ? (track.language || 'und') : 'off');
        p.video.current?.selectSubtitle(track ? track.id : null);
    };
    const pickExtra = (sub) => {
        localStorage.setItem(SUBTITLE_KEY, sub.lang);
        if (file.engine === 'vlc') { p.video.current?.addSubtitle(sub.url); return; }
        // Only VLC's player can add a subtitle file: carry on there
        wanted.current = sub.url;
        open('vlc', here());
    };
    const menu = (kind) => nav.menu(kind === 'audio' ? 'Audio' : 'Subtitles', kind === 'audio'
        ? p.tracks.audio.map((t, i) => ({ title: trackLabel(t, i), selected: t.selected, onPress: () => p.video.current?.selectAudio(t.id) }))
        : [
            { title: 'Off', selected: !subtitles.some((t) => t.selected), onPress: () => pickSubtitle(null) },
            ...subtitles.map((t, i) => ({ title: trackLabel(t, i), selected: t.selected, onPress: () => pickSubtitle(t) })),
            ...extraSubtitles.map((s) => ({ title: languageLabel(s.lang) || s.lang, detail: s.addon, onPress: () => pickExtra(s) })),
        ]);

    /* ---------- The remote ---------- */

    useBack(() => (controls.visible && !error && countdown == null && p.state === 'playing' ? controls.hide() : nav.close()));

    const settle = useRef(null);
    const aim = useRef(null);
    const skip = (seconds) => {
        const { position, duration } = p.at.current;
        if (!duration) return;
        aim.current = Math.max(0, Math.min(duration - 5, (aim.current ?? position) + seconds));
        setTarget(aim.current);
        clearTimeout(settle.current);
        // Several quick presses are one jump
        settle.current = setTimeout(() => {
            const to = aim.current;
            aim.current = null;
            p.at.current = { ...p.at.current, position: to };
            p.setTime((t) => ({ ...t, position: to }));
            p.video.current?.seek(to);
            setTarget(null);
        }, 450);
    };
    const holding = useRef(null);
    useEffect(() => () => { clearTimeout(settle.current); clearInterval(holding.current); }, []);

    const onBar = useRef(false); // the progress bar has the focus
    const togglePause = () => { setPaused((v) => !v); controls.show(); };
    useRemote((button, { ended } = {}) => {
        if (error || countdown != null) return;
        if (button === 'playPause') { togglePause(); return; }
        const skips = !controls.visible || onBar.current;
        if (button === 'longLeft' || button === 'longRight') {
            clearInterval(holding.current);
            if (!ended && skips) holding.current = setInterval(() => { skip(button === 'longLeft' ? -30 : 30); controls.show(); }, 250);
            return;
        }
        if (['left', 'right', 'up', 'down'].includes(button)) controls.show();
        if (skips && button === 'left') skip(-10);
        if (skips && button === 'right') skip(10);
    });

    const shownAt = target ?? p.time.position;
    const { duration } = p.time;
    const showing = !error && countdown == null;
    const loading = showing && (p.state === 'loading' || p.state === 'buffering' || p.state === 'failed');
    const heading = item.series?.name || item.title;
    return (
        <View style={{ flex: 1, backgroundColor: '#000' }}>
            {source && <VideoView {...p.handlers} source={source} paused={paused} style={StyleSheet.absoluteFill} />}
            {error && (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
                    <Message title={`Couldn't play ${heading}`} text={error}>
                        <Button first icon="back" title="Try again" onPress={() => { tried.current.clear(); open(null, here()); }} />
                        <Button title="Close" onPress={nav.close} />
                    </Message>
                </View>
            )}
            {countdown != null && next && (
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.85)' }]}>
                    <Message icon="next" title={`Next: ${next.subtitle} · ${next.title}`} text={`Starting in ${countdown}`}>
                        <Button first icon="play" fillIcon title="Play now" onPress={playNext} />
                        <Button title="Close" onPress={nav.close} />
                    </Message>
                </View>
            )}
            {loading && <Busy text={p.state === 'buffering' ? '' : heading} />}

            {showing && !controls.visible && (
                <Focusable first label="Show controls" onPress={togglePause} outerStyle={StyleSheet.absoluteFill} style={{ flex: 1 }} />
            )}
            {showing && controls.visible && (
                <>
                    <Shade />
                    <View style={{ position: 'absolute', left: SAFE_X, right: SAFE_X, bottom: SAFE_Y }}>
                        <Txt s="heading" bold numberOfLines={1}>{heading}</Txt>
                        <Txt s="small" c={color.muted} numberOfLines={1} style={{ marginBottom: 12 }}>
                            {item.series ? `${item.subtitle} · ${item.title}` : item.subtitle}
                        </Txt>
                        <Focusable
                            first label="Progress" onPress={togglePause} style={{ paddingVertical: 14 }}
                            onFocus={() => { onBar.current = true; }} onBlur={() => { onBar.current = false; clearInterval(holding.current); }}
                        >
                            {(f) => (
                                <View style={{ justifyContent: 'center', height: 26 }}>
                                    <Bar value={duration ? shownAt / duration : 0} style={{ height: f ? 14 : 8, borderRadius: 7 }} tint="#fff" />
                                    {f && duration > 0 && (
                                        <View style={{ position: 'absolute', left: `${(shownAt / duration) * 100}%`, marginLeft: -13, width: 26, height: 26, borderRadius: 13, backgroundColor: '#fff' }} />
                                    )}
                                </View>
                            )}
                        </Focusable>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 }}>
                            <Txt s="tiny" c={color.muted}>{formatClock(shownAt)}</Txt>
                            <Txt s="tiny" c={color.muted}>{duration ? `-${formatClock(Math.max(0, duration - shownAt))}` : ''}</Txt>
                        </View>
                        <FocusGuide autoFocus style={{ flexDirection: 'row', gap: 26, height: 120 }}>
                            <IconButton icon={paused ? 'play' : 'pause'} on title={paused ? 'Play' : 'Pause'} onPress={togglePause} />
                            <IconButton icon="back" title="Start over" onPress={() => { p.video.current?.seek(0); setPaused(false); }} />
                            {(subtitles.length > 0 || extraSubtitles.length > 0) && <IconButton icon="captions" title="Subtitles" onPress={() => menu('subtitles')} />}
                            {p.tracks.audio.length > 1 && <IconButton icon="audio" title="Audio" onPress={() => menu('audio')} />}
                            {next && <IconButton icon="next" title="Next episode" onPress={playNext} />}
                        </FocusGuide>
                    </View>
                </>
            )}
        </View>
    );
};
