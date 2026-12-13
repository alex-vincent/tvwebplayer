import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { isElectron } from './urlPolicy';

/**
 * Chromecast, through Google's Cast SDK: the TV is handed the stream's URL and plays it itself
 * (Google's Default Media Receiver), while the player here stays paused and becomes its remote.
 *
 * Works in Chrome on a computer or Android phone. Not in the desktop app, Safari, Firefox or on
 * an iPhone, where the cast button never shows.
 */

const SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

export const castPossible = typeof window !== 'undefined' && !isElectron && !!window.chrome
    && !/iPhone|iPad|iPod/i.test(navigator.userAgent);

const idleRemote = { paused: true, current: 0, duration: 0, volume: 1, muted: false, loading: false };

/**
 * available: a Chromecast was found on the network
 * device: its name while connected
 * key: what this app sent to it (null when nothing is cast); error: it couldn't play that
 * remote: what the TV is doing
 */
export const useCast = create(() => ({
    available: false,
    device: null,
    key: null,
    error: null,
    remote: idleRemote,
}));

let sdk = null;
let player = null;
let controller = null;
let loadingMedia = false; // a title is being sent: the TV briefly has nothing loaded

const setup = () => {
    const { cast, chrome } = window;
    const ctx = cast.framework.CastContext.getInstance();
    ctx.setOptions({
        receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
        autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });
    const onState = () => {
        const state = ctx.getCastState();
        const connected = state === cast.framework.CastState.CONNECTED;
        useCast.setState({
            available: state !== cast.framework.CastState.NO_DEVICES_AVAILABLE,
            device: connected ? ctx.getCurrentSession()?.getCastDevice()?.friendlyName || 'TV' : null,
            ...(connected ? {} : { key: null, error: null, remote: idleRemote }),
        });
    };
    ctx.addEventListener(cast.framework.CastContextEventType.CAST_STATE_CHANGED, onState);
    onState();

    player = new cast.framework.RemotePlayer();
    controller = new cast.framework.RemotePlayerController(player);
    let hadMedia = false;
    controller.addEventListener(cast.framework.RemotePlayerEventType.ANY_CHANGE, () => {
        if (player.isMediaLoaded) {
            hadMedia = true;
            useCast.setState({
                remote: {
                    paused: player.isPaused,
                    current: player.currentTime || 0,
                    duration: player.duration || 0,
                    volume: player.volumeLevel ?? 1,
                    muted: !!player.isMuted,
                    loading: player.playerState === 'BUFFERING',
                },
            });
        } else if (hadMedia && !loadingMedia) {
            // Finished, or stopped from the TV or a phone: carry on here
            hadMedia = false;
            useCast.setState({ key: null, error: null });
        }
    });
    return true;
};

/** Loads the SDK once. Resolves true when casting can be used. */
export const loadCast = () => {
    if (!castPossible) return Promise.resolve(false);
    if (!sdk) {
        sdk = new Promise((resolve) => {
            window.__onGCastApiAvailable = (ok) => {
                try { resolve(ok && setup()); } catch (err) { console.warn('Cast setup failed:', err); resolve(false); }
            };
            const script = document.createElement('script');
            script.src = SDK_URL;
            script.async = true;
            script.onerror = () => resolve(false);
            document.head.appendChild(script);
        });
    }
    return sdk;
};

const context = () => window.cast.framework.CastContext.getInstance();

const mimeFor = (url, ext) => {
    const kind = String(ext || (url.split('?')[0].match(/\.(\w+)$/) || [])[1] || '').toLowerCase();
    return {
        m3u8: 'application/x-mpegurl', ts: 'video/mp2t', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4',
        mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo',
    }[kind] || 'video/mp4';
};

/**
 * Sends a stream to the TV, asking which one first if none is connected.
 * media: { key, url, ext?, hls?, live?, title, subtitle?, image?, startAt? }
 * Resolves false if no TV was picked.
 */
