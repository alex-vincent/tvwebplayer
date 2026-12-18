import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { useVodAvailable } from '../../store/useVodStore';
import { usePlayback } from '../../store/usePlaybackStore';
import { useSections } from './sections';
import GlassTabs from './GlassTabs';
import { focusSearchInput } from './SearchScreen';
import PlaylistMenu from './PlaylistMenu';
import { PanelLeftClose, PanelLeftOpen, Search, Settings } from 'lucide-react';

const IconButton = ({ label, onClick, active, children }) => (
    <button
        onClick={onClick}
        aria-label={label}
        title={label}
        aria-pressed={active}
        className={`w-9 h-9 flex items-center justify-center rounded-full standard:rounded-lg transition flex-shrink-0 active:scale-90 ${active
            ? 'bg-tv-text/15 text-tv-text'
            : 'text-tv-muted hover:text-tv-text hover:bg-tv-text/10'}`}
    >
        {children}
    </button>
);

const CAPSULE = 'relative flex items-center gap-1 min-w-0 sm:glass sm:rounded-full sm:h-11 sm:px-1 standard:px-0 pointer-events-auto';

/**
 * The top bar: sidebar toggle and name; Live TV / Sports / Radio / Movies / Series (on phones they're
 * along the bottom instead); the playlist in use (and switching to another), search and settings.
 *
 * On phones it's a solid row. From there up it's three glass capsules floating over the page, which
 * leaves them room at its top (--top-h). Over a full-size video they come and go with its controls.
 * In the Standard style it's the solid row at every size.
 */
const TopBar = ({ vodOnScreen, liveOnScreen }) => {
    const { isSidebarOpen, toggleSidebar, forceShowPlaylistManager } = useStore(useShallow((s) => ({
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const vodAvailable = useVodAvailable();
    const { active } = useSections();
    const overVideo = usePlayback((s) => vodOnScreen || (liveOnScreen && !!s.liveSlot && !s.liveSlot.docked));
    const controlsShown = usePlayback((s) => s.controlsShown);

    // What the sidebar holds: Movies and Series list the home page's lists, Live TV its categories
    const sidebarWhat = vodAvailable && (active === 'movie' || active === 'series') ? 'lists' : 'categories';

    // Anything playing carries on in the bar at the bottom
    const openSettings = () => useStore.getState().setForceShowPlaylistManager(true);

    return (
        <header
            className={`relative z-30 flex-shrink-0 h-12 flex items-center gap-2 px-2 bg-tv-bg transition-opacity duration-300
                sm:absolute sm:top-[env(safe-area-inset-top)] sm:left-[env(safe-area-inset-left)] sm:right-[env(safe-area-inset-right)] sm:h-[var(--top-h)] sm:px-2.5 sm:bg-transparent sm:pointer-events-none
                standard:relative standard:inset-auto standard:h-12 standard:bg-tv-bg standard:!opacity-100
                ${overVideo && !controlsShown ? 'sm:opacity-0 sm:hover:opacity-100 sm:focus-within:opacity-100' : ''}`}
        >
            {/* What scrolls up behind the capsules softens first */}
            {!liveOnScreen && !overVideo && <span className="edge-blur hidden sm:block standard:!hidden absolute inset-0 -z-10" aria-hidden="true" />}

            {/* Left: the name, all of it a button for the sidebar */}
            <div className="flex min-w-0 flex-1">
                <button
                    onClick={toggleSidebar}
                    aria-label={`${isSidebarOpen ? 'Hide' : 'Show'} ${sidebarWhat} ( [ )`}
                    title={`${isSidebarOpen ? 'Hide' : 'Show'} ${sidebarWhat} ( [ )`}
                    aria-expanded={isSidebarOpen}
                    className={`group ${CAPSULE} rounded-lg transition-transform active:scale-[0.97]`}
                >
                    <span className={`w-9 h-9 flex items-center justify-center rounded-full standard:rounded-lg transition-colors flex-shrink-0 ${isSidebarOpen
                        ? 'bg-tv-text/15 text-tv-text'
                        : 'text-tv-muted group-hover:text-tv-text group-hover:bg-tv-text/10'}`}
                    >
                        {isSidebarOpen ? <PanelLeftClose size={19} aria-hidden="true" /> : <PanelLeftOpen size={19} aria-hidden="true" />}
                    </span>
                    <span className="sm:hidden md:block px-1.5 sm:pr-3 text-base font-semibold text-tv-text whitespace-nowrap">
                        TVWebplayer
                    </span>
                </button>
            </div>

            {/* Center: sections */}
            <div className="hidden sm:block flex-shrink-0 pointer-events-auto"><GlassTabs variant="top" /></div>

            {/* Right: account, search, settings */}
            <div className="flex justify-end min-w-0 flex-1">
                <div className={CAPSULE}>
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
            </div>
        </header>
    );
};

export default TopBar;
