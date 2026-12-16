import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VideoSlot } from '../Player/videoHost';
import { usePlayback } from '../../store/usePlaybackStore';
import EPGGrid from '../Dashboard/EPGGrid';
import ChannelInfo from './ChannelInfo';
import { useSwipeScroll } from '../Shared/useSwipeScroll';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../store/useStore';
import { Tv, X as XIcon } from 'lucide-react';

const DOCK_KEY = 'iptv-dock-height'; // the user's docked video height, as a share of the page height
const MIN_DOCK_H = 120;
const DOCK_RADIUS = 12; // px: the docked video's rounded corners (square at full size, where it meets the edges)

/**
 * Largest docked height: up to the full width (the channel info steps aside when there's no
 * room for it), leaving 15% of the page for the guide.
 */
const maxDockHeight = (width, height) => Math.max(MIN_DOCK_H, Math.min(height * 0.85, (width * 9) / 16));

/** Docked video size (16:9). `share` is the user's chosen height as a share of the page; null = default. */
const dockedVideoSize = (width, height, share) => {
    const preferred = share != null ? share * height : Math.min(Math.max(height * 0.42, 180), 440);
    const h = Math.round(Math.min(Math.max(preferred, MIN_DOCK_H), maxDockHeight(width, height)));
    return { w: Math.min(Math.round((h * 16) / 9), width || Infinity), h };
};

/** --top-h where `el` is, in px (it's written in rem, and is 0 on phones and in fullscreen). */
const topRoom = (el) => {
    const value = getComputedStyle(el).getPropertyValue('--top-h').trim();
    const n = parseFloat(value) || 0;
    return Math.round(value.endsWith('rem') ? n * parseFloat(getComputedStyle(document.documentElement).fontSize) : n);
};

const readDockShare = () => {
    const v = parseFloat(localStorage.getItem(DOCK_KEY));
    return Number.isFinite(v) && v > 0 && v < 1 ? v : null;
};

/**
 * YouTube-style watch page. The video fills the screen; scrolling down (or pressing G)
 * shrinks it into a panel at the top left, with channel info beside it and the TV guide below.
 * The video element is never remounted, so playback carries on while it moves. The player itself
 * is rendered once for the whole app (PlaybackHost) and shown here in a VideoSlot, so it also
 * carries on, in the bar at the bottom, while you browse other tabs.
 * Fullscreen applies to this whole page, so the guide stays reachable in fullscreen too.
 * With no channel picked yet, the dock shows an empty video panel above the guide, with the
 * guide's first channel (and what's on it now) beside it; the first channel picked plays there,
 * still docked.
 */
