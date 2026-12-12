import React, { useEffect, useRef, useState } from 'react';
import { fetchLyrics, LyricsBusyError } from '../../utils/radioTrack';
import { TrackArt } from './RadioView';
import { X, Loader2, Music } from 'lucide-react';

/** Lyrics for the song, loaded when it changes, and again once LRCLIB stops asking us to wait. */
const useLyrics = (track) => {
    const [state, setState] = useState({ status: 'idle' });
    const key = track ? `${track.artist}\n${track.title}` : '';
    useEffect(() => {
        if (!track) { setState({ status: 'idle' }); return; }
        let cancelled = false;
        let retry;
        const load = () => {
            setState({ status: 'loading' });
            fetchLyrics(track)
                .then((lyrics) => { if (!cancelled) setState(lyrics ? { status: 'ready', lyrics } : { status: 'missing' }); })
                .catch((err) => {
                    if (cancelled) return;
                    if (err instanceof LyricsBusyError) {
                        setState({ status: 'busy' });
                        retry = setTimeout(load, Math.max(1000, err.retryAt - Date.now() + 250));
                    } else {
                        setState({ status: 'error' });
                    }
                });
        };
        load();
        return () => { cancelled = true; clearTimeout(retry); };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    return state;
};

/** Seconds into the song, ticking, if we know when it started. */
const useSongPosition = (startedAt, active) => {
    const [pos, setPos] = useState(null);
    useEffect(() => {
        if (!startedAt || !active) { setPos(null); return; }
        const tick = () => setPos((Date.now() - startedAt) / 1000);
        tick();
        const t = setInterval(tick, 250);
        return () => clearInterval(t);
    }, [startedAt, active]);
    return pos;
};

const SyncedLyrics = ({ lines, pos }) => {
    const listRef = useRef(null);
    let active = -1;
    if (pos != null) for (let i = 0; i < lines.length && lines[i].t <= pos; i++) active = i;

    useEffect(() => {
        if (active < 0) return;
        const el = listRef.current?.children[active];
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, [active]);

    return (
        <ol ref={listRef} className="flex flex-col gap-2.5 py-6">
            {lines.map((line, i) => (
                <li
                    key={i}
                    aria-current={i === active ? 'true' : undefined}
                    className={`text-lg sm:text-xl font-bold leading-snug transition-colors duration-300 ${pos == null
                        ? 'text-tv-text'
                        : i === active ? 'text-tv-text' : i < active ? 'text-tv-subtle' : 'text-tv-muted/70'}`}
                >
                    {line.text || '♪'}
                </li>
            ))}
        </ol>
    );
};

const CLOSE_DISTANCE = 100; // px pulled down that closes the panel on release
const CLOSE_VELOCITY = 0.5; // px/ms: a quick flick closes it even if it moved less

/**
 * Swipe the panel down to close it, on touch screens. A drag from the header always moves
 * the panel; from the lyrics only once they are scrolled to the top, so scrolling still works.
 * Moves the panel straight through its style, so dragging doesn't re-render the lyrics.
 */
const useSwipeToClose = (panelRef, scrollRef, onClose) => {
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose; // the latest one, without restarting a drag when it changes
    useEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        let drag = null; // { startX, startY, fromScroller, dragging, samples }

        const place = (dy, animate) => {
            panel.style.transition = animate && !reduceMotion ? 'transform 200ms ease-out' : 'none';
            panel.style.transform = dy ? `translateY(${dy}px)` : '';
        };

        const onStart = (e) => {
            if (e.touches.length !== 1) { drag = null; return; }
            const t = e.touches[0];
            const scroller = scrollRef.current;
            drag = {
                startX: t.clientX,
                startY: t.clientY,
                fromScroller: !!scroller?.contains(e.target),
                dragging: false,
                samples: [{ y: t.clientY, time: e.timeStamp }],
            };
        };

        const onMove = (e) => {
            if (!drag) return;
            const t = e.touches[0];
            const dx = t.clientX - drag.startX;
            const dy = t.clientY - drag.startY;
            if (!drag.dragging) {
                if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return; // not sure yet
                const scrolledDown = drag.fromScroller && scrollRef.current.scrollTop > 0;
                // Only a downward, mostly vertical pull drags the panel; anything else is left to the page
                if (dy <= 0 || Math.abs(dx) > dy || scrolledDown) { drag = null; return; }
                drag.dragging = true;
                drag.startY = t.clientY; // start moving from here, so the panel doesn't jump
            }
            e.preventDefault(); // the panel moves instead of the lyrics scrolling
            drag.samples.push({ y: t.clientY, time: e.timeStamp });
            if (drag.samples.length > 5) drag.samples.shift();
            place(Math.max(0, t.clientY - drag.startY), false);
        };

        const onEnd = (e) => {
            if (!drag) return;
            const { dragging, samples, startY } = drag;
            drag = null;
            if (!dragging) return;
            const last = e.changedTouches[0]?.clientY ?? samples[samples.length - 1].y;
            const dy = Math.max(0, last - startY);
            const first = samples[0];
            const velocity = (last - first.y) / Math.max(1, e.timeStamp - first.time);
            // Far enough (and not being pushed back up), or flicked down: close
            const close = (dy > CLOSE_DISTANCE && velocity > -0.1) || velocity > CLOSE_VELOCITY;
            if (e.type !== 'touchcancel' && close) {
                place(panel.offsetHeight, true); // slide the rest of the way out, then close
                setTimeout(() => onCloseRef.current(), reduceMotion ? 0 : 200);
            } else {
                place(0, true); // spring back
            }
        };

        panel.addEventListener('touchstart', onStart, { passive: true });
        panel.addEventListener('touchmove', onMove, { passive: false }); // must be able to stop the scroll
        panel.addEventListener('touchend', onEnd);
        panel.addEventListener('touchcancel', onEnd);
        return () => {
            panel.removeEventListener('touchstart', onStart);
            panel.removeEventListener('touchmove', onMove);
            panel.removeEventListener('touchend', onEnd);
            panel.removeEventListener('touchcancel', onEnd);
        };
    }, [panelRef, scrollRef]);
};

/**
 * Panel above the radio bar: the song on now and its lyrics (timed when we know
 * where in the song we are). Close it with the X, Escape, or by swiping it down.
 */
const RadioLyrics = ({ station, track, paused, detect, onClose }) => {
    const lyrics = useLyrics(track);
    const synced = lyrics.lyrics?.synced?.length ? lyrics.lyrics.synced : null;
    const pos = useSongPosition(track?.startedAt, !!synced && !paused);
    const closeRef = useRef(null);
    const panelRef = useRef(null);
    const scrollRef = useRef(null);
    useSwipeToClose(panelRef, scrollRef, onClose);

    useEffect(() => { closeRef.current?.focus(); }, []);
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);

    let body;
    if (!track) {
        const message = {
            nomatch: ["Couldn't recognise what's playing", 'It may be talk or an advert. Checking again in a minute.'],
            error: ["Couldn't reach Shazam", 'Trying again in a couple of minutes.'],
            unsupported: ["This station doesn't say what's playing", "And its audio can't be sampled on this device."],
        }[detect];
        body = message ? (
            <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6">
                <Music size={28} className="text-tv-subtle" aria-hidden="true" />
                <p className="text-sm font-semibold text-tv-text">{message[0]}</p>
                <p className="text-xs text-tv-subtle max-w-[18rem]">{message[1]}</p>
            </div>
        ) : (
            <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6" role="status">
                <Loader2 size={22} className="animate-spin text-tv-subtle" aria-hidden="true" />
                <p className="text-sm font-semibold text-tv-text">Finding out what's playing…</p>
            </div>
        );
    } else if (lyrics.status === 'loading' || lyrics.status === 'idle' || lyrics.status === 'busy') {
        body = (
            <div className="flex items-center justify-center gap-2 h-full text-sm text-tv-muted" role="status">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                {lyrics.status === 'busy' ? 'Lyrics service is busy. Trying again shortly…' : 'Finding lyrics…'}
            </div>
        );
    } else if (lyrics.status !== 'ready' || (!synced && !lyrics.lyrics.plain && !lyrics.lyrics.instrumental)) {
        body = (
            <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6">
                <p className="text-sm font-semibold text-tv-text">{lyrics.status === 'error' ? "Couldn't load lyrics" : 'No lyrics found for this song'}</p>
            </div>
        );
    } else if (lyrics.lyrics.instrumental && !synced && !lyrics.lyrics.plain) {
        body = <div className="flex items-center justify-center h-full text-sm font-semibold text-tv-muted">♪ Instrumental ♪</div>;
    } else if (synced) {
        body = <SyncedLyrics lines={synced} pos={pos} />;
    } else {
        body = <p className="py-6 text-base font-semibold leading-relaxed text-tv-text whitespace-pre-line">{lyrics.lyrics.plain}</p>;
    }

    return (
        <section
            ref={panelRef}
            aria-label="Song and lyrics"
            className="absolute bottom-full inset-x-3 max-sm:[@media(pointer:fine)]:right-[calc(0.75rem+6px)] sm:left-auto sm:w-[25rem] mb-0 sm:mb-2 h-[min(34rem,calc(100dvh-9rem))] flex flex-col bg-tv-surface border border-tv-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden"
        >
            {/* Grab handle: a hint, on touch screens, that the panel can be swiped down */}
            <div className="hidden [@media(pointer:coarse)]:flex justify-center pt-2 -mb-1.5" aria-hidden="true">
                <span className="w-9 h-1 rounded-full bg-tv-border" />
            </div>
            <header className="flex items-start gap-3 p-3.5 border-b border-tv-border">
                <TrackArt track={track} station={station} className="w-14 h-14 rounded-lg flex-shrink-0" iconSize={22} />
                <div className="flex-1 min-w-0 pt-0.5">
                    <p className="text-[0.9375rem] font-bold text-tv-text truncate" title={track?.title}>{track?.title || station.name}</p>
                    <p className="text-xs text-tv-muted truncate">
                        {track ? [track.artist, track.album].filter(Boolean).join(' · ') : station.group}
                    </p>
                </div>
                <button ref={closeRef} onClick={onClose} aria-label="Close lyrics" title="Close" className="p-1.5 -mr-1 -mt-1 rounded-lg text-tv-subtle hover:text-tv-text hover:bg-tv-hover flex-shrink-0">
                    <X size={18} />
                </button>
            </header>

            <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain thin-scrollbar px-5">{body}</div>

            <footer className="px-3.5 py-2.5 border-t border-tv-border text-[0.6875rem] text-tv-subtle truncate">
                {track?.source === 'identify' ? 'Found by Shazam · lyrics from LRCLIB' : 'Lyrics from LRCLIB'}
            </footer>
        </section>
    );
};

export default RadioLyrics;
