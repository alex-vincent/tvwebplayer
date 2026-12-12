import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { useVodStore } from '../../store/useVodStore';
import { TrackArt, EqBars, stationTitle } from './RadioView';
import RadioLyrics from './RadioLyrics';
import { useSiriusXmChannel } from './useSiriusXmLogo';
import { stationLogos } from '../../utils/siriusxm';
import { useStreamMetadata, useSongDetails, useAutoIdentify, useFeedTrack } from './useRadioTrack';
import { createSegmentSampler } from '../../utils/streamAudio';
import { Play, Pause, SkipBack, SkipForward, Star, X, Volume2, VolumeX, Loader2, AlertCircle, Mic2 } from 'lucide-react';

const VOLUME_KEY = 'iptv-radio-volume';
const isHls = (url) => /\.m3u8?(\?|$)/i.test(url);

/** Addresses to try in turn: the provider's stream, then the station's original one if known. */
const sourcesFor = (station) => [...new Set([station.url, station.direct].filter(Boolean))];

/**
 * Plays a station on an <audio> element: HLS through hls.js (or natively on Safari), anything
 * else (MP3/AAC/Icecast) straight on the element. Falls back to the next address on failure.
 * Returns a cleanup function.
 */
const startPlayback = (audio, station, { onStatus, onSegment }) => {
    const sources = sourcesFor(station);
    let hls = null;
    let cancelled = false;
    let detach = () => {};

    const stopCurrent = () => {
        detach();
        detach = () => {};
        if (hls) { hls.destroy(); hls = null; }
        audio.removeAttribute('src');
        audio.load();
    };

    const attempt = (i) => {
        if (cancelled) return;
        stopCurrent();
        if (i >= sources.length) {
            onStatus('error');
            useStore.getState().setRadioPaused(true); // so the station shows a play button to retry
            return;
        }
        const url = sources[i];
        const next = () => attempt(i + 1);
        const play = () => !useStore.getState().radioPaused && audio.play().catch((err) => {
            // Autoplay blocked: wait for the user to press play
            if (err?.name === 'NotAllowedError') onStatus('paused');
        });

        if (isHls(url) && Hls.isSupported()) {
            hls = new Hls({ lowLatencyMode: false, startFragPrefetch: true });
            hls.loadSource(url);
            hls.attachMedia(audio);
            hls.on(Hls.Events.MANIFEST_PARSED, play);
            // Hand each downloaded segment over (before hls.js passes it on), for song recognition
            hls.on(Hls.Events.FRAG_LOADED, (_, data) => {
                if (data.frag?.type === 'main' || data.frag?.type === 'audio') onSegment?.(data.frag, data.payload);
            });
            let recoveries = 0;
            hls.on(Hls.Events.ERROR, (_, data) => {
                if (!data.fatal) return;
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries++ < 2) { hls.recoverMediaError(); return; }
                next();
            });
            return;
        }
        // Native: Safari HLS, or a plain audio stream
        const onError = () => next();
        audio.addEventListener('error', onError);
        detach = () => audio.removeEventListener('error', onError);
        audio.src = url;
        play();
    };

    onStatus('loading');
    attempt(0);
    return () => { cancelled = true; stopCurrent(); };
};

/**
 * Now-playing bar for radio, across the bottom of the app. Keeps playing while you browse
 * other tabs; stops when a TV channel or a movie starts.
 */
