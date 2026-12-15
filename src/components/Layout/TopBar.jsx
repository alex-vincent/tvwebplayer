import React, { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { useVodAvailable } from '../../store/useVodStore';
import { useSections, goToSection } from './sections';
import { focusSearchInput } from './SearchScreen';
import PlaylistMenu from './PlaylistMenu';
import { useSlidingIndicator, SLIDING_PILL_CLASS } from '../Shared/useSlidingIndicator';
import { PanelLeftClose, PanelLeftOpen, Search, Settings } from 'lucide-react';

const IconButton = ({ label, onClick, active, children }) => (
    <button
        onClick={onClick}
        aria-label={label}
        title={label}
        aria-pressed={active}
        className={`w-9 h-9 flex items-center justify-center rounded-lg transition flex-shrink-0 ${active
            ? 'bg-tv-hover text-tv-text'
            : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
    >
        {children}
    </button>
);

/**
 * Always-visible bar across the top: sidebar toggle and name; Live TV / Sports / Radio / Movies / Series
 * (on phones they're along the bottom instead, see TabBar);
 * the playlist in use (and switching to another), search and settings.
 */
const TopBar = () => {
    const { isSidebarOpen, toggleSidebar, forceShowPlaylistManager } = useStore(useShallow((s) => ({
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const vodAvailable = useVodAvailable();
    const { sections, active: activeSection } = useSections();
    // The pill follows the mouse: it leaves the selected tab for the one pointed at and slides back on the way out.
    // Mouse only, so a tap on a phone doesn't leave the pill stuck on a tab.
    const [hovered, setHovered] = useState(null);
    const lit = hovered && sections.some((x) => x.id === hovered) ? hovered : activeSection;
    const { navRef, pillRef, tabRef } = useSlidingIndicator(lit, sections.map((x) => x.id).join());

    // What the sidebar holds: Movies and Series list the home page's lists, Live TV its categories
    const sidebarWhat = vodAvailable && (activeSection === 'movie' || activeSection === 'series') ? 'lists' : 'categories';

    // Anything playing carries on in the bar at the bottom
    const openSettings = () => useStore.getState().setForceShowPlaylistManager(true);

    return (
        <header className="h-12 flex-shrink-0 flex items-center gap-2 px-2 sm:px-3 bg-tv-bg z-30">
            {/* Left: sidebar and name */}
            <div className="flex items-center gap-1 min-w-0 flex-1">
                <IconButton label={`${isSidebarOpen ? 'Hide' : 'Show'} ${sidebarWhat} ( [ )`} onClick={toggleSidebar} active={isSidebarOpen}>
                    {isSidebarOpen ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}
                </IconButton>
                <span className="px-1.5 text-base font-semibold text-tv-text whitespace-nowrap">
                    Plexify
                </span>
            </div>

            {/* Center: sections */}
            {sections.length > 1 && (
                <nav
                    ref={navRef}
                    role="tablist"
                    aria-label="Section"
                    // Left on the row, not each tab, so crossing the gap between two tabs doesn't send the pill home
                    onPointerLeave={() => setHovered(null)}
                    className="relative hidden sm:flex items-center gap-0.5 p-0.5 bg-tv-field border border-tv-border rounded-lg flex-shrink-0">
                    <span
                        ref={pillRef}
                        aria-hidden="true"
                        className={`${SLIDING_PILL_CLASS} rounded-md bg-tv-text/15`}
                    />
                    {sections.map(({ id, label, icon: Icon }) => {
                        const active = activeSection === id;
                        return (
                            <button
                                key={id}
                                ref={tabRef(id)}
                                role="tab"
                                aria-selected={active}
                                aria-label={label}
                                title={label}
                                onClick={() => goToSection(id)}
                                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHovered(id); }}
                                className={`relative flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-md text-[0.8125rem] font-semibold transition-colors duration-300 ${lit === id
                                    ? 'text-tv-text'
                                    : 'text-tv-muted'}`}
                            >
                                {/* Up 1px: Geist's letters sit a little high in their line, so a centred icon looks low */}
                                <Icon size={15} className="flex-shrink-0 relative -top-px" aria-hidden="true" />
                                <span>{label}</span>
                            </button>
                        );
                    })}
                </nav>
            )}

            {/* Right: account, search, settings */}
            <div className="flex items-center justify-end gap-1 min-w-0 flex-1">
                <PlaylistMenu onManage={openSettings} />
                <IconButton
                    label="Search ( / )"
                    onClick={() => {
                        // Focus in this same tap so phone keyboards come up (iPhones need that)
                        useStore.getState().openSearch();
                        focusSearchInput();
                    }}
                >
                    <Search size={18} />
                </IconButton>
                <IconButton label="Settings" onClick={openSettings} active={forceShowPlaylistManager}>
                    <Settings size={18} />
                </IconButton>
            </div>
        </header>
    );
};

export default TopBar;
