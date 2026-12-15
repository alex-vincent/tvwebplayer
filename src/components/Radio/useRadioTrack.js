import { useEffect, useState, useSyncExternalStore } from 'react';
import { useStore } from '../../store/useStore';
import { trackFromId3, sameSong, songPosition, lookupSong, recordClip, identifyClip, IDENTIFY_SECONDS } from '../../utils/radioTrack';
import { decodeToMono } from '../../utils/streamAudio';
import { startSxmNowPlaying, sxmNowPlayingFor, subscribeSxmNowPlaying, sxmNowPlayingVersion } from '../../utils/sxmNowPlaying';

/**
 * Follows the song names a station sends in its stream (ID3 tags in HLS, which hls.js and Safari
 * turn into metadata cues that fire when that point of the stream plays).
 */
export const useStreamMetadata = (audioRef, station) => {
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio || !station) return;
        let seenOne = false; // the first song is already under way when you tune in
        let lastTime = 0;
        // Same after skipping ahead (back to live after a pause): the next song may be half over
        const onTimeUpdate = () => { if (!audio.seeking) lastTime = audio.currentTime; };
        const onSeeking = () => { if (Math.abs(audio.currentTime - lastTime) > 5) seenOne = false; };
        const watched = [];

        const onCueChange = (textTrack) => () => {
            const frames = [...(textTrack.activeCues || [])].map((c) => c.value).filter(Boolean);
            const parsed = frames.length && trackFromId3(frames, station.name);
            if (!parsed) return;
            const { radioTrack, setRadioTrack } = useStore.getState();
            if (sameSong(parsed, radioTrack)) { seenOne = true; return; }
            // Only a change of song we saw happen tells us where it starts (for timed lyrics)
            setRadioTrack({ ...parsed, source: 'stream', mediaStart: seenOne ? audio.currentTime : null, links: {} });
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
        audio.addEventListener('timeupdate', onTimeUpdate);
        audio.addEventListener('seeking', onSeeking);
        return () => {
            audio.removeEventListener('timeupdate', onTimeUpdate);
            audio.removeEventListener('seeking', onSeeking);
            audio.textTracks.removeEventListener('addtrack', onAdd);
            for (const [t, fn] of watched) t.removeEventListener('cuechange', fn);
        };
    }, [station?.url]); // eslint-disable-line react-hooks/exhaustive-deps
};

/** Fills in album art, album and length for the song on now. */
export const useSongDetails = (track) => {
    const key = track ? `${track.artist}\n${track.title}` : '';
    useEffect(() => {
        if (!track || (track.art && track.durationMs)) return;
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

const SECOND = 1000;

/** Milliseconds of audio until the song ends (negative once it should be over), or null if unknown. */
const songEndsIn = (track, audio) => {
    const pos = audio ? songPosition(track, audio.currentTime) : null;
    return pos == null || !track.durationMs ? null : track.durationMs - pos * SECOND;
};

/**
 * For a SiriusXM station (deeplink: its xmplaylist id): the song xmplaylist says the channel is
 * playing, so the bar names it straight away. The stream's own song names and Shazam hear the
 * actual audio (which a provider may relay a little late), so they win: xmplaylist's song only
 * fills in when nothing is known, the last song came from xmplaylist too, or the last song
 * should have ended. Its start time isn't used, so lyrics show without following along.
 * Looks again when playback resumes (active), as going back to live can skip past the song's end.
 */
export const useFeedTrack = (audioRef, deeplink, active) => {
    useEffect(() => (deeplink ? startSxmNowPlaying() : undefined), [deeplink]);
    useSyncExternalStore(subscribeSxmNowPlaying, sxmNowPlayingVersion);
    const play = sxmNowPlayingFor(deeplink);
    useEffect(() => {
        if (!play) return;
        const { radioTrack: current, setRadioTrack } = useStore.getState();
        if (sameSong(current, play)) return;
        const endsIn = songEndsIn(current, audioRef.current);
        const over = endsIn != null && endsIn < -30 * SECOND;
        if (current && current.source !== 'feed' && !over) return;
        setRadioTrack({ artist: play.artist, title: play.title, art: play.art || undefined, mediaStart: null, source: 'feed', links: {} });
    }, [deeplink, play?.at, active]); // eslint-disable-line react-hooks/exhaustive-deps
};

/**
 * Finds out what's playing by itself, with Shazam, and checks again for the next song:
 * just after the song should end when its length is known, otherwise every 90 seconds.
 * Uses the audio of segments already downloaded for playback (sampler), or records the
 * station where the browser allows it. Skips stations that name their songs, once timed.
 *
 * Returns idle | listening | nomatch | error | unsupported, for the lyrics panel.
 */
export const useAutoIdentify = (audioRef, station, sampler, active) => {
    const [state, setState] = useState('idle');

    useEffect(() => { setState('idle'); }, [station?.url]);

    useEffect(() => {
        if (!station || !active) return;
        let cancelled = false;
        let timer;
        const startedWaiting = Date.now();
        const later = (ms) => { clearTimeout(timer); timer = setTimeout(run, ms); };

        async function run() {
            if (cancelled) return;
            const audio = audioRef.current;
            const current = useStore.getState().radioTrack;
            // The station says what's on, and we saw the song start: nothing to find out
            if (current?.source === 'stream' && current.mediaStart != null) { later(60 * SECOND); return; }
            if (!audio || audio.paused) { later(5 * SECOND); return; }

            let clip = null;
            const piece = sampler.take(audio.currentTime, IDENTIFY_SECONDS);
            if (piece) {
                try {
                    const { pcm, sampleRate } = await decodeToMono(piece.bytes);
                    clip = { pcm, sampleRate, mediaStart: piece.mediaStart };
                } catch { /* fall back to recording */ }
            } else if (!sampler.unsupported && Date.now() - startedWaiting < 12 * SECOND) {
                later(2 * SECOND); // still downloading the first segments
                return;
            }
            if (cancelled) return;
            setState('listening');
            if (!clip && audio.captureStream) {
                try { clip = await recordClip(audio); } catch { /* below */ }
            }
            if (cancelled) return;
            if (!clip) { setState('unsupported'); return; }

            try {
                const track = await identifyClip(clip);
                if (cancelled) return;
                if (!track) { setState('nomatch'); later(60 * SECOND); return; }
                // A new song, or the same one now with its timing (for lyrics)
                const { radioTrack: known, setRadioTrack } = useStore.getState();
                if (!sameSong(known, track)) setRadioTrack(track);
                else if (known.mediaStart == null) setRadioTrack({ ...known, ...track, links: { ...known.links, ...track.links } });
                // Heard again (after a pause or a stall): correct the timing if it has drifted
                else if (Math.abs(known.mediaStart - track.mediaStart) > 0.5) setRadioTrack({ ...known, mediaStart: track.mediaStart });
                setState('idle');
                // Its length usually arrives a moment later (useSongDetails)
                setTimeout(() => {
                    if (cancelled) return;
                    const endsIn = songEndsIn(useStore.getState().radioTrack, audioRef.current);
                    later(endsIn != null ? Math.min(Math.max(endsIn + 5 * SECOND, 30 * SECOND), 8 * 60 * SECOND) : 90 * SECOND);
                }, 3 * SECOND);
            } catch {
                if (!cancelled) { setState('error'); later(2 * 60 * SECOND); }
            }
        }

        later(2500);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [station?.url, active]); // eslint-disable-line react-hooks/exhaustive-deps

    return state;
};
