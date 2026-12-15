import React, { useMemo, useEffect, useState, useCallback, useRef, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../store/useStore';
import { Monitor, Clock, Star, Loader2, RefreshCw, AlertTriangle, SearchX, X, History, ChevronDown } from 'lucide-react';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import { loadEPG, findProgrammes, formatProgramTime, formatEpgProgress } from '../../utils/xmltvParser';
import EpgSweep from '../Shared/EpgSweep';
import ReplayPicker from './ReplayPicker';
import ProgrammeDetails from './ProgrammeDetails';
import { catchupDays } from '../../utils/catchup';
import { uiScaleFactor } from '../../theme';

const OVERSCAN = 6; // extra rows rendered above/below the viewport
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SLOT = 30 * MINUTE; // one timeline column
const WINDOW_HOURS = 24; // how far ahead the guide shows
const WINDOW_MS = WINDOW_HOURS * HOUR;
// The guide starts at the current half hour; earlier programmes on channels with catch-up are
// played from the replay badge on their logo (see ReplayPicker)
const SLOT_COUNT = WINDOW_MS / SLOT;
const REFRESH_INTERVAL = 8 * HOUR;

/** Pixel sizes for the grid, scaled with the interface size setting (narrower on phones). */
const makeLayout = (scale, compact, slotCount) => {
    const slotWidth = Math.round((compact ? 160 : 200) * scale);
    return {
        rowHeight: Math.round((compact ? 72 : 80) * scale),
        headerHeight: Math.round(56 * scale),
        channelWidth: Math.round((compact ? 160 : 220) * scale),
        compact,
        slotWidth,
        pxPerMs: slotWidth / SLOT,
        timelineWidth: slotCount * slotWidth,
    };
};

/** A channel's programmes within the timeline. */
const programmesIn = (programmes, windowStart, windowEnd) =>
    (programmes ? programmes.filter((p) => p.endMs > windowStart && p.startMs < windowEnd) : []);

/** The programme a time falls in, else the one nearest before it (or the first). */
const programmeAt = (list, at) => list.find((p) => p.startMs <= at && p.endMs > at)
    || list.findLast((p) => p.startMs <= at) || list[0] || null;

// Where the guide was when you left it (for another tab, say), to open there again:
// { key: the list it showed, top, left, active: the channel playing then }
let lastPlace = null;

const CELL_RING = 'ring-2 ring-inset ring-tv-accent';

/**
 * replaying: the channel is playing a catch-up replay, not live.
 * inFavorites: the guide is listing favorites, so every row is one and the star needn't mark it.
 * pickerOpen: this channel's replay panel is open. onOpenReplays(channel, badge): opens it.
 * cursorAt: the keyboard's place when it's on this row: a time, 'channel' (its name), or undefined.
 * openStart: the start of the programme whose details are open. onOpenProgramme(channel, programme, anchor).
 */
const EPGRow = memo(({ channel, index, programmes, isFavorite, inFavorites, isActive, replaying, pickerOpen, cursorAt, openStart, now, windowStart, windowEnd, layout, onSelect, onToggleFavorite, onOpenReplays, onOpenProgramme }) => {
    // Favorites keep their star showing, except in the Favorites list. Phones have no hover to show it on,
    // so there every channel has one.
    const starShown = layout.compact || (isFavorite && !inFavorites);
    const visible = programmesIn(programmes, windowStart, windowEnd);
    const onRow = cursorAt !== undefined;
    const cursorProgramme = typeof cursorAt === 'number' ? programmeAt(visible, cursorAt) : null;
    // The star and replay badge are in the Tab order only on the keyboard's row: one per channel would be endless
    const badgeTab = onRow ? 0 : -1;
    // Text in a programme's block stays in view while the block is scrolled partly under the channel names
    const stickyText = { left: layout.channelWidth + 12 };

    return (
        <div
            className="flex cursor-pointer group"
            style={{ width: layout.channelWidth + layout.timelineWidth, height: layout.rowHeight }}
            onClick={() => onSelect(channel)}
            role="row"
            aria-rowindex={index + 1}
            aria-current={isActive || undefined}
        >
            {/* Channel cell - sticky to the left */}
            <div
                role="rowheader"
                id={`guide-${index}-channel`}
                className={`group/ch flex-shrink-0 sticky left-0 z-20 flex items-center ${layout.compact ? 'gap-2 px-2' : 'gap-3 px-3'} bg-tv-surface`}
                style={{ width: layout.channelWidth }}
            >
                {/* Hover/selected highlight: an inset rounded block, the same shape as the programme blocks beside it */}
                <span
                    className={`absolute inset-y-1 left-1 right-0.5 rounded-lg transition-colors ${isActive ? 'bg-tv-hover' : 'group-hover:bg-tv-field'} ${cursorAt === 'channel' || (onRow && !cursorProgramme && visible.length > 0) ? CELL_RING : ''}`}
                    aria-hidden="true"
                />
                <div className={`${layout.compact ? 'w-7 h-7 rounded-md' : 'w-10 h-10 rounded-lg'} flex-shrink-0 bg-tv-field flex items-center justify-center relative`}>
                    {channel.logo ? (
                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className={`${layout.compact ? 'w-6 h-6' : 'w-8 h-8'} object-contain`} />
                    ) : (
                        <Monitor size={layout.compact ? 13 : 16} className="text-tv-subtle" aria-hidden="true" />
                    )}
                    {/* Favorite star: a badge on the logo's corner, so it takes no room from the name.
                        It shows while the pointer is over this cell, and always on favorites (but not
                        in the Favorites list). Phones have no hover, so there it always shows, dimmed. */}
                    <button
                        tabIndex={badgeTab}
                        onClick={(e) => { e.stopPropagation(); onToggleFavorite(channel.name); }}
                        aria-label={isFavorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                        aria-pressed={isFavorite}
                        className={`absolute ${layout.compact ? '-top-1.5 -right-1.5 w-4 h-4 before:-inset-2' : '-top-1.5 -right-1.5 w-[1.125rem] h-[1.125rem] before:-inset-1.5'} flex items-center justify-center rounded-full bg-tv-surface transition before:absolute focus-visible:opacity-100 ${isFavorite ? 'text-amber-500' : `text-tv-subtle hover:text-tv-text ${layout.compact ? 'opacity-70' : ''}`} ${starShown ? '' : 'opacity-0 group-hover/ch:opacity-100'}`}
                    >
                        <Star size={layout.compact ? 9 : 11} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={2.25} />
                    </button>
                    {/* Replay badge, on the logo's other corner: the channel keeps a catch-up archive,
                        and this lists its earlier programmes to play. Always shown on those channels. */}
                    {catchupDays(channel) > 0 && <button
                        tabIndex={badgeTab}
                        onClick={(e) => { e.stopPropagation(); onOpenReplays(channel, e.currentTarget); }}
                        aria-label={`Replay earlier programmes on ${channel.name}`}
                        data-replay-badge
                        aria-haspopup="dialog"
                        aria-expanded={pickerOpen}
                        title="Replay earlier programmes"
                        className={`absolute ${layout.compact ? '-bottom-1.5 -right-1.5 w-4 h-4 before:-inset-1.5' : '-bottom-1.5 -right-1.5 w-[1.125rem] h-[1.125rem] before:-inset-1.5'} flex items-center justify-center rounded-full bg-tv-surface transition before:absolute ${pickerOpen || replaying ? 'text-tv-accent-fg' : 'text-tv-subtle hover:text-tv-text'}`}
                    >
                        <History size={layout.compact ? 9 : 11} strokeWidth={2.25} />
                    </button>}
                </div>
                <span className="relative flex-1 min-w-0" title={channel.name}>
                    {/* The name wraps (up to three lines, which fit the row) rather than cutting off after a few words */}
                    <span className={`block ${layout.compact ? 'text-[0.8125rem]' : 'text-sm'} leading-tight line-clamp-3 break-words ${isActive ? 'font-semibold text-tv-text' : 'text-tv-muted'}`}>{channel.name}</span>
                    {isActive && (replaying
                        ? <span className="flex items-center gap-1.5 text-xs text-tv-subtle"><History size={11} aria-hidden="true" />Replay</span>
                        : <span className="flex items-center gap-1.5 text-xs text-tv-subtle"><span className="w-1.5 h-1.5 rounded-full bg-tv-live" aria-hidden="true" />Watching</span>)}
                </span>
            </div>

            {/* Programmes, positioned by time */}
            <div className="relative flex-shrink-0" style={{ width: layout.timelineWidth }}>
                {visible.length === 0 ? (
                    <div
                        role="gridcell"
                        id={`guide-${index}-none`}
                        className={`absolute inset-y-1 px-3 flex flex-col justify-center rounded-lg group-hover:bg-tv-field ${onRow && cursorAt !== 'channel' ? CELL_RING : ''}`}
                        style={{ left: 2, right: 0 }}
                    >
                        <div className="sticky self-start" style={stickyText}>
                            <p className="text-[0.8125rem] text-tv-subtle truncate">No guide information</p>
                            <p className="text-xs text-tv-subtle truncate">Select to watch live</p>
                        </div>
                    </div>
                ) : visible.map((p) => {
                    const start = Math.max(p.startMs, windowStart);
                    const end = Math.min(p.endMs, windowEnd);
                    const isCurrent = p.startMs <= now && p.endMs > now;
                    const isPast = p.endMs <= now;
                    const progress = isCurrent ? Math.min(100, ((now - p.startMs) / (p.endMs - p.startMs)) * 100) : 0;
                    const time = `${formatProgramTime(p.startMs)} - ${formatProgramTime(p.endMs)}`;
                    const style = { left: (start - windowStart) * layout.pxPerMs + 2, width: Math.max(2, (end - start) * layout.pxPerMs - 4) };
                    return (
                        <div
                            key={p.startMs}
                            role="gridcell"
                            id={`guide-${index}-${p.startMs}`}
                            data-programme={p.startMs > now ? '' : undefined}
                            title={[p.title, time, p.description].filter(Boolean).join('\n')}
                            // What's on later opens its details; what's on now plays, like the rest of the row
                            onClick={p.startMs > now ? (e) => {
                                e.stopPropagation();
                                const { top, bottom } = e.currentTarget.getBoundingClientRect();
                                onOpenProgramme(channel, p, { left: e.clientX, right: e.clientX, top, bottom });
                            } : undefined}
                            // clip, not hidden: a hidden box would be what the sticky text sticks to
                            className={`absolute inset-y-1 px-3 flex flex-col justify-center rounded-lg overflow-hidden overflow-clip transition-colors ${isCurrent
                                ? 'bg-tv-hover'
                                : p.startMs === openStart ? 'bg-tv-hover' : 'bg-tv-field group-hover:bg-tv-hover/70'} ${isPast ? 'opacity-50' : ''} ${p === cursorProgramme ? CELL_RING : ''}`}
                            style={style}
                        >
                            <div className="sticky self-start max-w-full" style={stickyText}>
                                <p className={`text-[0.8125rem] truncate ${isCurrent ? 'font-medium text-tv-text' : 'text-tv-muted'}`}>{p.title || 'Untitled'}</p>
                                <p className="text-xs text-tv-subtle tabular-nums truncate mt-0.5">{time}</p>
                            </div>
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
    const [epgProgress, setEpgProgress] = useState(null);
    const [error, setError] = useState(null);
    const [now, setNow] = useState(() => Date.now());
    const [scrollTop, setScrollTop] = useState(0);
    const [scrollLeft, setScrollLeft] = useState(0);
    const [viewportHeight, setViewportHeight] = useState(800);
    const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
    const { isSidebarOpen, toggleSidebar } = useStore(useShallow((s) => ({ isSidebarOpen: s.isSidebarOpen, toggleSidebar: s.toggleSidebar })));
    const loadingRef = useRef(false);
    const scrollRef = useRef(null);
    const scrollFrame = useRef(0);

    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

    const filteredChannels = useMemo(
        () => filterGuideChannels(channels, currentGroup, favoriteSet, searchQuery),
        [channels, currentGroup, favoriteSet, searchQuery]
    );

    const compact = viewportWidth < 640;
    const layout = useMemo(() => makeLayout(uiScaleFactor(uiScale), compact, SLOT_COUNT), [uiScale, compact]);

    // Custom EPG URL wins over the Xtream server's guide
    const epgUrl = useMemo(() => {
        if (customEpgUrl) return customEpgUrl;
        if (xtreamCredentials?.url) {
            return xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass);
        }
        return null;
    }, [customEpgUrl, xtreamCredentials]);

    const fetchEPG = useCallback(async (force = false) => {
        const { channels: allChannels, xmltvData: saved, xmltvLastRefresh, activePlaylistId } = useStore.getState();
        if (!epgUrl || allChannels.length === 0 || loadingRef.current) return;

        // Skip if we have recent data and not forcing
        if (!force && saved && xmltvLastRefresh && Date.now() - xmltvLastRefresh < REFRESH_INTERVAL) return;

        loadingRef.current = true;
        setLoadingEpg(true);
        setEpgProgress(null);
        setError(null);
        try {
            const data = await loadEPG(epgUrl, allChannels, setEpgProgress);
            setXmltvData(data, Date.now(), activePlaylistId);
        } catch (err) {
            console.error('Failed to load EPG:', err);
            setError(`Couldn't load the guide: ${err.message || 'Unknown error'}`);
        } finally {
            loadingRef.current = false;
            setLoadingEpg(false);
            setEpgProgress(null);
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

    // The timeline's start is now (the current half hour)
    const scrollToNow = useCallback((smooth = false) => {
        scrollRef.current?.scrollTo({ left: 0, behavior: smooth ? 'smooth' : 'auto' });
    }, []);

    // Opened again on the same list: back where it was left. Another list: from the top, and from now.
    const listKey = `${currentGroup}\n${searchQuery}`;
    const activeKey = activeChannel ? activeChannel.replay?.of ?? activeChannel.url ?? activeChannel.name : null;
    const placeKey = useStore((s) => s.activePlaylistId) + '\n' + listKey;
    const shownList = useRef(null);
    const restoredFor = useRef(null); // the list and channel it was put back for: no need to look for the channel
    const place = useRef(null);
    place.current = { key: placeKey, active: activeKey };
    const scrolled = useRef({ top: 0, left: 0 });
    useEffect(() => {
        const opened = shownList.current === null;
        if (shownList.current === placeKey) return;
        shownList.current = placeKey;
        const back = opened && lastPlace?.key === placeKey && lastPlace.active === activeKey ? lastPlace : null;
        restoredFor.current = back && `${placeKey}\n${activeKey}`;
        const { top, left } = back || { top: 0, left: 0 };
        scrolled.current = { top, left };
        scrollRef.current?.scrollTo({ top, left });
        setScrollTop(top);
        setScrollLeft(left);
    }, [placeKey]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => { lastPlace = { ...place.current, ...scrolled.current }; }, []);

    // Keep the playing channel's row in view
    // (a replay from catch-up is its channel's: replay.of is the channel's own URL)
    const isActiveChannel = useCallback((c) => !!activeChannel && (c === activeChannel ||
        (c.url ? c.url === (activeChannel.replay?.of ?? activeChannel.url) : c.name === activeChannel.name)), [activeChannel]);
    const replaying = !!activeChannel?.replay;

    const select = onSelect || setSelectedChannel;

    // The replay panel of one channel with catch-up: { channel, anchor (the badge's DOMRect) }
    const [picker, setPicker] = useState(null);
    const openReplays = useCallback((channel, badge) => {
        setPicker((open) => (open?.channel === channel ? null : { channel, anchor: badge.getBoundingClientRect() }));
    }, []);
    const closeReplays = useCallback(() => setPicker(null), []);
    const activeIndex = useMemo(() => filteredChannels.findIndex(isActiveChannel), [filteredChannels, isActiveChannel]);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el || activeIndex < 0 || restoredFor.current === `${placeKey}\n${activeKey}`) return;
        restoredFor.current = null;
        const rowTop = layout.headerHeight + activeIndex * layout.rowHeight;
        const inView = rowTop >= el.scrollTop + layout.headerHeight &&
            rowTop + layout.rowHeight <= el.scrollTop + el.clientHeight;
        if (!inView) {
            el.scrollTop = Math.max(0, rowTop - layout.headerHeight - (el.clientHeight - layout.headerHeight - layout.rowHeight) / 2);
        }
    }, [activeIndex, layout, currentGroup, searchQuery]); // eslint-disable-line react-hooks/exhaustive-deps

    const handleScroll = (e) => {
        const { scrollTop: top, scrollLeft: left } = e.currentTarget;
        scrolled.current = { top, left };
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = requestAnimationFrame(() => {
            setScrollTop(top);
            setScrollLeft(left);
        });
    };

    // The timeline runs from the current half hour to WINDOW_HOURS after it
    const windowStart = Math.floor(now / SLOT) * SLOT;
    const windowEnd = windowStart + WINDOW_MS;
    // Scrolled far ahead: offer a way back
    const awayFromNow = scrollLeft > layout.slotWidth * 2;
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

    /* ---------- Details of a programme that's on later ---------- */

    const [details, setDetails] = useState(null); // { channel, programme, anchor, fromKeyboard }
    const openProgramme = useCallback((channel, programme, anchor, fromKeyboard = false) => {
        setDetails((open) => (open?.channel === channel && open.programme.startMs === programme.startMs ? null : { channel, programme, anchor, fromKeyboard }));
    }, []);
    const closeDetails = () => {
        setDetails(null);
        if (details?.fromKeyboard) scrollRef.current?.focus({ preventScroll: true });
    };

    /* ---------- Keyboard and TV remote ---------- */

    // One Tab stop for the whole guide: the arrows move this around it. { index, at }: the channel's
    // row, and a time in its programmes or 'channel' for its name. Only drawn while the guide has the focus.
    const [cursor, setCursor] = useState(null);
    const [focused, setFocused] = useState(false);
    useEffect(() => setCursor(null), [placeKey]);
    const spot = total === 0 || !focused ? null
        : cursor ? { ...cursor, index: Math.min(cursor.index, total - 1) }
            : { index: activeIndex >= 0 ? activeIndex : Math.min(total - 1, Math.ceil(rowsScrollTop / layout.rowHeight)), at: now };
    const programmesOf = (index) => programmesIn(findProgrammes(xmltvData, filteredChannels[index]), windowStart, windowEnd);
    const spotProgramme = spot && typeof spot.at === 'number' ? programmeAt(programmesOf(spot.index), spot.at) : null;
    const spotId = spot && `guide-${spot.index}-${spot.at === 'channel' ? 'channel' : spotProgramme ? spotProgramme.startMs : 'none'}`;

    const moveTo = ({ index, at }) => {
        const el = scrollRef.current;
        setCursor({ index, at });
        // Keep the row, and the start of the programme, in view
        const rowTop = index * layout.rowHeight;
        const roomY = el.clientHeight - layout.headerHeight;
        let top = el.scrollTop;
        if (rowTop < top) top = rowTop;
        else if (rowTop + layout.rowHeight > top + roomY) top = rowTop + layout.rowHeight - roomY;
        let left = el.scrollLeft;
        const p = typeof at === 'number' ? programmeAt(programmesOf(index), at) : null;
        if (p) {
            const roomX = el.clientWidth - layout.channelWidth;
            const from = (Math.max(p.startMs, windowStart) - windowStart) * layout.pxPerMs;
            const to = (Math.min(p.endMs, windowEnd) - windowStart) * layout.pxPerMs;
            if (from < left) left = from;
            else if (Math.min(to, from + roomX) > left + roomX) left = Math.min(to, from + roomX) - roomX;
        }
        el.scrollTo({ top, left });
    };

    const onGridKey = (e) => {
        if (e.target !== e.currentTarget || !spot || e.ctrlKey || e.metaKey || e.altKey) return;
        const { index, at } = spot;
        const list = programmesOf(index);
        const i = spotProgramme ? list.indexOf(spotProgramme) : -1;
        const row = (to) => moveTo({ index: Math.min(total - 1, Math.max(0, to)), at });
        const page = Math.max(1, Math.floor((e.currentTarget.clientHeight - layout.headerHeight) / layout.rowHeight) - 1);
        const start = (p) => Math.max(p.startMs, windowStart);
        const actions = {
            ArrowUp: () => row(index - 1),
            ArrowDown: () => row(index + 1),
            PageUp: () => row(index - page),
            PageDown: () => row(index + page),
            Home: () => moveTo({ index, at: now }),
            ArrowRight: () => {
                if (at === 'channel') moveTo({ index, at: list[0] ? start(list[0]) : now });
                else if (list[i + 1]) moveTo({ index, at: start(list[i + 1]) });
            },
            ArrowLeft: () => {
                if (at === 'channel') return;
                moveTo({ index, at: i > 0 ? start(list[i - 1]) : 'channel' });
            },
            Enter: () => {
                const channel = filteredChannels[index];
                if (!spotProgramme || spotProgramme.startMs <= now) { select(channel); return; }
                const rect = document.getElementById(spotId)?.getBoundingClientRect();
                if (!rect) return;
                const left = Math.max(rect.left, e.currentTarget.getBoundingClientRect().left + layout.channelWidth);
                openProgramme(channel, spotProgramme, { left, right: left, top: rect.top, bottom: rect.bottom }, true);
            },
        };
        if (!actions[e.key]) return;
        e.preventDefault();
        e.stopPropagation(); // the player behind uses the same keys (volume, play…)
        actions[e.key]();
    };

    // With nothing playing the arrows have no other use: the first press goes to the guide, for TV
    // remotes, which have no Tab key
    useEffect(() => {
        if (activeChannel) return undefined;
        const onKey = (e) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.defaultPrevented || (document.activeElement && document.activeElement !== document.body)) return;
            e.preventDefault();
            scrollRef.current?.focus({ preventScroll: true });
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [activeChannel]);

    // On a phone the channel column is narrow: the spinner beside it says it's updating
    const progressText = formatEpgProgress(epgProgress);
    const epgStatus = !progressText ? (compact ? 'Updating…' : 'Updating guide…')
        : compact ? `Guide ${progressText}` : `Updating guide · ${progressText}`;

    return (
        <div className="flex flex-col h-full bg-tv-surface">
            {error && (
                <div role="alert" className="flex items-center gap-2 bg-red-500/10 border-b border-red-500/25 px-4 py-2 text-sm text-tv-danger">
                    <AlertTriangle size={16} className="flex-shrink-0" aria-hidden="true" />
                    <span className="flex-1">{error}</span>
                    <button onClick={() => fetchEPG(true)} className="font-medium underline underline-offset-2 hover:no-underline">Retry</button>
                </div>
            )}

            <div
                ref={scrollRef}
                onScroll={handleScroll}
                role="grid"
                aria-label="TV guide. Use the arrow keys to move and Enter to watch."
                aria-rowcount={total}
                aria-activedescendant={spotId || undefined}
                tabIndex={0}
                data-guide
                onKeyDown={onGridKey}
                // Not with the mouse: a click plays a channel and leaves the arrows to the player's volume
                onMouseDown={(e) => { if (!e.target.closest('button')) e.preventDefault(); }}
                onFocus={(e) => setFocused(e.target === e.currentTarget)}
                onBlur={() => setFocused(false)}
                className="dock-room flex-1 overflow-auto epg-grid-container custom-scrollbar focus-visible:ring-0 focus-visible:ring-offset-0"
            >
                <div className="relative" style={{ width: layout.channelWidth + layout.timelineWidth }}>
                    {/* Timeline header - sticky to the top, scrolls sideways with the grid */}
                    <div className="flex sticky top-0 z-30 bg-tv-surface" style={{ height: layout.headerHeight }}>
                        <div
                            className="flex-shrink-0 px-4 flex items-center gap-2 sticky left-0 z-40 bg-tv-surface overflow-hidden isolate"
                            style={{ width: layout.channelWidth }}
                        >
                            {/* While the guide refreshes, a fill sweeps behind this header to the percent done */}
                            {loadingEpg && <EpgSweep width={progressText || '0%'} />}
                            {loadingEpg
                                ? <Loader2 className="animate-spin text-tv-subtle" size={16} aria-hidden="true" />
                                : <Clock size={16} className="text-tv-subtle flex-shrink-0 hidden sm:block" aria-hidden="true" />}
                            {/* The category's name opens the categories (while the sidebar with them is closed) */}
                            <button
                                onClick={() => { if (!isSidebarOpen) toggleSidebar(); }}
                                disabled={isSidebarOpen}
                                title={isSidebarOpen ? undefined : 'Choose a category'}
                                className="min-w-0 -mx-1.5 px-1.5 py-1 rounded-md text-left enabled:hover:bg-tv-hover transition-colors"
                            >
                                <span className="flex items-center gap-1 font-semibold text-sm text-tv-text">
                                    <span className="truncate" title={searchQuery || currentGroup}>{searchQuery ? `“${searchQuery}”` : currentGroup}</span>
                                    {!isSidebarOpen && <ChevronDown size={13} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />}
                                </span>
                                <span className="block text-xs text-tv-subtle truncate tabular-nums">
                                    {loadingEpg ? epgStatus : `${total.toLocaleString()} channels`}
                                </span>
                            </button>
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
                            {awayFromNow && (
                                <button
                                    onClick={() => scrollToNow(true)}
                                    className={`${searchQuery ? '' : 'ml-auto '}px-2 py-1 rounded-md text-xs font-medium text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors`}
                                    title="Back to what's on now"
                                >
                                    Now
                                </button>
                            )}
                            {epgUrl && (
                                <button
                                    onClick={() => fetchEPG(true)}
                                    disabled={loadingEpg}
                                    className={`${searchQuery || awayFromNow ? '' : 'ml-auto '}p-1.5 rounded-md text-tv-muted hover:text-tv-text hover:bg-tv-hover transition-colors disabled:opacity-50`}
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
                                    index={startIndex + i}
                                    programmes={findProgrammes(xmltvData, channel)}
                                    isFavorite={favoriteSet.has(channel.name)}
                                    inFavorites={currentGroup === 'Favorites'}
                                    isActive={startIndex + i === activeIndex}
                                    replaying={startIndex + i === activeIndex && replaying}
                                    pickerOpen={picker?.channel === channel}
                                    cursorAt={spot?.index === startIndex + i ? spot.at : undefined}
                                    openStart={details?.channel === channel ? details.programme.startMs : undefined}
                                    now={now}
                                    windowStart={windowStart}
                                    windowEnd={windowEnd}
                                    layout={layout}
                                    onSelect={select}
                                    onToggleFavorite={toggleFavorite}
                                    onOpenReplays={openReplays}
                                    onOpenProgramme={openProgramme}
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

            {details && (
                <ProgrammeDetails
                    channel={details.channel}
                    programme={details.programme}
                    anchor={details.anchor}
                    now={now}
                    isFavorite={favoriteSet.has(details.channel.name)}
                    onToggleFavorite={() => toggleFavorite(details.channel.name)}
                    onWatch={() => { closeDetails(); select(details.channel); }}
                    onClose={closeDetails}
                />
            )}

            {picker && (
                <ReplayPicker
                    channel={picker.channel}
                    anchor={picker.anchor}
                    xmltvData={xmltvData}
                    replayingMs={isActiveChannel(picker.channel) ? activeChannel?.replay?.startMs ?? null : null}
                    onPlay={select}
                    onClose={closeReplays}
                />
            )}
        </div>
    );
};

export default EPGGrid;
