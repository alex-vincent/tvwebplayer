import React, { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels, filterGuideChannels } from '../../store/useStore';
import { Monitor, List, Star, Search, LayoutGrid, Home, Bookmark, EyeOff } from 'lucide-react';
import { useVodStore, useVodAvailable, useFromSourcesOn } from '../../store/useVodStore';
import { MY_LIST, DISCOVER } from '../Vod/VodBrowser';
import { rowsFor, useTmdbReady } from '../../utils/discovery';
import { focusSearchInput } from './SearchScreen';
import { usePlaylists } from './PlaylistMenu';
import { playlistName } from '../../store/playlists';
import { useSlidingIndicator, SLIDING_PILL_CLASS } from '../Shared/useSlidingIndicator';

// The shared pill's motion, sped up for the sidebar (the class is written out whole so Tailwind sees it)
const SIDEBAR_PILL_CLASS = SLIDING_PILL_CLASS.replace('duration-[420ms]', 'duration-[200ms]');

const CHANNEL_PREVIEW_LIMIT = 50;
const WIDTH_KEY = 'iptv-sidebar-width';
const DEFAULT_WIDTH = 220;
const MIN_WIDTH = 180;
const MAX_WIDTH = 420;

const clampWidth = (w) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));
const savedWidth = () => {
    try {
        const w = parseFloat(localStorage.getItem(WIDTH_KEY));
        return Number.isFinite(w) ? clampWidth(w) : DEFAULT_WIDTH;
    } catch { return DEFAULT_WIDTH; }
};
const isSmallScreen = () => window.innerWidth < 1024;

/**
 * Rail button: icon with a tooltip to its right. The rail sits at the far left of the
 * screen, so tooltips open into the page.
 */
const RailButton = ({ label, shortcut, active, onClick, children, badge }) => (
    <button
        onClick={onClick}
        aria-label={label}
        aria-current={active ? 'true' : undefined}
        className={`relative group/rail w-10 h-10 flex items-center justify-center rounded-full standard:rounded-lg transition ${active
            ? 'bg-tv-text/10 text-tv-text'
            : 'text-tv-subtle hover:text-tv-text hover:bg-tv-text/10'}`}
    >
        {children}
        {badge > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[1.125rem] h-[1.125rem] px-1 rounded-full bg-tv-accent text-tv-on-accent text-[0.625rem] font-semibold flex items-center justify-center ring-2 ring-tv-surface">
                {badge > 99 ? '99+' : badge}
            </span>
        )}
        {/* Tooltip */}
        <span
            role="tooltip"
            className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-md bg-tv-text text-tv-bg text-xs font-medium px-2 py-1 shadow-lg opacity-0 -translate-x-1 group-hover/rail:opacity-100 group-hover/rail:translate-x-0 group-focus-visible/rail:opacity-100 group-focus-visible/rail:translate-x-0 transition z-50"
        >
            {label}{shortcut && <kbd className="ml-1.5 opacity-60 font-sans">{shortcut}</kbd>}
        </span>
    </button>
);

/**
 * The hover highlight behind a sidebar list, moving like the top bar's: it slides from row to row under
 * the mouse and fades where it is when the mouse leaves the list. The picked row keeps its own highlight,
 * so nothing has to slide back to it. Mouse only, so a tap on a phone doesn't leave it stuck.
 * Spread `listProps` on the positioned element holding the rows, `rowProps(id)` on each row.
 */
const useSidebarPill = (ids) => {
    const key = ids.join('\n');
    // Kept with the list it was for: a list that goes away under the mouse never reports the pointer leaving
    const [hover, setHover] = useState({ key, id: null });
    const hovered = hover.key === key ? hover.id : null;
    const { navRef, pillRef, tabRef } = useSlidingIndicator(hovered, key);
    return {
        hovered,
        // Quicker than the top bar's 420ms: rows sit close together and the mouse crosses many of them
        pill: <span ref={pillRef} aria-hidden="true" className={`${SIDEBAR_PILL_CLASS} rounded-lg bg-tv-text/10`} />,
        // Left on the whole list, not each row, so crossing the gap between two rows doesn't hide the pill
        listProps: { ref: navRef, onPointerLeave: () => setHover({ key, id: null }) },
        rowProps: (id) => ({
            ref: tabRef(id),
            onPointerEnter: (e) => { if (e.pointerType === 'mouse') setHover({ key, id }); },
        }),
    };
};

