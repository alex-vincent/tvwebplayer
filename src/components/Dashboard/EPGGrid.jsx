import React, { useMemo, useEffect, useState, useCallback, useRef, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { Monitor, Clock, Star, Loader2, RefreshCw, AlertTriangle, SearchX } from 'lucide-react';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { loadEPG, findProgrammes, formatProgramTime } from '../../utils/xmltvParser';
import { uiScaleFactor } from '../../theme';
import SidebarToggle from '../Shared/SidebarToggle';

const OVERSCAN = 6; // extra rows rendered above/below the viewport
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SLOT = 30 * MINUTE; // one timeline column
const WINDOW_HOURS = 24; // how far ahead the guide shows
const WINDOW_MS = WINDOW_HOURS * HOUR;
const SLOT_COUNT = WINDOW_MS / SLOT;
const REFRESH_INTERVAL = 8 * HOUR;

/** Pixel sizes for the grid, scaled with the interface size setting (narrower on phones). */
const makeLayout = (scale, compact) => {
    const slotWidth = Math.round((compact ? 160 : 200) * scale);
    return {
        rowHeight: Math.round((compact ? 72 : 80) * scale),
        headerHeight: Math.round(56 * scale),
        channelWidth: Math.round((compact ? 140 : 220) * scale),
        slotWidth,
        pxPerMs: slotWidth / SLOT,
        timelineWidth: SLOT_COUNT * slotWidth,
    };
};

const EPGRow = memo(({ channel, programmes, isFavorite, isActive, now, windowStart, layout, onSelect, onToggleFavorite }) => {
    const windowEnd = windowStart + WINDOW_MS;
    const visible = programmes
        ? programmes.filter((p) => p.endMs > windowStart && p.startMs < windowEnd)
        : [];

    return (
        <div
            className="flex border-b border-tv-border/60 cursor-pointer group"
            style={{ width: layout.channelWidth + layout.timelineWidth, height: layout.rowHeight }}
            onClick={() => onSelect(channel)}
            aria-current={isActive || undefined}
        >
            {/* Channel cell - sticky to the left */}
            <div
                className="flex-shrink-0 bg-tv-surface group-hover:bg-tv-hover border-r border-tv-border sticky left-0 z-20 flex items-center gap-3 px-3 transition-colors"
                style={{ width: layout.channelWidth }}
            >
                {isActive && <span className="absolute left-0 inset-y-0 w-1 bg-tv-accent" aria-hidden="true" />}
                <div className="w-10 h-10 flex-shrink-0 rounded-md bg-tv-field items-center justify-center relative hidden sm:flex">
                    {channel.logo ? (
                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className="w-8 h-8 object-contain" />
                    ) : (
                        <Monitor size={16} className="text-tv-subtle" aria-hidden="true" />
                    )}
                </div>
                <span className="flex-1 min-w-0" title={channel.name}>
                    <span className={`block text-sm truncate ${isActive ? 'font-semibold text-tv-accent-fg' : 'font-medium text-tv-text'}`}>{channel.name}</span>
                    {isActive && <span className="block text-[0.6875rem] font-semibold uppercase tracking-wide text-tv-accent-fg/80">Watching</span>}
                </span>
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(channel.name); }}
                    aria-label={isFavorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                    aria-pressed={isFavorite}
                    className={`p-1.5 rounded-full hover:bg-tv-field transition focus-visible:opacity-100 ${isFavorite ? 'text-amber-500' : 'text-tv-subtle opacity-0 group-hover:opacity-100'}`}
                >
                    <Star size={15} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
            </div>

            {/* Programmes, positioned by time */}
            <div className="relative flex-shrink-0" style={{ width: layout.timelineWidth }}>
                {visible.length === 0 ? (
                    <div className="absolute inset-y-0 left-0 px-4 flex flex-col justify-center border-r border-tv-border/60 group-hover:bg-tv-hover/50" style={{ width: layout.slotWidth * 2 }}>
                        <p className="text-xs font-semibold text-tv-subtle truncate">No guide information</p>
                        <p className="text-[0.6875rem] text-tv-subtle/80 truncate">Select to watch live</p>
                    </div>
                ) : visible.map((p) => {
                    const start = Math.max(p.startMs, windowStart);
                    const end = Math.min(p.endMs, windowEnd);
                    const isCurrent = p.startMs <= now && p.endMs > now;
                    const progress = isCurrent ? Math.min(100, ((now - p.startMs) / (p.endMs - p.startMs)) * 100) : 0;
                    return (
                        <div
                            key={p.startMs}
                            title={[p.title, `${formatProgramTime(p.startMs)} - ${formatProgramTime(p.endMs)}`, p.description].filter(Boolean).join('\n')}
                            className={`absolute inset-y-0 px-3 flex flex-col justify-center border-r overflow-hidden transition-colors ${isCurrent
                                ? 'bg-tv-accent/15 border-tv-accent/25 group-hover:bg-tv-accent/25'
                                : 'border-tv-border/60 group-hover:bg-tv-hover/50'}`}
                            style={{ left: (start - windowStart) * layout.pxPerMs, width: Math.max(2, (end - start) * layout.pxPerMs) }}
                        >
                            <p className={`text-[0.8125rem] font-semibold truncate ${isCurrent ? 'text-tv-accent-fg' : 'text-tv-text'}`}>
                                {p.title || 'Untitled'}
                            </p>
                            <p className="text-[0.6875rem] text-tv-muted truncate mt-0.5">
                                {formatProgramTime(p.startMs)} - {formatProgramTime(p.endMs)}
                            </p>
                            {isCurrent && (
                                <div className="absolute left-0 right-0 bottom-0 h-0.5 bg-tv-accent/20" aria-hidden="true">
                                    <div className="h-full bg-tv-accent" style={{ width: `${progress}%` }} />
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
});

/**
 * activeChannel: the channel playing above the guide (highlighted and scrolled into view).
 * onSelect: what clicking a channel does; defaults to opening it.
 */
const EPGGrid = ({ activeChannel = null, onSelect }) => {
    const {
        channels,
        currentGroup,
        setSelectedChannel,
        searchQuery,
        favorites,
        toggleFavorite,
        xtreamCredentials,
        customEpgUrl,
        xmltvData,
        setXmltvData,
        uiScale,
    } = useStore(useShallow((s) => ({
        channels: s.channels,
        currentGroup: s.currentGroup,
        setSelectedChannel: s.setSelectedChannel,
        searchQuery: s.searchQuery,
        favorites: s.favorites,
        toggleFavorite: s.toggleFavorite,
        xtreamCredentials: s.xtreamCredentials,
        customEpgUrl: s.customEpgUrl,
        xmltvData: s.xmltvData,
        setXmltvData: s.setXmltvData,
        uiScale: s.uiScale,
    })));
    const [loadingEpg, setLoadingEpg] = useState(false);
    const [error, setError] = useState(null);
    const [now, setNow] = useState(() => Date.now());
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(800);
    const [viewportWidth, setViewportWidth] = useState(1024);
    const loadingRef = useRef(false);
    const scrollRef = useRef(null);
    const scrollFrame = useRef(0);

    const compact = viewportWidth < 640;
    const layout = useMemo(() => makeLayout(uiScaleFactor(uiScale), compact), [uiScale, compact]);
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

    const filteredChannels = useMemo(() => {
        let base = channels;
        if (currentGroup === 'Favorites') {
            base = channels.filter(c => favoriteSet.has(c.name));
        } else if (currentGroup !== 'All') {
            base = channels.filter(c => c.group === currentGroup);
        }

        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            base = base.filter(c =>
                c.name.toLowerCase().includes(q) ||
                (c.group && c.group.toLowerCase().includes(q))
            );
        }
        return base;
    }, [channels, currentGroup, favoriteSet, searchQuery]);

    // Custom EPG URL wins over the Xtream server's guide
    const epgUrl = useMemo(() => {
        if (customEpgUrl) return customEpgUrl;
        if (xtreamCredentials?.url) {
            return xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass);
        }
        return null;
    }, [customEpgUrl, xtreamCredentials]);

    const fetchEPG = useCallback(async (force = false) => {
        const { channels: allChannels, xmltvData: saved, xmltvLastRefresh } = useStore.getState();
        if (!epgUrl || allChannels.length === 0 || loadingRef.current) return;

        // Skip if we have recent data and not forcing
        if (!force && saved && xmltvLastRefresh && Date.now() - xmltvLastRefresh < REFRESH_INTERVAL) return;

        loadingRef.current = true;
        setLoadingEpg(true);
        setError(null);
        try {
            const data = await loadEPG(epgUrl, allChannels);
            setXmltvData(data, Date.now());
        } catch (err) {
            console.error('Failed to load EPG:', err);
            setError(`Couldn't load the guide: ${err.message || 'Unknown error'}`);
        } finally {
            loadingRef.current = false;
            setLoadingEpg(false);
        }
    }, [epgUrl, setXmltvData]);

    // Initial load, then check hourly whether the 8-hour refresh is due
    const hasChannels = channels.length > 0;
    useEffect(() => {
        if (!hasChannels) return;
        fetchEPG();
        const interval = setInterval(() => fetchEPG(), HOUR);
        return () => clearInterval(interval);
    }, [hasChannels, fetchEPG]);

    // Keep "now" current
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), MINUTE);
        return () => clearInterval(timer);
    }, []);

    // Track viewport size for row virtualization and the phone layout
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const measure = () => {
            setViewportHeight(el.clientHeight);
            setViewportWidth(el.clientWidth);
        };
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        measure();
        return () => observer.disconnect();
    }, []);

    // Back to the top-left when the list changes
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = 0;
            scrollRef.current.scrollLeft = 0;
        }
        setScrollTop(0);
    }, [currentGroup, searchQuery]);

    // Keep the playing channel's row in view
    const isActiveChannel = useCallback((c) => !!activeChannel && (c === activeChannel ||
        (c.url ? c.url === activeChannel.url : c.name === activeChannel.name)), [activeChannel]);
    const activeIndex = useMemo(() => filteredChannels.findIndex(isActiveChannel), [filteredChannels, isActiveChannel]);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || activeIndex < 0) return;
        const rowTop = layout.headerHeight + activeIndex * layout.rowHeight;
        const inView = rowTop >= el.scrollTop + layout.headerHeight &&
            rowTop + layout.rowHeight <= el.scrollTop + el.clientHeight;
        if (!inView) {
            el.scrollTop = Math.max(0, rowTop - layout.headerHeight - (el.clientHeight - layout.headerHeight - layout.rowHeight) / 2);
        }
    }, [activeIndex, layout, currentGroup, searchQuery]);

    const handleScroll = (e) => {
        const top = e.currentTarget.scrollTop;
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = requestAnimationFrame(() => setScrollTop(top));
    };

    // The timeline starts at the current half hour and runs WINDOW_HOURS ahead
    const windowStart = Math.floor(now / SLOT) * SLOT;
    const slots = useMemo(() => Array.from({ length: SLOT_COUNT }, (_, i) => {
        const time = new Date(windowStart + i * SLOT);
        const label = time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        // Show the day when the timeline crosses midnight
        const isMidnight = time.getHours() === 0 && time.getMinutes() === 0;
        return { label, day: isMidnight ? time.toLocaleDateString([], { weekday: 'short' }) : null };
    }), [windowStart]);

    // Only render the rows in (or near) the viewport
    const total = filteredChannels.length;
    const rowsScrollTop = Math.max(0, scrollTop - layout.headerHeight);
    const startIndex = Math.min(total, Math.max(0, Math.floor(rowsScrollTop / layout.rowHeight) - OVERSCAN));
    const endIndex = Math.min(total, Math.ceil((rowsScrollTop + viewportHeight) / layout.rowHeight) + OVERSCAN);
    const visibleChannels = filteredChannels.slice(startIndex, endIndex);
    const nowOffset = layout.channelWidth + (now - windowStart) * layout.pxPerMs;

    return (
        <div className="flex flex-col h-full bg-tv-bg">
            {error && (
                <div role="alert" className="flex items-center gap-2 bg-red-500/10 border-b border-red-500/25 px-4 py-2 text-sm text-tv-danger">
                    <AlertTriangle size={16} className="flex-shrink-0" aria-hidden="true" />
                    <span className="flex-1">{error}</span>
                    <button onClick={() => fetchEPG(true)} className="font-medium underline underline-offset-2 hover:no-underline">Retry</button>
                </div>
            )}

            <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-auto epg-grid-container custom-scrollbar">
                <div className="relative" style={{ width: layout.channelWidth + layout.timelineWidth }}>
                    {/* Timeline header - sticky to the top, scrolls sideways with the grid */}
                    <div className="flex sticky top-0 z-30 bg-tv-surface border-b border-tv-border" style={{ height: layout.headerHeight }}>
                        <div
                            className="flex-shrink-0 px-4 border-r border-tv-border flex items-center gap-2 sticky left-0 z-40 bg-tv-surface"
                            style={{ width: layout.channelWidth }}
                        >
                            <SidebarToggle className="lg:hidden -ml-2" />
                            {loadingEpg
                                ? <Loader2 className="animate-spin text-tv-accent-fg" size={16} aria-hidden="true" />
                                : <Clock size={16} className="text-tv-accent-fg flex-shrink-0 hidden sm:block" aria-hidden="true" />}
                            <div className="min-w-0">
                                <p className="font-semibold text-sm text-tv-text truncate">{searchQuery ? 'Search' : currentGroup}</p>
                                <p className="text-[0.6875rem] text-tv-subtle truncate">
                                    {loadingEpg ? 'Updating guide…' : `${total.toLocaleString()} channels`}
                                </p>
                            </div>
                            {epgUrl && (
                                <button
                                    onClick={() => fetchEPG(true)}
                                    disabled={loadingEpg}
                                    className="ml-auto p-1.5 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors disabled:opacity-50"
                                    aria-label="Refresh guide"
                                    title="Refresh guide"
                                >
                                    <RefreshCw size={14} className={loadingEpg ? 'animate-spin' : ''} />
                                </button>
                            )}
                        </div>
                        {slots.map((slot, i) => (
                            <div
                                key={i}
                                className="flex-shrink-0 px-3 flex items-center gap-2 text-sm font-medium text-tv-muted border-r border-tv-border/60"
                                style={{ width: layout.slotWidth }}
                            >
                                {slot.day && <span className="text-[0.6875rem] font-semibold uppercase text-tv-accent-fg">{slot.day}</span>}
                                {slot.label}
                            </div>
                        ))}
                        {/* "Now" marker in the header */}
                        <div className="absolute bottom-0 w-0.5 h-2 bg-red-500 pointer-events-none" style={{ left: nowOffset - 1 }} aria-hidden="true" />
                    </div>

                    {total === 0 ? (
                        <div className="sticky left-0 flex flex-col h-64 items-center justify-center gap-2 text-tv-subtle text-sm" style={{ width: viewportWidth }}>
                            <SearchX size={28} aria-hidden="true" />
                            {currentGroup === 'Favorites' && !searchQuery
                                ? 'No favorites yet. Use the star next to a channel to add one.'
                                : 'No channels match this category or search.'}
                        </div>
                    ) : (
                        <div className="relative" style={{ height: total * layout.rowHeight }}>
                            <div style={{ height: startIndex * layout.rowHeight }} />
                            {visibleChannels.map((channel, i) => (
                                <EPGRow
                                    key={`${channel.id || channel.name}-${startIndex + i}`}
                                    channel={channel}
                                    programmes={findProgrammes(xmltvData, channel)}
                                    isFavorite={favoriteSet.has(channel.name)}
                                    isActive={startIndex + i === activeIndex}
                                    now={now}
                                    windowStart={windowStart}
                                    layout={layout}
                                    onSelect={onSelect || setSelectedChannel}
                                    onToggleFavorite={toggleFavorite}
                                />
                            ))}
                            {/* "Now" line */}
                            <div
                                className="absolute top-0 bottom-0 w-0.5 bg-red-500/70 z-10 pointer-events-none"
                                style={{ left: nowOffset - 1 }}
                                aria-hidden="true"
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default EPGGrid;
