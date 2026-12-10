import React, { useMemo, useRef, useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { Monitor, List, Settings, Star, Search, X, LayoutGrid, PanelLeftClose, PanelLeftOpen, Tv, Film, Clapperboard, Home, Bookmark, Loader2 } from 'lucide-react';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { useVodCategories, MY_LIST } from '../Vod/VodBrowser';

const CHANNEL_PREVIEW_LIMIT = 50;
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

const SECTIONS = [
    { id: 'live', label: 'Live TV', icon: Tv },
    { id: 'movie', label: 'Movies', icon: Film },
    { id: 'series', label: 'Series', icon: Clapperboard },
];

/** Live TV / Movies / Series switch (only when Movies & Series are enabled). */
const SectionTabs = ({ section, onChange }) => (
    <div role="tablist" aria-label="Section" className="grid grid-cols-3 gap-1 p-1 mb-3 mx-1 bg-tv-field border border-tv-border rounded-lg">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
                key={id}
                role="tab"
                aria-selected={section === id}
                onClick={() => onChange(id)}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-semibold transition ${section === id
                    ? 'bg-tv-accent text-tv-on-accent shadow-sm'
                    : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
            >
                <Icon size={14} aria-hidden="true" />
                {label}
            </button>
        ))}
    </div>
);

const NavItem = ({ active, icon: Icon, label, onClick, count }) => (
    <button
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        className={`w-full text-left px-3 py-2.5 rounded-lg transition text-sm flex items-center justify-between gap-2 group ${active
            ? 'bg-tv-accent text-tv-on-accent font-medium shadow-sm'
            : 'text-tv-muted hover:bg-tv-hover hover:text-tv-text'}`}
    >
        <span className="flex items-center gap-2.5 min-w-0">
            <Icon size={16} className="flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{label}</span>
        </span>
        {count != null && (
            <span className={`text-[0.6875rem] tabular-nums px-1.5 py-0.5 rounded flex-shrink-0 ${active ? 'bg-black/20 text-tv-on-accent' : 'bg-tv-field text-tv-subtle group-hover:text-tv-muted'}`}>
                {count}
            </span>
        )}
    </button>
);

