import React from 'react'
import Player from './components/Player/Player'
import Sidebar from './components/Layout/Sidebar'
import PlaylistManager from './components/Playlist/PlaylistManager'
import EPGGrid from './components/Dashboard/EPGGrid'
import { useStore, loadSavedState } from './store/useStore'
import { useShallow } from 'zustand/react/shallow'
import DraggableToggle from './components/Shared/DraggableToggle'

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

    React.useEffect(() => {
        loadSavedState().finally(() => setReady(true));
    }, []);

    if (!ready) {
        return (
            <div className="flex h-screen w-screen items-center justify-center bg-tv-bg text-gray-500 text-sm">
                Loading…
            </div>
        );
    }

    return (
        <div className="flex h-screen w-screen bg-tv-bg overflow-hidden text-white flex-col">
            <div className="flex flex-1 overflow-hidden">
                {!isSidebarOpen && <DraggableToggle onToggle={toggleSidebar} />}
                <Sidebar />
                <main className="flex-1 h-full min-w-0 relative">
                    {selectedChannel ? (
                        <Player streamUrl={selectedChannel.url} title={selectedChannel.name} />
                    ) : (forceShowPlaylistManager || !hasChannels) ? (
                        <PlaylistManager />
                    ) : (
                        <EPGGrid />
                    )}
                </main>
            </div>
        </div>
    );
}

export default App;
