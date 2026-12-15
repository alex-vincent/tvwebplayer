import React from 'react'
import WatchPage from './components/Watch/WatchPage'
import Sidebar from './components/Layout/Sidebar'
import TopBar from './components/Layout/TopBar'
import GlassTabs from './components/Layout/GlassTabs'
import Dock from './components/Layout/Dock'
import SearchScreen, { focusSearchInput } from './components/Layout/SearchScreen'
import { ToastHost } from './components/Shared/Toast'
import PlaylistManager from './components/Playlist/PlaylistManager'
import VodView from './components/Vod/VodView'
import SportsView from './components/Sports/SportsView'
import RadioView from './components/Radio/RadioView'
import RadioBar from './components/Radio/RadioBar'
import VideoBar, { PlaybackHost } from './components/Player/VideoBar'
import { usePageTitle } from './components/Layout/usePageTitle'
import { useXtreamCatchup } from './store/useXtreamCatchup'
import { useVodStore, loadVodState } from './store/useVodStore'
import { alignVodToPlaylist } from './store/playlists'
import { useStore, loadSavedState } from './store/useStore'
import { usePlayback } from './store/usePlaybackStore'
import { useAppView, useUrlSync, restoreRoute } from './utils/router'
import { requestPersistentStorage } from './utils/idbStorage'
import { addPresetAddons } from './utils/stremioPresets'
import { useShallow } from 'zustand/react/shallow'
import { useAppearance } from './theme'
import { Loader2 } from 'lucide-react'

const isSmallScreen = () => window.innerWidth < 1024;

