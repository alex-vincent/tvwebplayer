import React, { useMemo, useRef, useState, useEffect, useSyncExternalStore } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { Radio, Search, X, Star, Play, Pause } from 'lucide-react';
import { useSiriusXmLogo } from './useSiriusXmLogo';
import {
    stationLogos, rememberSiriusXmLogo, looksLikeSiriusXm, loadSiriusXmChannels, siriusXmChannelFor,
    subscribeSiriusXm, siriusXmVersion, genreLabel,
} from '../../utils/siriusxm';
import { startSxmNowPlaying, sxmNowPlayingFor, subscribeSxmNowPlaying, sxmNowPlayingVersion } from '../../utils/sxmNowPlaying';

const PAGE = 240; // stations drawn at a time; big providers list thousands
const RECENT_SHOWN = 8;
const SORTS = [['channel', 'Channel number'], ['name', 'Name'], ['playlist', 'Playlist order']];

/** A station's name without the label providers put in front: "Radio: The Pulse" -> "The Pulse". */
export const stationTitle = (name) => {
    let s = String(name || '').trim();
    for (let i = 0; i < 2; i++) s = s.replace(/^(?:radio|music)\s*[:|\-–]\s*/i, '');
    return s || String(name || '');
};

/** Little animated bars on the station that's playing. */
export const EqBars = ({ paused, className = '' }) => (
    <span className={`flex items-end gap-[2px] h-3 ${className}`} aria-hidden="true">
        {[0, 1, 2].map((i) => (
            <span
                key={i}
                className="w-[3px] rounded-sm bg-current origin-bottom"
                style={{ height: '100%', animation: paused ? 'none' : `radio-eq 0.9s ${i * 0.18}s ease-in-out infinite alternate`, transform: paused ? 'scaleY(0.35)' : undefined }}
            />
        ))}
    </span>
);

// Whether the browser already has this image ready (e.g. preloaded): then it's drawn straight away
const isImageReady = (src) => {
    const probe = new Image();
    probe.src = src;
    return probe.complete && probe.naturalWidth > 0;
};

/** A logo that fades in once loaded, instead of popping in; drawn at once if it's ready already. */
const LogoImage = ({ src, sxm, onError }) => {
    // Only SiriusXM logos are checked: checking starts a download, and other logos load lazily
    const [loaded, setLoaded] = useState(() => sxm && isImageReady(src));
    useEffect(() => { if (loaded && sxm) rememberSiriusXmLogo(src); }, [loaded, sxm, src]); // preloaded at the next start
    return (
        <img
            src={src}
            alt=""
            loading={sxm ? 'eager' : 'lazy'} // SiriusXM logos are a couple of kB each
            onLoad={() => setLoaded(true)}
            onError={onError}
            className={`w-full h-full object-contain ${loaded ? '' : 'opacity-0 transition-opacity duration-150'} ${sxm ? 'sxm-logo p-0.5' : 'p-1.5'}`}
        />
    );
};

/**
 * The playlist's logo; for SiriusXM stations without one (or whose logo won't load), the
 * channel's SiriusXM artwork; otherwise a radio icon. See stationLogos for the order.
 */
export const StationLogo = ({ station, className, iconSize = 20 }) => {
    const sxmLogo = useSiriusXmLogo(station);
    const [failed, setFailed] = useState([]);
    useEffect(() => setFailed((f) => (f.length ? [] : f)), [station.logo, sxmLogo]);
    const src = stationLogos(station, sxmLogo).find((url) => !failed.includes(url));
    return (
        // isolate: the SiriusXM artwork blends with this tile's colour only (see .sxm-logo)
        <span className={`isolate flex items-center justify-center overflow-hidden bg-tv-field ${className}`}>
            {src
                ? <LogoImage key={src} src={src} sxm={src === sxmLogo} onError={() => setFailed((f) => [...f, src])} />
                : <Radio size={iconSize} className="text-tv-subtle" aria-hidden="true" />}
        </span>
    );
};

