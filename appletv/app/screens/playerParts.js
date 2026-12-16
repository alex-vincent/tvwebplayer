import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Txt } from '../ui/kit';
import { color } from '../ui/theme';
import { keepAwake } from '../native';

const APPLE_PLAYS = /^(m3u8|mp4|m4v|mov)$/i;

/** Which player to start with: Apple's for what it opens (HDR and Dolby reach the TV), VLC's for the rest. */
export const engineFor = (url, ext) => {
    const own = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(String(url).replace(/^https?:\/\/[^/]+/i, ''))?.[1];
    return APPLE_PLAYS.test(ext || own || '') ? 'av' : 'vlc';
};

/** State of one video: what it's doing, where it is and its tracks, from VideoView's events. */
export const usePlayback = () => {
    const [state, setState] = useState('loading');
    const [message, setMessage] = useState('');
    const [time, setTime] = useState({ position: 0, duration: 0 });
    const [tracks, setTracks] = useState({ audio: [], subtitles: [] });
    const video = useRef(null);
    const at = useRef({ position: 0, duration: 0 });
    const handlers = {
        ref: video,
        onState: ({ nativeEvent: e }) => { setState(e.state); setMessage(e.message || ''); },
        onTime: ({ nativeEvent: e }) => {
            at.current = e;
            // Drawn once a second, not on every report
            setTime((t) => (Math.floor(t.position) === Math.floor(e.position) && t.duration === e.duration ? t : e));
        },
        onTracks: ({ nativeEvent: e }) => setTracks(e),
    };
    useEffect(() => {
        keepAwake(state !== 'paused' && state !== 'ended' && state !== 'failed');
    }, [state]);
    useEffect(() => () => keepAwake(false), []);
    return { state, setState, message, time, setTime, at, tracks, video, handlers };
};

/** Controls that show for a while after each press. `keep`: they stay. */
export const useControls = (keep, ms = 5000) => {
    const [visible, setVisible] = useState(true);
    const timer = useRef(null);
    const show = useCallback(() => {
        setVisible(true);
        clearTimeout(timer.current);
        if (!keep) timer.current = setTimeout(() => setVisible(false), ms);
    }, [keep, ms]);
    const hide = useCallback(() => { clearTimeout(timer.current); setVisible(false); }, []);
    useEffect(() => { show(); return () => clearTimeout(timer.current); }, [show]);
    return { visible, show, hide };
};

export const Shade = () => (
    <LinearGradient
        pointerEvents="none"
        colors={['transparent', 'rgba(0,0,0,0.72)', 'rgba(0,0,0,0.92)']}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 560 }}
    />
);

export const Busy = ({ text }) => (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 22 }}>
        <ActivityIndicator size="large" color="#fff" />
        {text ? <Txt c={color.muted}>{text}</Txt> : null}
    </View>
);

// VLC names tracks "Track 1 - [English]" and "Surround 5.1 - [English]"
const tidy = (label) => String(label || '')
    .replace(/^Track (\d+) - \[(.+)\]$/, '$2')
    .replace(/^(.+) - \[(.+)\]$/, (_, name, lang) => (name.toLowerCase().includes(lang.toLowerCase()) ? name : `${lang} · ${name}`));
export const trackLabel = (track, i) => tidy(track.label) || track.language || `Track ${i + 1}`;