const NavItem = ({ active, hovered, label, onClick, count, rowProps }) => (
    <button
        {...rowProps}
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        className={`relative w-full text-left px-2.5 py-2 rounded-lg transition-colors duration-150 text-sm flex items-center justify-between gap-2 group ${active
            ? 'bg-tv-text/10 text-tv-text font-medium'
            : hovered ? 'text-tv-text' : 'text-tv-muted'}`}
    >
        <span className="truncate min-w-0" title={label}>{label}</span>
        {count != null && (
            <span className="text-xs tabular-nums flex-shrink-0 text-tv-subtle">
                {count}
            </span>
        )}
    </button>
);

/**
 * Movies or Series in the sidebar: Home, My list, then the home page's lists (TMDB and MDBList
 * rows, see discovery.js), each opening in full. The provider's and media servers' own
 * categories aren't offered: the lists sort the library better.
 */
const HOME_ID = '\u0000home'; // Home has no category id; this stands in for it in the pill
const VodCategoryNav = ({ type, onPick }) => {
    const isOn = useFromSourcesOn();
    const { categoryId, myListCount, onBrowse, settings } = useVodStore(useShallow((s) => ({
        categoryId: s.category[type],
        myListCount: s.myList.filter((x) => x.type === type && isOn(x)).length,
        onBrowse: !s.detail && (!s.playing || s.vodMinimized) && !s.search,
        settings: s.discover,
    })));
    const forceShowPlaylistManager = useStore((s) => s.forceShowPlaylistManager);
    const tmdbReady = useTmdbReady(settings);
    const rows = useMemo(() => rowsFor(type, settings, tmdbReady), [type, settings, tmdbReady]);
    const browsing = onBrowse && !forceShowPlaylistManager;
    // One pill for Browse and Lists, so it slides across the heading between them
    const ids = [HOME_ID, MY_LIST, ...rows.map((row) => `${DISCOVER}${row.id}`)];
    const picked = categoryId || HOME_ID;
    const { hovered, pill, listProps, rowProps } = useSidebarPill(ids);
    const item = (id, label, count) => (
        <NavItem key={id} active={browsing && picked === id} hovered={hovered === id} label={label} count={count}
            onClick={() => onPick(id === HOME_ID ? null : id)} rowProps={rowProps(id)} />
    );

    return (
        <section {...listProps} className="relative">
            {pill}
            <h2 className="text-xs font-medium text-tv-subtle mb-1 px-2.5">Browse</h2>
            <nav className="space-y-px">
                {item(HOME_ID, 'Home')}
                {item(MY_LIST, 'My list', myListCount)}
            </nav>
            {rows.length > 0 && (
                <>
                    <h2 className="text-xs font-medium text-tv-subtle mt-4 mb-1 px-2.5">Lists</h2>
                    <nav className="space-y-px">
                        {rows.map((row) => item(`${DISCOVER}${row.id}`, row.title))}
                    </nav>
                </>
            )}
        </section>
    );
};

/** Switching playlists where the top bar has no room for its menu (below lg), with several to choose from. */
const PlaylistNav = ({ onSwitched }) => {
    const { playlists, activeId, switchingId, error, pick } = usePlaylists();
    const { hovered, pill, listProps, rowProps } = useSidebarPill(playlists.map((p) => p.id));
    if (playlists.length < 2) return null;
    return (
        <section className="lg:hidden">
            <h2 className="text-xs font-medium text-tv-subtle mb-1 px-2.5">Playlists</h2>
            <nav {...listProps} className="relative space-y-px">
                {pill}
                {playlists.map((p) => (
                    <NavItem key={p.id} active={p.id === activeId} hovered={hovered === p.id} label={playlistName(p)}
                        count={switchingId === p.id ? 'Switching…' : null}
                        onClick={async () => { if (await pick(p.id)) onSwitched(); }} rowProps={rowProps(p.id)} />
                ))}
            </nav>
            {error && <p role="alert" className="px-2.5 pt-1 text-xs text-tv-danger">{error}</p>}
        </section>
    );
};