function App() {
    const [ready, setReady] = React.useState(false);
    const {
        selectedChannel,
        isSidebarOpen,
        toggleSidebar,
        hasChannels,
        playlistId,
    } = useStore(useShallow((s) => ({
        selectedChannel: s.selectedChannel,
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        hasChannels: s.channels.length > 0,
        playlistId: s.activePlaylistId,
    })));
    // Which page to show: Settings, Live TV, Sports, Radio, Movies or Series (see appView)
    const view = useAppView();
    const showPlaylistManager = view === 'settings';
    const showVod = view === 'movie' || view === 'series';
    const showSports = view === 'sports';
    const showRadio = view === 'radio';
    const showLive = view === 'live';

    // The address bar follows the page, so a refresh comes back to it (and Back/Forward work)
    useUrlSync(ready, view);

    // A video keeps playing while you browse the other tabs, in the bar at the bottom
    const vodPlaying = useVodStore((s) => s.playing);
    const vodMinimized = useVodStore((s) => s.vodMinimized);
    const vodOnScreen = !showPlaylistManager && showVod && !!vodPlaying && !vodMinimized;
    const liveOnScreen = showLive && !!selectedChannel;
    // A channel at full size (not docked above the guide), which phones only show held sideways
    const liveFullSize = usePlayback((s) => liveOnScreen && !!s.liveSlot && !s.liveSlot.docked);
    const videoBar = vodPlaying ? (vodOnScreen ? null : 'vod') : selectedChannel && !liveOnScreen ? 'live' : null;

    // Name what's playing in the browser tab, like YouTube does
    usePageTitle({
        liveChannel: ready ? selectedChannel : null,
        vodItem: ready ? vodPlaying : null,
    });

    // Which Xtream channels keep a catch-up archive, for channels saved before that was read
    useXtreamCatchup(ready);

    // Apply theme/accent/size once saved settings have loaded
    useAppearance(ready);

    // Once there's something worth keeping, ask the browser not to clear it automatically
    React.useEffect(() => {
        if (ready && hasChannels) requestPersistentStorage();
    }, [ready, hasChannels]);

    // Keyboard shortcut: "[" or Ctrl/Cmd+B toggles the sidebar
    React.useEffect(() => {
        const onKey = (e) => {
            if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
            if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                useStore.getState().openSearch();
                focusSearchInput(); // now, so the first letters typed aren't lost
                return;
            }
            const bracket = e.key === '[' && !e.ctrlKey && !e.metaKey && !e.altKey;
            const ctrlB = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b';
            if (!bracket && !ctrlB) return;
            e.preventDefault();
            useStore.getState().toggleSidebar();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    // Esc closes the sidebar when it's open over the page (small screens), before the player
    // treats Esc as "leave this channel". Capture phase, so it runs first.
    React.useEffect(() => {
        const onKey = (e) => {
            if (e.key !== 'Escape' || !isSmallScreen() || !useStore.getState().isSidebarOpen) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            useStore.getState().toggleSidebar();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);

    React.useEffect(() => {
        Promise.all([loadSavedState(), loadVodState()]).then(alignVodToPlaylist).catch((err) => {
            console.warn('Could not load all of the saved data:', err);
        }).finally(() => {
            addPresetAddons() // Stremio addons set in VITE_STREMIO_ADDONS, in the background
                .catch((err) => console.warn('Could not add the preset Stremio addons:', err))
            // On phones and small tablets the sidebar overlays the content, so start closed
            if (isSmallScreen() && useStore.getState().isSidebarOpen) {
                useStore.setState({ isSidebarOpen: false });
            }
            // The page in the address (after a refresh, or from a link)
            restoreRoute();
            setReady(true);
        });
    }, []);

    if (!ready) {
        return (
            <div className="fixed inset-0 flex items-center justify-center gap-3 bg-tv-bg text-tv-muted text-sm" role="status">
                <Loader2 className="animate-spin text-tv-accent-fg" size={20} aria-hidden="true" />
                Loading your channels…
            </div>
        );
    }

    // Pinned to the visible screen (fixed inset-0), not h-screen: on iPhones 100vh is the height
    // with Safari's toolbar hidden, which pushed the radio bar under the toolbar. Being a fixed,
    // solid box over the top edge also gives Safari a steady colour for the status bar strip.
    // Clipped, not just hidden: scrolling something into view could still push a hidden box up.
    // Padded for the notch and status bar where the page draws behind them (viewport-fit=cover).
    return (
        <div className="fixed inset-0 flex flex-col bg-tv-bg overflow-hidden overflow-clip text-tv-text pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            <TopBar vodOnScreen={vodOnScreen} liveOnScreen={liveOnScreen} />
            <SearchScreen />
            <div className="flex flex-1 min-h-0">
            {/* Backdrop for the overlay sidebar on small screens (below the top bar, so it stays usable) */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-x-0 bottom-0 top-[calc(3rem+env(safe-area-inset-top))] z-40 sm:top-0 sm:z-[29] standard:top-[calc(3rem+env(safe-area-inset-top))] standard:z-40 bg-black/35 standard:bg-black/50 lg:hidden"
                    onClick={toggleSidebar}
                    aria-hidden="true"
                />
            )}

            <Sidebar />
            {/* isolate: nothing inside (e.g. the docked video) can stack above the sidebar overlay */}
            <main className="flex-1 h-full min-w-0 relative isolate">
                {/* key: each section fades in as it takes over */}
                <div key={view} className="page-in h-full">
                {showPlaylistManager ? (
                    <PlaylistManager />
                ) : showVod ? (
                    <VodView key={playlistId} type={view} />
                ) : showSports ? (
                    <SportsView />
                ) : showRadio ? (
                    <RadioView />
                ) : (
                    // Live TV: the docked video above the guide, empty until a channel is picked
                    <WatchPage channel={selectedChannel} />
                )}
                </div>
            </main>
            </div>
            <Dock>
                {/* Keep playing while you browse the other tabs */}
                <RadioBar />
                {videoBar && <VideoBar kind={videoBar} />}
                {/* Phones: the sections, along the bottom. A movie or a full-size channel gets the whole
                    screen: they'd cover its controls */}
                {!vodOnScreen && !liveFullSize && <GlassTabs variant="bottom" />}
            </Dock>
            <PlaybackHost mini={!!videoBar} />
            <ToastHost />
        </div>
    );
}

export default App;