const WatchPage = ({ channel }) => {
    const pageRef = useRef(null);
    const dockRef = useRef(null);
    const videoBoxRef = useRef(null);
    const infoRef = useRef(null);
    const frame = useRef(0);
    const [size, setSize] = useState({ width: 0, height: 0, top: 0 }); // top: how far down the top bar reaches over it
    const [docked, setDocked] = useState(false);
    const [dockShare, setDockShare] = useState(readDockShare);
    const [resizing, setResizing] = useState(false);
    const dragFrame = useRef(0);
    const setSelectedChannel = useStore((s) => s.setSelectedChannel);
    const currentGroup = useStore((s) => s.currentGroup);
    const searchQuery = useStore((s) => s.searchQuery);
    const visibleChannels = useStore(selectVisibleChannels);
    const favorites = useStore((s) => s.favorites);
    const playlistId = useStore((s) => s.activePlaylistId);
    const [minimized, setMinimized] = useState(false); // phone mini player (bottom right)
    const swipe = useRef(null);
    const hasVideo = !!channel;
    const hadVideo = useRef(hasVideo);

    // Nothing playing: preview the guide's first channel beside the empty video panel
    const previewChannel = useMemo(() => {
        if (hasVideo) return null;
        return filterGuideChannels(visibleChannels, currentGroup, new Set(favorites), searchQuery)[0] || null;
    }, [hasVideo, visibleChannels, currentGroup, favorites, searchQuery]);

    // The full-size video runs up behind the top bar; docked, it sits below it
    const room = size.height - size.top;
    const mini = dockedVideoSize(size.width, room, dockShare);
    const dockH = size.top + mini.h;
    const maxScroll = Math.max(1, size.height - dockH);
    // Phones held upright: stack video, channel info and guide (no letterboxed full-height video)
    const portrait = size.width > 0 && size.width < 768 && size.height > size.width;
    const miniMode = portrait && minimized;

    // Size the dock from the scroll position. Written straight to the DOM so scrolling
    // doesn't re-render the player on every frame.
    const applyDock = useCallback(() => {
        const page = pageRef.current;
        if (!page || !size.height) return;
        if (portrait) {
            dockRef.current.style.height = '';
            dockRef.current.style.paddingTop = `${size.top}px`;
            videoBoxRef.current.style.setProperty('--video-r', minimized ? `${DOCK_RADIUS}px` : '0px'); // edge to edge, unless it's the mini player
            const w = minimized ? Math.min(Math.round(size.width * 0.5), 260) : size.width;
            videoBoxRef.current.style.width = minimized ? `${w}px` : '100%';
            // Nothing playing: no empty picture, so the guide gets its room (the channel info has a Watch button)
            videoBoxRef.current.style.height = hasVideo ? `${Math.round((w * 9) / 16)}px` : '0px';
            infoRef.current.style.opacity = '1';
            infoRef.current.style.pointerEvents = 'auto';
            infoRef.current.style.display = minimized ? 'none' : '';
            setDocked(true);
            return;
        }
        infoRef.current.style.display = '';
        videoBoxRef.current.style.height = '';
        const p = hasVideo ? Math.min(1, Math.max(0, page.scrollTop / maxScroll)) : 1;
        dockRef.current.style.height = `${size.height - p * (size.height - dockH)}px`;
        dockRef.current.style.paddingTop = `${p * size.top}px`;
        videoBoxRef.current.style.width = `${size.width - p * (size.width - mini.w)}px`;
        videoBoxRef.current.style.setProperty('--video-r', `${p * DOCK_RADIUS}px`);
        infoRef.current.style.opacity = String(Math.max(0, (p - 0.4) / 0.6));
        infoRef.current.style.pointerEvents = p > 0.6 ? 'auto' : 'none';
        setDocked((was) => (was ? p > 0.4 : p > 0.6));
    }, [size, mini.w, dockH, maxScroll, portrait, minimized, hasVideo]);

    // The first channel picked from the empty dock plays docked: start scrolled down to the guide
    useLayoutEffect(() => {
        if (hasVideo && !hadVideo.current && pageRef.current) pageRef.current.scrollTop = maxScroll;
        hadVideo.current = hasVideo;
    }, [hasVideo, maxScroll]);

    useLayoutEffect(() => {
        // While resizing, stay pinned to the guide as the page's scroll range changes
        if (resizing && pageRef.current) pageRef.current.scrollTop = maxScroll;
        applyDock();
    }, [applyDock, resizing, maxScroll]);

    // Back to the full-size video, however that happened: the arrows are the player's, not the guide's
    useEffect(() => {
        const guide = pageRef.current?.querySelector('[data-guide]');
        if (!docked && guide && guide === document.activeElement) guide.blur();
    }, [docked]);

    /* ---------- Resizing the docked video ---------- */

    const setShare = useCallback((share, save) => {
        const clamped = share == null ? null : Math.min(maxDockHeight(size.width, room), Math.max(MIN_DOCK_H, share * room)) / room;
        setDockShare(clamped);
        if (!save) return;
        try {
            if (clamped == null) localStorage.removeItem(DOCK_KEY);
            else localStorage.setItem(DOCK_KEY, clamped.toFixed(4));
        } catch { /* storage unavailable: size lasts for this visit */ }
    }, [size.width, room]);

    const dragging = useRef(false);
    const grabOffset = useRef(0); // where on the handle it was grabbed, so the edge doesn't jump
    const shareAt = (clientY) => (clientY - grabOffset.current - pageRef.current.getBoundingClientRect().top - size.top) / room;

    const onResizeStart = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        grabOffset.current = e.clientY - pageRef.current.getBoundingClientRect().top - dockH;
        dragging.current = true;
        setResizing(true);
    };
    const onResizeMove = (e) => {
        if (!dragging.current) return;
        const share = shareAt(e.clientY);
        cancelAnimationFrame(dragFrame.current);
        dragFrame.current = requestAnimationFrame(() => setShare(share, false));
    };
    const onResizeEnd = (e) => {
        if (!dragging.current) return;
        dragging.current = false;
        cancelAnimationFrame(dragFrame.current);
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        setShare(shareAt(e.clientY), true);
        requestAnimationFrame(() => setResizing(false));
    };
    const onResizeKey = (e) => {
        const step = e.shiftKey ? 0.1 : 0.03;
        const current = mini.h / room;
        const next = { ArrowUp: current - step, ArrowDown: current + step, Home: 0, End: 1 }[e.key];
        if (next == null) return;
        e.preventDefault();
        e.stopPropagation(); // don't also change the volume
        setResizing(true);
        setShare(next, true);
        requestAnimationFrame(() => setResizing(false));
    };

    useEffect(() => {
        const page = pageRef.current;
        const observer = new ResizeObserver(() => setSize({ width: page.clientWidth, height: page.clientHeight, top: topRoom(page) }));
        observer.observe(page);
        return () => observer.disconnect();
    }, []);

    const onScroll = () => {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(applyDock);
    };

    const scrollToVideo = useCallback(() => {
        pageRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }, []);

    const scrollToGuide = useCallback(() => {
        pageRef.current?.scrollTo({ top: maxScroll, behavior: 'smooth' });
    }, [maxScroll]);

    const toggleGuide = useCallback(() => {
        const page = pageRef.current;
        const guide = page?.querySelector('[data-guide]');
        if (page && page.scrollTop > maxScroll / 2) {
            scrollToVideo();
        } else {
            scrollToGuide();
            guide?.focus({ preventScroll: true }); // and here they move around the guide
        }
    }, [maxScroll, scrollToVideo, scrollToGuide]);

    // Browsing to another category (or searching the guide) keeps the video playing, docked so
    // the guide shows. Not on the first render: a channel opened full-size stays full-size.
    const browsed = useRef({ currentGroup, searchQuery });
    useEffect(() => {
        const was = browsed.current;
        if (was.currentGroup === currentGroup && was.searchQuery === searchQuery) return;
        browsed.current = { currentGroup, searchQuery };
        if (hasVideo && !portrait) scrollToGuide();
    }, [currentGroup, searchQuery]); // eslint-disable-line react-hooks/exhaustive-deps

    // Picking a channel in the guide plays it and keeps you in the guide
    const playChannel = useCallback((next) => {
        setSelectedChannel(next);
        setMinimized(false);
    }, [setSelectedChannel]);

    /* ---------- Phone swipes: up = fullscreen sideways, down = mini player ---------- */

    const enterFullscreen = useCallback(() => {
        const box = videoBoxRef.current;
        if (box?.requestFullscreen) {
            box.requestFullscreen()
                .then(() => screen.orientation?.lock?.('landscape').catch(() => {}))
                .catch(() => {});
        } else {
            box?.querySelector('video')?.webkitEnterFullscreen?.(); // iPhone Safari
        }
    }, []);

    useEffect(() => {
        const onChange = () => { if (!document.fullscreenElement) screen.orientation?.unlock?.(); };
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    useEffect(() => { if (!portrait) setMinimized(false); }, [portrait]);

    const SWIPE = 50; // px
    const onTouchStart = (e) => {
        if (!portrait || !hasVideo || e.touches.length !== 1) return;
        const t = e.touches[0];
        swipe.current = { x: t.clientX, y: t.clientY, dy: 0, vertical: null };
        videoBoxRef.current.style.transition = 'none';
    };
    const onTouchMove = (e) => {
        const g = swipe.current;
        if (!g) return;
        const t = e.touches[0];
        const dx = t.clientX - g.x;
        const dy = t.clientY - g.y;
        if (g.vertical == null && Math.abs(dx) + Math.abs(dy) > 8) g.vertical = Math.abs(dy) > Math.abs(dx);
        if (!g.vertical) return;
        g.dy = dy;
        const box = videoBoxRef.current;
        if (minimized) {
            box.style.transform = `translateY(${Math.min(0, dy) * 0.4}px)`;
        } else if (dy < 0) {
            // Swiping up zooms the picture in, YouTube-style, ahead of going fullscreen
            box.style.zIndex = '40';
            box.style.transform = `scale(${1 + Math.min(0.45, -dy / 350)})`;
        } else {
            box.style.transform = `translateY(${dy * 0.4}px)`; // down: heads for the mini player
        }
    };
    const onTouchEnd = () => {
        const g = swipe.current;
        swipe.current = null;
        const box = videoBoxRef.current;
        const settle = () => {
            box.style.transition = 'transform 0.2s ease';
            box.style.transform = '';
            setTimeout(() => { box.style.zIndex = ''; }, 220);
        };
        if (!g?.vertical) { settle(); return; }
        if (minimized) {
            settle();
            if (g.dy < -SWIPE) setMinimized(false);
        } else if (g.dy < -SWIPE) {
            // Zoom on through to fill the screen, then hand over to real fullscreen
            const scale = Math.max(window.innerWidth / box.offsetWidth, window.innerHeight / box.offsetHeight);
            box.style.transition = 'transform 0.18s ease-out';
            box.style.transform = `scale(${Math.min(scale, 2.2)})`;
            enterFullscreen(); // straight away, while the swipe still counts as a user action
            setTimeout(settle, 350);
        } else {
            settle();
            if (g.dy > SWIPE) setMinimized(true);
        }
    };

    // Native listeners: the player is rendered elsewhere in the React tree (and only shown here),
    // so React's touch events from it never reach this box
    const touch = useRef({});
    touch.current = { onTouchStart, onTouchMove, onTouchEnd };
    useEffect(() => {
        const box = videoBoxRef.current;
        const on = (name) => (e) => touch.current[name](e);
        const handlers = { touchstart: on('onTouchStart'), touchmove: on('onTouchMove'), touchend: on('onTouchEnd'), touchcancel: on('onTouchEnd') };
        Object.entries(handlers).forEach(([type, fn]) => box.addEventListener(type, fn, { passive: true }));
        return () => Object.entries(handlers).forEach(([type, fn]) => box.removeEventListener(type, fn));
    }, []);

    // Held upright, the guide only gets what's left under the channel info: swiping there scrolls it too
    const getGuide = useCallback(() => pageRef.current?.querySelector('[data-guide]'), []);
    useSwipeScroll(infoRef, getGuide, portrait);

    // The shared player takes its settings from this page while it's here
    useLayoutEffect(() => {
        usePlayback.setState({
            liveSlot: {
                fullscreenTargetRef: portrait ? undefined : pageRef,
                docked,
                bare: miniMode,
                onShowGuide: portrait ? undefined : scrollToGuide,
                onExpand: portrait ? undefined : scrollToVideo,
            },
        });
    }, [portrait, docked, miniMode, scrollToGuide, scrollToVideo]);
    useLayoutEffect(() => () => usePlayback.setState({ liveSlot: null }), []);

    // G toggles between the full video and the guide
    useEffect(() => {
        const onKey = (e) => {
            if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
            if (portrait || !hasVideo || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'g') return;
            e.preventDefault();
            toggleGuide();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [toggleGuide, portrait, hasVideo]);

    return (
        <div
            ref={pageRef}
            onScroll={portrait ? undefined : onScroll}
            className={portrait
                ? 'h-full w-full flex flex-col overflow-hidden bg-tv-bg'
                : `h-full w-full overflow-y-auto overflow-x-hidden ${resizing || !hasVideo ? '' : 'snap-y snap-mandatory'} bg-tv-bg no-scrollbar ${resizing ? 'cursor-row-resize select-none' : ''}`}
        >
            {/* The dock takes no space in the page; it stays pinned to the top while the page scrolls under it.
                In portrait it's simply the top of a column: video, then channel info. */}
            <div className={portrait ? 'relative flex-shrink-0 z-10' : 'sticky top-0 h-0 z-50'}>
                <div ref={dockRef} className={`relative flex bg-tv-bg border-b border-tv-border ${portrait ? 'flex-col' : ''}`}>
                    <div
                        ref={videoBoxRef}
                        className={`h-full flex-shrink-0 bg-black video-round ${portrait ? `touch-none ${hasVideo ? '' : 'overflow-hidden'}` : ''} ${miniMode
                            ? 'fixed right-3 bottom-[calc(0.625rem+var(--dock-h,0px))] z-[60] rounded-xl overflow-hidden shadow-2xl ring-1 ring-white/15'
                            : 'relative'}`}
                    >
                        {hasVideo ? (
                            <VideoSlot />
                        ) : (
                            <div className="h-full w-full flex flex-col items-center justify-center gap-2 px-4 text-center text-white/60 text-sm">
                                <Tv size={28} aria-hidden="true" />
                                <p>Pick a channel from the guide below to start watching</p>
                            </div>
                        )}
                        {miniMode && (
                            <div className="absolute inset-0 z-30">
                                <button onClick={() => setMinimized(false)} aria-label="Expand video" className="absolute inset-0" />
                                <button
                                    onClick={(e) => { e.stopPropagation(); setSelectedChannel(null); }}
                                    aria-label="Close video"
                                    className="absolute top-1 right-1 w-7 h-7 flex items-center justify-center rounded-full bg-black/60 text-white/90 hover:bg-black/80"
                                >
                                    <XIcon size={15} />
                                </button>
                            </div>
                        )}
                    </div>
                    <div ref={infoRef} className={portrait ? 'min-w-0 touch-pinch-zoom' : 'flex-1 min-w-0 h-full'} style={{ opacity: 0 }}>
                        {hasVideo
                            // Close only on phones: on desktop the player has Full video and Esc closes it
                            ? <ChannelInfo channel={channel} onClose={portrait ? () => setSelectedChannel(null) : undefined} width={portrait ? size.width : size.width - mini.w} />
                            : previewChannel && <ChannelInfo channel={previewChannel} onPlay={() => playChannel(previewChannel)} width={portrait ? size.width : size.width - mini.w} />}
                    </div>

                    {/* Drag bar: resizes the docked video (double-click to reset) */}
                    {docked && !portrait && (
                        <div
                            role="separator"
                            aria-orientation="horizontal"
                            aria-label="Resize video"
                            aria-valuemin={Math.round((MIN_DOCK_H / (room || 1)) * 100)}
                            aria-valuemax={Math.round((maxDockHeight(size.width, room) / (room || 1)) * 100)}
                            aria-valuenow={Math.round((mini.h / (room || 1)) * 100)}
                            tabIndex={0}
                            title="Drag to resize the video. Double-click to reset."
                            onPointerDown={onResizeStart}
                            onPointerMove={onResizeMove}
                            onPointerUp={onResizeEnd}
                            onPointerCancel={onResizeEnd}
                            onDoubleClick={() => setShare(null, true)}
                            onKeyDown={onResizeKey}
                            className="group absolute left-0 right-0 top-full h-3 z-20 flex items-start justify-center cursor-row-resize touch-none focus-visible:outline-none"
                        >
                            <span className={`absolute inset-x-0 -top-px h-px transition-colors ${resizing ? 'bg-tv-accent' : 'bg-transparent group-hover:bg-tv-accent/60 group-focus-visible:bg-tv-accent/60'}`} aria-hidden="true" />
                            <span className={`relative mt-1 w-12 h-1 rounded-full transition-colors ${resizing ? 'bg-tv-accent' : 'bg-tv-subtle/60 group-hover:bg-tv-accent group-focus-visible:bg-tv-accent'}`} aria-hidden="true" />
                        </div>
                    )}
                </div>
            </div>

            {/* Room for the full-size video to scroll up into; with nothing playing, just the dock's height */}
            <div
                className={portrait ? 'hidden' : hasVideo ? 'h-full snap-start' : ''}
                style={!portrait && !hasVideo ? { height: dockH } : undefined}
                aria-hidden="true"
            />
            <section
                className={portrait ? 'flex-1 min-h-0' : 'snap-end'}
                style={portrait ? undefined : { height: size.height ? size.height - dockH : '100%' }}
                aria-label="TV guide"
            >
                {/* key: another playlist starts its own guide (scroll, loading, errors) */}
                <EPGGrid key={playlistId} activeChannel={channel} onSelect={playChannel} />
            </section>
        </div>
    );
};

export default WatchPage;
