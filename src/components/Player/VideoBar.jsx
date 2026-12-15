import React, { useEffect, useRef, useState } from 'react';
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
import { useCast } from '../../utils/cast';
import { SEEK_GRAB_PX, SEEK_MOVE_PX } from '../../utils/useSeekDrag';
import { Play, Pause, X, Volume2, VolumeX, AlertCircle, PictureInPicture, Maximize2, RotateCcw, SkipForward, History, Cast } from 'lucide-react';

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

const SEEK_STEP_SECS = 10;

/**
 * The line along the top of the bar: how far through the movie or episode, and a seek bar.
 * Click anywhere on it to jump there, or drag (the time shows while you do); arrow keys skip 10s.
 * Seeks once, when you let go, so a network stream isn't asked for every spot you drag past.
 * A press on or near the handle picks it up instead (as in the full player, see useSeekDrag):
 * letting go without moving leaves playback alone, and a drag moves it by how far you move.
 */
const SeekBar = ({ current, duration, onSeek }) => {
    const trackRef = useRef(null);
    const grab = useRef(null); // { offset, startX, moved } while the pointer is down
    const [drag, setDrag] = useState(null); // seconds the handle is at while dragging
    const [hover, setHover] = useState(null); // { secs, x } under the mouse

    const secsAt = (clientX) => {
        const rect = trackRef.current.getBoundingClientRect();
        const frac = Math.min(1, Math.max(0, (clientX - rect.left) / (rect.width || 1)));
        return { secs: frac * duration, x: frac * rect.width };
    };

    const onPointerDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const rect = trackRef.current.getBoundingClientRect();
        const headX = rect.left + (Math.min(current, duration) / duration) * rect.width;
        const onHead = Math.abs(e.clientX - headX) <= SEEK_GRAB_PX;
        grab.current = { offset: onHead ? e.clientX - headX : 0, startX: e.clientX, moved: !onHead };
        setDrag(onHead ? Math.min(current, duration) : secsAt(e.clientX).secs);
    };
    const onPointerMove = (e) => {
        if (e.pointerType === 'mouse') setHover(secsAt(e.clientX));
        const g = grab.current;
        if (!g) return;
        if (!g.moved) {
            if (Math.abs(e.clientX - g.startX) < SEEK_MOVE_PX) return;
            g.moved = true;
        }
        setDrag(secsAt(e.clientX - g.offset).secs);
    };
    const finish = (e, commit) => {
        const g = grab.current;
        if (!g) return;
        if (commit && g.moved) onSeek(secsAt(e.clientX - g.offset).secs);
        grab.current = null;
        setDrag(null);
    };
    const onKeyDown = (e) => {
        const to = {
            ArrowLeft: current - SEEK_STEP_SECS, ArrowDown: current - SEEK_STEP_SECS,
            ArrowRight: current + SEEK_STEP_SECS, ArrowUp: current + SEEK_STEP_SECS,
            Home: 0, End: duration - 1,
        }[e.key];
        if (to == null) return;
        e.preventDefault();
        onSeek(Math.min(Math.max(0, duration - 1), Math.max(0, to)));
    };

    const shown = drag ?? current;
    const pct = Math.min(100, (shown / duration) * 100);
    const active = drag != null;
    const label = active ? { secs: drag, x: `${pct}%` } : hover && { secs: hover.secs, x: `${hover.x}px` };

    return (
        <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(shown)}
            aria-valuetext={`${formatClock(shown)} of ${formatClock(duration)}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => finish(e, true)}
            onPointerCancel={(e) => finish(e, false)}
            onPointerLeave={() => setHover(null)}
            onKeyDown={onKeyDown}
            className="group absolute inset-x-0 -top-2 h-4 z-20 cursor-pointer touch-none outline-none"
        >
            {/* The visible line sits on the bar's top edge; it thickens on hover, drag or focus */}
            <div className={`absolute inset-x-0 top-1/2 -translate-y-1/2 bg-tv-border transition-[height] ${active ? 'h-1.5' : 'h-0.5 group-hover:h-1.5 group-focus-visible:h-1.5'}`}>
                <div className="h-full bg-tv-accent" style={{ width: `${pct}%` }} />
            </div>
            <div
                className={`absolute top-1/2 w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-tv-accent shadow transition-opacity ${active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`}
                style={{ left: `${pct}%` }}
                aria-hidden="true"
            />
            {label && (
                <div
                    className="absolute bottom-full mb-1 -translate-x-1/2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-medium tabular-nums pointer-events-none whitespace-nowrap"
                    style={{ left: `clamp(1.75rem, ${label.x}, calc(100% - 1.75rem))` }}
                    aria-hidden="true"
                >
                    {formatClock(label.secs)}
                </div>
            )}
        </div>
    );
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
    const castDevice = useCast((s) => (s.key ? s.device : null)); // playing on a TV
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
        if (kind === 'live') {
            // Open the guide on the channel's own category (e.g. a game picked in Sports lands
            // in "US | Sports", not All), unless the category being browsed already lists it.
            const s = useStore.getState();
            const group = channel?.group;
            const listed = s.currentGroup === group || (s.currentGroup === 'Favorites' && s.favorites.includes(channel.name));
            if (group && !listed && s.groups.includes(group) && !(s.hiddenGroups || []).includes(group)) {
                s.setCurrentGroup(group);
            }
            useVodStore.getState().setSection('live');
        } else useVodStore.getState().expandVod();
    };
    const close = () => {
        if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
        if (kind === 'live') useStore.getState().setSelectedChannel(null);
        else useVodStore.getState().stopVod();
    };

    const playing = !!status?.playing;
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
            // Wide screens: above the sidebar (z-50), so the seek bar's handle and time, which rise
            // above the bar's top edge, aren't covered by it. Phones keep it under the sliding sidebar.
            className="relative flex-shrink-0 border-t border-tv-border bg-tv-surface sm:pb-[env(safe-area-inset-bottom)] z-30 lg:z-[51]"
        >
            {/* How far through the movie or episode: click or drag it to jump */}
            {(kind === 'vod' || replay) && duration > 0 && (
                <SeekBar current={current} duration={duration} onSeek={(secs) => controls?.seekTo(secs)} />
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
                            ) : (
                                <>
                                    {castDevice && (
                                        <span className="inline-flex items-center gap-1 text-tv-muted font-semibold flex-shrink-0 max-w-[50%]">
                                            <Cast size={12} aria-hidden="true" className="flex-shrink-0" /><span className="truncate">{castDevice}</span>
                                        </span>
                                    )}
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
