import React, { useEffect, useRef, useState } from 'react';
import { fetchLyrics, spotifySearchUrl, IDENTIFY_SECONDS } from '../../utils/radioTrack';
import { StationLogo } from './RadioView';
import { X, Loader2, ScanLine, Music, ExternalLink, KeyRound } from 'lucide-react';
import { openRadioSettings } from './useRadioTrack';

/** Lyrics for the song, loaded when it changes. */
const useLyrics = (track) => {
    const [state, setState] = useState({ status: 'idle' });
    const key = track ? `${track.artist}\n${track.title}` : '';
    useEffect(() => {
        if (!track) { setState({ status: 'idle' }); return; }
        let cancelled = false;
        setState({ status: 'loading' });
        fetchLyrics(track)
            .then((lyrics) => { if (!cancelled) setState(lyrics ? { status: 'ready', lyrics } : { status: 'missing' }); })
            .catch(() => { if (!cancelled) setState({ status: 'error' }); });
        return () => { cancelled = true; };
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

const LinkChip = ({ href, children }) => (
    <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-tv-field border border-tv-border text-[0.6875rem] font-semibold text-tv-muted hover:text-tv-text hover:bg-tv-hover transition whitespace-nowrap"
    >
        {children} <ExternalLink size={11} aria-hidden="true" />
    </a>
);

/**
 * Panel above the radio bar: the song on now, links to it, and its lyrics (timed when we know
 * where in the song we are).
 */
const RadioLyrics = ({ station, track, paused, identify, onClose }) => {
    const lyrics = useLyrics(track);
    const synced = lyrics.lyrics?.synced?.length ? lyrics.lyrics.synced : null;
    const pos = useSongPosition(track?.startedAt, !!synced && !paused);
    const closeRef = useRef(null);

    useEffect(() => { closeRef.current?.focus(); }, []);
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);

    const identifyButton = (
        <button
            onClick={identify.identify}
            disabled={identify.busy}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-tv-accent text-tv-on-accent text-xs font-semibold hover:opacity-90 transition disabled:opacity-60"
        >
            {identify.busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ScanLine size={14} aria-hidden="true" />}
            {identify.state === 'listening' ? `Listening for ${IDENTIFY_SECONDS} seconds…` : identify.state === 'searching' ? 'Looking it up…' : 'Identify song'}
        </button>
    );

    let body;
    if (!track) {
        body = (
            <div className="flex flex-col items-center justify-center gap-3 h-full text-center px-6">
                <Music size={28} className="text-tv-subtle" aria-hidden="true" />
                <p className="text-sm font-semibold text-tv-text">No song info yet</p>
                <p className="text-xs text-tv-subtle max-w-[18rem]">
                    This station hasn't said what's playing. Identify listens for {IDENTIFY_SECONDS} seconds to find the song and its lyrics.
                </p>
                {identifyButton}
            </div>
        );
    } else if (lyrics.status === 'loading' || lyrics.status === 'idle') {
        body = <div className="flex items-center justify-center gap-2 h-full text-sm text-tv-muted" role="status"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Finding lyrics…</div>;
    } else if (lyrics.status !== 'ready' || (!synced && !lyrics.lyrics.plain && !lyrics.lyrics.instrumental)) {
        body = (
            <div className="flex flex-col items-center justify-center gap-2 h-full text-center px-6">
                <p className="text-sm font-semibold text-tv-text">{lyrics.status === 'error' ? "Couldn't load lyrics" : 'No lyrics found for this song'}</p>
                {track.source === 'stream' && <p className="text-xs text-tv-subtle max-w-[18rem]">The song name came from the station. If it looks wrong, Identify can check what's really playing.</p>}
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
            aria-label="Song and lyrics"
            className="absolute bottom-full inset-x-0 sm:left-auto sm:right-3 sm:w-[25rem] mb-0 sm:mb-2 h-[min(34rem,calc(100dvh-9rem))] flex flex-col bg-tv-surface border border-tv-border sm:rounded-2xl rounded-t-2xl shadow-2xl overflow-hidden"
        >
            <header className="flex items-start gap-3 p-3.5 border-b border-tv-border">
                {track?.art
                    ? <img src={track.art} alt="" className="w-14 h-14 rounded-lg object-cover flex-shrink-0 bg-tv-field" />
                    : <StationLogo station={station} className="w-14 h-14 rounded-lg flex-shrink-0" iconSize={22} />}
                <div className="flex-1 min-w-0 pt-0.5">
                    <p className="text-[0.9375rem] font-bold text-tv-text truncate" title={track?.title}>{track?.title || station.name}</p>
                    <p className="text-xs text-tv-muted truncate">
                        {track ? [track.artist, track.album].filter(Boolean).join(' · ') : station.group}
                    </p>
                    {track && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                            <LinkChip href={track.links?.apple || `https://music.apple.com/search?term=${encodeURIComponent(`${track.artist} ${track.title}`)}`}>Apple Music</LinkChip>
                            <LinkChip href={track.links?.spotify || spotifySearchUrl(track)}>Spotify</LinkChip>
                        </div>
                    )}
                </div>
                <button ref={closeRef} onClick={onClose} aria-label="Close lyrics" title="Close" className="p-1.5 -mr-1 -mt-1 rounded-lg text-tv-subtle hover:text-tv-text hover:bg-tv-hover flex-shrink-0">
                    <X size={18} />
                </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar px-5">{body}</div>

            <footer className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-t border-tv-border text-[0.6875rem] text-tv-subtle">
                <span className="min-w-0 truncate">
                    {identify.state === 'needs-token' ? (
                        <button onClick={openRadioSettings} className="flex items-center gap-1 font-semibold text-tv-accent-fg hover:underline">
                            <KeyRound size={12} aria-hidden="true" /> Add your AudD key in Settings to identify songs
                        </button>
                    ) : identify.state === 'error' || identify.state === 'nomatch' ? (
                        <span className="text-tv-muted">{identify.state === 'nomatch' ? "Couldn't recognise this one. Try again in a bit." : identify.message}</span>
                    ) : synced && pos == null && track ? (
                        'Identify to follow the lyrics as they play'
                    ) : (
                        'Lyrics from LRCLIB'
                    )}
                </span>
                {track && (
                    <button
                        onClick={identify.identify}
                        disabled={identify.busy}
                        className="flex items-center gap-1 px-2 py-1 -mr-1 rounded-md font-semibold text-tv-muted hover:text-tv-text hover:bg-tv-hover disabled:opacity-60 whitespace-nowrap"
                    >
                        {identify.busy ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <ScanLine size={12} aria-hidden="true" />}
                        {identify.state === 'listening' ? 'Listening…' : identify.state === 'searching' ? 'Looking it up…' : 'Identify'}
                    </button>
                )}
            </footer>
        </section>
    );
};

export default RadioLyrics;
