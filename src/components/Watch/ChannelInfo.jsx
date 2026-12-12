import React, { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import { useGameStreams } from '../../store/useSportsStore';
import { findProgrammes, formatProgramTime } from '../../utils/xmltvParser';
import { formatReplayTime } from '../../utils/catchup';
import { Monitor, Star, Play, Tv, X as XIcon, History } from 'lucide-react';

const UPCOMING_COUNT = 3;

/** Channel details shown beside the docked video: logo, name, what's on and what's next. */
const MIN_WIDTH = 200; // narrower than this (the video was dragged almost full width): show nothing

/**
 * width: the panel's width in px, so it can drop extras when it's narrow.
 * onPlay: set when the channel isn't playing yet (a preview beside the empty video panel);
 * shows a Watch button in place of close.
 */
const ChannelInfo = ({ channel, onClose, onPlay, width = 600 }) => {
    const narrow = width < 360;
    const phone = width < 480; // under the video on a phone: less space above and below
    const { name, group, logo, replay } = channel;
    const xmltvData = useStore((s) => s.xmltvData);
    const isFavorite = useStore((s) => s.favorites.includes(name));
    const toggleFavorite = useStore((s) => s.toggleFavorite);
    const setSelectedChannel = useStore((s) => s.setSelectedChannel);
    // Played from Sports: the other channels showing the same game (not for a preview)
    const streams = useGameStreams(onPlay ? null : channel);
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(timer);
    }, []);

    // A replay from catch-up isn't what's on now: no guide for it
    const programmes = (!replay && findProgrammes(xmltvData, channel)) || [];
    const current = programmes.find((p) => p.startMs <= now && p.endMs > now) || null;
    const upcoming = programmes.filter((p) => p.startMs > now).slice(0, UPCOMING_COUNT);
    const progress = current ? Math.min(100, Math.max(0, ((now - current.startMs) / (current.endMs - current.startMs)) * 100)) : 0;
    const minutesLeft = current ? Math.max(0, Math.round((current.endMs - now) / 60000)) : 0;

    if (width < MIN_WIDTH) return null;

    return (
        <div className={`h-full flex flex-col overflow-hidden text-tv-text ${narrow ? 'gap-2 p-3' : phone ? 'gap-2 px-4 py-2.5' : 'gap-3 p-4 lg:px-6'}`}>
            {/* Channel */}
            <div className="flex items-center gap-3 min-w-0">
                <div className={`${narrow ? 'w-9 h-9' : phone ? 'w-10 h-10' : 'w-12 h-12'} flex-shrink-0 rounded-lg bg-tv-field flex items-center justify-center overflow-hidden`}>
                    {logo
                        ? <img src={logo} alt="" className={`${narrow ? 'w-7 h-7' : phone ? 'w-8 h-8' : 'w-10 h-10'} object-contain`} />
                        : <Monitor size={20} className="text-tv-subtle" aria-hidden="true" />}
                </div>
                <div className="min-w-0 flex-1">
                    <h2 className={`${narrow ? 'text-sm' : 'text-base lg:text-lg'} font-semibold truncate`} title={name}>{name}</h2>
                    <p className="text-xs text-tv-muted truncate">
                        {replay ? (
                            <span className="inline-flex items-center gap-1.5 text-tv-text font-medium mr-2">
                                <History size={12} aria-hidden="true" />Replay
                            </span>
                        ) : (
                            <span className="inline-flex items-center gap-1.5 text-tv-text font-medium mr-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-tv-live" aria-hidden="true" />Live
                            </span>
                        )}
                        {replay ? formatReplayTime(replay.startMs) : group}
                    </p>
                </div>
                <button
                    onClick={() => toggleFavorite(name)}
                    aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    aria-pressed={isFavorite}
                    title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                    className={`p-2 -mr-1 flex-shrink-0 rounded-full hover:bg-tv-hover transition ${isFavorite ? 'text-amber-500' : 'text-tv-muted hover:text-tv-text'}`}
                >
                    <Star size={18} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
                {onPlay && (
                    <button
                        onClick={onPlay}
                        title={`Watch ${name}`}
                        aria-label={`Watch ${name}`}
                        className="flex-shrink-0 flex items-center gap-1.5 p-2 rounded-full text-sm font-medium bg-tv-accent text-tv-on-accent hover:opacity-90 transition"
                    >
                        <Play size={14} fill="currentColor" aria-hidden="true" />
                        {!narrow && <span className="pr-1">Watch</span>}
                    </button>
                )}
                {onClose && (
                    <button
                        onClick={onClose}
                        aria-label="Close video"
                        title="Close video (Esc)"
                        className="p-2 -mr-1 flex-shrink-0 rounded-full text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                    >
                        <XIcon size={18} />
                    </button>
                )}
            </div>

            {/* The game's channels, to switch between */}
            {streams && streams.channels.length > 1 && (
                <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs text-tv-subtle whitespace-nowrap flex-shrink-0">
                        {narrow ? 'Streams' : replay ? `Other replays of ${streams.title}` : `Also showing ${streams.title}`}
                    </span>
                    <div role="group" aria-label={`Channels showing ${streams.title}`} className="flex gap-1.5 min-w-0 overflow-x-auto no-scrollbar">
                        {streams.channels.map((c, i) => {
                            const on = i === streams.index;
                            return (
                                <button
                                    key={c.replay?.of || c.url || c.name}
                                    onClick={() => { if (!on) setSelectedChannel(c); }}
                                    aria-current={on ? 'true' : undefined}
                                    title={on ? `Playing ${c.name}` : `Switch to ${c.name}`}
                                    className={`flex items-center gap-1.5 flex-shrink-0 max-w-[11rem] pl-1 pr-2.5 py-1 rounded-lg border text-left transition ${on
                                        ? 'bg-tv-accent/15 border-tv-accent/70 cursor-default'
                                        : 'bg-tv-field border-tv-border hover:bg-tv-hover hover:border-tv-accent/60'}`}
                                >
                                    <span className="w-5 h-5 rounded bg-tv-bg/60 flex items-center justify-center flex-shrink-0 overflow-hidden">
                                        {c.logo ? <img src={c.logo} alt="" loading="lazy" className="w-4 h-4 object-contain" /> : <Tv size={11} className="text-tv-subtle" aria-hidden="true" />}
                                    </span>
                                    <span className="truncate text-xs font-medium text-tv-text">{c.name}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* What's on now, and next */}
            <div className="flex-1 min-h-0 flex gap-6">
                <div className="flex-1 min-w-0">
                    {current ? (
                        <>
                            <p className="text-xs text-tv-subtle">{onPlay ? 'On now' : 'Now playing'}</p>
                            <h3 className="text-sm lg:text-base font-semibold mt-0.5 truncate">{current.title || 'Untitled'}</h3>
                            <div className="flex items-center gap-2 mt-1.5 text-xs text-tv-muted tabular-nums">
                                <span>{formatProgramTime(current.startMs)}</span>
                                <div className="flex-1 max-w-[12rem] h-1 rounded-full bg-tv-field overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Programme progress">
                                    <div className="h-full bg-tv-text/70" style={{ width: `${progress}%` }} />
                                </div>
                                <span>{formatProgramTime(current.endMs)}</span>
                                {!narrow && <span className="text-tv-subtle whitespace-nowrap">· {minutesLeft} min left</span>}
                            </div>
                            {current.description && (
                                <p className={`mt-2 text-xs lg:text-[0.8125rem] text-tv-muted leading-relaxed ${narrow ? 'line-clamp-2' : 'line-clamp-3'}`}>{current.description}</p>
                            )}
                        </>
                    ) : replay ? (
                        <>
                            <p className="text-xs text-tv-subtle">Replay from catch-up</p>
                            <h3 className="text-sm lg:text-base font-semibold mt-0.5 truncate">{replay.title || name}</h3>
                            <p className="mt-1.5 text-xs text-tv-muted">
                                From {formatReplayTime(replay.startMs)} to {new Date(replay.endMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                            </p>
                        </>
                    ) : (
                        <p className="text-sm text-tv-subtle">No guide information for this channel.</p>
                    )}
                </div>

                {upcoming.length > 0 && width >= 720 && (
                    <div className="w-60 flex-shrink-0">
                        <p className="text-xs text-tv-subtle">Up next</p>
                        <ul className="mt-1.5 space-y-1.5">
                            {upcoming.map((p) => (
                                <li key={p.startMs} className="flex gap-3 text-xs min-w-0">
                                    <span className="w-16 flex-shrink-0 text-tv-subtle tabular-nums">{formatProgramTime(p.startMs)}</span>
                                    <span className="truncate font-medium" title={p.title}>{p.title || 'Untitled'}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </div>
    );
};

export default ChannelInfo;