const Sidebar = () => {
    const {
        isSidebarOpen,
        toggleSidebar,
        groups,
        currentGroup,
        setCurrentGroup,
        channels,
        hiddenGroups,
        selectedChannel,
        setSelectedChannel,
        favorites,
        toggleFavorite,
        searchQuery,
        setForceShowPlaylistManager,
        forceShowPlaylistManager,
    } = useStore(useShallow((s) => ({
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        groups: s.groups,
        currentGroup: s.currentGroup,
        setCurrentGroup: s.setCurrentGroup,
        channels: selectVisibleChannels(s),
        hiddenGroups: s.hiddenGroups,
        selectedChannel: s.selectedChannel,
        setSelectedChannel: s.setSelectedChannel,
        favorites: s.favorites,
        toggleFavorite: s.toggleFavorite,
        searchQuery: s.searchQuery,
        setForceShowPlaylistManager: s.setForceShowPlaylistManager,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const panelRef = useRef(null);
    const [width, setWidth] = useState(savedWidth);
    const [resizing, setResizing] = useState(false);
    const dragging = useRef(false);

    // Drag the right edge to resize; double-click it to reset. Arrow keys work when it's focused.
    const saveWidth = (w) => {
        const next = clampWidth(w);
        setWidth(next);
        try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* private mode */ }
    };
    const onResizeStart = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        setResizing(true);
    };
    const onResizeMove = (e) => {
        if (!dragging.current) return;
        setWidth(clampWidth(e.clientX - panelRef.current.getBoundingClientRect().left));
    };
    const onResizeEnd = (e) => {
        if (!dragging.current) return;
        dragging.current = false;
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        setResizing(false);
        saveWidth(e.clientX - panelRef.current.getBoundingClientRect().left);
    };
    const onResizeKey = (e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === 'ArrowLeft') saveWidth(width - step);
        else if (e.key === 'ArrowRight') saveWidth(width + step);
        else return;
        e.preventDefault();
        e.stopPropagation();
    };
    const vodAvailable = useVodAvailable();
    const { section, setSection, setVodCategory, vodPlaying, vodCategoryOpen } = useVodStore(useShallow((s) => ({
        section: s.section,
        setSection: s.setSection,
        setVodCategory: s.setCategory,
        vodPlaying: !!s.playing && !s.vodMinimized,
        vodCategoryOpen: (s.section === 'movie' || s.section === 'series') && !!s.category[s.section],
    })));
    const inVod = vodAvailable && (section === 'movie' || section === 'series');

    const closeOnSmallScreen = () => {
        if (isSmallScreen()) toggleSidebar();
    };

    const handlePickVodCategory = (id) => {
        setVodCategory(section, id);
        closeOnSmallScreen();
    };

    const handleSelectGroup = (group) => {
        if (section !== 'live') setSection('live');
        setCurrentGroup(group); // a channel that's playing keeps playing, docked above the guide
        setForceShowPlaylistManager(false);
    };

    const handleSelectChannel = (channel) => {
        if (section !== 'live') setSection('live');
        setSelectedChannel(channel);
        closeOnSmallScreen();
    };

    const openAndSearch = () => { useStore.getState().openSearch(); focusSearchInput(); };

    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

    // Channel count per group, computed in one pass
    const groupCounts = useMemo(() => {
        const counts = new Map();
        for (const c of channels) counts.set(c.group, (counts.get(c.group) || 0) + 1);
        return counts;
    }, [channels]);

    const filteredChannels = useMemo(() => {
        if (!isSidebarOpen) return [];
        return filterGuideChannels(channels, currentGroup, favoriteSet, searchQuery);
    }, [isSidebarOpen, channels, currentGroup, favoriteSet, searchQuery]);

    const hiddenSet = useMemo(() => new Set(hiddenGroups), [hiddenGroups]);
    const sidebarGroups = ['All', 'Favorites', ...groups.filter(g => g !== 'All' && !hiddenSet.has(g))];

    const openHiddenSettings = () => {
        setForceShowPlaylistManager(true); // anything playing carries on in the bar at the bottom
        closeOnSmallScreen();
        // Settings renders on the next frames: wait for the section, then bring it into view
        const started = Date.now();
        const scrollToSection = () => {
            const el = document.getElementById('hidden-categories');
            if (el) el.scrollIntoView({ block: 'start' });
            else if (Date.now() - started < 2000) requestAnimationFrame(scrollToSection);
        };
        setTimeout(scrollToSection, 50);
    };
    const countFor = (group) =>
        group === 'All' ? channels.length : group === 'Favorites' ? favoriteSet.size : groupCounts.get(group) || 0;

    // Desktop: collapsed = slim icon rail (hidden while watching, so video gets the full width).
    // Phones/tablets: the panel slides over the content and is fully hidden when closed.
    // (a video playing in the bar at the bottom doesn't count)
    const inPlayer = !forceShowPlaylistManager && (inVod ? vodPlaying : section === 'live' && !!selectedChannel);
    // A channel playing on Live TV still counts: the guide sits under the video, showing the picked category
    const onGuide = !forceShowPlaylistManager && !inVod && section !== 'sports';
    // The list only exists while the panel is open on Live TV: count that among the ids, so a hover left
    // over when it went away is dropped and the pill starts fresh when it appears (the hook lives here, not with the list)
    const groupPill = useSidebarPill([isSidebarOpen && !inVod ? 'shown' : 'gone', ...sidebarGroups]);
    const sizeClasses = isSidebarOpen
        ? 'max-w-[85vw] translate-x-0 lg:pl-[10px]'
        : inPlayer
            ? 'w-[15rem] -translate-x-[115%] invisible lg:w-0 overflow-hidden'
            : 'w-[15rem] -translate-x-[115%] invisible lg:visible lg:translate-x-0 lg:w-[4.5rem] lg:pl-[10px]';

    return (
        <aside
            aria-label="Channel navigation"
            style={isSidebarOpen ? { width: `calc(${width}px + var(--side-pad))` } : undefined}
            // A glass panel set in from the edges: over the page on phones and tablets, beside it on wider screens
            // (there it starts under the top bar's button that hides it, so it stacks below the top bar)
            className={`flex flex-col flex-shrink-0 ${resizing ? '' : 'transition-[width,transform] duration-300'}
                fixed top-[calc(3.25rem+env(safe-area-inset-top))] sm:top-[calc(var(--top-h)+env(safe-area-inset-top))] bottom-[calc(0.625rem+env(safe-area-inset-bottom))] left-[calc(0.625rem+env(safe-area-inset-left))] z-50 [--side-pad:0px]
                lg:[--side-pad:10px] lg:relative lg:z-20 lg:top-auto lg:bottom-auto lg:left-auto lg:h-full lg:pt-[var(--top-h)] lg:pb-[calc(var(--dock-h,0px)+0.625rem)]
                standard:[--side-pad:0px] standard:lg:pl-0 standard:lg:pb-[var(--dock-h,0px)] standard:max-lg:top-[calc(3rem+env(safe-area-inset-top))] standard:max-lg:bottom-0 standard:max-lg:left-[env(safe-area-inset-left)] standard:max-lg:border-r standard:max-lg:border-tv-border standard:bg-tv-bg ${sizeClasses}`}
        >
            {isSidebarOpen ? (
                <div ref={panelRef} className="glass max-lg:[--glass:var(--glass-thick)] relative flex flex-col h-full w-full rounded-[1.35rem] standard:rounded-none">
                    {/* Resize handle on the right edge */}
                    <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize sidebar"
                        aria-valuemin={MIN_WIDTH}
                        aria-valuemax={MAX_WIDTH}
                        aria-valuenow={width}
                        tabIndex={0}
                        title="Drag to resize. Double-click to reset."
                        onPointerDown={onResizeStart}
                        onPointerMove={onResizeMove}
                        onPointerUp={onResizeEnd}
                        onPointerCancel={onResizeEnd}
                        onDoubleClick={() => saveWidth(DEFAULT_WIDTH)}
                        onKeyDown={onResizeKey}
                        className="group/resize absolute inset-y-5 right-0 w-1.5 z-20 cursor-col-resize touch-none focus-visible:outline-none"
                    >
                        <span className={`absolute top-0 right-0 h-full w-0.5 transition-colors ${resizing ? 'bg-tv-accent' : 'bg-transparent group-hover/resize:bg-tv-accent/70 group-focus-visible/resize:bg-tv-accent/70'}`} aria-hidden="true" />
                    </div>
                    {/* mr-1.5 matches the handle's width, so the scrollbar sits beside it rather than under it */}
                    <div className="flex-1 overflow-y-auto pl-2 pr-1 my-1.5 mr-1.5 pt-2.5 space-y-4 pb-3 thin-scrollbar">
                        <PlaylistNav onSwitched={closeOnSmallScreen} />
                        {inVod && <VodCategoryNav key={section} type={section} onPick={handlePickVodCategory} />}

                        {!inVod && <>
                        {/* Categories */}
                        <section>
                            <h2 className="text-xs font-medium text-tv-subtle mb-1 px-2.5">Categories</h2>
                            <nav {...groupPill.listProps} className="relative space-y-px">
                                {groupPill.pill}
                                {sidebarGroups.map((group) => {
                                    const active = onGuide && currentGroup === group;
                                    return (
                                        <div
                                            key={group}
                                            {...groupPill.rowProps(group)}
                                            className={`relative flex items-center rounded-lg transition-colors duration-150 group ${active
                                                ? 'bg-tv-text/10 text-tv-text font-medium'
                                                : groupPill.hovered === group ? 'text-tv-text' : 'text-tv-muted'}`}
                                        >
                                            <button
                                                onClick={() => handleSelectGroup(group)}
                                                aria-current={active ? 'true' : undefined}
                                                className="flex-1 min-w-0 text-left pl-2.5 pr-1.5 py-2 text-sm flex items-center justify-between gap-2"
                                            >
                                                <span className="truncate min-w-0" title={group}>{group}</span>
                                                <span className="text-xs tabular-nums flex-shrink-0 text-tv-subtle">
                                                    {countFor(group)}
                                                </span>
                                            </button>
                                            <span className="w-1" aria-hidden="true" />
                                        </div>
                                    );
                                })}
                            </nav>
                            {hiddenGroups.length > 0 && (
                                <button
                                    onClick={openHiddenSettings}
                                    className="mt-1 px-2.5 py-1 text-xs text-tv-subtle hover:text-tv-text transition flex items-center gap-1.5"
                                >
                                    <EyeOff size={12} aria-hidden="true" />
                                    {hiddenGroups.length} hidden · Manage
                                </button>
                            )}
                        </section>

                        {/* Channel list preview */}
                        <section>
                            <h2 className="text-xs font-medium text-tv-subtle mb-1 px-2.5 truncate">
                                {searchQuery ? 'Search results' : `${currentGroup} channels`}
                            </h2>
                            <ul className="space-y-px">
                                {filteredChannels.slice(0, CHANNEL_PREVIEW_LIMIT).map((channel, idx) => {
                                    const isFav = favoriteSet.has(channel.name);
                                    const playing = selectedChannel?.url === channel.url;
                                    return (
                                        <li key={`${channel.id || channel.name}-${idx}`} className={`flex items-center rounded-lg transition group ${playing ? 'bg-tv-text/10' : 'hover:bg-tv-text/10'}`}>
                                            <button
                                                onClick={() => handleSelectChannel(channel)}
                                                aria-current={playing ? 'true' : undefined}
                                                className={`flex-1 min-w-0 flex items-center gap-2.5 px-1.5 py-1 rounded-lg text-sm text-left ${playing ? 'text-tv-text font-medium' : 'text-tv-muted group-hover:text-tv-text'}`}
                                            >
                                                <span className="w-7 h-7 bg-tv-text/10 rounded flex items-center justify-center flex-shrink-0">
                                                    {channel.logo ? (
                                                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className="w-5 h-5 object-contain rounded" />
                                                    ) : (
                                                        <Monitor size={14} aria-hidden="true" />
                                                    )}
                                                </span>
                                                <span className="truncate">{channel.name}</span>
                                            </button>
                                            <button
                                                onClick={() => toggleFavorite(channel.name)}
                                                aria-label={isFav ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`}
                                                aria-pressed={isFav}
                                                className={`p-1.5 mr-0.5 rounded-md transition focus-visible:opacity-100 ${isFav ? 'text-amber-500' : 'text-tv-subtle opacity-0 group-hover:opacity-100 no-hover:opacity-100 hover:text-amber-500'}`}
                                            >
                                                <Star size={14} fill={isFav ? 'currentColor' : 'none'} />
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                            {filteredChannels.length > CHANNEL_PREVIEW_LIMIT && (
                                <p className="text-xs text-tv-subtle px-1.5 pt-1.5">
                                    Showing {CHANNEL_PREVIEW_LIMIT} of {filteredChannels.length.toLocaleString()}. Search or use the guide to see more.
                                </p>
                            )}
                            {filteredChannels.length === 0 && (
                                <p className="text-center py-8 text-tv-subtle text-xs">
                                    {channels.length === 0 ? 'Add a playlist in Settings to get started.' : 'No channels found'}
                                </p>
                            )}
                        </section>
                        </>}
                    </div>

                </div>
            ) : (
                /* Collapsed rail (desktop only) */
                <nav aria-label="Sidebar shortcuts" className="glass relative hidden lg:flex flex-col items-center w-12 p-1 gap-1 rounded-full standard:rounded-none standard:mx-auto standard:pt-3">
                    <RailButton label={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}` : 'Search channels'} onClick={openAndSearch}>
                        <Search size={20} />
                    </RailButton>
                    {inVod ? (
                        <>
                            <RailButton label="Home" onClick={() => handlePickVodCategory(null)}><Home size={20} /></RailButton>
                            <RailButton label="My list" onClick={() => handlePickVodCategory(MY_LIST)}><Bookmark size={20} /></RailButton>
                            <RailButton label="Lists" active={vodCategoryOpen} onClick={toggleSidebar}><List size={20} /></RailButton>
                        </>
                    ) : <>
                    <RailButton label="All channels" active={onGuide && currentGroup === 'All'} onClick={() => handleSelectGroup('All')}>
                        <LayoutGrid size={20} />
                    </RailButton>
                    <RailButton label="Favorites" active={onGuide && currentGroup === 'Favorites'} badge={favoriteSet.size} onClick={() => handleSelectGroup('Favorites')}>
                        <Star size={20} className={onGuide && currentGroup === 'Favorites' ? 'fill-current' : ''} />
                    </RailButton>
                    <RailButton
                        label={onGuide && currentGroup !== 'All' && currentGroup !== 'Favorites' ? `Categories: ${currentGroup}` : 'Categories'}
                        active={onGuide && currentGroup !== 'All' && currentGroup !== 'Favorites'}
                        onClick={toggleSidebar}
                    >
                        <List size={20} />
                    </RailButton>
                    </>}
                </nav>
            )}
        </aside>
    );
};

export default Sidebar;
