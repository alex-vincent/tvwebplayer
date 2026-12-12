import React, { useLayoutEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { focusSearchInput } from './SearchScreen';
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

/**
 * A pill behind the section tabs that slides and stretches to the selected tab.
 * Placed straight on the element (no re-render per move); jumps without sliding on first show,
 * on resize and when coming back from Settings, so it only animates when the user switches tabs.
 */
const useSlidingIndicator = (activeId, ids) => {
    const navRef = useRef(null);
    const pillRef = useRef(null);
    const tabRefs = useRef({});
    const shown = useRef(false);
    const active = useRef(activeId);
    active.current = activeId;

    const place = (animate) => {
        const pill = pillRef.current;
        if (!navRef.current || !pill) { shown.current = false; return; }
        const tab = active.current && tabRefs.current[active.current];
        if (!tab) {
            pill.style.opacity = '0';
            shown.current = false;
            return;
        }
        pill.style.transition = animate ? '' : 'none';
        pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
        pill.style.width = `${tab.offsetWidth}px`;
        pill.style.height = `${tab.offsetHeight}px`;
        pill.style.opacity = '1';
        if (!animate) {
            pill.getBoundingClientRect(); // apply the jump before turning transitions back on
            pill.style.transition = '';
        }
        shown.current = true;
    };

    useLayoutEffect(() => place(shown.current), [activeId, ids]); // eslint-disable-line react-hooks/exhaustive-deps

    // Labels hide on narrow screens and the font can load late: follow without sliding.
    // An observer reports once as soon as it starts watching; that first report is skipped.
    useLayoutEffect(() => {
        if (!navRef.current) return undefined;
        let started = false;
        const observer = new ResizeObserver(() => {
            if (started) place(false);
            started = true;
        });
        observer.observe(navRef.current);
        Object.values(tabRefs.current).forEach((el) => el && observer.observe(el));
        return () => observer.disconnect();
    }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

    return { navRef, pillRef, tabRef: (id) => (el) => { tabRefs.current[id] = el; } };
};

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
    const { navRef, pillRef, tabRef } = useSlidingIndicator(activeSection, sections.map((x) => x.id).join());

    const openSettings = () => {
        useStore.getState().setSelectedChannel(null);
        useVodStore.getState().stopVod();
        useStore.getState().setForceShowPlaylistManager(true);
    };

    return (
        <header className="h-12 flex-shrink-0 flex items-center gap-2 px-2 sm:px-3 bg-tv-bg z-30">
            {/* Left: sidebar and name */}
            <div className="flex items-center gap-1 min-w-0 flex-1">
                <IconButton label={isSidebarOpen ? 'Hide categories ( [ )' : 'Show categories ( [ )'} onClick={toggleSidebar} active={isSidebarOpen}>
                    {isSidebarOpen ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}
                </IconButton>
                <span className="hidden sm:block px-1.5 text-base font-semibold text-tv-text whitespace-nowrap">
                    Plexify
                </span>
            </div>

            {/* Center: sections */}
            {sections.length > 1 && (
                <nav ref={navRef} role="tablist" aria-label="Section" className="relative flex items-center gap-0.5 p-0.5 bg-tv-field border border-tv-border rounded-lg flex-shrink-0">
                    <span
                        ref={pillRef}
                        aria-hidden="true"
                        className="absolute top-0 left-0 rounded-md bg-tv-text/15 opacity-0 pointer-events-none will-change-transform transition-[transform,width,height,opacity] duration-[420ms] ease-[cubic-bezier(0.34,1.3,0.5,1)]"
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
                                className={`relative flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-md text-xs sm:text-[0.8125rem] font-semibold transition-colors duration-300 ${active
                                    ? 'text-tv-text'
                                    : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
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