const RadioBar = () => {
    const { playing, paused, favorite, playRadio, setPaused, stopRadio, toggleFavorite, track, lyricsOpen, setLyricsOpen } = useStore(useShallow((s) => ({
        track: s.radioTrack,
        lyricsOpen: s.radioLyricsOpen,
        setLyricsOpen: s.setRadioLyricsOpen,
        playing: s.radioPlaying,
        paused: s.radioPaused,
        favorite: !!s.radioPlaying && s.radioFavorites.includes(s.radioPlaying.station.url),
        playRadio: s.playRadio,
        setPaused: s.setRadioPaused,
        stopRadio: s.stopRadio,
        toggleFavorite: s.toggleRadioFavorite,
    })));
    const station = playing?.station;
    const sxmChannel = useSiriusXmChannel(station);
    const sxmLogo = sxmChannel?.imageUrl || null;
    const title = station ? stationTitle(station.name) : '';
    const audioRef = useRef(null);
    const [status, setStatus] = useState('loading'); // loading | playing | paused | error
    const [volume, setVolume] = useState(() => {
        const v = parseFloat(localStorage.getItem(VOLUME_KEY));
        return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
    });
    const [muted, setMuted] = useState(false);
    const [attempt, setAttempt] = useState(0); // bumped to retry a station that failed

    // The song on now: named by the stream, found by Shazam by itself, or (SiriusXM) told by
    // xmplaylist; then its art and length
    useStreamMetadata(audioRef, station);
    useFeedTrack(sxmChannel?.deeplink);
    useSongDetails(track);
    const sampler = useMemo(() => createSegmentSampler(), []);
    const detect = useAutoIdentify(audioRef, station, sampler, status === 'playing' && !paused);

    // Only one thing plays at a time: radio stops a TV channel or movie, and they stop radio
    useEffect(() => {
        if (!station) return;
        useStore.getState().setSelectedChannel(null);
        useVodStore.getState().stopVod();
    }, [station]);
    useEffect(() => {
        const unsubTv = useStore.subscribe((s, prev) => {
            if (s.selectedChannel && s.selectedChannel !== prev.selectedChannel) useStore.getState().stopRadio();
        });
        const unsubVod = useVodStore.subscribe((s, prev) => {
            if (s.playing && s.playing !== prev.playing) useStore.getState().stopRadio();
        });
        return () => { unsubTv(); unsubVod(); };
    }, []);

    // Start the station
    useEffect(() => {
        const audio = audioRef.current;
        if (!station || !audio) return;
        sampler.clear();
        return startPlayback(audio, station, { onStatus: setStatus, onSegment: sampler.add });
    }, [station?.url, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

    // Pause / resume. Live radio resumes at the live point, not where it was paused
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio || !station) return;
        if (paused) {
            audio.pause();
        } else if (status === 'error') {
            setAttempt((n) => n + 1);
        } else if (audio.paused && audio.currentSrc) {
            const hlsLive = audio.seekable?.length ? audio.seekable.end(audio.seekable.length - 1) : null;
            if (hlsLive && Number.isFinite(hlsLive)) audio.currentTime = Math.max(0, hlsLive - 3);
            audio.play().catch(() => {});
        }
    }, [paused]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.volume = volume;
        audio.muted = muted;
        localStorage.setItem(VOLUME_KEY, String(volume));
    }, [volume, muted, station]);

    // Scroll over the volume control to turn it up or down, like YouTube, in ten steps from 0 to
    // 100%: one wheel notch a step. A trackpad's small deltas add up to a step every notch's worth.
    // A native listener, because React's wheel handlers are passive and can't stop the page scrolling.
    const volumeRef = useRef(null);
    const volumeState = useRef({ volume, muted });
    volumeState.current = { volume, muted };
    useEffect(() => {
        const el = volumeRef.current;
        if (!el) return;
        const NOTCH = 100; // pixels in one wheel notch
        let pending = 0;
        let lastAt = 0;
        const onWheel = (e) => {
            if (!e.deltaY) return;
            e.preventDefault();
            const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
            // Start over after a pause or a change of direction, so leftovers don't add a stray step
            if (e.timeStamp - lastAt > 300 || Math.sign(px) !== Math.sign(pending)) pending = 0;
            lastAt = e.timeStamp;
            pending += px;
            // A fast flick can bring several notches in one event: take a step for each
            const steps = Math.trunc(Math.abs(pending) / NOTCH);
            if (!steps) return;
            pending -= Math.sign(pending) * steps * NOTCH;
            // Land on tenths: from 37%, one step up goes to 40% and one down to 30%
            const { volume: v, muted: m } = volumeState.current;
            const tenths = (m ? 0 : v) * 10;
            const next = px < 0 ? Math.floor(tenths + 1e-6) + steps : Math.ceil(tenths - 1e-6) - steps;
            volumeState.current = { volume: Math.min(10, Math.max(0, next)) / 10, muted: false };
            setVolume(volumeState.current.volume);
            setMuted(false);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [!!station]); // eslint-disable-line react-hooks/exhaustive-deps

    const queue = playing?.queue || [];
    const index = station ? queue.findIndex((s) => s.url === station.url) : -1;
    const step = (dir) => {
        if (queue.length < 2) return;
        const i = index < 0 ? 0 : (index + dir + queue.length) % queue.length;
        playRadio(queue[i]);
    };

    // Lock screen, headphone buttons and media keys
    useEffect(() => {
        if (!('mediaSession' in navigator) || !station) return;
        const logo = stationLogos(station, sxmLogo)[0];
        const stationArt = logo ? [{ src: logo }] : [];
        navigator.mediaSession.metadata = new MediaMetadata(track ? {
            title: track.title,
            artist: track.artist || title,
            album: title,
            artwork: track.art ? [{ src: track.art, sizes: '600x600' }] : stationArt,
        } : {
            title,
            artist: station.group || 'Radio',
            artwork: stationArt,
        });
        const handlers = {
            play: () => setPaused(false),
            pause: () => setPaused(true),
            stop: () => stopRadio(),
            nexttrack: queue.length > 1 ? () => step(1) : null,
            previoustrack: queue.length > 1 ? () => step(-1) : null,
        };
        for (const [action, fn] of Object.entries(handlers)) {
            try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported action */ }
        }
        return () => {
            for (const action of Object.keys(handlers)) {
                try { navigator.mediaSession.setActionHandler(action, null); } catch { /* unsupported action */ }
            }
        };
    }, [station, sxmLogo, queue, index, track]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = !station ? 'none' : paused ? 'paused' : 'playing';
    }, [station, paused]);

    if (!station) return null;

    const isPaused = paused || status === 'paused';
    const iconBtn = 'w-9 h-9 flex items-center justify-center rounded-full text-tv-muted hover:text-tv-text hover:bg-tv-hover transition flex-shrink-0 disabled:opacity-40 disabled:pointer-events-none';

    return (
        <div
            role="region"
            aria-label="Radio player"
            className="relative flex-shrink-0 border-t border-tv-border bg-tv-surface pb-[env(safe-area-inset-bottom)] z-30"
        >
            {lyricsOpen && (
                <RadioLyrics station={station} track={track} paused={isPaused} detect={detect} onClose={() => setLyricsOpen(false)} />
            )}
            <audio
                ref={audioRef}
                preload="none"
                onPlaying={() => { setStatus('playing'); if (useStore.getState().radioPaused) setPaused(false); }}
                onWaiting={() => setStatus((s) => (s === 'error' ? s : 'loading'))}
                onPause={() => setStatus((s) => (s === 'error' || s === 'loading' ? s : 'paused'))}
            />
            {/* Three columns at every width, the outer two sharing the leftover space equally, so the
                play button stays in the exact middle of the bar. Previous and next sit in the outer
                columns right beside it: song and previous on the left, next and extras on the right. */}
            {/* `relative` + background: the lyrics panel slides down behind this row when swiped away */}
            <div className="relative bg-tv-surface max-w-[1600px] mx-auto h-16 px-2 sm:px-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
                <div className="flex items-center gap-2 min-w-0">
                    {/* Station and song: opens the song and lyrics panel */}
                    <button
                        onClick={() => setLyricsOpen(!lyricsOpen)}
                        aria-expanded={lyricsOpen}
                        title={track ? `${track.title} by ${track.artist}. Show lyrics` : 'Song and lyrics'}
                        className="mr-auto min-w-0 flex items-center gap-2 sm:gap-3 -my-1 py-1 pr-2 -ml-1 pl-1 rounded-lg hover:bg-tv-hover/60 transition text-left"
                    >
                        <TrackArt track={track} station={station} className="w-11 h-11 rounded-lg flex-shrink-0" iconSize={18} />
                        <span className="flex-1 min-w-0">
                            <span className="block text-sm font-semibold text-tv-text truncate">{track ? track.title : title}</span>
                            <span className="flex items-center gap-1.5 text-xs text-tv-subtle min-w-0">
                                {status === 'error' ? (
                                    <><AlertCircle size={12} className="text-red-500 flex-shrink-0" aria-hidden="true" /><span className="truncate">This station couldn't be played. It may be offline.</span></>
                                ) : status === 'loading' && !paused ? (
                                    <><Loader2 size={12} className="animate-spin flex-shrink-0" aria-hidden="true" /><span className="truncate">Tuning in…</span></>
                                ) : (
                                    <>
                                        {!isPaused && <EqBars className="text-tv-accent-fg flex-shrink-0" />}
                                        <span className="truncate">{track ? [track.artist, title].filter(Boolean).join(' · ') : station.group}</span>
                                    </>
                                )}
                            </span>
                        </span>
                    </button>
                    <button onClick={() => step(-1)} disabled={queue.length < 2} aria-label="Previous station" title="Previous station" className={`${iconBtn} hidden sm:flex`}>
                        <SkipBack size={18} fill="currentColor" />
                    </button>
                </div>

                <button
                    onClick={() => setPaused(!isPaused)}
                    aria-label={isPaused ? 'Play' : 'Pause'}
                    title={isPaused ? 'Play' : 'Pause'}
                    className="w-10 h-10 flex items-center justify-center rounded-full bg-tv-text text-tv-bg hover:opacity-90 transition flex-shrink-0"
                >
                    {isPaused || status === 'error' ? <Play size={18} fill="currentColor" className="translate-x-px" /> : <Pause size={18} fill="currentColor" />}
                </button>

                <div className="flex items-center gap-1 min-w-0">
                    <button onClick={() => step(1)} disabled={queue.length < 2} aria-label="Next station" title="Next station" className={`${iconBtn} mr-auto`}>
                        <SkipForward size={18} fill="currentColor" />
                    </button>
                    <button onClick={() => setLyricsOpen(!lyricsOpen)} aria-pressed={lyricsOpen} aria-label="Lyrics" title="Lyrics"
                        className={`${iconBtn} ${lyricsOpen ? '!text-tv-text bg-tv-hover' : ''}`}>
                        <Mic2 size={17} />
                    </button>
                    <button onClick={() => toggleFavorite(station.url)} aria-pressed={favorite} aria-label={favorite ? 'Remove from favorites' : 'Add to favorites'} title={favorite ? 'Remove from favorites' : 'Add to favorites'}
                        className={`${iconBtn} hidden sm:flex ${favorite ? '!text-yellow-400' : ''}`}>
                        <Star size={17} fill={favorite ? 'currentColor' : 'none'} />
                    </button>

                    <div ref={volumeRef} title="Scroll to change volume" className="hidden md:flex items-center gap-1 w-36 flex-shrink-0">
                        <button onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} className={iconBtn}>
                            {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                        </button>
                        <input
                            type="range" min="0" max="1" step="0.02"
                            value={muted ? 0 : volume}
                            onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }}
                            aria-label="Volume"
                            className="flex-1 min-w-0 accent-[rgb(var(--c-accent))] cursor-pointer"
                        />
                    </div>

                    <button onClick={stopRadio} aria-label="Stop radio" title="Stop radio" className={iconBtn}>
                        <X size={18} />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default RadioBar;
