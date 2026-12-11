import React, { useMemo, useEffect, useState, useCallback, useRef, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../store/useStore';
import { Monitor, Clock, Star, Loader2, RefreshCw, AlertTriangle, SearchX, X } from 'lucide-react';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { loadEPG, findProgrammes, formatProgramTime } from '../../utils/xmltvParser';
import { uiScaleFactor } from '../../theme';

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
        channelWidth: Math.round((compact ? 160 : 220) * scale),
        compact,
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
            className="flex cursor-pointer group"
            style={{ width: layout.channelWidth + layout.timelineWidth, height: layout.rowHeight }}
            onClick={() => onSelect(channel)}
            aria-current={isActive || undefined}
        >
            {/* Channel cell - sticky to the left */}
            <div
                className={`flex-shrink-0 sticky left-0 z-20 flex items-center ${layout.compact ? 'gap-2 px-2' : 'gap-3 px-3'} bg-tv-surface`}
                style={{ width: layout.channelWidth }}
            >
                {/* Hover/selected highlight: an inset rounded block, the same shape as the programme blocks beside it */}
                <span
                    className={`absolute inset-y-1 left-1 right-0.5 rounded-lg transition-colors ${isActive ? 'bg-tv-hover' : 'group-hover:bg-tv-field'}`}
                    aria-hidden="true"
                />
                <div className={`${layout.compact ? 'w-7 h-7 rounded-md' : 'w-10 h-10 rounded-lg'} flex-shrink-0 bg-tv-field flex items-center justify-center relative`}>
                    {channel.logo ? (
                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className={`${layout.compact ? 'w-6 h-6' : 'w-8 h-8'} object-contain`} />
                    ) : (
                        <Monitor size={layout.compact ? 13 : 16} className="text-tv-subtle" aria-hidden="true" />
                    )}
                </div>
                <span className="relative flex-1 min-w-0" title={channel.name}>
                    {/* Phones: the name may wrap to a second line rather than cut off early */}
                    <span className={`block ${layout.compact ? 'text-[0.8125rem] leading-tight line-clamp-2 break-words' : 'text-sm truncate'} ${isActive ? 'font-semibold text-tv-text' : 'text-tv-muted'}`}>{channel.name}</span>
                    {isActive && <span className="flex items-center gap-1.5 text-xs text-tv-subtle"><span className="w-1.5 h-1.5 rounded-full bg-tv-live" aria-hidden="true" />Watching</span>}
                </span>
                {/* Phones have no hover, so the star shows (and takes room) only on favorites */}
                {(!layout.compact || isFavorite) && <button
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(channel.name); }}
                    aria-label={isFavorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                    aria-pressed={isFavorite}
                    className={`relative ${layout.compact ? 'p-1 -mr-1' : 'p-1.5'} flex-shrink-0 rounded-full hover:bg-tv-hover transition focus-visible:opacity-100 ${isFavorite ? 'text-amber-500' : 'text-tv-subtle opacity-0 group-hover:opacity-100'}`}
                >
                    <Star size={layout.compact ? 13 : 15} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>}
            </div>

            {/* Programmes, positioned by time */}
            <div className="relative flex-shrink-0" style={{ width: layout.timelineWidth }}>
                {visible.length === 0 ? (
                    <div className="absolute inset-y-1 left-0.5 px-3 flex flex-col justify-center rounded-lg group-hover:bg-tv-field" style={{ width: layout.slotWidth * 2 - 4 }}>
                        <p className="text-[0.8125rem] text-tv-subtle truncate">No guide information</p>
                        <p className="text-xs text-tv-subtle truncate">Select to watch live</p>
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
                            className={`absolute inset-y-1 px-3 flex flex-col justify-center rounded-lg overflow-hidden transition-colors ${isCurrent
                                ? 'bg-tv-hover'
                                : 'bg-tv-field group-hover:bg-tv-hover/70'}`}
                            style={{ left: (start - windowStart) * layout.pxPerMs + 2, width: Math.max(2, (end - start) * layout.pxPerMs - 4) }}
                        >
                            <p className={`text-[0.8125rem] truncate ${isCurrent ? 'font-medium text-tv-text' : 'text-tv-muted'}`}>
                                {p.title || 'Untitled'}
                            </p>
                            <p className="text-xs text-tv-subtle tabular-nums truncate mt-0.5">
                                {formatProgramTime(p.startMs)} - {formatProgramTime(p.endMs)}
                            </p>
                            {isCurrent && (
                                <div className="absolute left-0 right-0 bottom-0 h-0.5 bg-tv-text/10" aria-hidden="true">
                                    <div className="h-full bg-tv-text/60" style={{ width: `${progress}%` }} />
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
        setSearchQuery,
        favorites,
        toggleFavorite,
        xtreamCredentials,
        customEpgUrl,
        xmltvData,
        setXmltvData,
        uiScale,
    } = useStore(useShallow((s) => ({
        channels: selectVisibleChannels(s),
        currentGroup: s.currentGroup,
        setSelectedChannel: s.setSelectedChannel,
        searchQuery: s.searchQuery,
        setSearchQuery: s.setSearchQuery,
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

    const filteredChannels = useMemo(
        () => filterGuideChannels(channels, currentGroup, favoriteSet, searchQuery),
        [channels, currentGroup, favoriteSet, searchQuery]
    );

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
        <div className="flex flex-col h-full bg-tv-surface">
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
                    <div className="flex sticky top-0 z-30 bg-tv-surface" style={{ height: layout.headerHeight }}>
                        <div
                            className="flex-shrink-0 px-4 flex items-center gap-2 sticky left-0 z-40 bg-tv-surface"
                            style={{ width: layout.channelWidth }}
                        >
                            {loadingEpg
                                ? <Loader2 className="animate-spin text-tv-subtle" size={16} aria-hidden="true" />
                                : <Clock size={16} className="text-tv-subtle flex-shrink-0 hidden sm:block" aria-hidden="true" />}
                            <div className="min-w-0">
                                <p className="font-semibold text-sm text-tv-text truncate" title={searchQuery || currentGroup}>{searchQuery ? `“${searchQuery}”` : currentGroup}</p>
                                <p className="text-xs text-tv-subtle truncate">
                                    {loadingEpg ? 'Updating guide…' : `${total.toLocaleString()} channels`}
                                </p>
                            </div>
                            {/* A search from the top bar filters the guide; this is where it's cleared */}
                            {searchQuery && (
                                <button
                                    onClick={() => setSearchQuery('')}
                                    className={`ml-auto p-1.5 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors`}
                                    aria-label="Clear search"
                                    title="Clear search"
                                >
                                    <X size={14} />
                                </button>
                            )}
                            {epgUrl && (
                                <button
                                    onClick={() => fetchEPG(true)}
                                    disabled={loadingEpg}
                                    className={`${searchQuery ? '' : 'ml-auto '}p-1.5 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors disabled:opacity-50`}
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
                                className="flex-shrink-0 px-3 flex items-center gap-2 text-[0.8125rem] text-tv-subtle tabular-nums"
                                style={{ width: layout.slotWidth }}
                            >
                                {slot.day && <span className="font-medium text-tv-text">{slot.day}</span>}
                                {slot.label}
                            </div>
                        ))}
                        {/* "Now" marker in the header */}
                        <div className="absolute -bottom-1 w-2 h-2 rounded-full bg-tv-live pointer-events-none z-10" style={{ left: nowOffset - 4 }} aria-hidden="true" />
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
                                className="absolute top-0 bottom-0 w-px bg-tv-live z-10 pointer-events-none"
                                style={{ left: nowOffset }}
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
