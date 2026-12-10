import React, { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { ChevronLeft, Monitor, List, Settings, Star, Search, X, LayoutGrid } from 'lucide-react';

const CHANNEL_PREVIEW_LIMIT = 50;
const isSmallScreen = () => window.innerWidth < 1024;

const Sidebar = () => {
    const {
        isSidebarOpen,
        toggleSidebar,
        groups,
        currentGroup,
        setCurrentGroup,
        channels,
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
        setSelectedChannel: s.setSelectedChannel,
        favorites: s.favorites,
        toggleFavorite: s.toggleFavorite,
        searchQuery: s.searchQuery,
        setSearchQuery: s.setSearchQuery,
        setForceShowPlaylistManager: s.setForceShowPlaylistManager,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));

    const closeOnSmallScreen = () => {
        if (isSmallScreen()) toggleSidebar();
    };

    const handleOpenSettings = () => {
        setSelectedChannel(null);
        setForceShowPlaylistManager(true);
        closeOnSmallScreen();
    };

    const handleSelectGroup = (group) => {
        setCurrentGroup(group);
        setSelectedChannel(null);
        setForceShowPlaylistManager(false);
    };

    const handleSelectChannel = (channel) => {
        setSelectedChannel(channel);
        closeOnSmallScreen();
    };

    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

    // Channel count per group, computed in one pass
    const groupCounts = useMemo(() => {
        const counts = new Map();
        for (const c of channels) counts.set(c.group, (counts.get(c.group) || 0) + 1);
        return counts;
    }, [channels]);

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

    const sidebarGroups = ['All', 'Favorites', ...groups.filter(g => g !== 'All')];
    const countFor = (group) =>
        group === 'All' ? channels.length : group === 'Favorites' ? favoriteSet.size : groupCounts.get(group) || 0;

    return (
        <aside
            aria-label="Channel navigation"
            className={`h-full bg-tv-surface flex flex-col flex-shrink-0 overflow-hidden transition-[width,transform] duration-300
                fixed inset-y-0 left-0 z-50 lg:static lg:z-auto
                ${isSidebarOpen ? 'w-80 max-w-[85vw] translate-x-0' : 'w-80 -translate-x-full lg:w-0 lg:translate-x-0 invisible'}`}
        >
            <div className="flex flex-col h-full w-80 max-w-[85vw] border-r border-tv-border">
                <div className="p-5 pb-4">
                    <div className="flex items-center justify-between mb-5">
                        <h1 className="text-xl font-bold text-tv-accent-fg flex items-center gap-2">
                            <Monitor aria-hidden="true" />
                            IPTV Pro
                        </h1>
                        <button
                            onClick={toggleSidebar}
                            aria-label="Hide sidebar"
                            title="Hide sidebar"
                            className="p-1.5 rounded-lg text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                        >
                            <ChevronLeft size={22} />
                        </button>
                    </div>

                    {/* Search */}
                    <div className="relative group">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg transition-colors pointer-events-none" size={18} aria-hidden="true" />
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search channels…"
                            aria-label="Search channels"
                            className="w-full bg-tv-field border border-tv-border rounded-lg py-2.5 pl-10 pr-9 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent focus:ring-offset-0 outline-none transition placeholder:text-tv-subtle [&::-webkit-search-cancel-button]:hidden"
                        />
                        {searchQuery && (
                            <button
                                onClick={() => setSearchQuery('')}
                                aria-label="Clear search"
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-tv-subtle hover:text-tv-text"
                            >
                                <X size={16} />
                            </button>
                        )}
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto px-3 space-y-6 pb-6 custom-scrollbar">
                    {/* Categories */}
                    <section>
                        <h2 className="text-[0.6875rem] font-semibold text-tv-subtle uppercase tracking-widest mb-2 px-3">Categories</h2>
                        <nav className="space-y-0.5">
                            {sidebarGroups.map((group) => {
                                const active = currentGroup === group;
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
                                return (
                                    <li key={`${channel.id || channel.name}-${idx}`} className="flex items-center rounded-lg hover:bg-tv-hover transition group">
                                        <button
                                            onClick={() => handleSelectChannel(channel)}
                                            className="flex-1 min-w-0 flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-tv-muted group-hover:text-tv-text text-left"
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
                </div>

                <div className="p-4 border-t border-tv-border">
                    <button
                        onClick={handleOpenSettings}
                        aria-current={forceShowPlaylistManager ? 'page' : undefined}
                        className="flex items-center justify-center gap-2 w-full px-3 py-3 rounded-xl text-sm font-medium bg-tv-field text-tv-muted hover:bg-tv-hover hover:text-tv-text border border-tv-border transition active:scale-[0.98]"
                    >
                        <Settings size={18} aria-hidden="true" />
                        Settings
                    </button>
                </div>
            </div>
        </aside>
    );
};

export default Sidebar;
