import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../store/useStore';
import { useVodStore } from '../../store/useVodStore';
import { usePlayback } from '../../store/usePlaybackStore';
import { useGameStreams } from '../../store/useSportsStore';
import { findProgrammes, getCurrentAndNextProgram } from '../../utils/xmltvParser';
import { formatClock } from '../../utils/xtreamVod';
import Player from './Player';
import VodPlayer from '../Vod/VodPlayer';
import { videoHost, VideoSlot } from './videoHost';
import { useWheelVolume } from '../Shared/useWheelVolume';
import { Play, Pause, X, Volume2, VolumeX, Loader2, AlertCircle, PictureInPicture, Maximize2, RotateCcw, SkipForward, History } from 'lucide-react';

/**
 * Renders the playing video (Live TV channel, or movie/episode) once, for the whole app, into
 * the element that moves between the full player and the bar (see videoHost). So switching tabs
 * never restarts it. mini: it's in the bar.
 */
export const PlaybackHost = ({ mini }) => {
    const channel = useStore((s) => s.selectedChannel);
    const vodItem = useVodStore((s) => s.playing);
    const liveSlot = usePlayback((s) => s.liveSlot);

    // Only one video at a time: a channel stops the movie, and a movie stops the channel
    useEffect(() => {
        const unsubTv = useStore.subscribe((s, prev) => {
            if (s.selectedChannel && s.selectedChannel !== prev.selectedChannel && useVodStore.getState().playing) useVodStore.getState().stopVod();
        });
        const unsubVod = useVodStore.subscribe((s, prev) => {
            if (s.playing && s.playing !== prev.playing && useStore.getState().selectedChannel) useStore.getState().setSelectedChannel(null);
        });
        return () => { unsubTv(); unsubVod(); };
    }, []);

    let content = null;
    if (vodItem) {
        content = <VodPlayer key={vodItem.key} item={vodItem} mini={mini} />;
    } else if (channel) {
        content = <Player channel={channel} {...(!mini && liveSlot ? liveSlot : { docked: true, mini: true })} />;
    }
    return content ? createPortal(content, videoHost()) : null;
};

const iconBtn = 'w-9 h-9 flex items-center justify-center rounded-full text-tv-muted hover:text-tv-text hover:bg-tv-hover transition flex-shrink-0';

/** What the bar says about a Live TV channel: what's on, and the channel. */
const useLiveText = (channel) => {
    const xmltvData = useStore((s) => s.xmltvData);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(timer);
    }, []);
    if (!channel) return null;
    // A replay from catch-up: what it is, not what's on the channel now
    if (channel.replay) return { title: channel.name, subtitle: channel.replay.title || channel.group, logo: channel.logo };
    const { current } = getCurrentAndNextProgram(findProgrammes(xmltvData, channel), now);
    return { title: current?.title || channel.name, subtitle: current?.title ? channel.name : channel.group, logo: channel.logo };
};

/**
 * The video keeps playing in this bar while you browse the other tabs, like the radio does.
 * kind: 'live' | 'vod'. Click the picture (or Expand) to go back to the full player.
 */
