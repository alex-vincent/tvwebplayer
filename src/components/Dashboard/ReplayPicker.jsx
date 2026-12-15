import React, { useMemo, useState } from 'react';
import { History, X } from 'lucide-react';
import AnchoredPanel from '../Shared/AnchoredPanel';
import { canReplay, catchupDays, replayChannel } from '../../utils/catchup';
import { findProgrammes, formatProgramTime } from '../../utils/xmltvParser';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const WIDTH = 304; // px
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
    const [now] = useState(() => Date.now());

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

    const play = (startMs, endMs, title) => {
        const replay = replayChannel(channel, startMs, endMs, title);
        if (replay) onPlay(replay);
        onClose();
    };

    const keep = catchupDays(channel);
    const keepText = keep >= 1 ? `${Math.round(keep)} ${Math.round(keep) === 1 ? 'day' : 'days'} of catch-up` : 'Catch-up';

    return (
        // (A replay badge's own click opens, switches or closes the panel)
        <AnchoredPanel anchor={anchor} width={WIDTH} ignore="[data-replay-badge]" measure={days.length} label={`Replay on ${channel.name}`} onClose={onClose}>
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
                {days.length > 0 ? days.map((day, d) => (
                    <section key={day.label} aria-label={day.label}>
                        <h3 className="sticky top-0 bg-tv-surface/95 px-3 pt-2 pb-1 text-xs font-medium text-tv-subtle">{day.label}</h3>
                        <ul>
                            {day.items.map((p, i) => {
                                const playing = replayingMs === p.startMs;
                                return (
                                    <li key={p.startMs}>
                                        <button
                                            data-autofocus={(d === 0 && i === 0) || undefined}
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
                            {REWINDS.map((minutes, i) => (
                                <li key={minutes}>
                                    <button
                                        data-autofocus={i === 0 || undefined}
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
        </AnchoredPanel>
    );
};

export default ReplayPicker;
