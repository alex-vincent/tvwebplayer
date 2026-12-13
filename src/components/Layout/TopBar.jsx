import React, { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { focusSearchInput } from './SearchScreen';
import { useSlidingIndicator, SLIDING_PILL_CLASS } from '../Shared/useSlidingIndicator';
import { Monitor, PanelLeftClose, PanelLeftOpen, Search, Settings, Tv, Film, Clapperboard, Server, Globe, Trophy, Radio } from 'lucide-react';

const SECTIONS = [
    { id: 'live', label: 'Live TV', icon: Tv, needs: 'channels' },
    { id: 'sports', label: 'Sports', icon: Trophy, needs: 'channels' },
    { id: 'radio', label: 'Radio', icon: Radio, needs: 'radio' },
    { id: 'movie', label: 'Movies', icon: Film, needs: 'vod' },
    { id: 'series', label: 'Series', icon: Clapperboard, needs: 'vod' },
];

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

/** Which playlist source is in use, for the account chip. */
const useSource = () => useStore(useShallow((s) => {
    const host = (url) => { try { return new URL(url).host; } catch { return url || ''; } };
    if (s.xtreamCredentials?.url) return { kind: 'Xtream Codes', name: host(s.xtreamCredentials.url), icon: Server };
    if (s.stalkerCredentials?.url) return { kind: 'Stalker portal', name: host(s.stalkerCredentials.url), icon: Monitor };
    if (s.channels.length) return { kind: 'M3U playlist', name: `${s.channels.length.toLocaleString()} channels`, icon: Globe };
    return null;
}));

/**
 * Always-visible bar across the top: sidebar toggle and name; Live TV / Sports / Radio / Movies / Series;
 * the account in use, search and settings.
 */
const TopBar = () => {
    const { isSidebarOpen, toggleSidebar, forceShowPlaylistManager } = useStore(useShallow((s) => ({
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const { section, setSection } = useVodStore(useShallow((s) => ({ section: s.section, setSection: s.setSection })));
    const vodAvailable = useVodAvailable();
    const hasChannels = useStore((s) => s.channels.length > 0);
    const sportsEnabled = useVodStore((s) => s.sportsEnabled);
    const radioEnabled = useVodStore((s) => s.radioEnabled);
    const hasRadio = useStore((s) => selectRadioStations(s).length > 0) && radioEnabled;
    const sections = SECTIONS.filter((s) => (s.needs === 'vod' ? vodAvailable
        : s.needs === 'radio' ? hasRadio
            : hasChannels && (s.id !== 'sports' || sportsEnabled)));
    const source = useSource();
    const activeSection = forceShowPlaylistManager ? null : section;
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
                <span className="hidden sm:block px-1.5 text-base font-semibold text-tv-text whitespace-nowrap">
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
                    className="relative flex items-center gap-0.5 p-0.5 bg-tv-field border border-tv-border rounded-lg flex-shrink-0">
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
                                onClick={() => setSection(id)}
                                onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHovered(id); }}
                                className={`relative flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-md text-xs sm:text-[0.8125rem] font-semibold transition-colors duration-300 ${lit === id
                                    ? 'text-tv-text'
                                    : 'text-tv-muted'}`}
                            >
                                {/* Up 1px: Geist's letters sit a little high in their line, so a centred icon looks low */}
                                <Icon size={15} className="flex-shrink-0 relative -top-px" aria-hidden="true" />
                                <span className="hidden sm:inline">{label}</span>
                            </button>
                        );
                    })}
                </nav>
            )}

            {/* Right: account, search, settings */}
            <div className="flex items-center justify-end gap-1 min-w-0 flex-1">
                {source && (
                    <button
                        onClick={openSettings}
                        title={`${source.kind}: ${source.name}. Open settings`}
                        className="hidden lg:flex items-center gap-2 min-w-0 max-w-[14rem] px-2.5 py-1 mr-1 rounded-lg hover:bg-tv-hover transition text-left"
                    >
                        <source.icon size={15} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                        <span className="min-w-0 leading-tight">
                            <span className="block text-[0.8125rem] font-medium text-tv-text truncate">{source.name}</span>
                            <span className="block text-[0.6875rem] text-tv-subtle truncate">{source.kind}</span>
                        </span>
                    </button>
                )}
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