const VideoBar = ({ kind }) => {
    const channel = useStore((s) => s.selectedChannel);
    const vodItem = useVodStore((s) => s.playing);
    const status = usePlayback((s) => s.status);
    const controls = usePlayback((s) => s.controls);
    const live = useLiveText(kind === 'live' ? channel : null);
    // Played from Sports: the game, and the other channels showing it
    const streams = useGameStreams(kind === 'live' ? channel : null);
    const shown = kind === 'live' ? !!channel : !!vodItem;
    // A Live TV channel played back from its catch-up: it has a length, like a movie
    const replay = kind === 'live' && !!channel?.replay;

    // Scroll over the volume control to turn it up or down, in ten steps, like the radio bar
    const volumeRef = useWheelVolume(
        () => (status?.muted ? 0 : status?.volume ?? 1),
        (v) => controls?.setVolume(v),
        shown,
    );

    if (!shown) return null;

    const text = kind === 'live' ? (streams ? {
        title: channel.name,
        subtitle: streams.channels.length > 1 ? `${streams.title} · ${streams.index + 1} of ${streams.channels.length}` : streams.title,
    } : live) : {
        title: vodItem.series ? vodItem.series.name : vodItem.title,
        subtitle: vodItem.series ? `${vodItem.subtitle} · ${vodItem.title}` : vodItem.subtitle,
    };
    const expand = () => {
        if (kind === 'live') useVodStore.getState().setSection('live');
        else useVodStore.getState().expandVod();
    };
    const close = () => {
        if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
        if (kind === 'live') useStore.getState().setSelectedChannel(null);
        else useVodStore.getState().stopVod();
    };

    const playing = !!status?.playing;
    const buffering = !!status?.buffering;
    const error = status?.error;
    const muted = !!status?.muted;
    const volume = status?.volume ?? 1;
    const duration = status?.duration || 0;
    const current = status?.current || 0;
    const pipSupported = typeof document !== 'undefined' && document.pictureInPictureEnabled;
    const label = kind === 'live' ? 'Live TV' : vodItem.type === 'movie' ? 'Movies' : 'Series';
    const nextStream = () => useStore.getState().setSelectedChannel(streams.next);

    return (
        <div
            role="region"
            aria-label="Video player"
            className="relative flex-shrink-0 border-t border-tv-border bg-tv-surface pb-[env(safe-area-inset-bottom)] z-30"
        >
            {/* How far through the movie or episode */}
            {(kind === 'vod' || replay) && duration > 0 && (
                <div className="absolute -top-px inset-x-0 h-0.5 bg-tv-border" aria-hidden="true">
                    <div className="h-full bg-tv-accent" style={{ width: `${Math.min(100, (current / duration) * 100)}%` }} />
                </div>
            )}
            {/* Three columns like the radio bar, so the play button stays in the middle */}
            <div className="max-w-[1600px] mx-auto h-[4.5rem] sm:h-20 px-2 sm:px-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-3">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    {/* The picture itself: click it to go back to the full player */}
                    <div className="relative h-14 sm:h-16 aspect-video flex-shrink-0 rounded-md overflow-hidden bg-black ring-1 ring-tv-border">
                        <VideoSlot />
                        <button
                            onClick={expand}
                            aria-label={`Back to ${label}`}
                            title={`Back to ${label}`}
                            className="group absolute inset-0 z-10 flex items-center justify-center hover:bg-black/40 transition"
                        >
                            <Maximize2 size={18} className="text-white opacity-0 group-hover:opacity-100 transition" aria-hidden="true" />
                        </button>
                    </div>
                    <button onClick={expand} title={`Back to ${label}`} className="mr-auto min-w-0 text-left -my-1 py-1 px-1 -ml-1 rounded-lg hover:bg-tv-hover/60 transition">
                        <span className="block text-sm font-semibold text-tv-text truncate">{text.title}</span>
                        <span className="flex items-center gap-1.5 text-xs text-tv-subtle min-w-0">
                            {error ? (
                                <><AlertCircle size={12} className="text-red-500 flex-shrink-0" aria-hidden="true" /><span className="truncate">Couldn&apos;t play this {kind === 'live' ? 'channel' : 'title'}.</span></>
                            ) : buffering ? (
                                <><Loader2 size={12} className="animate-spin flex-shrink-0" aria-hidden="true" /><span className="truncate">Loading…</span></>
                            ) : (
                                <>
                                    {replay ? (
                                        <span className="inline-flex items-center gap-1 text-tv-muted font-semibold flex-shrink-0">
                                            <History size={12} aria-hidden="true" />REPLAY
                                        </span>
                                    ) : kind === 'live' && (
                                        <span className="inline-flex items-center gap-1 text-red-500 font-semibold flex-shrink-0">
                                            <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />LIVE
                                        </span>
                                    )}
                                    <span className="truncate">
                                        {(kind === 'vod' || replay) && duration > 0
                                            ? [text.subtitle, `${formatClock(current)} / ${formatClock(duration)}`].filter(Boolean).join(' · ')
                                            : text.subtitle}
                                    </span>
                                </>
                            )}
                        </span>
                    </button>
                </div>

                {error ? (
                    <button
                        onClick={() => controls?.retry()}
                        aria-label="Try again"
                        title="Try again"
                        className="w-10 h-10 flex items-center justify-center rounded-full bg-tv-text text-tv-bg hover:opacity-90 transition flex-shrink-0"
                    >
                        <RotateCcw size={18} />
                    </button>
                ) : (
                    <button
                        onClick={() => controls?.togglePlay()}
                        aria-label={playing ? 'Pause' : 'Play'}
                        title={playing ? 'Pause' : 'Play'}
                        className="w-10 h-10 flex items-center justify-center rounded-full bg-tv-text text-tv-bg hover:opacity-90 transition flex-shrink-0"
                    >
                        {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="translate-x-px" />}
                    </button>
                )}

                <div className="flex items-center justify-end gap-1 min-w-0">
                    {streams?.next && (
                        <button
                            onClick={nextStream}
                            aria-label={`Next stream: ${streams.next.name}`}
                            title={`Next stream: ${streams.next.name}`}
                            className={iconBtn}
                        >
                            <SkipForward size={17} />
                        </button>
                    )}
                    {pipSupported && (
                        <button onClick={() => controls?.togglePip()} aria-label="Picture in picture" title="Picture in picture" className={`${iconBtn} hidden sm:flex`}>
                            <PictureInPicture size={17} />
                        </button>
                    )}
                    <button onClick={expand} aria-label={`Back to ${label}`} title={`Back to ${label}`} className={`${iconBtn} hidden sm:flex`}>
                        <Maximize2 size={17} />
                    </button>
                    <div ref={volumeRef} title="Scroll to change volume" className="hidden md:flex items-center gap-1 w-36 flex-shrink-0">
                        <button onClick={() => controls?.toggleMute()} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} className={iconBtn}>
                            {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
                        </button>
                        <input
                            type="range" min="0" max="1" step="0.02"
                            value={muted ? 0 : volume}
                            onChange={(e) => controls?.setVolume(Number(e.target.value))}
                            aria-label="Volume"
                            className="flex-1 min-w-0 accent-[rgb(var(--c-accent))] cursor-pointer"
                        />
                    </div>
                    <button onClick={close} aria-label="Stop video" title="Stop video" className={iconBtn}>
                        <X size={18} />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default VideoBar;
