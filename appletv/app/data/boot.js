/** Starting up: the saved state, then whatever is missing or old. */
import { useStore, loadSavedState } from '../../../src/store/useStore';
import { loadVodState, useVodStore } from '../../../src/store/useVodStore';
import { alignVodToPlaylist, reloadPlaylist } from '../../../src/store/playlists';
import { flushPersistStorage } from '../shims/idbStorage';
import { local } from '../native';
import { connect } from './connect';
import { refreshGuide } from './guide';
import { readyLibraries } from './library';
import { readyLists } from './rows';
import { AppState } from 'react-native';

const READY_AFTER_MS = 1500;

/** A playlist given as the app is started ("kind|url|user|pass"), so the simulator tests don't have to type one. */
const addSeed = async () => {
    const seed = local.get('seed');
    if (!seed || useStore.getState().playlists.length) return;
    const [kind, url, user, pass] = seed.split('|');
    await connect(kind, { url, user, pass }).catch((err) => console.warn('Seed:', err.message));
};

export const boot = async () => {
    await Promise.all([loadSavedState(), loadVodState()]);
    await alignVodToPlaylist().catch((err) => console.warn('Could not line up the movies with the playlist:', err));
    await addSeed();
    // tvOS cleared the saved channels: the login was kept, so they load again
    const { activePlaylistId, channels, radioStations } = useStore.getState();
    if (activePlaylistId && !channels.length && !radioStations.length) {
        useStore.setState({ isSyncing: true });
        reloadPlaylist(activePlaylistId)
            .catch((err) => useStore.setState({ bootError: err.message }))
            .finally(() => useStore.setState({ isSyncing: false }));
    }
    refreshGuide();
    // Movies and Series open without a wait. Once Live TV has settled: it's what opens first
    setTimeout(() => {
        if (!useVodStore.getState().vodEnabled) return;
        readyLists();
        readyLibraries().catch((err) => console.warn('Getting the movies ready:', err));
    }, READY_AFTER_MS);
};

// A new playlist, or more channels than the saved guide was read for
useStore.subscribe((s, was) => {
    if ((s.channels !== was.channels || s.activePlaylistId !== was.activePlaylistId || s.customEpgUrl !== was.customEpgUrl) && s.channels.length) {
        const sameList = s.activePlaylistId === was.activePlaylistId;
        setTimeout(() => refreshGuide(sameList && s.customEpgUrl !== was.customEpgUrl), 0);
    }
});
setInterval(() => refreshGuide(), 30 * 60 * 1000);
AppState.addEventListener('change', (state) => {
    if (state === 'active') refreshGuide();
    else flushPersistStorage();
});
