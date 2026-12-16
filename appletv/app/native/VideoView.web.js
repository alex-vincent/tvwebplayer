// Pretends to play, for trying the screens in a desktop browser.
import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Text, View } from 'react-native';

export default function VideoView({ ref, source, paused, onState, onTime, onTracks, style }) {
    const at = useRef(0);
    const [subtitle, setSubtitle] = useState(null);
    const [audio, setAudio] = useState(0);
    const send = (handler, nativeEvent) => handler?.({ nativeEvent });
    const duration = source?.live ? 0 : 5400;
    useImperativeHandle(ref, () => ({
        seek: async (s) => { at.current = Math.max(0, Math.min(duration, s)); send(onTime, { position: at.current, duration, buffered: at.current + 60 }); },
        selectAudio: async (id) => setAudio(id),
        selectSubtitle: async (id) => setSubtitle(id),
        addSubtitle: async () => {},
    }));
    useEffect(() => {
        at.current = source?.startAt || 0;
        send(onState, { state: 'loading' });
        if (/fail/.test(source?.uri || '')) { const t = setTimeout(() => send(onState, { state: 'failed', message: 'Pretend failure' }), 400); return () => clearTimeout(t); }
        const t = setTimeout(() => send(onState, { state: paused ? 'paused' : 'playing' }), 600);
        return () => clearTimeout(t);
    }, [source?.uri, source?.engine, source?.attempt]);
    useEffect(() => { send(onState, { state: paused ? 'paused' : 'playing' }); }, [paused]);
    useEffect(() => {
        const t = setInterval(() => { if (!paused) { at.current += 0.5; send(onTime, { position: at.current, duration, buffered: at.current + 60 }); } }, 500);
        return () => clearInterval(t);
    });
    useEffect(() => {
        send(onTracks, {
            audio: [{ id: 0, label: 'English', language: 'en', selected: audio === 0 }, { id: 1, label: 'French', language: 'fr', selected: audio === 1 }],
            subtitles: [{ id: 0, label: 'English', language: 'en', selected: subtitle === 0 }],
        });
    }, [subtitle, audio, source?.uri]);
    return (
        <View style={[{ backgroundColor: '#16324f', alignItems: 'center', justifyContent: 'center' }, style]}>
            <Text style={{ color: '#7fa8d0', fontSize: 28 }}>{source?.engine} · {source?.uri}</Text>
        </View>
    );
}
