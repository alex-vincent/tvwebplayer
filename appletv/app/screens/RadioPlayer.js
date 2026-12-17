/** Plays the radio. Part of the app rather than of a page, so it plays on while you look around. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../../src/store/useStore';
import { useFeedTrack, useSongDetails } from '../../../src/components/Radio/useRadioTrack';
import VideoView from '../native/VideoView';
import { togglesPlay, useRemote } from '../ui/remote';
import { useStationDetails, useRadioStatus } from '../data/radio';
import { heard, stationAddress, useListening } from '../data/listen';
import { useNav } from '../nav';

const STALL_MS = 20000;
const RECONNECTS = 5; // in a row, when a station that was playing drops

export const RadioPlayer = () => {
    const station = useStore((s) => s.radioPlaying?.station);
    const paused = useStore((s) => s.radioPaused);
    // One thing plays at a time: a channel or a movie ends the radio, and the radio a channel
    useEffect(() => { if (station) useStore.getState().setSelectedChannel(null); }, [station]);
    useEffect(() => {
        const stop = () => { if (useStore.getState().radioPlaying) useStore.getState().stopRadio(); };
        const channel = useStore.subscribe((s, was) => { if (s.selectedChannel && s.selectedChannel !== was.selectedChannel) stop(); });
        const movie = useNav.subscribe((s, was) => { if (s.pages !== was.pages && s.pages.some((p) => p.name === 'movie')) stop(); });
        return () => { channel(); movie(); };
    }, []);
    useRemote((button) => { if (togglesPlay(button, useStore.getState().radioPaused)) useStore.getState().setRadioPaused(!useStore.getState().radioPaused); }, !!station);
    if (!station) return null;
    return <Station key={station.url} station={station} paused={paused} />;
};

const Station = ({ station, paused }) => {
    const sources = useMemo(() => [...new Set([station.url, station.direct].filter(Boolean))], [station]);
    const [attempt, setAttempt] = useState(0);
    const [again, setAgain] = useState(0);
    const drops = useRef({ count: 0, playedAt: 0 });
    const state = useRadioStatus((s) => s.state);
    const set = (next) => useRadioStatus.setState({ state: next });

    const from = sources[attempt];
    const opening = `${from}|${again}|${paused}`;
    const [found, setFound] = useState({}); // where that really is, looked up each time it's opened
    const address = found.opening === opening ? found.uri : null;
    useEffect(() => {
        let cancelled = false;
        heard.forget();
        if (!paused) stationAddress(from).then((uri) => !cancelled && setFound({ opening, uri }));
        return () => { cancelled = true; };
    }, [opening]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => { heard.forget(); useRadioStatus.setState({ listening: null }); }, []);

    // The song on now: heard, or until then what's told of SiriusXM stations. Then its cover and album
    const details = useStationDetails(station);
    const track = useStore((s) => s.radioTrack);
    const audible = state === 'playing' && !paused;
    useFeedTrack(useRef(heard), details?.deeplink, audible);
    useListening(address, audible);
    useSongDetails(track);

    const failed = () => {
        const { playedAt } = drops.current;
        if (playedAt) {
            if (Date.now() - playedAt > 60000) drops.current.count = 0;
            drops.current.playedAt = 0;
            drops.current.count += 1;
            if (drops.current.count <= RECONNECTS) { setAgain((n) => n + 1); set('loading'); return; }
        }
        if (attempt + 1 < sources.length) { setAttempt(attempt + 1); set('loading'); return; }
        set('error');
        useStore.getState().setRadioPaused(true); // so it shows a play button, to try again
    };
    // Starting, and again from now after a pause: live radio doesn't carry on from where it was
    useEffect(() => { if (!paused) { set('loading'); setAttempt(0); drops.current = { count: 0, playedAt: 0 }; } }, [paused]);
    useEffect(() => {
        if (paused || state !== 'loading') return undefined;
        const t = setTimeout(failed, STALL_MS);
        return () => clearTimeout(t);
    }); // eslint-disable-line react-hooks/exhaustive-deps

    const source = useMemo(() => ({ uri: address, live: true, audioOnly: true, startAt: 0, headers: {}, attempt: attempt * 100 + again }), [address, attempt, again]);
    if (paused || !address) return null;
    return (
        <VideoView
            source={source} paused={false} style={{ position: 'absolute', width: 2, height: 2, opacity: 0 }}
            onTime={({ nativeEvent: e }) => { if (useRadioStatus.getState().state === 'playing') heard.told(e.date); }}
            onState={({ nativeEvent: e }) => {
                if (e.state !== 'playing') heard.stopped();
                if (e.state === 'playing') { drops.current.playedAt ||= Date.now(); set('playing'); }
                else if (e.state === 'failed' || e.state === 'ended') failed();
                else if (e.state !== 'paused') set('loading');
            }}
        />
    );
};
