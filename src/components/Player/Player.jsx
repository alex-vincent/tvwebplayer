import React, { useEffect, useRef, useState, useCallback } from 'react';
import Hls from 'hls.js';
import { useStore } from '../../store/useStore';
import { usePublishPlayback } from '../../store/usePlaybackStore';
import { useGameStreams } from '../../store/useSportsStore';
import { httpsOnly, isInsecureUrl, insecureUrlMessage } from '../../utils/urlPolicy';
import { isAudioCodecSupported, describeAudioCodec, codecFromMimeType } from '../../utils/audioSupport';
import { inspectTsAudio, convertDolbySegment, hideEac3FromPlayer, relabelAacMain } from '../../utils/dolbyTranscoder';
import { findProgrammes, getCurrentAndNextProgram, formatProgramTime } from '../../utils/xmltvParser';
import { formatClock } from '../../utils/xtreamVod';
import { formatReplayTime } from '../../utils/catchup';
import ExternalPlayerButtons from '../Shared/ExternalPlayerButtons';
import { useLiveCaptions, LiveCaptionOverlay, HLS_CAPTION_CONFIG, CAPTION_SIZES } from './LiveCaptions';
import { CastButton, CastingOverlay, castStatus } from '../Shared/Cast';
import { useCasting, castControls, useCast } from '../../utils/cast';
import {
    Play, Pause, Volume2, VolumeX, Maximize, Minimize,
    ArrowLeft, PictureInPicture, Loader2, AlertTriangle, RotateCcw, RotateCw, Star, Languages, Check, X, Info, ChevronDown, Maximize2,
    ListVideo, SkipForward, Tv, History, Subtitles
} from 'lucide-react';

const CONTROLS_HIDE_DELAY = 1500;
const SKIP_SECS = 10; // replays: the arrow keys and skip buttons

/** How much of the video can be played: its duration, or the end of what's seekable when the server serves it as live. */
const playableLength = (video) => {
    if (Number.isFinite(video.duration)) return video.duration;
    return video.seekable.length ? video.seekable.end(video.seekable.length - 1) : 0;
};
// Last measured download speed, so a new channel's quality can step up as soon as it has started
let lastBandwidthEstimate = null;
const isDolbyCodec = (codec) => /^(ac-3|ec-3|ac3|eac3)$/i.test(codec || '');

/**
 * hls.js fragment loader that converts audio the browser can't play (Dolby AC-3/E-AC-3,
 * AAC-LATM) to AAC before the segment reaches the player. Other segments pass straight through.
 * Reports what it finds via onStatus('segment', info) for the Stream info panel.
 */
const createDolbyLoader = (BaseLoader, onStatus) => class DolbyLoader extends BaseLoader {
    load(context, config, callbacks) {
        const loader = this;
        const onSuccess = callbacks.onSuccess;
        super.load(context, config, {
            ...callbacks,
            onSuccess: (response, stats, ctx, details) => {
                const data = response.data;
                const info = data instanceof ArrayBuffer ? inspectTsAudio(new Uint8Array(data)) : null;
                onStatus('segment', info);
                // The segment has audio the player can use: make sure hls.js can reach it
                if (info && !info.needsConversion) {
                    const bytes = new Uint8Array(data);
                    // AAC labelled as AAC Main is refused by browsers: relabel it as plain AAC
                    if (relabelAacMain(bytes, info.aacPids) &&
                        (!info.hasType87 || hideEac3FromPlayer(bytes, info.pmtPid))) {
                        onSuccess(response, stats, ctx, details);
                        return;
                    }
                    // Couldn't relabel (Main-only audio, or stream table spans packets): fall through and convert
                } else if (!info) {
                    onSuccess(response, stats, ctx, details);
                    return;
                }
                convertDolbySegment(new Uint8Array(data), onStatus, info.audio.length)
                    .then(({ data: converted, ms }) => {
                        if (loader.stats.aborted) return;
                        onStatus('converted', { ms });
                        const buffer = converted.buffer.slice(converted.byteOffset, converted.byteOffset + converted.byteLength);
                        onSuccess({ ...response, data: buffer }, stats, ctx, details);
                    })
                    .catch((err) => {
                        console.warn('Audio conversion failed:', err);
                        onStatus('failed', { codec: info.dolby || info.audio[0]?.codec, error: err.message || String(err) });
                        if (!loader.stats.aborted) onSuccess(response, stats, ctx, details);
                    });
            },
        });
    }
};

const sameAudio = (a, b) => a.length === b.length && a.every((x, i) => x.label === b[i].label && x.playable === b[i].playable);

const IconButton = ({ label, onClick, children, className = '' }) => (
    <button
        onClick={(e) => { e.stopPropagation(); onClick(); }}
        aria-label={label}
        title={label}
        className={`p-2 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition ${className}`}
    >
        {children}
    </button>
);

/**
 * docked: the video is the small panel above the guide; hides the title bar and programme details.
 * onShowGuide / onExpand: scroll to the guide / back to the full video (watch page only).
 * mini: playing in the bar at the bottom while another tab is open: just the picture (the bar
 * has the controls), and no keyboard shortcuts.
 */
