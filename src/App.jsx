import React from 'react'
import WatchPage from './components/Watch/WatchPage'
import Sidebar from './components/Layout/Sidebar'
import PlaylistManager from './components/Playlist/PlaylistManager'
import EPGGrid from './components/Dashboard/EPGGrid'
import VodView from './components/Vod/VodView'
import { useVodStore, loadVodState, useVodAvailable } from './store/useVodStore'
import { useStore, loadSavedState } from './store/useStore'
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
    const section = useVodStore((s) => s.section);
    const vodAvailable = useVodAvailable();
    const showVod = vodAvailable && section !== 'live';

    // Apply theme/accent/size once saved settings have loaded
    useAppearance(ready);

    // Keyboard shortcut: "[" or Ctrl/Cmd+B toggles the sidebar
    React.useEffect(() => {
        const onKey = (e) => {
            if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
            const bracket = e.key === '[' && !e.ctrlKey && !e.metaKey && !e.altKey;
            const ctrlB = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b';
            if (!bracket && !ctrlB) return;
            e.preventDefault();
            useStore.getState().toggleSidebar();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    React.useEffect(() => {
        Promise.all([loadSavedState(), loadVodState()]).finally(() => {
            // On phones and small tablets the sidebar overlays the content, so start closed
            if (isSmallScreen() && useStore.getState().isSidebarOpen) {
                useStore.setState({ isSidebarOpen: false });
            }
            setReady(true);
        });
    }, []);

    if (!ready) {
        return (
            <div className="flex h-screen w-screen items-center justify-center gap-3 bg-tv-bg text-tv-muted text-sm" role="status">
                <Loader2 className="animate-spin text-tv-accent-fg" size={20} aria-hidden="true" />
                Loading your channels…
            </div>
        );
    }

    return (
        <div className="flex h-screen w-screen bg-tv-bg overflow-hidden text-tv-text">
            {/* Backdrop for the overlay sidebar on small screens */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-0 z-40 bg-black/50 lg:hidden"
                    onClick={toggleSidebar}
                    aria-hidden="true"
                />
            )}

            <Sidebar />
            <main className="flex-1 h-full min-w-0 relative">
                {(forceShowPlaylistManager || !hasChannels) ? (
                    <PlaylistManager />
                ) : showVod ? (
                    <VodView type={section} />
                ) : selectedChannel ? (
                    <WatchPage channel={selectedChannel} />
                ) : (
                    <EPGGrid />
                )}
            </main>
        </div>
    );
}

export default App;
