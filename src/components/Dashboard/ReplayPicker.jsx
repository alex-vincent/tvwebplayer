import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { History, X } from 'lucide-react';
import { canReplay, catchupDays, replayChannel } from '../../utils/catchup';
import { findProgrammes, formatProgramTime } from '../../utils/xmltvParser';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const WIDTH = 304; // px
const GAP = 8; // px between the badge and the panel, and from the window's edges
// When the guide has no past for the channel: play from this long ago up to now
const REWINDS = [15, 30, 60, 120];

/** "Today", "Yesterday", or "Sat 12 Dec": the day a programme was on. */
const dayLabel = (ms, now) => {
    const day = new Date(ms).setHours(0, 0, 0, 0);
    const today = new Date(now).setHours(0, 0, 0, 0);
    if (day === today) return 'Today';
    if (Math.round((today - day) / DAY) === 1) return 'Yesterday';
    return new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

const rewindLabel = (minutes) => (minutes < 60 ? `${minutes} min ago` : `${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'} ago`);

/**
 * The guide's replay panel for one channel with catch-up: its earlier programmes still in the
 * provider's archive, newest first, by day. Opens beside the badge that was clicked (anchor, a
 * DOMRect) and closes on a pick, Escape, a click outside, or when the guide scrolls.
 * replayingMs: the start of what's being replayed from this channel, if anything is.
 * onPlay(channel): plays the replay (a channel from replayChannel).
 */
const ReplayPicker = ({ channel, anchor, xmltvData, replayingMs, onPlay, onClose }) => {
    const ref = useRef(null);
    const [now] = useState(() => Date.now());
    const [pos, setPos] = useState({ left: anchor.right + GAP, top: anchor.top, maxHeight: 480 });

    const days = useMemo(() => {
        const past = (findProgrammes(xmltvData, channel) || [])
            .filter((p) => p.endMs <= now && canReplay(channel, p.startMs, now))
            .reverse();
        const groups = [];
        for (const p of past) {
            const label = dayLabel(p.startMs, now);
            if (groups[groups.length - 1]?.label !== label) groups.push({ label, items: [] });
            groups[groups.length - 1].items.push(p);
        }
        return groups;
    }, [xmltvData, channel, now]);

    // Beside the badge, kept inside the window (under it on a phone, where there's no room beside)
    useLayoutEffect(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const height = ref.current?.offsetHeight || 0;
        const besideFits = anchor.right + GAP + WIDTH <= vw - GAP;
        const left = besideFits ? anchor.right + GAP : Math.max(GAP, Math.min(anchor.left, vw - WIDTH - GAP));
        const below = besideFits ? anchor.top - 12 : anchor.bottom + GAP;
        const maxHeight = Math.min(480, vh - 2 * GAP);
        const top = Math.max(GAP, Math.min(below, vh - GAP - Math.min(height, maxHeight)));
        setPos({ left, top, maxHeight });
    }, [anchor, days.length]);

    useEffect(() => {
        ref.current?.querySelector('[data-pick]')?.focus({ preventScroll: true });
        // (A replay badge's own click opens, switches or closes the panel)
        const outside = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.('[data-replay-badge]')) onClose(); };
        // The guide scrolling moves the badge away from the panel
        const scrolled = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
        const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('pointerdown', outside, true);
        window.addEventListener('scroll', scrolled, true);
        window.addEventListener('resize', onClose);
        window.addEventListener('keydown', key, true);
        return () => {
            window.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('scroll', scrolled, true);
            window.removeEventListener('resize', onClose);
            window.removeEventListener('keydown', key, true);
        };
    }, [onClose]);

    const play = (startMs, endMs, title) => {
        const replay = replayChannel(channel, startMs, endMs, title);
        if (replay) onPlay(replay);
        onClose();
    };

    const keep = catchupDays(channel);
    const keepText = keep >= 1 ? `${Math.round(keep)} ${Math.round(keep) === 1 ? 'day' : 'days'} of catch-up` : 'Catch-up';

    return createPortal(
        <div
            ref={ref}
            role="dialog"
            aria-label={`Replay on ${channel.name}`}
            className="fixed z-50 flex flex-col rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl overflow-hidden"
            style={{ left: pos.left, top: pos.top, width: WIDTH, maxHeight: pos.maxHeight }}
        >
            <div className="flex items-center gap-2.5 px-3 py-2.5 border-b border-tv-border">
                <History size={15} className="text-tv-muted flex-shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <p className="font-semibold truncate">{channel.name}</p>
                    <p className="text-xs text-tv-subtle">{keepText}</p>
                </div>
                <button
                    onClick={onClose}
                    aria-label="Close"
                    className="p-1.5 -mr-1 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors"
                >
                    <X size={14} />
                </button>
            </div>

            <div className="overflow-y-auto thin-scrollbar py-1">
                {days.length > 0 ? days.map((day) => (
                    <section key={day.label} aria-label={day.label}>
                        <h3 className="sticky top-0 bg-tv-surface px-3 pt-2 pb-1 text-xs font-medium text-tv-subtle">{day.label}</h3>
                        <ul>
                            {day.items.map((p) => {
                                const playing = replayingMs === p.startMs;
                                return (
                                    <li key={p.startMs}>
                                        <button
                                            data-pick
                                            onClick={() => play(p.startMs, p.endMs, p.title)}
                                            title={[p.title, p.description].filter(Boolean).join('\n')}
                                            aria-current={playing || undefined}
                                            className={`w-full flex items-baseline gap-3 px-3 py-1.5 text-left hover:bg-tv-hover ${playing ? 'bg-tv-hover' : ''}`}
                                        >
                                            <span className="w-16 flex-shrink-0 text-xs text-tv-subtle tabular-nums">{formatProgramTime(p.startMs)}</span>
                                            <span className={`truncate ${playing ? 'font-medium text-tv-accent-fg' : ''}`}>{p.title || 'Untitled'}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                )) : (
                    <div className="px-3 py-2">
                        <p className="text-xs text-tv-subtle pb-2">The guide has nothing earlier for this channel. Start from:</p>
                        <ul className="grid grid-cols-2 gap-1.5">
                            {REWINDS.map((minutes) => (
                                <li key={minutes}>
                                    <button
                                        data-pick
                                        onClick={() => play(now - minutes * MINUTE, now, `From ${rewindLabel(minutes)}`)}
                                        className="w-full px-2.5 py-1.5 rounded-lg bg-tv-field hover:bg-tv-hover text-left"
                                    >
                                        {rewindLabel(minutes)}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default ReplayPicker;
