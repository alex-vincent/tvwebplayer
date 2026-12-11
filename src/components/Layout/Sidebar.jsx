import React, { useMemo, useRef, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels } from '../../store/useStore';
import { Monitor, List, Star, Search, X, LayoutGrid, Home, Bookmark, Loader2, EyeOff } from 'lucide-react';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { useVodCategories, MY_LIST } from '../Vod/VodBrowser';
import { categoryKey, parseCategoryKey } from '../../utils/vodSources';
import { focusSearchInput } from './SearchScreen';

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
        className={`relative group/rail w-10 h-10 flex items-center justify-center rounded-lg transition ${active
            ? 'bg-tv-accent text-tv-on-accent shadow-sm'
            : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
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

const NavItem = ({ active, label, onClick, count }) => (
    <button
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        className={`w-full text-left px-2 py-2 rounded-md transition text-[0.8125rem] flex items-center justify-between gap-2 group ${active
            ? 'bg-tv-accent text-tv-on-accent font-medium shadow-sm'
            : 'text-tv-muted hover:bg-tv-hover hover:text-tv-text'}`}
    >
        <span className="truncate min-w-0" title={label}>{label}</span>
        {count != null && (
            <span className={`text-[0.625rem] tabular-nums px-1.5 py-px rounded flex-shrink-0 ${active ? 'bg-black/20 text-tv-on-accent' : 'bg-tv-field text-tv-subtle group-hover:text-tv-muted'}`}>
                {count}
            </span>
        )}
    </button>
);

/** Movie or series categories for the sidebar. */
const VodCategoryNav = ({ type, onPick }) => {
    const { categoryId, myListCount, onBrowse } = useVodStore(useShallow((s) => ({
        categoryId: s.category[type],
        myListCount: s.myList.filter((x) => x.type === type).length,
        onBrowse: !s.detail && !s.playing && !s.search,
    })));
    const forceShowPlaylistManager = useStore((s) => s.forceShowPlaylistManager);
    const { groups, categories, loading, error } = useVodCategories(type);
    const browsing = onBrowse && !forceShowPlaylistManager;
    // Categories saved before media servers existed are plain (provider) ids
    const current = categoryId && categoryId !== MY_LIST
        ? (() => { const c = parseCategoryKey(categoryId); return categoryKey(c.sourceId, c.categoryId); })()
        : categoryId;
    const heading = 'text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mt-4 mb-1 px-1.5 truncate';

    return (
        <section>
            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-1 px-1.5">Browse</h2>
            <nav className="space-y-px">
                <NavItem active={browsing && !categoryId} label="Home" onClick={() => onPick(null)} />
                <NavItem active={browsing && categoryId === MY_LIST} label="My list" count={myListCount} onClick={() => onPick(MY_LIST)} />
            </nav>
            {error && <p className="px-1.5 mt-4 text-xs text-tv-danger">Couldn&apos;t load categories.</p>}
            {!error && !categories.length && loading && (
                <p className="px-1.5 mt-4 flex items-center gap-2 text-xs text-tv-subtle"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
            )}
            {groups.filter((g) => g.categories.length || g.error).map((g) => (
                <div key={g.source.id}>
                    <h2 className={heading} title={g.source.label}>{groups.length > 1 ? g.source.label : 'Categories'}</h2>
                    {g.error && <p className="px-1.5 text-xs text-tv-danger">Couldn&apos;t load: {g.error}</p>}
                    <nav className="space-y-px">
                        {g.categories.map((c) => (
                            <NavItem key={c.id} active={browsing && current === c.id} label={c.name} onClick={() => onPick(c.id)} />
                        ))}
                    </nav>
                </div>
            ))}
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
        setGroupsHidden,
        selectedChannel,
        setSelectedChannel,
        favorites,
        toggleFavorite,
        searchQuery,
        setSearchQuery,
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
        setGroupsHidden: s.setGroupsHidden,
        selectedChannel: s.selectedChannel,
        setSelectedChannel: s.setSelectedChannel,
        favorites: s.favorites,
        toggleFavorite: s.toggleFavorite,
        searchQuery: s.searchQuery,
        setSearchQuery: s.setSearchQuery,
        setForceShowPlaylistManager: s.setForceShowPlaylistManager,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const searchRef = useRef(null);
    const asideRef = useRef(null);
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
        setWidth(clampWidth(e.clientX - asideRef.current.getBoundingClientRect().left));
    };
    const onResizeEnd = (e) => {
        if (!dragging.current) return;
        dragging.current = false;
        e.currentTarget.releasePointerCapture?.(e.pointerId);
        setResizing(false);
        saveWidth(e.clientX - asideRef.current.getBoundingClientRect().left);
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
    const { section, setSection, vodSearch, setVodSearch, setVodCategory, vodPlaying, vodCategoryOpen } = useVodStore(useShallow((s) => ({
        section: s.section,
        setSection: s.setSection,
        vodSearch: s.search,
        setVodSearch: s.setSearch,
        setVodCategory: s.setCategory,
        vodPlaying: !!s.playing,
        vodCategoryOpen: (s.section === 'movie' || s.section === 'series') && !!s.category[s.section],
    })));
    const inVod = vodAvailable && (section === 'movie' || section === 'series');

    // Focus the search box when asked (top bar search button, rail, or the / key)
    const searchFocusRequest = useStore((s) => s.searchFocusRequest);
    useEffect(() => {
        if (!searchFocusRequest) return;
        const t = setTimeout(() => searchRef.current?.focus(), 50); // after the panel opens
        return () => clearTimeout(t);
    }, [searchFocusRequest]);

    const closeOnSmallScreen = () => {
        if (isSmallScreen()) toggleSidebar();
    };

    const handlePickVodCategory = (id) => {
        setVodCategory(section, id);
        closeOnSmallScreen();
    };

    const handleSelectGroup = (group) => {
        if (section !== 'live') setSection('live');
        setCurrentGroup(group);
        setSelectedChannel(null);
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
    }, [isSidebarOpen, channels, currentGroup, favoriteSet, searchQuery]);

    const hiddenSet = useMemo(() => new Set(hiddenGroups), [hiddenGroups]);
    const sidebarGroups = ['All', 'Favorites', ...groups.filter(g => g !== 'All' && !hiddenSet.has(g))];

    // Hiding a category: shows "Hidden … Undo" for a few seconds
    const [justHidden, setJustHidden] = useState(null);
    useEffect(() => {
        if (!justHidden) return undefined;
        const t = setTimeout(() => setJustHidden(null), 6000);
        return () => clearTimeout(t);
    }, [justHidden]);
    const hideGroup = (group) => {
        setGroupsHidden([group], true);
        setJustHidden(group);
    };
    const openHiddenSettings = () => {
        setSelectedChannel(null);
        useVodStore.getState().stopVod();
        setForceShowPlaylistManager(true);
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
    const inPlayer = inVod ? vodPlaying : !!selectedChannel;
    const onGuide = !forceShowPlaylistManager && !inPlayer && !inVod && section !== 'sports';
    const sizeClasses = isSidebarOpen
        ? 'max-w-[85vw] translate-x-0 overflow-hidden'
        : inPlayer
            ? 'w-[15rem] -translate-x-full invisible lg:w-0 overflow-hidden'
            : 'w-[15rem] -translate-x-full invisible lg:visible lg:translate-x-0 lg:w-16';

    return (
        <aside
            ref={asideRef}
            aria-label="Channel navigation"
            style={isSidebarOpen ? { width } : undefined}
            className={`lg:h-full bg-tv-surface border-r border-tv-border flex flex-col flex-shrink-0 ${resizing ? '' : 'transition-[width,transform] duration-300'}
                fixed top-12 bottom-0 left-0 z-50 lg:relative lg:top-auto lg:bottom-auto ${sizeClasses}`}
        >
            {isSidebarOpen ? (
                <div className="relative flex flex-col h-full w-full">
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
                        className="group/resize absolute top-0 right-0 h-full w-2 z-20 cursor-col-resize touch-none focus-visible:outline-none"
                    >
                        <span className={`absolute top-0 right-0 h-full w-0.5 transition-colors ${resizing ? 'bg-tv-accent' : 'bg-transparent group-hover/resize:bg-tv-accent/70 group-focus-visible/resize:bg-tv-accent/70'}`} aria-hidden="true" />
                    </div>
                    {/* Header: search (the top bar has the name, sections and settings) */}
                    <div className="px-1 pt-2 pb-2">
                        {/* Search */}
                        <div className="relative group px-0.5">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg transition-colors pointer-events-none" size={16} aria-hidden="true" />
                            <input
                                ref={searchRef}
                                type="search"
                                value={inVod ? vodSearch : searchQuery}
                                onChange={(e) => (inVod ? setVodSearch : setSearchQuery)(e.target.value)}
                                placeholder={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}…` : 'Search channels…'}
                                aria-label={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}` : 'Search channels'}
                                className="w-full bg-tv-field border border-tv-border rounded-lg py-2 pl-9 pr-8 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent focus:ring-offset-0 outline-none transition placeholder:text-tv-subtle [&::-webkit-search-cancel-button]:hidden"
                            />
                            {(inVod ? vodSearch : searchQuery) && (
                                <button
                                    onClick={() => (inVod ? setVodSearch : setSearchQuery)('')}
                                    aria-label="Clear search"
                                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded text-tv-subtle hover:text-tv-text"
                                >
                                    <X size={16} />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto pl-1 pr-0.5 space-y-4 pb-4 thin-scrollbar">
                        {inVod && <VodCategoryNav key={section} type={section} onPick={handlePickVodCategory} />}

                        {!inVod && <>
                        {/* Categories */}
                        <section>
                            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-1 px-1.5">Categories</h2>
                            <nav className="space-y-px">
                                {sidebarGroups.map((group) => {
                                    const active = onGuide && currentGroup === group;
                                    const hideable = group !== 'All' && group !== 'Favorites';
                                    return (
                                        <div
                                            key={group}
                                            // Right-click (or a long press on Android) hides a category too
                                            onContextMenu={hideable ? (e) => { e.preventDefault(); hideGroup(group); } : undefined}
                                            className={`flex items-center rounded-md transition group ${active
                                                ? 'bg-tv-accent text-tv-on-accent font-medium shadow-sm'
                                                : 'text-tv-muted hover:bg-tv-hover hover:text-tv-text'}`}
                                        >
                                            <button
                                                onClick={() => handleSelectGroup(group)}
                                                aria-current={active ? 'true' : undefined}
                                                className="flex-1 min-w-0 text-left pl-2 pr-1 py-2 text-[0.8125rem] flex items-center justify-between gap-2"
                                            >
                                                <span className="truncate min-w-0" title={group}>{group}</span>
                                                <span className={`text-[0.625rem] tabular-nums px-1.5 py-px rounded flex-shrink-0 ${hideable ? 'group-hover:hidden' : ''} ${active ? 'bg-black/20 text-tv-on-accent' : 'bg-tv-field text-tv-subtle group-hover:text-tv-muted'}`}>
                                                    {countFor(group)}
                                                </span>
                                            </button>
                                            {hideable ? (
                                                <button
                                                    onClick={() => hideGroup(group)}
                                                    aria-label={`Hide ${group}`}
                                                    title="Hide this category (bring it back in Settings)"
                                                    className={`hidden group-hover:flex items-center justify-center w-6 h-6 mr-1 rounded flex-shrink-0 ${active ? 'hover:bg-black/20' : 'text-tv-subtle hover:text-tv-text hover:bg-tv-field'}`}
                                                >
                                                    <EyeOff size={13} aria-hidden="true" />
                                                </button>
                                            ) : <span className="w-1" aria-hidden="true" />}
                                        </div>
                                    );
                                })}
                            </nav>
                            {hiddenGroups.length > 0 && (
                                <button
                                    onClick={openHiddenSettings}
                                    className="mt-1 px-2 py-1 text-[0.6875rem] text-tv-subtle hover:text-tv-text transition flex items-center gap-1.5"
                                >
                                    <EyeOff size={12} aria-hidden="true" />
                                    {hiddenGroups.length} hidden · Manage
                                </button>
                            )}
                        </section>

                        {/* Channel list preview */}
                        <section>
                            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-1 px-1.5 truncate">
                                {searchQuery ? 'Search results' : `${currentGroup} channels`}
                            </h2>
                            <ul className="space-y-px">
                                {filteredChannels.slice(0, CHANNEL_PREVIEW_LIMIT).map((channel, idx) => {
                                    const isFav = favoriteSet.has(channel.name);
                                    const playing = selectedChannel?.url === channel.url;
                                    return (
                                        <li key={`${channel.id || channel.name}-${idx}`} className={`flex items-center rounded-md transition group ${playing ? 'bg-tv-hover' : 'hover:bg-tv-hover'}`}>
                                            <button
                                                onClick={() => handleSelectChannel(channel)}
                                                aria-current={playing ? 'true' : undefined}
                                                className={`flex-1 min-w-0 flex items-center gap-2.5 px-1 py-1 rounded-md text-[0.8125rem] text-left ${playing ? 'text-tv-text font-medium' : 'text-tv-muted group-hover:text-tv-text'}`}
                                            >
                                                <span className="w-7 h-7 bg-tv-field rounded flex items-center justify-center flex-shrink-0">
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
                                                className={`p-1.5 mr-0.5 rounded-md transition focus-visible:opacity-100 ${isFav ? 'text-amber-500' : 'text-tv-subtle opacity-0 group-hover:opacity-100 hover:text-amber-500'}`}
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

                    {justHidden && (
                        <div role="status" className="absolute left-2 right-3 bottom-3 z-30 flex items-center gap-2 px-3 py-2.5 rounded-lg bg-tv-text text-tv-bg text-xs shadow-xl">
                            <span className="flex-1 min-w-0 truncate">Hid “{justHidden}”</span>
                            <button
                                onClick={() => { setGroupsHidden([justHidden], false); setJustHidden(null); }}
                                className="font-bold uppercase tracking-wide hover:underline flex-shrink-0"
                            >
                                Undo
                            </button>
                        </div>
                    )}
                </div>
            ) : (
                /* Collapsed rail (desktop only) */
                <nav aria-label="Sidebar shortcuts" className="hidden lg:flex flex-col items-center h-full w-16 pt-3 pb-3 gap-1">
                    <RailButton label={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}` : 'Search channels'} onClick={openAndSearch}>
                        <Search size={20} />
                    </RailButton>
                    {inVod ? (
                        <>
                            <RailButton label="Home" onClick={() => handlePickVodCategory(null)}><Home size={20} /></RailButton>
                            <RailButton label="My list" onClick={() => handlePickVodCategory(MY_LIST)}><Bookmark size={20} /></RailButton>
                            <RailButton label="Categories" active={vodCategoryOpen} onClick={toggleSidebar}><List size={20} /></RailButton>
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
