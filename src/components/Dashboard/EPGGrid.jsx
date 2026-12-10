import React, { useMemo, useEffect, useState, useCallback, useRef, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { Monitor, Clock, Star, Loader2, RefreshCw } from 'lucide-react';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { loadEPG, findProgrammes, getCurrentAndNextProgram, formatProgramTime } from '../../utils/xmltvParser';

const ROW_HEIGHT = 80; // matches h-20
const OVERSCAN = 6; // extra rows rendered above/below the viewport
const HOUR = 60 * 60 * 1000;
const REFRESH_INTERVAL = 8 * HOUR;

const EPGRow = memo(({ channel, programmes, isFavorite, now, onSelect, onToggleFavorite }) => {
    const { current, next } = getCurrentAndNextProgram(programmes, now);

    return (
        <div
            className="h-20 flex min-w-max border-b border-gray-800/30 cursor-pointer group"
            onClick={() => onSelect(channel)}
        >
            {/* Channel cell - sticky to the left */}
            <div className="w-[200px] flex-shrink-0 bg-tv-surface group-hover:bg-gray-800 border-r border-gray-800 sticky left-0 z-20 flex items-center gap-3 px-4 shadow-xl transition-colors">
                <div className="flex-shrink-0 relative">
                    {channel.logo ? (
                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className="w-8 h-8 object-contain rounded" />
                    ) : (
                        <Monitor size={16} className="text-gray-500" />
                    )}
                    {isFavorite && (
                        <Star size={8} className="absolute -top-1 -right-1 text-yellow-400 fill-yellow-400" />
                    )}
                </div>
                <span className="text-sm font-medium truncate flex-1">{channel.name}</span>
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(channel.name); }}
                    className={`opacity-0 group-hover:opacity-100 p-1.5 rounded-full hover:bg-gray-700 transition-all ${isFavorite ? 'opacity-100 text-yellow-400' : 'text-gray-500'}`}
                >
                    <Star size={14} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
            </div>

            {/* Programmes */}
            <div className="flex group-hover:bg-white/5 transition-colors">
                {current ? (
                    <div className="min-w-[350px] max-w-[350px] bg-tv-accent/5 border-r border-tv-accent/10 p-4 flex flex-col justify-center">
                        <p className="text-xs font-bold text-tv-accent truncate uppercase tracking-tight">
                            {current.title || 'Live Broadcast'}
                        </p>
                        <p className="text-[10px] text-gray-500 line-clamp-1 mt-1 leading-relaxed">
                            {current.description || `${formatProgramTime(current.startMs)} - ${formatProgramTime(current.endMs)}`}
                        </p>
                    </div>
                ) : (
                    <div className="min-w-[350px] p-4 flex flex-col justify-center border-r border-gray-800/20">
                        <p className="text-xs font-bold text-gray-700 truncate tracking-tight">NO GUIDE DATA</p>
                        <p className="text-[10px] text-gray-800 truncate">Program information unavailable</p>
                    </div>
                )}
                {next && (
                    <div className="min-w-[450px] max-w-[450px] p-4 flex flex-col justify-center border-r border-gray-800/20">
                        <p className="text-xs font-bold text-white/90 truncate uppercase tracking-tight">
                            NEXT: {next.title || 'Upcoming'}
                        </p>
                        <p className="text-[10px] text-gray-500 truncate mt-1">
                            {formatProgramTime(next.startMs)} - {formatProgramTime(next.endMs)}
                        </p>
                    </div>
                )}
                <div className="min-w-[600px] p-4 flex items-center border-r border-gray-800/20">
                    <div className="h-1 w-full bg-gray-800/20 rounded-full overflow-hidden">
                        <div className="h-full bg-gray-800/40 w-1/3" />
                    </div>
                </div>
            </div>
        </div>
    );
});

const EPGGrid = () => {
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
        setXmltvData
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
    })));
    const [loadingEpg, setLoadingEpg] = useState(false);
    const [error, setError] = useState(null);
    const [now, setNow] = useState(() => Date.now());
    const [scrollTop, setScrollTop] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(800);
    const loadingRef = useRef(false);
    const scrollRef = useRef(null);
    const scrollFrame = useRef(0);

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
            setError(`Failed to load EPG data: ${err.message || 'Unknown error occurred'}. Please try refreshing manually.`);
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

    // Keep "now playing" current
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
        return () => clearInterval(timer);
    }, []);

    // Track viewport height for row virtualization
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
        observer.observe(el);
        setViewportHeight(el.clientHeight);
        return () => observer.disconnect();
    }, []);

    // Back to the top when the list changes
    useEffect(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        setScrollTop(0);
    }, [currentGroup, searchQuery]);

    const handleScroll = (e) => {
        const top = e.currentTarget.scrollTop;
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = requestAnimationFrame(() => setScrollTop(top));
    };

    // Timeline for the next 4 hours
    const hours = useMemo(() => Array.from({ length: 8 }, (_, i) => {
        const time = new Date(now);
        time.setMinutes(0, 0, 0);
        time.setHours(time.getHours() + Math.floor(i / 2));
        if (i % 2 !== 0) time.setMinutes(30);
        return time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }), [Math.floor(now / (30 * 60 * 1000))]); // eslint-disable-line react-hooks/exhaustive-deps

    // Only render the rows in (or near) the viewport
    const total = filteredChannels.length;
    const startIndex = Math.min(total, Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
    const endIndex = Math.min(total, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
    const visibleChannels = filteredChannels.slice(startIndex, endIndex);

    return (
        <div className="flex flex-col h-full bg-tv-bg">
            {/* Timeline Header */}
            <div className="flex bg-tv-surface border-b border-gray-800">
                <div className="w-[200px] flex-shrink-0 p-4 border-r border-gray-800 flex items-center gap-2 font-bold text-tv-accent">
                    {loadingEpg ? <Loader2 className="animate-spin" size={16} /> : <Clock size={16} />}
                    <span>Timeline</span>
                    {epgUrl && (
                        <button
                            onClick={() => fetchEPG(true)}
                            disabled={loadingEpg}
                            className="ml-auto p-1.5 rounded hover:bg-gray-800 transition-colors disabled:opacity-50"
                            title="Refresh EPG"
                        >
                            <RefreshCw size={14} className={loadingEpg ? 'animate-spin' : ''} />
                        </button>
                    )}
                </div>
                <div className="flex flex-1 overflow-x-hidden">
                    {hours.map((time) => (
                        <div key={time} className="min-w-[200px] p-4 text-sm font-medium text-gray-400 border-r border-gray-800/50">
                            {time}
                        </div>
                    ))}
                </div>
            </div>

            {error && (
                <div className="bg-red-500/10 border-b border-red-500/20 px-4 py-2 text-sm text-red-400">
                    {error}
                </div>
            )}

            {/* Grid Content */}
            <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-auto epg-grid-container custom-scrollbar">
                {total === 0 ? (
                    <div className="flex h-64 items-center justify-center text-gray-600 italic">
                        No channels matching search or group found.
                    </div>
                ) : (
                    <div className="min-w-max relative" style={{ height: total * ROW_HEIGHT }}>
                        <div style={{ height: startIndex * ROW_HEIGHT }} />
                        {visibleChannels.map((channel, i) => (
                            <EPGRow
                                key={`${channel.id || channel.name}-${startIndex + i}`}
                                channel={channel}
                                programmes={findProgrammes(xmltvData, channel)}
                                isFavorite={favoriteSet.has(channel.name)}
                                now={now}
                                onSelect={setSelectedChannel}
                                onToggleFavorite={toggleFavorite}
                            />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default EPGGrid;