/** The song's cover, or the station's logo if there's none or it won't load. */
export const TrackArt = ({ track, station, className, iconSize }) => {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [track?.art]);
    return track?.art && !failed
        ? <img src={track.art} alt="" onError={() => setFailed(true)} className={`${className} object-cover bg-tv-field`} />
        : <StationLogo station={station} className={className} iconSize={iconSize} />;
};

const Chip = ({ active, onClick, children }) => (
    <button
        onClick={onClick}
        aria-pressed={active}
        className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold transition border flex-shrink-0 ${active
            ? 'bg-tv-accent text-tv-on-accent border-transparent'
            : 'bg-tv-field text-tv-muted border-tv-border hover:text-tv-text hover:bg-tv-hover'}`}
    >
        {children}
    </button>
);

const ChannelNumber = ({ number }) => (
    <span className="flex-shrink-0 px-1.5 py-px rounded-md bg-tv-hover text-[0.6875rem] leading-4 font-bold text-tv-muted tabular-nums">
        Ch {number}
    </span>
);

/** One station: logo, channel number and name, then the song on now (or its genre or category). */
const StationCard = ({ station, info, song, playing, paused, favorite, onPlay, onFavorite }) => (
    <div
        className={`group relative flex items-center gap-3 p-2 pr-1.5 rounded-xl border transition ${playing
            ? 'bg-tv-accent/10 border-tv-accent/60'
            : 'border-transparent sm:bg-tv-surface sm:border-tv-border hover:bg-tv-hover'}`}
    >
        <button
            onClick={onPlay}
            aria-label={playing && !paused ? `Pause ${info.title}` : `Play ${info.title}`}
            title={song ? `${info.title}: ${song.title}${song.artist ? ` by ${song.artist}` : ''}` : info.title}
            className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent"
        />
        <span className="relative w-12 h-12 sm:w-14 sm:h-14 flex-shrink-0 pointer-events-none">
            <StationLogo station={station} className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg" />
            <span className="absolute inset-0 rounded-lg flex items-center justify-center bg-black/55 text-white transition opacity-0 group-hover:opacity-100">
                {playing && !paused ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </span>
        </span>
        <span className="flex-1 min-w-0 flex flex-col gap-0.5 pointer-events-none">
            <span className="flex items-center gap-1.5 min-w-0">
                {info.number != null && <ChannelNumber number={info.number} />}
                <span className={`text-sm font-semibold truncate ${playing ? 'text-tv-accent-fg' : 'text-tv-text'}`}>{info.title}</span>
            </span>
            <span className="flex items-center gap-1.5 text-xs text-tv-subtle min-w-0">
                {playing && !paused && <EqBars className="text-tv-accent-fg flex-shrink-0" />}
                {song ? (
                    <span className="truncate"><span className="text-tv-muted">{song.title}</span>{song.artist && ` · ${song.artist}`}</span>
                ) : (
                    <span className="truncate">{info.genres.length ? info.genres.map(genreLabel).join(', ') : station.group}</span>
                )}
            </span>
        </span>
        <button
            onClick={onFavorite}
            aria-label={favorite ? `Remove ${info.title} from favorites` : `Add ${info.title} to favorites`}
            aria-pressed={favorite}
            className={`relative p-2 rounded-lg flex-shrink-0 transition hover:bg-tv-field ${favorite ? 'text-yellow-400' : 'text-tv-subtle opacity-100 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
        >
            <Star size={16} fill={favorite ? 'currentColor' : 'none'} />
        </button>
    </div>
);

/** A recently played station in the "Jump back in" row. */
const RecentStation = ({ station, info, playing, onPlay }) => (
    <button
        onClick={onPlay}
        title={info.title}
        className={`flex items-center gap-2.5 flex-shrink-0 max-w-[14rem] py-1 pl-1 pr-3.5 rounded-xl border transition ${playing
            ? 'bg-tv-accent/10 border-tv-accent/60 text-tv-accent-fg'
            : 'bg-tv-surface border-tv-border text-tv-text hover:bg-tv-hover'}`}
    >
        <StationLogo station={station} className="w-8 h-8 rounded-lg flex-shrink-0" iconSize={14} />
        <span className="text-[0.8125rem] font-semibold truncate">{info.title}</span>
    </button>
);

const selectClass = 'bg-tv-field border border-tv-border rounded-lg py-1.5 pl-2 pr-7 text-xs font-semibold text-tv-text outline-none focus:ring-2 focus:ring-tv-accent cursor-pointer';

/**
 * Radio tab: the provider's radio stations (and radio/music categories from Live TV), with
 * favorites, recently played, SiriusXM genres and search, sorted by channel number. SiriusXM
 * stations show their channel number and the song on now (see utils/sxmNowPlaying.js).
 * Playing one opens the radio bar at the bottom.
 */
const RadioView = () => {
    const stations = useStore(selectRadioStations);
    const { favorites, recent, playing, paused, playRadio, setRadioPaused, toggleFavorite } = useStore(useShallow((s) => ({
        favorites: s.radioFavorites,
        recent: s.radioRecent,
        playing: s.radioPlaying?.station,
        paused: s.radioPaused,
        playRadio: s.playRadio,
        setRadioPaused: s.setRadioPaused,
        toggleFavorite: s.toggleRadioFavorite,
    })));
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
    const [group, setGroup] = useState(() => (favorites.length ? 'Favorites' : 'All')); // All | Favorites
    const [genre, setGenre] = useState(null);
    const [source, setSource] = useState('All');
    const [sort, setSort] = useState('channel');
    const [query, setQuery] = useState('');
    const [shown, setShown] = useState(PAGE);
    const scrollRef = useRef(null);

    // SiriusXM channel details, and what each channel is playing (refreshed while this tab is open)
    const sxmVersion = useSyncExternalStore(subscribeSiriusXm, siriusXmVersion);
    const playsVersion = useSyncExternalStore(subscribeSxmNowPlaying, sxmNowPlayingVersion);
    const hasSxm = useMemo(() => stations.some(looksLikeSiriusXm), [stations]);
    useEffect(() => { if (hasSxm) loadSiriusXmChannels(); }, [hasSxm]);
    useEffect(() => (hasSxm ? startSxmNowPlaying() : undefined), [hasSxm]);

    // Per station: the name to show, and its SiriusXM channel number, genres and feed id
    const details = useMemo(() => {
        const map = new Map();
        for (const s of stations) {
            const channel = siriusXmChannelFor(s);
            const number = channel?.number != null && channel.number !== '' && Number.isFinite(Number(channel.number)) ? Number(channel.number) : null;
            map.set(s.url, { title: stationTitle(s.name), number, genres: channel?.genres || [], deeplink: channel?.deeplink || null });
        }
        return map;
    }, [stations, sxmVersion]); // eslint-disable-line react-hooks/exhaustive-deps
    const songOf = (s) => sxmNowPlayingFor(details.get(s.url)?.deeplink);

    const sources = useMemo(() => {
        const counts = new Map();
        for (const s of stations) counts.set(s.group, (counts.get(s.group) || 0) + 1);
        return [...counts];
    }, [stations]);
    const genres = useMemo(() => {
        const counts = new Map();
        for (const s of stations) for (const g of details.get(s.url)?.genres || []) counts.set(g, (counts.get(g) || 0) + 1);
        return [...counts].sort((a, b) => b[1] - a[1]);
    }, [stations, details]);

    const favoriteStations = useMemo(() => stations.filter((s) => favoriteSet.has(s.url)), [stations, favoriteSet]);
    const activeGroup = group === 'Favorites' && !favoriteStations.length ? 'All' : group;
    const activeSource = source !== 'All' && sources.some(([g]) => g === source) ? source : 'All';
    const activeGenre = genre && genres.some(([g]) => g === genre) ? genre : null;

    const visible = useMemo(() => {
        let base = activeGroup === 'Favorites' ? favoriteStations : stations;
        if (activeSource !== 'All') base = base.filter((s) => s.group === activeSource);
        if (activeGenre) base = base.filter((s) => details.get(s.url)?.genres.includes(activeGenre));
        const q = query.trim().toLowerCase();
        if (q) {
            base = base.filter((s) => {
                const song = songOf(s);
                return s.name.toLowerCase().includes(q) || s.group?.toLowerCase().includes(q)
                    || song?.title.toLowerCase().includes(q) || song?.artist.toLowerCase().includes(q);
            });
        }
        if (sort === 'name') {
            base = [...base].sort((a, b) => details.get(a.url).title.localeCompare(details.get(b.url).title, undefined, { numeric: true }));
        } else if (sort === 'channel') {
            // Numbered SiriusXM channels first, by number; the rest after them, in playlist order
            base = [...base].sort((a, b) => (details.get(a.url).number ?? Infinity) - (details.get(b.url).number ?? Infinity));
        }
        return base;
    }, [stations, favoriteStations, activeGroup, activeSource, activeGenre, query, sort, details, playsVersion]); // eslint-disable-line react-hooks/exhaustive-deps

    const recentStations = useMemo(() => {
        const byUrl = new Map(stations.map((s) => [s.url, s]));
        return recent.map((url) => byUrl.get(url)).filter(Boolean).slice(0, RECENT_SHOWN);
    }, [stations, recent]);
    const showRecent = recentStations.length > 0 && !query.trim() && activeGroup === 'All' && !activeGenre && activeSource === 'All';

    useEffect(() => { setShown(PAGE); scrollRef.current?.scrollTo({ top: 0 }); }, [activeGroup, activeGenre, activeSource, sort, query]);

    const onPlay = (station) => {
        if (playing?.url === station.url) setRadioPaused(!paused);
        else playRadio(station, visible);
    };
    const showAll = () => { setGroup('All'); setGenre(null); setSource('All'); setQuery(''); };

    const listTitle = activeGenre ? genreLabel(activeGenre) : activeGroup === 'Favorites' ? 'Favorites' : 'All stations';
    const sortLabel = SORTS.find(([id]) => id === sort)[1].toLowerCase();

    return (
        <div ref={scrollRef} className="h-full overflow-y-auto thin-scrollbar">
            <div className="sticky top-0 z-10 bg-tv-bg/95 backdrop-blur border-b border-tv-border">
                <div className="max-w-[1600px] mx-auto px-3 sm:px-6 pt-3 sm:pt-4 pb-2.5 flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 min-w-0">
                        <Radio size={20} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                        <h1 className="text-lg sm:text-xl font-bold text-tv-text">Radio</h1>
                        <span className="text-xs text-tv-subtle truncate flex-1 min-w-0">
                            {stations.length.toLocaleString()} {stations.length === 1 ? 'station' : 'stations'}
                        </span>
                        <div className="relative group w-full sm:w-80">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg pointer-events-none" size={16} aria-hidden="true" />
                            <input
                                type="search"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                                placeholder={hasSxm ? 'Search stations, artists, songs…' : 'Search stations…'}
                                aria-label="Search radio stations"
                                className="w-full bg-tv-field border border-tv-border rounded-lg py-2 pl-9 pr-8 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent outline-none transition placeholder:text-tv-subtle [&::-webkit-search-cancel-button]:hidden"
                            />
                            {query && (
                                <button onClick={() => setQuery('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-tv-subtle hover:text-tv-text">
                                    <X size={14} />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                        <nav aria-label="Radio category" className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
                            <Chip active={activeGroup === 'All' && !activeGenre} onClick={() => { setGroup('All'); setGenre(null); }}>All</Chip>
                            {favoriteStations.length > 0 && (
                                <Chip active={activeGroup === 'Favorites' && !activeGenre} onClick={() => { setGroup('Favorites'); setGenre(null); }}>
                                    <Star size={12} fill="currentColor" aria-hidden="true" /> Favorites <span className="opacity-70">{favoriteStations.length}</span>
                                </Chip>
                            )}
                            {genres.length > 0 && <span className="w-px bg-tv-border mx-1 flex-shrink-0" aria-hidden="true" />}
                            {genres.map(([g, n]) => (
                                <Chip key={g} active={activeGenre === g} onClick={() => setGenre(activeGenre === g ? null : g)}>
                                    {genreLabel(g)} <span className="opacity-70">{n}</span>
                                </Chip>
                            ))}
                        </nav>
                        {sources.length > 1 && (
                            <select value={activeSource} onChange={(e) => setSource(e.target.value)} aria-label="Source" className={`${selectClass} flex-shrink-0 w-32 sm:w-40 truncate`}>
                                <option value="All">All sources</option>
                                {sources.map(([g, n]) => <option key={g} value={g}>{g} · {n}</option>)}
                            </select>
                        )}
                    </div>
                </div>
            </div>

            <div className="max-w-[1600px] mx-auto px-1 sm:px-6 py-4 flex flex-col gap-5">
                {showRecent && (
                    <section aria-labelledby="radio-recent" className="flex flex-col gap-2.5 px-2 sm:px-0">
                        <h2 id="radio-recent" className="text-[0.8125rem] font-semibold text-tv-subtle">Jump back in</h2>
                        <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-2 px-2 sm:mx-0 sm:px-0 sm:flex-wrap">
                            {recentStations.map((s) => (
                                <RecentStation key={s.url} station={s} info={details.get(s.url)} playing={playing?.url === s.url} onPlay={() => onPlay(s)} />
                            ))}
                        </div>
                    </section>
                )}

                <section aria-labelledby="radio-list" className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-3 px-2 sm:px-0">
                        <h2 id="radio-list" className="text-[0.8125rem] font-semibold text-tv-subtle truncate">
                            {listTitle} <span className="font-normal">· {visible.length.toLocaleString()}<span className="hidden sm:inline"> · by {sortLabel}</span></span>
                        </h2>
                        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort stations" className={`${selectClass} flex-shrink-0`}>
                            {SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                        </select>
                    </div>

                    {visible.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 py-20 text-center">
                            <Radio size={28} className="text-tv-subtle" aria-hidden="true" />
                            <p className="text-sm font-semibold text-tv-text">{query.trim() ? `No stations match “${query.trim()}”` : 'No stations here'}</p>
                            <button onClick={query.trim() ? () => setQuery('') : showAll} className="text-xs font-semibold text-tv-accent-fg hover:underline">
                                {query.trim() ? 'Clear search' : 'Show all stations'}
                            </button>
                        </div>
                    ) : (
                        <>
                            <div className="grid gap-1 sm:gap-2 grid-cols-1 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
                                {visible.slice(0, shown).map((s) => (
                                    <StationCard
                                        key={s.url}
                                        station={s}
                                        info={details.get(s.url)}
                                        song={songOf(s)}
                                        playing={playing?.url === s.url}
                                        paused={paused}
                                        favorite={favoriteSet.has(s.url)}
                                        onPlay={() => onPlay(s)}
                                        onFavorite={() => toggleFavorite(s.url)}
                                    />
                                ))}
                            </div>
                            {visible.length > shown && (
                                <div className="flex justify-center pt-2">
                                    <button
                                        onClick={() => setShown((n) => n + PAGE)}
                                        className="px-4 py-2 rounded-lg bg-tv-field border border-tv-border text-xs font-semibold text-tv-text hover:bg-tv-hover"
                                    >
                                        Show more ({(visible.length - shown).toLocaleString()} left)
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                </section>
            </div>
        </div>
    );
};

export default RadioView;