const Player = ({ channel, fullscreenTargetRef, docked = false, bare = false, mini = false, onShowGuide, onExpand }) => {
    const { url: streamUrl, name: title, group, logo } = channel;
    // A replay from the channel's catch-up (see utils/catchup.js): it can be paused and seeked like a movie
    const replay = channel.replay || null;
    const isReplay = !!replay;
    const replayRef = useRef(isReplay);
    replayRef.current = isReplay;
    const [time, setTime] = useState({ current: 0, duration: 0 });
    const videoRef = useRef(null);
    const containerRef = useRef(null);
    const hlsRef = useRef(null);
    const setSelectedChannel = useStore((s) => s.setSelectedChannel);
    const toggleFavorite = useStore((s) => s.toggleFavorite);
    const isFavorite = useStore((s) => s.favorites.includes(title));
    const xmltvData = useStore((s) => s.xmltvData);
    const [now, setNow] = useState(() => Date.now());
    const [isPlaying, setIsPlaying] = useState(false);
    const [isBuffering, setIsBuffering] = useState(true);
    const [error, setError] = useState(null);
    const [volume, setVolume] = useState(1);
    const [isMuted, setIsMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showControls, setShowControls] = useState(true);
    const [reloadKey, setReloadKey] = useState(0);
    const [audioIssue, setAudioIssue] = useState(null); // codec name when the audio can't be played
    const [audioTracks, setAudioTracks] = useState([]); // [{ id, name, lang, playable }]
    const [currentAudioTrack, setCurrentAudioTrack] = useState(-1);
    const [audioMenuOpen, setAudioMenuOpen] = useState(false);
    // Closed captions carried in the stream (see LiveCaptions.jsx)
    const captions = useLiveCaptions();
    const captionSource = captions.source;
    const [ccMenuOpen, setCcMenuOpen] = useState(false);
    const [dolbyStatus, setDolbyStatus] = useState(null); // null | 'loading' | 'active'
    // For the Stream info panel: { format, audio: [{label, playable}], convertMs, error }
    const [streamInfo, setStreamInfo] = useState({ format: null, audio: [], convertMs: null, error: null });
    const [infoOpen, setInfoOpen] = useState(false);
    // Played from Sports: the other channels showing the same game
    const streams = useGameStreams(channel);
    const [streamsMenuOpen, setStreamsMenuOpen] = useState(false);
    const controlsTimeout = useRef(null);
    // Channel switching: the previous channel's last frame stays up until the new one is playing,
    // instead of a black screen
    const frameRef = useRef(null); // canvas holding the held frame
    const frameHeld = useRef(false);
    const [switching, setSwitching] = useState(true); // loading a channel, until it plays
    const [holdFrame, setHoldFrame] = useState(false);
    const captureFrame = () => {
        const video = videoRef.current;
        const canvas = frameRef.current;
        if (!video || !canvas || !video.videoWidth || video.readyState < 2) return false;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        try {
            canvas.getContext('2d').drawImage(video, 0, 0);
            return true;
        } catch {
            return false;
        }
    };
    const blocked = httpsOnly && isInsecureUrl(streamUrl);
    const showHeldFrame = holdFrame && switching && !error && !blocked;
    // Before handing the stream to VLC: providers often allow only one stream at a time
    const stopForExternal = () => {
        videoRef.current?.pause();
        hlsRef.current?.stopLoad();
    };

    const leave = useCallback(() => setSelectedChannel(null), [setSelectedChannel]);
    const playStream = useCallback((next) => {
        setStreamsMenuOpen(false);
        if (next) setSelectedChannel(next);
    }, [setSelectedChannel]);
    const nextStream = streams?.next;
    // On the watch page, "back to guide" docks the video above the guide and keeps it playing;
    // once docked (or without a watch page) it closes the video
    const backToGuide = useCallback(() => (onShowGuide && !docked ? onShowGuide() : leave()), [onShowGuide, docked, leave]);

    // What's on now/next, from the TV guide
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(timer);
    }, []);
    // (A replay isn't what's on now)
    const { current: nowShowing, next: upNext } = isReplay ? {} : getCurrentAndNextProgram(findProgrammes(xmltvData, channel), now);
    const progress = nowShowing ? Math.min(100, Math.max(0, ((now - nowShowing.startMs) / (nowShowing.endMs - nowShowing.startMs)) * 100)) : 0;
    const minutesLeft = nowShowing ? Math.max(0, Math.round((nowShowing.endMs - now) / 60000)) : 0;

    // Chromecast: the TV plays the stream, this player becomes its remote
    const cast = useCasting(blocked ? null : {
        key: `${isReplay ? 'replay' : 'live'}:${streamUrl}`,
        url: streamUrl,
        hls: true,
        live: !isReplay,
        title: isReplay ? replay.title || title : nowShowing?.title || title,
        subtitle: isReplay || nowShowing?.title ? title : group,
        image: logo,
        startAt: isReplay ? videoRef.current?.currentTime || 0 : 0,
    }, videoRef, {
        // Providers often allow one stream at a time: stop downloading here while the TV plays
        onStart: () => hlsRef.current?.stopLoad(),
        onEnd: (pos) => {
            const video = videoRef.current;
            if (!replayRef.current || !video || !hlsRef.current) { setReloadKey((k) => k + 1); return; }
            hlsRef.current.startLoad(pos);
            video.currentTime = pos;
            video.play().catch(() => {});
        },
    });
    const castingRef = cast.castingRef;

    // Load the stream
    useEffect(() => {
        const video = videoRef.current;
        // On the TV (it follows channel switches): don't download it here too
        if (blocked || !video || castingRef.current) return;
        setSwitching(true);
        setHoldFrame(frameHeld.current);
        frameHeld.current = false;
        setError(null);
        setIsBuffering(true);
        setAudioIssue(null);
        setAudioTracks([]);
        setCurrentAudioTrack(-1);
        setDolbyStatus(null);
        setStreamInfo({ format: null, audio: [], convertMs: null, error: null });
        setTime({ current: 0, duration: 0 });

        const tryPlay = () => {
            video.play().catch(() => {
                // Autoplay blocked (e.g. with sound): leave paused and let the user press play
                setIsPlaying(false);
                setIsBuffering(false);
                setSwitching(false);
            });
        };

        if (Hls.isSupported()) {
            // Audio tracks found to be unplayable (e.g. Dolby AC-3 in Chrome)
            const badTracks = new Set();
            // Dolby tracks count as playable because we can convert them in the browser
            const canPlay = (codec) => isAudioCodecSupported(codec) || isDolbyCodec(codec);
            let hls;

            const publishTracks = () => {
                setAudioTracks(hls.audioTracks.map((t) => ({
                    id: t.id,
                    name: t.name || t.lang || `Track ${t.id + 1}`,
                    lang: t.lang,
                    playable: !badTracks.has(t.id) && canPlay(t.audioCodec),
                })));
            };

            // Switch to another playable audio track if there is one; otherwise report the problem
            const handleUnplayableAudio = (codec) => {
                if (hls.audioTrack >= 0) badTracks.add(hls.audioTrack);
                const alternative = hls.audioTracks.find((t) => !badTracks.has(t.id) && canPlay(t.audioCodec));
                publishTracks();
                if (alternative) {
                    hls.audioTrack = alternative.id;
                } else {
                    setAudioIssue(codec);
                }
            };

            // hls.js only logs (doesn't raise an event) when it skips unsupported AC-3/E-AC-3 audio.
            // That log also appears when the stream has a second, playable audio track, so only
            // warn if no audio actually reaches the player.
            let codecsKnown = false;
            let audioReachedPlayer = false;
            let skippedAudio = null;
            const onAudioSkipped = (codec) => {
                if (audioReachedPlayer) return;
                if (codecsKnown) handleUnplayableAudio(codec);
                else skippedAudio = codec;
            };
            const quiet = () => {};
            const logger = {
                trace: quiet, debug: quiet, info: quiet,
                log: (...args) => {
                    if (/AC-3 audio found, not supported/.test(args.join(' '))) onAudioSkipped('ac-3');
                },
                warn: (...args) => {
                    if (/Unsupported EC-3/.test(args.join(' '))) onAudioSkipped('ec-3');
                },
                error: (...args) => console.error(...args),
            };

            const onDolbyStatus = (status, detail) => {
                if (status === 'loading') setDolbyStatus('loading');
                else if (status === 'ready') setDolbyStatus('active');
                else if (status === 'segment') {
                    const format = detail ? 'MPEG-TS' : 'Other (not MPEG-TS)';
                    const audio = detail?.audio || [];
                    setStreamInfo((prev) => (prev.format === format && sameAudio(prev.audio, audio)) ? prev : { ...prev, format, audio });
                } else if (status === 'converted') {
                    setStreamInfo((prev) => ({ ...prev, convertMs: detail.ms, error: null }));
                } else if (status === 'failed') {
                    setDolbyStatus(null);
                    setStreamInfo((prev) => ({ ...prev, error: detail.error }));
                    handleUnplayableAudio(detail.codec);
                }
            };

            hls = new Hls({
                lowLatencyMode: true,
                // Start at the lowest quality so the first picture arrives sooner, then step up
                startLevel: 0,
                startFragPrefetch: true,
                ...(lastBandwidthEstimate ? { abrEwmaDefaultEstimate: lastBandwidthEstimate } : {}),
                debug: logger,
                // Always on: even browsers with Dolby support need it, since hls.js can't play E-AC-3 from MPEG-TS
                fLoader: createDolbyLoader(Hls.DefaultConfig.loader, onDolbyStatus),
                // A replay starts at its beginning, even when the server serves it as a live playlist
                ...(replayRef.current ? { lowLatencyMode: false, startPosition: 0 } : {}),
                // Captions come to us as cues, drawn by LiveCaptionOverlay
                ...HLS_CAPTION_CONFIG,
            });
            hlsRef.current = hls;
            const detachCaptions = captionSource.attachHls(hls, video);
            hls.loadSource(streamUrl);
            hls.attachMedia(video);
            hls.on(Hls.Events.MANIFEST_PARSED, tryPlay);

            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
                publishTracks();
                // Avoid starting on a track the browser can't decode
                const current = hls.audioTracks[hls.audioTrack];
                if (current && !canPlay(current.audioCodec)) {
                    handleUnplayableAudio(current.audioCodec);
                }
            });
            hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, data) => {
                setCurrentAudioTrack(data.id);
                if (!badTracks.has(data.id)) setAudioIssue(null);
            });
            hls.on(Hls.Events.BUFFER_CODECS, (_, data) => {
                codecsKnown = true;
                const codec = data.audio?.codec;
                if (codec && !isAudioCodecSupported(codec)) {
                    handleUnplayableAudio(codec);
                } else if (data.audio) {
                    audioReachedPlayer = true;
                    skippedAudio = null;
                    setAudioIssue(null);
                } else if (skippedAudio && !hls.audioTracks.length) {
                    handleUnplayableAudio(skippedAudio);
                }
            });

            let mediaRecoveries = 0;
            hls.on(Hls.Events.ERROR, (_, data) => {
                if (!data.fatal) {
                    // The audio part of the stream couldn't be added to the player
                    const audioCodecError = (data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR ||
                        data.details === Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR) &&
                        (data.sourceBufferName === 'audio' || /^audio/.test(data.mimeType || ''));
                    if (audioCodecError) handleUnplayableAudio(codecFromMimeType(data.mimeType));
                    return;
                }
                if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
                    mediaRecoveries++;
                    hls.recoverMediaError();
                    return;
                }
                setIsBuffering(false);
                setError(data.type !== Hls.ErrorTypes.NETWORK_ERROR
                    ? 'This stream format isn\'t supported in the browser.'
                    : replayRef.current
                        ? 'This replay could not be loaded. The provider may no longer keep it, or may not allow catch-up on this channel.'
                        : 'The stream could not be loaded. The channel may be offline, or the server doesn\'t allow playback from this site.');
                hls.destroy();
            });
            return () => {
                frameHeld.current = captureFrame(); // before the picture goes
                if (Number.isFinite(hls.bandwidthEstimate) && hls.bandwidthEstimate > 0) lastBandwidthEstimate = hls.bandwidthEstimate;
                hls.destroy();
                hlsRef.current = null;
                detachCaptions();
            };
        }

        if (video.canPlayType('application/vnd.apple.mpegurl')) {
            // Native HLS (Safari)
            video.src = streamUrl;
            const detachCaptions = captionSource.attachNative(video);
            const onError = () => {
                setIsBuffering(false);
                setError('The stream could not be loaded. The channel may be offline.');
            };
            video.addEventListener('loadedmetadata', tryPlay);
            video.addEventListener('error', onError);
            return () => {
                frameHeld.current = captureFrame();
                video.removeEventListener('loadedmetadata', tryPlay);
                video.removeEventListener('error', onError);
                video.removeAttribute('src');
                video.load();
                detachCaptions();
            };
        }

        setIsBuffering(false);
        setError('This browser can\'t play HLS streams.');
    }, [streamUrl, blocked, reloadKey, captionSource]);

    // Keep UI state in sync with the video element
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        const onPlay = () => setIsPlaying(true);
        const onPause = () => setIsPlaying(false);
        const onWaiting = () => setIsBuffering(true);
        const onPlaying = () => { setIsBuffering(false); setIsPlaying(true); setSwitching(false); };
        const onVolume = () => { setVolume(video.volume); setIsMuted(video.muted); };
        // Replays only: how far in (live channels have no length)
        const onTime = () => {
            if (!replayRef.current) return;
            const current = Math.floor(video.currentTime);
            const duration = Math.floor(playableLength(video));
            setTime((t) => (t.current === current && t.duration === duration ? t : { current, duration }));
        };
        video.addEventListener('timeupdate', onTime);
        video.addEventListener('durationchange', onTime);
        video.addEventListener('play', onPlay);
        video.addEventListener('pause', onPause);
        video.addEventListener('waiting', onWaiting);
        video.addEventListener('playing', onPlaying);
        video.addEventListener('volumechange', onVolume);
        return () => {
            video.removeEventListener('play', onPlay);
            video.removeEventListener('pause', onPause);
            video.removeEventListener('waiting', onWaiting);
            video.removeEventListener('playing', onPlaying);
            video.removeEventListener('volumechange', onVolume);
            video.removeEventListener('timeupdate', onTime);
            video.removeEventListener('durationchange', onTime);
        };
    }, []);

    useEffect(() => {
        const onChange = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    const revealControls = useCallback(() => {
        setShowControls(true);
        clearTimeout(controlsTimeout.current);
        controlsTimeout.current = setTimeout(() => setShowControls(false), CONTROLS_HIDE_DELAY);
    }, []);

    useEffect(() => {
        revealControls();
        return () => clearTimeout(controlsTimeout.current);
    }, [revealControls]);

    const togglePlay = useCallback(() => {
        if (castingRef.current) { castControls.togglePlay(); return; }
        const video = videoRef.current;
        if (!video) return;
        if (!video.paused) {
            video.pause();
            return;
        }
        // Live TV: resume at the live point rather than where it was paused
        // (hls.js reports liveSyncPosition only for live streams; native HLS has an infinite duration)
        const liveEdge = replayRef.current ? null : hlsRef.current
            ? hlsRef.current.liveSyncPosition
            : video.duration === Infinity && video.seekable.length ? video.seekable.end(video.seekable.length - 1) - 3 : null;
        if (liveEdge != null && Number.isFinite(liveEdge) && liveEdge - video.currentTime > 5) video.currentTime = liveEdge;
        video.play().catch(() => {});
    }, []);

    const toggleMute = useCallback(() => {
        if (castingRef.current) { castControls.toggleMute(); return; }
        const video = videoRef.current;
        if (video) video.muted = !video.muted;
    }, []);

    const seekBy = useCallback((secs) => {
        if (!replayRef.current) return;
        if (castingRef.current) { castControls.seekBy(secs); return; }
        const video = videoRef.current;
        if (!video) return;
        video.currentTime = Math.min(Math.max(0, playableLength(video) - 1), Math.max(0, video.currentTime + secs));
    }, []);

    const seekTo = useCallback((secs) => {
        if (castingRef.current) { if (replayRef.current) castControls.seekTo(secs); return; }
        const video = videoRef.current;
        if (!video || !Number.isFinite(secs)) return;
        video.currentTime = secs;
        setTime((t) => ({ ...t, current: secs }));
    }, []);

    const changeVolume = useCallback((delta) => {
        if (castingRef.current) { castControls.setVolume(useCast.getState().remote.volume + delta); return; }
        const video = videoRef.current;
        if (!video) return;
        video.volume = Math.min(1, Math.max(0, video.volume + delta));
        if (video.volume > 0) video.muted = false;
    }, []);

    const toggleFullscreen = useCallback(() => {
        if (document.fullscreenElement) {
            screen.orientation?.unlock?.();
            document.exitFullscreen();
            return;
        }
        // Fullscreen the whole watch page when there is one, so the guide below stays scrollable
        const target = fullscreenTargetRef?.current || containerRef.current;
        if (target?.requestFullscreen) {
            target.requestFullscreen().then(() => {
                // Phones: turn sideways for a full-screen picture (where the browser allows it)
                if (window.matchMedia('(pointer: coarse)').matches) screen.orientation?.lock?.('landscape').catch(() => {});
            }).catch(() => {});
        } else {
            videoRef.current?.webkitEnterFullscreen?.(); // iPhone Safari: only the video itself can go fullscreen
        }
    }, [fullscreenTargetRef]);

    const togglePip = useCallback(async () => {
        const video = videoRef.current;
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else await video?.requestPictureInPicture();
        } catch {
            // PiP unavailable for this stream/browser
        }
    }, []);

    const selectAudioTrack = useCallback((id) => {
        if (hlsRef.current) hlsRef.current.audioTrack = id;
        setAudioMenuOpen(false);
    }, []);

    // Keyboard shortcuts
    useEffect(() => {
        if (mini) return undefined;
        const onKey = (e) => {
            if (e.target.closest?.('input:not([type="range"]), textarea')) return;
            const actions = {
                ' ': togglePlay, k: togglePlay, K: togglePlay,
                m: toggleMute, M: toggleMute,
                f: toggleFullscreen, F: toggleFullscreen,
                c: captions.toggle, C: captions.toggle,
                ...(nextStream ? { n: () => playStream(nextStream), N: () => playStream(nextStream) } : {}),
                ...(isReplay ? {
                    ArrowLeft: () => seekBy(-SKIP_SECS), j: () => seekBy(-SKIP_SECS), J: () => seekBy(-SKIP_SECS),
                    ArrowRight: () => seekBy(SKIP_SECS), l: () => seekBy(SKIP_SECS), L: () => seekBy(SKIP_SECS),
                } : {}),
                ArrowUp: () => changeVolume(0.1),
                ArrowDown: () => changeVolume(-0.1),
                Backspace: backToGuide,
                Escape: () => { if (!document.fullscreenElement) backToGuide(); },
            };
            const action = actions[e.key];
            if (!action) return;
            e.preventDefault();
            action();
            revealControls();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [togglePlay, toggleMute, toggleFullscreen, changeVolume, backToGuide, revealControls, mini, nextStream, playStream, isReplay, seekBy, captions.toggle]);

    const setVolumeTo = useCallback((v) => {
        if (castingRef.current) { castControls.setVolume(v); return; }
        const video = videoRef.current;
        if (!video) return;
        video.volume = v;
        video.muted = v === 0;
    }, []);

    // Shown in the controls: the TV's playback while casting
    const casting = cast.casting;
    const playingNow = casting ? !cast.remote.paused : isPlaying;
    const shownTime = casting ? { current: cast.remote.current, duration: cast.remote.duration || time.duration } : time;
    const volumeNow = casting ? cast.remote.volume : volume;
    const mutedNow = casting ? cast.remote.muted : isMuted;

    // For the bar at the bottom
    usePublishPlayback(
        {
            ...(casting ? castStatus(cast) : {
                playing: isPlaying, buffering: isBuffering && !error && !blocked, error: blocked ? insecureUrlMessage('This channel') : error, muted: isMuted, volume,
            }),
            ...(isReplay ? { current: shownTime.current, duration: shownTime.duration } : {}),
        },
        { togglePlay, toggleMute, setVolume: setVolumeTo, retry: () => setReloadKey((k) => k + 1), togglePip, seekTo },
    );

    const pipSupported = typeof document !== 'undefined' && document.pictureInPictureEnabled;
    // Docked too: this is the only place to switch between a game's channels
    const showStreams = !!streams && streams.channels.length > 1;
    const controlsVisible = showControls || !playingNow || !!error || casting || audioMenuOpen || ccMenuOpen || infoOpen || (showStreams && streamsMenuOpen);

    return (
        <div
            ref={containerRef}
            className={`relative w-full h-full bg-black select-none ${controlsVisible ? '' : 'cursor-none'}`}
            onMouseMove={revealControls}
            onClick={revealControls}
            onDoubleClick={toggleFullscreen}
        >
            <video
                ref={videoRef}
                className="w-full h-full object-contain"
                playsInline
                disableRemotePlayback // no Chrome cast button on the picture: the controls have one
            />

            {/* The previous channel's last frame, held while the new one loads (appears at once, fades out) */}
            <div className={`absolute inset-0 pointer-events-none ${showHeldFrame ? 'opacity-100' : 'opacity-0 transition-opacity duration-300'}`} aria-hidden="true">
                <canvas ref={frameRef} className="w-full h-full object-contain" />
            </div>

            {!casting && !blocked && !error && (
                <LiveCaptionOverlay captions={captions} videoRef={videoRef} lifted={controlsVisible && !bare && !mini} />
            )}

            <CastingOverlay cast={cast} mini={mini} image={logo} />

            {/* In the bar: just a small spinner (the bar says what's wrong) */}
            {mini && isBuffering && !error && !blocked && !casting && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <Loader2 className="animate-spin text-white/80" size={20} aria-hidden="true" />
                </div>
            )}

            {/* Center status: buffering, blocked or error */}
            {!mini && !casting && (blocked || error || (isBuffering && !error)) && (
                <div className="absolute inset-0 flex items-center justify-center p-6 z-10 pointer-events-none">
                    {blocked || error ? (
                        <div role="alert" className="pointer-events-auto max-w-md p-5 bg-black/70 border border-white/15 rounded-xl text-white text-sm text-center backdrop-blur space-y-3">
                            <AlertTriangle className="mx-auto text-amber-400" size={28} aria-hidden="true" />
                            <p>{blocked ? insecureUrlMessage('This channel') : error}</p>
                            {(error || nextStream) && (
                                <div className="flex flex-wrap justify-center gap-2">
                                    {nextStream && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); playStream(nextStream); }}
                                            title={`Another channel showing ${streams.title} (N)`}
                                            className="inline-flex items-center gap-2 max-w-full px-4 py-2 rounded-lg bg-white text-black font-medium hover:bg-white/90"
                                        >
                                            <SkipForward size={16} aria-hidden="true" className="flex-shrink-0" />
                                            <span className="truncate">Try {nextStream.name}</span>
                                        </button>
                                    )}
                                    {error && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setReloadKey((k) => k + 1); }}
                                            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-medium ${nextStream
                                                ? 'bg-white/10 text-white border border-white/20 hover:bg-white/20'
                                                : 'bg-white text-black hover:bg-white/90'}`}
                                        >
                                            <RotateCcw size={16} aria-hidden="true" />
                                            Try again
                                        </button>
                                    )}
                                </div>
                            )}
                            {!docked && <p className="text-white/60 text-xs">{blocked ? 'It can still play in VLC:' : 'Or play it in VLC:'}</p>}
                            <ExternalPlayerButtons url={streamUrl} title={title} onBeforeOpen={stopForExternal} light={blocked} />
                        </div>
                    ) : (
                        // Over a held frame, only if the switch is taking a while
                        <Loader2 className={`animate-spin text-white/80 ${showHeldFrame ? 'delayed-appear' : ''}`} size={48} aria-label="Loading stream" />
                    )}
                </div>
            )}

            {/* First-time Dolby decoder download */}
            {dolbyStatus === 'loading' && !error && !mini && !casting && (
                <div role="status" className={`absolute ${docked ? 'top-2' : 'top-24 sm:top-28'} left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-black/75 border border-white/15 text-white text-sm backdrop-blur`}>
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    Loading Dolby audio decoder (first time only)…
                </div>
            )}

            {/* Unplayable audio notice (doesn't block the picture) */}
            {audioIssue && !error && !mini && !casting && (
                <div role="status" className={`absolute ${docked ? 'top-2' : 'top-24 sm:top-28'} left-1/2 -translate-x-1/2 z-20 w-[min(36rem,calc(100%-2rem))] flex items-start gap-3 p-3.5 rounded-xl bg-black/75 border border-white/15 text-white text-sm backdrop-blur`}>
                    <VolumeX size={20} className="text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="flex-1 space-y-2">
                        <p>
                            <span className="font-semibold">No sound on this channel.</span>{' '}
                            Its audio is {describeAudioCodec(audioIssue)}, which this browser can&apos;t play.
                            VLC, Microsoft Edge on Windows or Safari can.
                        </p>
                        <ExternalPlayerButtons url={streamUrl} title={title} onBeforeOpen={stopForExternal} className="!items-start" />
                    </div>
                    <button
                        onClick={(e) => { e.stopPropagation(); setAudioIssue(null); }}
                        aria-label="Dismiss"
                        className="p-1 rounded text-white/70 hover:text-white hover:bg-white/10"
                    >
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Controls overlay (hidden in the mini player, which has its own) */}
            <div
                className={`absolute inset-0 pointer-events-none bg-gradient-to-t from-black/90 via-transparent to-black/70 transition-opacity duration-300 ${controlsVisible ? 'opacity-100' : 'opacity-0'} ${bare || mini ? 'hidden' : ''}`}
            >
                {/* Top bar: equal side columns keep the channel name truly centered (hidden when docked: the info is beside the video) */}
                {!docked && <div className={`absolute top-0 left-0 right-0 p-4 sm:p-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3 ${controlsVisible ? 'pointer-events-auto' : ''}`}>
                    <div className="flex justify-start items-center gap-1 min-w-0">
                        <button
                            onClick={(e) => { e.stopPropagation(); backToGuide(); }}
                            title={onShowGuide ? 'Back to guide, video keeps playing (Esc)' : 'Back to guide (Esc)'}
                            className="flex items-center gap-2 px-3 py-2 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition"
                        >
                            <ArrowLeft size={20} aria-hidden="true" />
                            <span className="font-medium hidden md:inline">Back to guide</span>
                        </button>
                    </div>
                    <div className="flex flex-col items-center min-w-0 max-w-[60vw] text-center">
                        <div className="flex items-center gap-3 min-w-0 max-w-full">
                            {logo && <img src={logo} alt="" className="w-9 h-9 object-contain rounded flex-shrink-0 hidden sm:block" />}
                            <h2 className="text-lg sm:text-2xl font-bold text-white truncate">{title}</h2>
                        </div>
                        <p className="text-xs sm:text-sm text-white/60 truncate max-w-full mt-0.5">
                                {isReplay ? (
                                    <span className="inline-flex items-center gap-1.5 text-white/90 font-semibold mr-2">
                                        <History size={14} aria-hidden="true" />REPLAY
                                    </span>
                                ) : (
                                    <span className="inline-flex items-center gap-1.5 text-red-400 font-semibold mr-2">
                                        <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />LIVE
                                    </span>
                                )}
                                {streams ? streams.title : isReplay && replay.title ? replay.title : group}
                                {isReplay && <span className="text-white/50"> · {formatReplayTime(replay.startMs)}</span>}
                                {dolbyStatus === 'active' && (
                                    <span
                                        className="ml-2 px-1.5 py-0.5 rounded border border-white/25 text-[0.625rem] font-semibold tracking-wide text-white/80 align-middle"
                                        title="Dolby audio is being decoded in the browser"
                                    >
                                        DOLBY AUDIO
                                    </span>
                                )}
                        </p>
                    </div>
                    <div className="flex justify-end">
                        <IconButton
                            label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                            onClick={() => toggleFavorite(title)}
                            className={isFavorite ? 'text-amber-400 hover:text-amber-300' : ''}
                        >
                            <Star size={22} fill={isFavorite ? 'currentColor' : 'none'} />
                        </IconButton>
                    </div>
                </div>}

                {/* Bottom: what's on, then the controls (above the captions, so their menus open over them) */}
                <div className={`absolute bottom-0 left-0 right-0 z-10 ${docked ? 'p-2' : 'p-4 sm:p-8 space-y-4 sm:space-y-5'} ${controlsVisible ? 'pointer-events-auto' : ''}`}>
                    {nowShowing && !docked && (
                        <div className="max-w-3xl text-white" aria-live="polite">
                            <p className="text-xs font-medium text-white/70">Now playing</p>
                            <h3 className="text-lg sm:text-2xl font-bold mt-0.5 line-clamp-1">{nowShowing.title || 'Untitled'}</h3>
                            <div className="flex items-center gap-3 mt-2 text-xs sm:text-sm text-white/70 tabular-nums">
                                <span>{formatProgramTime(nowShowing.startMs)}</span>
                                <div className="flex-1 max-w-sm h-1 rounded-full bg-white/20 overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Programme progress">
                                    <div className="h-full bg-white" style={{ width: `${progress}%` }} />
                                </div>
                                <span>{formatProgramTime(nowShowing.endMs)}</span>
                                <span className="text-white/50">· {minutesLeft} min left</span>
                            </div>
                            {nowShowing.description && (
                                <p className="mt-2 text-sm text-white/70 line-clamp-2 hidden sm:block">{nowShowing.description}</p>
                            )}
                            {upNext && (
                                <p className="mt-2 text-xs sm:text-sm text-white/60 truncate">
                                    <span className="font-semibold text-white/80">Next:</span> {upNext.title || 'Untitled'}
                                    <span className="text-white/50"> · {formatProgramTime(upNext.startMs)}</span>
                                </p>
                            )}
                        </div>
                    )}
                    {isReplay && (
                        <div className={`flex items-center gap-3 text-white/80 tabular-nums ${docked ? 'text-[0.6875rem] px-1' : 'text-xs sm:text-sm'}`}>
                            <span className={`${docked ? 'w-10' : 'w-14'} text-right`}>{formatClock(shownTime.current)}</span>
                            <div className="relative flex-1 h-5 flex items-center group/seek" onClick={(e) => e.stopPropagation()}>
                                <div className="absolute left-0 right-0 h-1 group-hover/seek:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all">
                                    <div className="absolute inset-y-0 left-0 bg-tv-accent-media" style={{ width: `${shownTime.duration ? (Math.min(shownTime.current, shownTime.duration) / shownTime.duration) * 100 : 0}%` }} />
                                </div>
                                <input
                                    type="range"
                                    min={0}
                                    max={shownTime.duration || 0}
                                    step={1}
                                    value={Math.min(shownTime.current, shownTime.duration || 0)}
                                    onChange={(e) => seekTo(parseFloat(e.target.value))}
                                    aria-label="Seek"
                                    aria-valuetext={`${formatClock(shownTime.current)} of ${formatClock(shownTime.duration)}`}
                                    className="absolute inset-0 w-full opacity-0 cursor-pointer"
                                />
                            </div>
                            <span className={docked ? 'w-10' : 'w-14'}>{formatClock(shownTime.duration)}</span>
                        </div>
                    )}
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
                    <div className={`flex items-center ${docked ? 'gap-1' : 'gap-3 sm:gap-6'}`}>
                        <button
                            onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                            aria-label={playingNow ? 'Pause' : 'Play'}
                            title={playingNow ? 'Pause (Space)' : 'Play (Space)'}
                            className={`${docked ? 'p-2' : 'p-3'} bg-white text-black rounded-full hover:scale-105 transition`}
                        >
                            {playingNow ? <Pause fill="currentColor" size={docked ? 16 : 22} /> : <Play fill="currentColor" size={docked ? 16 : 22} />}
                        </button>
                        {isReplay && !docked && (
                            <div className="flex items-center -mx-1 sm:-mx-3">
                                <IconButton label={`Back ${SKIP_SECS} seconds (←)`} onClick={() => seekBy(-SKIP_SECS)}><RotateCcw size={22} /></IconButton>
                                <IconButton label={`Forward ${SKIP_SECS} seconds (→)`} onClick={() => seekBy(SKIP_SECS)}><RotateCw size={22} /></IconButton>
                            </div>
                        )}

                        <div className="flex items-center gap-2">
                            <IconButton label={mutedNow ? 'Unmute (M)' : 'Mute (M)'} onClick={toggleMute}>
                                {mutedNow || volumeNow === 0 ? <VolumeX size={22} /> : <Volume2 size={22} />}
                            </IconButton>
                            <input
                                type="range"
                                min="0"
                                max="1"
                                step="0.05"
                                value={mutedNow ? 0 : volumeNow}
                                aria-label="Volume"
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setVolumeTo(parseFloat(e.target.value))}
                                className={`${docked ? 'w-16' : 'w-20 sm:w-28'} h-1 cursor-pointer accent-white`}
                            />
                        </div>
                    </div>

                    {docked ? <span /> : onShowGuide ? (
                        <button
                            onClick={(e) => { e.stopPropagation(); onShowGuide(); }}
                            title="TV guide (G)"
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium text-white/80 hover:text-white bg-white/10 hover:bg-white/20 backdrop-blur transition"
                        >
                            <span className="hidden sm:inline">TV guide</span>
                            <ChevronDown size={18} aria-hidden="true" className="sm:-mr-1" />
                            <span className="sr-only sm:hidden">TV guide</span>
                        </button>
                    ) : <span />}

                    <div className={`flex items-center justify-end ${docked ? 'gap-0' : 'gap-1 sm:gap-3'}`}>
                        {showStreams && (
                            <div className="relative">
                                <button
                                    onClick={(e) => { e.stopPropagation(); setStreamsMenuOpen((open) => !open); setInfoOpen(false); setAudioMenuOpen(false); setCcMenuOpen(false); }}
                                    aria-label={`Channels showing ${streams.title}`}
                                    aria-haspopup="menu"
                                    aria-expanded={streamsMenuOpen}
                                    title={`Channels showing ${streams.title} (N for the next one)`}
                                    className={`flex items-center gap-1.5 p-2 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition ${docked ? '' : 'sm:px-3'}`}
                                >
                                    <ListVideo size={22} aria-hidden="true" />
                                    <span className={`${docked ? 'sr-only' : 'hidden sm:inline'} text-sm font-medium tabular-nums`}>{streams.index + 1} of {streams.channels.length}</span>
                                </button>
                                {/* Docked at the top of the page: opens downwards, over the guide */}
                                {streamsMenuOpen && (
                                    <div
                                        onClick={(e) => e.stopPropagation()}
                                        className={`absolute right-0 ${docked ? 'top-full mt-2' : 'bottom-full mb-2'} w-[min(20rem,85vw)] py-1.5 rounded-xl bg-black/90 border border-white/15 text-white text-sm shadow-xl backdrop-blur`}
                                    >
                                        <p className="px-3 pt-1 pb-1.5 text-xs text-white/60 truncate">Channels showing {streams.title}</p>
                                        <ul role="menu" aria-label={`Channels showing ${streams.title}`} className="max-h-[min(50vh,20rem)] overflow-y-auto thin-scrollbar">
                                            {streams.channels.map((c, i) => (
                                                <li key={c.replay?.of || c.url || c.name} role="none">
                                                    <button
                                                        role="menuitemradio"
                                                        aria-checked={i === streams.index}
                                                        onClick={() => playStream(i === streams.index ? null : c)}
                                                        className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-white/10"
                                                    >
                                                        <Check size={16} className={`flex-shrink-0 ${i === streams.index ? 'opacity-100' : 'opacity-0'}`} aria-hidden="true" />
                                                        <span className="w-6 h-6 rounded bg-white/10 flex items-center justify-center flex-shrink-0 overflow-hidden">
                                                            {c.logo ? <img src={c.logo} alt="" className="w-5 h-5 object-contain" /> : <Tv size={12} className="text-white/50" aria-hidden="true" />}
                                                        </span>
                                                        <span className="flex-1 truncate">{c.name}</span>
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                        <div className="relative">
                            <IconButton label="Stream info" onClick={() => { setInfoOpen((open) => !open); setAudioMenuOpen(false); setStreamsMenuOpen(false); setCcMenuOpen(false); }}>
                                <Info size={22} />
                            </IconButton>
                            {infoOpen && (
                                <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="absolute bottom-full right-0 mb-2 w-[min(20rem,85vw)] p-4 rounded-xl bg-black/90 border border-white/15 text-white text-sm shadow-xl backdrop-blur space-y-2.5"
                                >
                                    <h3 className="font-semibold">Stream info</h3>
                                    <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1.5 text-[0.8125rem]">
                                        <dt className="text-white/60">Video</dt>
                                        <dd>{videoRef.current?.videoWidth ? `${videoRef.current.videoWidth}×${videoRef.current.videoHeight}` : '—'}</dd>
                                        <dt className="text-white/60">Format</dt>
                                        <dd>{streamInfo.format || '—'}</dd>
                                        <dt className="text-white/60">Audio</dt>
                                        <dd>
                                            {streamInfo.audio.length === 0 ? '—' : streamInfo.audio.map((a, i) => (
                                                <span key={i} className="block">
                                                    {a.label}{' '}
                                                    <span className={a.playable ? 'text-emerald-400' : 'text-amber-400'}>
                                                        {a.playable ? '(plays natively)' : '(needs converting)'}
                                                    </span>
                                                </span>
                                            ))}
                                        </dd>
                                        <dt className="text-white/60">Converter</dt>
                                        <dd>
                                            {streamInfo.error
                                                ? <span className="text-red-400">Failed</span>
                                                : streamInfo.convertMs != null
                                                    ? `Converting to AAC (${streamInfo.convertMs} ms per segment)`
                                                    : dolbyStatus === 'loading' ? 'Loading…' : 'Not needed'}
                                        </dd>
                                    </dl>
                                    {streamInfo.error && (
                                        <p className="text-xs text-red-300 break-words bg-red-500/10 rounded-md p-2 select-text">{streamInfo.error}</p>
                                    )}
                                    <div className="pt-2 border-t border-white/10">
                                        <p className="text-xs text-white/60 mb-2">Playing badly here? Watch it in VLC instead.</p>
                                        <ExternalPlayerButtons url={streamUrl} title={title} onBeforeOpen={stopForExternal} className="!items-start" />
                                    </div>
                                </div>
                            )}
                        </div>
                        {!casting && (
                            <div className="relative">
                                <IconButton
                                    label={captions.on ? 'Closed captions: on (C)' : 'Closed captions (C)'}
                                    onClick={() => { setCcMenuOpen((open) => !open); setInfoOpen(false); setAudioMenuOpen(false); setStreamsMenuOpen(false); }}
                                    className={captions.on ? 'text-white bg-white/15' : ''}
                                >
                                    <Subtitles size={22} />
                                </IconButton>
                                {ccMenuOpen && (
                                    <div
                                        onClick={(e) => e.stopPropagation()}
                                        className={`absolute right-0 ${docked ? 'top-full mt-2' : 'bottom-full mb-2'} w-[min(18rem,85vw)] py-1.5 rounded-xl bg-black/90 border border-white/15 text-white text-sm shadow-xl backdrop-blur`}
                                    >
                                        <p className="px-3 pt-1 pb-1.5 text-xs text-white/60">Closed captions</p>
                                        <ul role="menu" aria-label="Closed captions" className="max-h-[min(40vh,16rem)] overflow-y-auto thin-scrollbar">
                                            {[{ id: null, label: 'Off' }, ...captions.tracks].map((t) => {
                                                const checked = t.id === null ? !captions.on : captions.selected === t.id;
                                                return (
                                                    <li key={t.id ?? 'off'} role="none">
                                                        <button
                                                            role="menuitemradio"
                                                            aria-checked={checked}
                                                            onClick={() => { captions.choose(t.id); setCcMenuOpen(false); }}
                                                            className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/10"
                                                        >
                                                            <Check size={16} className={checked ? 'opacity-100' : 'opacity-0'} aria-hidden="true" />
                                                            <span className="flex-1 truncate">{t.label}</span>
                                                        </button>
                                                    </li>
                                                );
                                            })}
                                            {/* Captions only show up once they arrive: "On" waits for them */}
                                            {!captions.tracks.length && (
                                                <li role="none">
                                                    <button
                                                        role="menuitemradio"
                                                        aria-checked={captions.on}
                                                        onClick={() => { captions.turnOn(); setCcMenuOpen(false); }}
                                                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/10"
                                                    >
                                                        <Check size={16} className={captions.on ? 'opacity-100' : 'opacity-0'} aria-hidden="true" />
                                                        <span className="flex-1 truncate">On</span>
                                                    </button>
                                                </li>
                                            )}
                                        </ul>
                                        {!captions.tracks.length && (
                                            <p className="px-3 py-1.5 text-xs text-white/60">
                                                {captions.on ? 'Waiting for captions. ' : ''}None found on this channel yet. They come with the channel&apos;s stream, and some providers leave them out.
                                            </p>
                                        )}
                                        <div className="mx-3 mt-1.5 pt-2.5 pb-1 border-t border-white/10 flex items-center gap-2">
                                            <span className="text-xs text-white/60 flex-1">Text size</span>
                                            <div role="radiogroup" aria-label="Caption text size" className="flex rounded-lg bg-white/10 p-0.5">
                                                {CAPTION_SIZES.map((s) => (
                                                    <button
                                                        key={s.id}
                                                        role="radio"
                                                        aria-checked={captions.size === s.id}
                                                        aria-label={s.label}
                                                        title={s.label}
                                                        onClick={() => captions.setSize(s.id)}
                                                        className={`w-8 h-7 rounded-md font-semibold ${captions.size === s.id ? 'bg-white text-black' : 'text-white/80 hover:text-white'}`}
                                                        style={{ fontSize: `${0.6 + s.scale * 0.25}rem` }}
                                                    >
                                                        A
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                        {audioTracks.length > 1 && (
                            <div className="relative">
                                <IconButton label="Audio track" onClick={() => { setAudioMenuOpen((open) => !open); setInfoOpen(false); setStreamsMenuOpen(false); setCcMenuOpen(false); }}>
                                    <Languages size={22} />
                                </IconButton>
                                {audioMenuOpen && (
                                    <ul
                                        role="menu"
                                        aria-label="Audio track"
                                        onClick={(e) => e.stopPropagation()}
                                        className="absolute bottom-full right-0 mb-2 min-w-[17rem] max-w-[80vw] py-1.5 rounded-xl bg-black/90 border border-white/15 text-white text-sm shadow-xl backdrop-blur"
                                    >
                                        {audioTracks.map((t) => (
                                            <li key={t.id} role="none">
                                                <button
                                                    role="menuitemradio"
                                                    aria-checked={t.id === currentAudioTrack}
                                                    disabled={!t.playable}
                                                    onClick={() => selectAudioTrack(t.id)}
                                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed"
                                                >
                                                    <Check size={16} className={t.id === currentAudioTrack ? 'opacity-100' : 'opacity-0'} aria-hidden="true" />
                                                    <span className="flex-1 truncate">{t.name}</span>
                                                    {!t.playable && <span className="text-xs text-white/60">Not supported</span>}
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        )}
                        <CastButton cast={cast} />
                        {pipSupported && !casting && (
                            <IconButton label="Picture in picture" onClick={togglePip}>
                                <PictureInPicture size={22} />
                            </IconButton>
                        )}
                        {docked && onExpand && (
                            <IconButton label="Full video (G)" onClick={onExpand}>
                                <Maximize2 size={22} />
                            </IconButton>
                        )}
                        <IconButton label={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'} onClick={toggleFullscreen}>
                            {isFullscreen ? <Minimize size={22} /> : <Maximize size={22} />}
                        </IconButton>
                    </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Player;