/** Movie or series categories for the sidebar. */
const VodCategoryNav = ({ type, onPick }) => {
    const creds = useStore((s) => s.xtreamCredentials);
    const { categoryId, myListCount, onBrowse } = useVodStore(useShallow((s) => ({
        categoryId: s.category[type],
        myListCount: s.myList.filter((x) => x.type === type).length,
        onBrowse: !s.detail && !s.playing && !s.search,
    })));
    const forceShowPlaylistManager = useStore((s) => s.forceShowPlaylistManager);
    const { categories, error } = useVodCategories(creds, type);
    const browsing = onBrowse && !forceShowPlaylistManager;

    return (
        <section>
            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-2 px-3">Browse</h2>
            <nav className="space-y-0.5">
                <NavItem active={browsing && !categoryId} icon={Home} label="Home" onClick={() => onPick(null)} />
                <NavItem active={browsing && categoryId === MY_LIST} icon={Bookmark} label="My list" count={myListCount} onClick={() => onPick(MY_LIST)} />
            </nav>
            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mt-6 mb-2 px-3">Categories</h2>
            {error && <p className="px-3 text-xs text-tv-danger">Couldn&apos;t load categories.</p>}
            {!error && categories.length === 0 && (
                <p className="px-3 flex items-center gap-2 text-xs text-tv-subtle"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
            )}
            <nav className="space-y-0.5">
                {categories.map((c) => (
                    <NavItem key={c.id} active={browsing && categoryId === c.id} icon={List} label={c.name} onClick={() => onPick(c.id)} />
                ))}
            </nav>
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
        channels: s.channels,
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
    const [focusSearch, setFocusSearch] = useState(false);
    const vodAvailable = useVodAvailable();
    const { section, setSection, vodSearch, setVodSearch, setVodCategory, vodPlaying, vodCategoryOpen } = useVodStore(useShallow((s) => ({
        section: s.section,
        setSection: s.setSection,
        vodSearch: s.search,
        setVodSearch: s.setSearch,
        setVodCategory: s.setCategory,
        vodPlaying: !!s.playing,
        vodCategoryOpen: s.section !== 'live' && !!s.category[s.section],
    })));
    const inVod = vodAvailable && section !== 'live';

    // Focus the search box after opening the panel from the rail's search button
    useEffect(() => {
        if (isSidebarOpen && focusSearch) {
            searchRef.current?.focus();
            setFocusSearch(false);
        }
    }, [isSidebarOpen, focusSearch]);

    const closeOnSmallScreen = () => {
        if (isSmallScreen()) toggleSidebar();
    };

    const handleOpenSettings = () => {
        setSelectedChannel(null);
        setForceShowPlaylistManager(true);
        if (isSidebarOpen) closeOnSmallScreen();
    };

    const handleSelectSection = (next) => {
        setSection(next);
    };

    const handlePickVodCategory = (id) => {
        setVodCategory(section, id);
        closeOnSmallScreen();
    };

    const handleSelectGroup = (group) => {
        if (vodAvailable && section !== 'live') setSection('live');
        setCurrentGroup(group);
        setSelectedChannel(null);
        setForceShowPlaylistManager(false);
    };

    const handleSelectChannel = (channel) => {
        setSelectedChannel(channel);
        closeOnSmallScreen();
    };

    const openAndSearch = () => {
        setFocusSearch(true);
        if (!isSidebarOpen) toggleSidebar();
    };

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

    const sidebarGroups = ['All', 'Favorites', ...groups.filter(g => g !== 'All')];
    const countFor = (group) =>
        group === 'All' ? channels.length : group === 'Favorites' ? favoriteSet.size : groupCounts.get(group) || 0;

    // Desktop: collapsed = slim icon rail (hidden while watching, so video gets the full width).
    // Phones/tablets: the panel slides over the content and is fully hidden when closed.
    const inPlayer = inVod ? vodPlaying : !!selectedChannel;
    const onGuide = !forceShowPlaylistManager && !inPlayer && !inVod;
    const sizeClasses = isSidebarOpen
        ? 'w-80 max-w-[85vw] translate-x-0 overflow-hidden'
        : inPlayer
            ? 'w-80 -translate-x-full invisible lg:w-0 overflow-hidden'
            : 'w-80 -translate-x-full invisible lg:visible lg:translate-x-0 lg:w-16';

    return (
        <aside
            aria-label="Channel navigation"
            className={`h-full bg-tv-surface border-r border-tv-border flex flex-col flex-shrink-0 transition-[width,transform] duration-300
                fixed inset-y-0 left-0 z-50 lg:relative ${sizeClasses}`}
        >
            {isSidebarOpen ? (
                <div className="flex flex-col h-full w-80 max-w-[85vw]">
                    {/* Header: toggle sits in the same spot as the rail's expand button */}
                    <div className="px-3 pt-4 pb-4">
                        <div className="flex items-center gap-2 mb-4">
                            <button
                                onClick={toggleSidebar}
                                aria-label="Collapse sidebar"
                                title="Collapse sidebar ( [ )"
                                className="w-10 h-10 flex items-center justify-center rounded-lg text-tv-muted hover:text-tv-text hover:bg-tv-hover transition flex-shrink-0"
                            >
                                <PanelLeftClose size={20} />
                            </button>
                            <h1 className="text-xl font-bold text-tv-accent-fg flex items-center gap-2">
                                <Monitor size={22} aria-hidden="true" />
                                IPTV Pro
                            </h1>
                        </div>

                        {vodAvailable && <SectionTabs section={section} onChange={handleSelectSection} />}

                        {/* Search */}
                        <div className="relative group px-1">
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg transition-colors pointer-events-none" size={18} aria-hidden="true" />
                            <input
                                ref={searchRef}
                                type="search"
                                value={inVod ? vodSearch : searchQuery}
                                onChange={(e) => (inVod ? setVodSearch : setSearchQuery)(e.target.value)}
                                placeholder={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}…` : 'Search channels…'}
                                aria-label={inVod ? `Search ${section === 'movie' ? 'movies' : 'series'}` : 'Search channels'}
                                className="w-full bg-tv-field border border-tv-border rounded-lg py-2.5 pl-10 pr-9 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent focus:ring-offset-0 outline-none transition placeholder:text-tv-subtle [&::-webkit-search-cancel-button]:hidden"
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

                    <div className="flex-1 overflow-y-auto px-3 space-y-6 pb-6 custom-scrollbar">
                        {inVod && <VodCategoryNav key={section} type={section} onPick={handlePickVodCategory} />}

                        {!inVod && <>
                        {/* Categories */}
                        <section>
                            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-2 px-3">Categories</h2>
                            <nav className="space-y-0.5">
                                {sidebarGroups.map((group) => {
                                    const active = onGuide && currentGroup === group;
                                    return (
                                        <button
                                            key={group}
                                            onClick={() => handleSelectGroup(group)}
                                            aria-current={active ? 'true' : undefined}
                                            className={`w-full text-left px-3 py-2.5 rounded-lg transition text-sm flex items-center justify-between gap-2 group ${active
                                                ? 'bg-tv-accent text-tv-on-accent font-medium shadow-sm'
                                                : 'text-tv-muted hover:bg-tv-hover hover:text-tv-text'
                                                }`}
                                        >
                                            <span className="flex items-center gap-2.5 min-w-0">
                                                {group === 'Favorites'
                                                    ? <Star size={16} className={`flex-shrink-0 ${active ? 'fill-current' : ''}`} aria-hidden="true" />
                                                    : group === 'All'
                                                        ? <LayoutGrid size={16} className="flex-shrink-0" aria-hidden="true" />
                                                        : <List size={16} className="flex-shrink-0" aria-hidden="true" />}
                                                <span className="truncate">{group}</span>
                                            </span>
                                            <span className={`text-[0.6875rem] tabular-nums px-1.5 py-0.5 rounded flex-shrink-0 ${active ? 'bg-black/20 text-tv-on-accent' : 'bg-tv-field text-tv-subtle group-hover:text-tv-muted'}`}>
                                                {countFor(group)}
                                            </span>
                                        </button>
                                    );
                                })}
                            </nav>
                        </section>

                        {/* Channel list preview */}
                        <section>
                            <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-2 px-3 truncate">
                                {searchQuery ? 'Search results' : `${currentGroup} channels`}
                            </h2>
                            <ul className="space-y-0.5">
                                {filteredChannels.slice(0, CHANNEL_PREVIEW_LIMIT).map((channel, idx) => {
                                    const isFav = favoriteSet.has(channel.name);
                                    const playing = selectedChannel?.url === channel.url;
                                    return (
                                        <li key={`${channel.id || channel.name}-${idx}`} className={`flex items-center rounded-lg transition group ${playing ? 'bg-tv-hover' : 'hover:bg-tv-hover'}`}>
                                            <button
                                                onClick={() => handleSelectChannel(channel)}
                                                aria-current={playing ? 'true' : undefined}
                                                className={`flex-1 min-w-0 flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-left ${playing ? 'text-tv-text font-medium' : 'text-tv-muted group-hover:text-tv-text'}`}
                                            >
                                                <span className="w-8 h-8 bg-tv-field rounded flex items-center justify-center flex-shrink-0">
                                                    {channel.logo ? (
                                                        <img src={channel.logo} alt="" loading="lazy" decoding="async" className="w-6 h-6 object-contain rounded" />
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
                                                className={`p-2 mr-1 rounded-md transition focus-visible:opacity-100 ${isFav ? 'text-amber-500' : 'text-tv-subtle opacity-0 group-hover:opacity-100 hover:text-amber-500'}`}
                                            >
                                                <Star size={14} fill={isFav ? 'currentColor' : 'none'} />
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                            {filteredChannels.length > CHANNEL_PREVIEW_LIMIT && (
                                <p className="text-xs text-tv-subtle px-3 pt-2">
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

                    <div className="p-4 border-t border-tv-border">
                        <button
                            onClick={handleOpenSettings}
                            aria-current={forceShowPlaylistManager ? 'page' : undefined}
                            className={`flex items-center justify-center gap-2 w-full px-3 py-3 rounded-xl text-sm font-medium border transition active:scale-[0.98] ${forceShowPlaylistManager
                                ? 'bg-tv-accent text-tv-on-accent border-transparent'
                                : 'bg-tv-field text-tv-muted hover:bg-tv-hover hover:text-tv-text border-tv-border'}`}
                        >
                            <Settings size={18} aria-hidden="true" />
                            Settings
                        </button>
                    </div>
                </div>
            ) : (
                /* Collapsed rail (desktop only) */
                <nav aria-label="Sidebar shortcuts" className="hidden lg:flex flex-col items-center h-full w-16 pt-4 pb-4 gap-1">
                    <RailButton label="Expand sidebar" shortcut="[" onClick={toggleSidebar}>
                        <PanelLeftOpen size={20} />
                    </RailButton>
                    <div className="w-8 h-px bg-tv-border my-2" aria-hidden="true" />
                    {vodAvailable && (
                        <>
                            {SECTIONS.map(({ id, label, icon: Icon }) => (
                                <RailButton key={id} label={label} active={section === id && !forceShowPlaylistManager} onClick={() => handleSelectSection(id)}>
                                    <Icon size={20} />
                                </RailButton>
                            ))}
                            <div className="w-8 h-px bg-tv-border my-2" aria-hidden="true" />
                        </>
                    )}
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
                    <div className="flex-1" />
                    <RailButton label="Settings" active={forceShowPlaylistManager} onClick={handleOpenSettings}>
                        <Settings size={20} />
                    </RailButton>
                </nav>
            )}
        </aside>
    );
};

export default Sidebar;
