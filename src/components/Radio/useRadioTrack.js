import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { trackFromId3, sameSong, lookupSong, recordClip, identifyClip } from '../../utils/radioTrack';

/**
 * Follows the song names a station sends in its stream (ID3 tags in HLS, which hls.js and Safari
 * turn into metadata cues that fire when that point of the stream plays).
 */
export const useStreamMetadata = (audioRef, station) => {
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio || !station) return;
        let seenOne = false; // the first song is already under way when you tune in
        const watched = [];

        const onCueChange = (textTrack) => () => {
            const frames = [...(textTrack.activeCues || [])].map((c) => c.value).filter(Boolean);
            const parsed = frames.length && trackFromId3(frames, station.name);
            if (!parsed) return;
            const { radioTrack, setRadioTrack } = useStore.getState();
            if (sameSong(parsed, radioTrack)) { seenOne = true; return; }
            // Only a change of song we saw happen tells us when it started (for timed lyrics)
            setRadioTrack({ ...parsed, source: 'stream', startedAt: seenOne ? Date.now() : null, links: {} });
            seenOne = true;
        };
        const watch = (textTrack) => {
            if (textTrack.kind !== 'metadata') return;
            textTrack.mode = 'hidden'; // fire cuechange without showing anything
            const fn = onCueChange(textTrack);
            textTrack.addEventListener('cuechange', fn);
            watched.push([textTrack, fn]);
        };
        const onAdd = (e) => watch(e.track);
        [...audio.textTracks].forEach(watch);
        audio.textTracks.addEventListener('addtrack', onAdd);
        return () => {
            audio.textTracks.removeEventListener('addtrack', onAdd);
            for (const [t, fn] of watched) t.removeEventListener('cuechange', fn);
        };
    }, [station?.url]); // eslint-disable-line react-hooks/exhaustive-deps
};

/** Fills in album art, album and an Apple Music link for the song on now. */
export const useSongDetails = (track) => {
    const key = track ? `${track.artist}\n${track.title}` : '';
    useEffect(() => {
        if (!track || (track.art && track.links?.apple)) return;
        let cancelled = false;
        lookupSong(track).then((info) => {
            const current = useStore.getState().radioTrack;
            if (cancelled || !info || !sameSong(current, track)) return;
            useStore.getState().setRadioTrack({
                ...current,
                album: current.album || info.album,
                art: current.art || info.art,
                durationMs: current.durationMs || info.durationMs,
                links: { ...current.links, apple: current.links?.apple || info.apple },
            });
        });
        return () => { cancelled = true; };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
};

/**
 * Identify: records a few seconds of the station and asks AudD what it is.
 * state: idle | listening | searching | nomatch | error | needs-token
 */
export const useIdentify = (audioRef, station) => {
    const [result, setResult] = useState({ state: 'idle' });
    const run = useRef(0);

    // A new station cancels whatever was going on
    useEffect(() => { run.current++; setResult({ state: 'idle' }); }, [station?.url]);

    // Messages go away after a while
    useEffect(() => {
        if (!['nomatch', 'error'].includes(result.state)) return;
        const t = setTimeout(() => setResult({ state: 'idle' }), 8000);
        return () => clearTimeout(t);
    }, [result]);

    const identify = useCallback(async () => {
        const audio = audioRef.current;
        const token = useStore.getState().radioIdentifyToken;
        if (!token) { setResult({ state: 'needs-token' }); return; }
        if (!audio || audio.paused) { setResult({ state: 'error', message: 'Play the station first.' }); return; }
        const id = ++run.current;
        setResult({ state: 'listening' });
        try {
            const clip = await recordClip(audio);
            if (id !== run.current) return;
            setResult({ state: 'searching' });
            const track = await identifyClip(clip, token);
            if (id !== run.current) return;
            if (!track) { setResult({ state: 'nomatch' }); return; }
            useStore.getState().setRadioTrack(track);
            setResult({ state: 'idle' });
        } catch (err) {
            if (id === run.current) setResult({ state: 'error', message: err.message || 'Identify failed.' });
        }
    }, [audioRef]);

    const dismiss = useCallback(() => setResult({ state: 'idle' }), []);
    return { ...result, busy: result.state === 'listening' || result.state === 'searching', identify, dismiss };
};

/** Opens Settings at the Radio section (for the AudD token). */
export const openRadioSettings = () => {
    useStore.getState().setRadioLyricsOpen(false);
    useStore.getState().setForceShowPlaylistManager(true);
    const started = Date.now();
    const scroll = () => {
        const el = document.getElementById('radio-settings');
        if (el) { el.scrollIntoView({ block: 'start' }); el.querySelector('input')?.focus({ preventScroll: true }); }
        else if (Date.now() - started < 2000) requestAnimationFrame(scroll);
    };
    setTimeout(scroll, 50);
};
