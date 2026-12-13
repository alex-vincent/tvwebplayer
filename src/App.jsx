import React from 'react'
import WatchPage from './components/Watch/WatchPage'
import Sidebar from './components/Layout/Sidebar'
import TopBar from './components/Layout/TopBar'
import SearchScreen from './components/Layout/SearchScreen'
import PlaylistManager from './components/Playlist/PlaylistManager'
import VodView from './components/Vod/VodView'
import SportsView from './components/Sports/SportsView'
import RadioView from './components/Radio/RadioView'
import RadioBar from './components/Radio/RadioBar'
import VideoBar, { PlaybackHost } from './components/Player/VideoBar'
import { usePageTitle } from './components/Layout/usePageTitle'
import { useXtreamCatchup } from './store/useXtreamCatchup'
import { useVodStore, loadVodState, useVodAvailable } from './store/useVodStore'
import { useStore, loadSavedState, selectRadioStations } from './store/useStore'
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
        forceShowPlaylistManager,
    } = useStore(useShallow((s) => ({
        selectedChannel: s.selectedChannel,
        isSidebarOpen: s.isSidebarOpen,
        toggleSidebar: s.toggleSidebar,
        hasChannels: s.channels.length > 0,
        forceShowPlaylistManager: s.forceShowPlaylistManager,
    })));
    const storedSection = useVodStore((s) => s.section);
    // Media servers, or Stremio addons with streams: movies and series without a TV playlist
    const hasServers = useVodStore((s) => s.mediaServers.length > 0 || s.stremioAddons.some((a) => a.resources?.some((r) => r.name === 'stream')));
    const sportsEnabled = useVodStore((s) => s.sportsEnabled);
    const vodAvailable = useVodAvailable();
    const radioEnabled = useVodStore((s) => s.radioEnabled);
    const hasRadio = useStore((s) => selectRadioStations(s).length > 0) && radioEnabled;
    // With only a media server or addons (no TV playlist) there's no Live TV or Sports to show: open Movies instead
    const isVodSection = (s) => s === 'movie' || s === 'series';
    const section = !hasChannels && hasServers && !isVodSection(storedSection) ? 'movie' : storedSection;
    const showVod = vodAvailable && isVodSection(section);
    const showSports = hasChannels && sportsEnabled && section === 'sports';
    const showRadio = hasRadio && section === 'radio';
    const showPlaylistManager = forceShowPlaylistManager || (!hasChannels && !hasRadio && !(hasServers && vodAvailable));
    const showLive = !showPlaylistManager && !showVod && !showSports && !showRadio;

    // A video keeps playing while you browse the other tabs, in the bar at the bottom
    const vodPlaying = useVodStore((s) => s.playing);
    const vodMinimized = useVodStore((s) => s.vodMinimized);
    const vodOnScreen = !showPlaylistManager && showVod && !!vodPlaying && !vodMinimized;
    const liveOnScreen = showLive && !!selectedChannel;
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
        Promise.all([loadSavedState(), loadVodState()]).finally(() => {
            addPresetAddons() // Stremio addons set in VITE_STREMIO_ADDONS, in the background
                .catch((err) => console.warn('Could not add the preset Stremio addons:', err))
            // On phones and small tablets the sidebar overlays the content, so start closed
            if (isSmallScreen() && useStore.getState().isSidebarOpen) {
                useStore.setState({ isSidebarOpen: false });
            }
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
    // Padded for the notch and status bar where the page draws behind them (viewport-fit=cover).
    return (
        <div className="fixed inset-0 flex flex-col bg-tv-bg overflow-hidden text-tv-text pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            <TopBar />
            <SearchScreen />
            <div className="flex flex-1 min-h-0">
            {/* Backdrop for the overlay sidebar on small screens (below the top bar, so it stays usable) */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-x-0 bottom-0 top-[calc(3rem+env(safe-area-inset-top))] z-40 bg-black/50 lg:hidden"
                    onClick={toggleSidebar}
                    aria-hidden="true"
                />
            )}

            <Sidebar />
            {/* isolate: nothing inside (e.g. the docked video) can stack above the sidebar overlay */}
            <main className="flex-1 h-full min-w-0 relative isolate">
                {showPlaylistManager ? (
                    <PlaylistManager />
                ) : showVod ? (
                    <VodView type={section} />
                ) : showSports ? (
                    <SportsView />
                ) : showRadio ? (
                    <RadioView />
                ) : (
                    // Live TV: the docked video above the guide, empty until a channel is picked
                    <WatchPage channel={selectedChannel} />
                )}
            </main>
            </div>
            {/* Keep playing while you browse the other tabs */}
            <RadioBar />
            {videoBar && <VideoBar kind={videoBar} />}
            <PlaybackHost mini={!!videoBar} />
        </div>
    );
}

export default App;
