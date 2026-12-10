import React from 'react'
import Player from './components/Player/Player'
import Sidebar from './components/Layout/Sidebar'
import PlaylistManager from './components/Playlist/PlaylistManager'
import EPGGrid from './components/Dashboard/EPGGrid'
import { useStore } from './store/useStore'
import DraggableToggle from './components/Shared/DraggableToggle'

function App() {
    const {
        selectedChannel,
        isSidebarOpen,
        toggleSidebar,
        channels,
        forceShowPlaylistManager,
    } = useStore();

    return (
        <div className="flex h-screen w-screen bg-tv-bg overflow-hidden text-white flex-col">
            <div className="flex flex-1 overflow-hidden">
                {!isSidebarOpen && <DraggableToggle onToggle={toggleSidebar} />}
                <Sidebar />
                <main className="flex-1 h-full min-w-0 relative">
                    {selectedChannel ? (
                        <Player streamUrl={selectedChannel.url} title={selectedChannel.name} />
                    ) : (forceShowPlaylistManager || (!channels || channels.length === 0)) ? (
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
