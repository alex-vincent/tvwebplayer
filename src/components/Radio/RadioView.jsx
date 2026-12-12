import React, { useMemo, useRef, useState, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { Radio, Search, X, Star, Play, Pause } from 'lucide-react';
import { useSiriusXmLogo } from './useSiriusXmLogo';
import { stationLogos, rememberSiriusXmLogo } from '../../utils/siriusxm';

const PAGE = 240; // stations drawn at a time; big providers list thousands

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
        className={`flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold transition border ${active
            ? 'bg-tv-accent text-tv-on-accent border-transparent'
            : 'bg-tv-field text-tv-muted border-tv-border hover:text-tv-text hover:bg-tv-hover'}`}
    >
        {children}
    </button>
);

const StationCard = ({ station, playing, paused, favorite, onPlay, onFavorite }) => (
    <div
        className={`group relative flex items-center gap-3 p-2 pr-2.5 rounded-xl border transition ${playing
            ? 'bg-tv-hover border-tv-accent/60'
            : 'bg-tv-surface border-tv-border hover:bg-tv-hover hover:border-tv-border'}`}
    >
        <button
            onClick={onPlay}
            aria-label={playing && !paused ? `Pause ${station.name}` : `Play ${station.name}`}
            title={station.name}
            className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent"
        />
        <span className="relative w-12 h-12 flex-shrink-0 pointer-events-none">
            <StationLogo station={station} className="w-12 h-12 rounded-lg" />
            <span className={`absolute inset-0 rounded-lg flex items-center justify-center bg-black/55 text-white transition ${playing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                {playing && !paused
                    ? <><EqBars className="group-hover:hidden" /><Pause size={18} className="hidden group-hover:block" fill="currentColor" /></>
                    : <Play size={18} fill="currentColor" />}
            </span>
        </span>
        <span className="flex-1 min-w-0 pointer-events-none">
            <span className={`block text-sm font-semibold truncate ${playing ? 'text-tv-accent-fg' : 'text-tv-text'}`}>{station.name}</span>
            <span className="block text-xs text-tv-subtle truncate">{station.group}</span>
        </span>
        <button
            onClick={onFavorite}
            aria-label={favorite ? `Remove ${station.name} from favorites` : `Add ${station.name} to favorites`}
            aria-pressed={favorite}
            className={`relative p-1.5 rounded-lg flex-shrink-0 transition hover:bg-tv-field ${favorite ? 'text-yellow-400' : 'text-tv-subtle opacity-100 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
        >
            <Star size={16} fill={favorite ? 'currentColor' : 'none'} />
        </button>
    </div>
);

/**
 * Radio tab: the provider's radio stations (and radio/music categories from Live TV),
 * by category, with favorites and search. Playing one opens the radio bar at the bottom.
 */
const RadioView = () => {
    const stations = useStore(selectRadioStations);
    const { favorites, playing, paused, playRadio, setRadioPaused, toggleFavorite } = useStore(useShallow((s) => ({
        favorites: s.radioFavorites,
        playing: s.radioPlaying?.station,
        paused: s.radioPaused,
        playRadio: s.playRadio,
        setRadioPaused: s.setRadioPaused,
        toggleFavorite: s.toggleRadioFavorite,
    })));
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
    const [group, setGroup] = useState(() => (favorites.length ? 'Favorites' : 'All'));
    const [query, setQuery] = useState('');
    const [shown, setShown] = useState(PAGE);
    const scrollRef = useRef(null);

    const groups = useMemo(() => {
        const counts = new Map();
        for (const s of stations) counts.set(s.group, (counts.get(s.group) || 0) + 1);
        return [...counts];
    }, [stations]);

    const favoriteStations = useMemo(() => stations.filter((s) => favoriteSet.has(s.url)), [stations, favoriteSet]);
    const activeGroup = group === 'Favorites' && !favoriteStations.length ? 'All' : group;

    const visible = useMemo(() => {
        let base = activeGroup === 'All' ? stations
            : activeGroup === 'Favorites' ? favoriteStations
                : stations.filter((s) => s.group === activeGroup);
        const q = query.trim().toLowerCase();
        if (q) base = base.filter((s) => s.name.toLowerCase().includes(q) || s.group?.toLowerCase().includes(q));
        return base;
    }, [stations, favoriteStations, activeGroup, query]);

    useEffect(() => { setShown(PAGE); scrollRef.current?.scrollTo({ top: 0 }); }, [activeGroup, query]);

    const onPlay = (station) => {
        if (playing?.url === station.url) setRadioPaused(!paused);
        else playRadio(station, visible);
    };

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
                        <div className="relative group w-full sm:w-72">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg pointer-events-none" size={16} aria-hidden="true" />
                            <input
                                type="search"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                                placeholder="Search stations…"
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

                    <nav aria-label="Radio category" className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
                        <Chip active={activeGroup === 'All'} onClick={() => setGroup('All')}>All {stations.length}</Chip>
                        {favoriteStations.length > 0 && (
                            <Chip active={activeGroup === 'Favorites'} onClick={() => setGroup('Favorites')}>
                                <Star size={12} fill="currentColor" aria-hidden="true" /> Favorites {favoriteStations.length}
                            </Chip>
                        )}
                        {groups.length > 1 && <span className="w-px bg-tv-border mx-1 flex-shrink-0" aria-hidden="true" />}
                        {groups.length > 1 && groups.map(([g, n]) => (
                            <Chip key={g} active={activeGroup === g} onClick={() => setGroup(g)}>{g} {n}</Chip>
                        ))}
                    </nav>
                </div>
            </div>

            <div className="max-w-[1600px] mx-auto px-3 sm:px-6 py-4">
                {visible.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 py-20 text-center">
                        <Radio size={28} className="text-tv-subtle" aria-hidden="true" />
                        <p className="text-sm font-semibold text-tv-text">No stations match “{query}”</p>
                        <button onClick={() => setQuery('')} className="text-xs font-semibold text-tv-accent-fg hover:underline">Clear search</button>
                    </div>
                ) : (
                    <>
                        <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                            {visible.slice(0, shown).map((s) => (
                                <StationCard
                                    key={s.url}
                                    station={s}
                                    playing={playing?.url === s.url}
                                    paused={paused}
                                    favorite={favoriteSet.has(s.url)}
                                    onPlay={() => onPlay(s)}
                                    onFavorite={() => toggleFavorite(s.url)}
                                />
                            ))}
                        </div>
                        {visible.length > shown && (
                            <div className="flex justify-center pt-4">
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
            </div>
        </div>
    );
};

export default RadioView;