export const castMedia = async (media) => {
    if (!(await loadCast())) return false;
    const { chrome } = window;
    const ctx = context();
    if (!ctx.getCurrentSession()) {
        try { await ctx.requestSession(); } catch { return false; } // closed the list of TVs
    }
    const session = ctx.getCurrentSession();
    if (!session) return false;

    const info = new chrome.cast.media.MediaInfo(media.url, media.hls ? 'application/x-mpegurl' : mimeFor(media.url, media.ext));
    info.streamType = media.live ? chrome.cast.media.StreamType.LIVE : chrome.cast.media.StreamType.BUFFERED;
    const meta = new chrome.cast.media.GenericMediaMetadata();
    meta.title = media.title;
    if (media.subtitle) meta.subtitle = media.subtitle;
    if (media.image) meta.images = [new chrome.cast.Image(media.image)];
    info.metadata = meta;
    const request = new chrome.cast.media.LoadRequest(info);
    request.autoplay = true;
    if (media.startAt > 0) request.currentTime = media.startAt;

    useCast.setState({ key: media.key, error: null });
    loadingMedia = true;
    try {
        const failed = await session.loadMedia(request).then((code) => code, (code) => code || 'failed');
        if (failed && useCast.getState().key === media.key) useCast.setState({ error: String(failed) });
    } finally {
        loadingMedia = false;
    }
    return true;
};

/** Stops playing on the TV and disconnects from it. */
export const stopCasting = () => {
    if (!sdk || !window.cast?.framework) return;
    try { context().endCurrentSession(true); } catch { /* already gone */ }
    useCast.setState({ key: null, error: null });
};

/** Opens Chrome's list of TVs (which can also stop casting). */
export const openCastDialog = () => {
    loadCast().then((ok) => ok && context().requestSession().catch(() => {}));
};

/** The player's controls, working on the TV instead. */
export const castControls = {
    togglePlay: () => controller?.playOrPause(),
    toggleMute: () => controller?.muteOrUnmute(),
    setVolume: (v) => {
        if (!controller) return;
        player.volumeLevel = Math.min(1, Math.max(0, v));
        controller.setVolumeLevel();
        if (player.isMuted && v > 0) controller.muteOrUnmute();
    },
    seekTo: (secs) => {
        if (!controller || !Number.isFinite(secs)) return;
        player.currentTime = Math.max(0, secs);
        controller.seek();
        useCast.setState((s) => ({ remote: { ...s.remote, current: player.currentTime } }));
    },
    seekBy: (secs) => {
        const { current, duration } = useCast.getState().remote;
        castControls.seekTo(Math.min(Math.max(0, (duration || Infinity) - 1), current + secs));
    },
};

let playersMounted = 0;

/**
 * For a video player. media: what castMedia takes, or null while it isn't known yet.
 * While the TV plays it, the video here is held paused; onStart lets the player stop
 * downloading too, and onEnd(position) carries on here when casting stops.
 * Switching to another channel or title while casting sends that one to the TV instead.
 * Closing the player stops the TV.
 */
export const useCasting = (media, videoRef, { onStart, onEnd } = {}) => {
    const available = useCast((s) => s.available);
    const key = useCast((s) => s.key);
    const device = useCast((s) => s.device);
    const error = useCast((s) => s.error);
    const remote = useCast((s) => s.remote);
    // Only one player is open at a time, so whatever the app is casting belongs to it
    const casting = !!key && !!device;

    const latest = useRef({ media, onStart, onEnd });
    latest.current = { media, onStart, onEnd };
    const castingRef = useRef(casting);
    castingRef.current = casting;
    const lastPosition = useRef(0);
    if (casting && remote.current > 0) lastPosition.current = remote.current;

    useEffect(() => {
        loadCast();
        playersMounted++;
        return () => {
            playersMounted--;
            // Let the next player (another channel or title) take over before deciding
            setTimeout(() => { if (playersMounted === 0 && useCast.getState().key) stopCasting(); }, 0);
        };
    }, []);

    // Hold the picture here while it's on the TV
    useEffect(() => {
        const video = videoRef.current;
        if (!casting || !video) return undefined;
        const hold = () => video.pause();
        hold();
        video.addEventListener('play', hold);
        latest.current.onStart?.();
        return () => {
            video.removeEventListener('play', hold);
            if (!useCast.getState().key) latest.current.onEnd?.(lastPosition.current);
        };
    }, [casting, videoRef]);

    // Another channel or title while casting: that one goes to the TV
    const mediaKey = media?.key;
    useEffect(() => {
        if (casting && mediaKey && key !== mediaKey) castMedia(latest.current.media);
    }, [casting, mediaKey, key]);

    const start = () => {
        if (casting) openCastDialog();
        else if (latest.current.media) castMedia(latest.current.media);
    };

    return { available: available && !!media, casting, castingRef, device, error, remote, start };
};
