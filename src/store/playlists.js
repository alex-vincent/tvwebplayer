/**
 * Several saved playlists (Xtream Codes, M3U, Stalker), one in use at a time.
 *
 * The stores hold the playlist in use, so the rest of the app doesn't know there are others. What
 * belongs to a playlist (channels, favorites, categories, guide address: PLAYLIST_DATA; its guide;
 * the provider's watch history and My list titles) is kept in IndexedDB while another is in use,
 * so switching back is quick and works offline.
 */
import { useStore, PLAYLIST_DATA, epgKey, sortChannels, newPlaylistId } from './useStore';
import { useVodStore, providerVodData } from './useVodStore';
import { fetchPlaylist } from '../utils/m3uParser';
import { loginXtream, fetchXtreamChannels } from '../utils/xtreamClient';
import { loginStalker, fetchStalkerChannels } from '../utils/stalkerClient';
import { clearVodCache } from '../utils/xtreamVod';
import { flushPersistStorage, idbGet, idbSet, idbDel } from '../utils/idbStorage';
import { canUseServer } from '../utils/providerRelay';
import { httpsOnly, isInsecureUrl, insecureUrlMessage, withScheme } from '../utils/urlPolicy';

const dataKey = (id) => `iptv-playlist|${id}`;
const vodDataKey = (id) => `iptv-playlist-vod|${id}`;

/* ---------- Describing ---------- */

export const KIND_LABELS = { xtream: 'Xtream Codes', m3u: 'M3U playlist', stalker: 'Stalker portal' };

const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ''; } };

/** The name given to a playlist, else its server's. */
export const playlistName = (p) => p.name || hostOf(p.url) || KIND_LABELS[p.kind];

/** What tells a playlist apart from others on the same server, under its name: "Xtream Codes · alex @ host". */
export const playlistDetail = (p) => {
    const host = p.name ? hostOf(p.url) : ''; // without a name, the host is the title
    const account = p.kind === 'xtream' ? [p.user, host].filter(Boolean).join(' @ ') : p.kind === 'stalker' ? p.mac : host;
    return [KIND_LABELS[p.kind], account].filter(Boolean).join(' · ');
};

const byId = (id) => useStore.getState().playlists.find((p) => p.id === id);
const patchPlaylist = (id, patch) => useStore.setState((s) => ({
    playlists: s.playlists.map((p) => (p.id === id ? { ...p, ...patch } : p)),
}));

/* ---------- Loading from the provider ---------- */

/** The part of a playlist that says where it comes from, tidied up. */
const sourceOf = ({ kind, url, user, pass, mac }) => ({
    kind,
    // Xtream paths are added to it, and some servers refuse "host//player_api.php"
    url: kind === 'xtream' ? withScheme(url).replace(/\/+$/, '') : withScheme(url),
    ...(kind === 'xtream' ? { user, pass } : kind === 'stalker' ? { mac } : {}),
});

const URL_NAMES = { xtream: 'The Xtream server URL', m3u: 'The playlist URL', stalker: 'The Stalker portal URL' };

/** A source's channels. Errors are whole sentences to show as they are. */
const fetchChannels = async ({ kind, url, user, pass, mac }) => {
    // The website can't load http://, except Xtream servers, which the relay passes on
    if (kind === 'xtream' ? !canUseServer(url) : httpsOnly && isInsecureUrl(url)) throw new Error(insecureUrlMessage(URL_NAMES[kind]));
    if (kind === 'xtream') {
        try {
            await loginXtream(url, user, pass);
            return await fetchXtreamChannels(url, user, pass);
        } catch (err) {
            throw new Error(`Xtream sign-in failed: ${(err.message || 'network error').replace(/\.+$/, '')}. Check the server URL and your login.`);
        }
    }
    if (kind === 'stalker') {
        try {
            const { token } = await loginStalker(url, mac);
            return await fetchStalkerChannels(url, mac, token);
        } catch (err) {
            throw new Error(`Stalker connection failed: ${err.message}. The portal must allow requests from this site (CORS).`);
        }
    }
    try {
        const channels = await fetchPlaylist(url);
        if (!channels.length) throw new Error('The playlist has no channels.');
        return channels;
    } catch (err) {
        // fetchPlaylist's errors are whole sentences that say what went wrong and what to do
        throw new Error(`Couldn't load the playlist. ${err.message || 'Check the URL.'}`);
    }
};

/* ---------- Switching ---------- */

// Switching, editing and removing read and write the same saved data: one at a time
let queue = Promise.resolve();
const inTurn = (fn) => {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
};

/** The logins the rest of the app reads. A new object each time, so what's loaded with it is loaded again. */
const logins = (p) => ({
    xtreamCredentials: p.kind === 'xtream' ? { url: p.url, user: p.user, pass: p.pass } : null,
    stalkerCredentials: p.kind === 'stalker' ? { url: p.url, mac: p.mac } : null,
});

/** Stops what plays from the playlist in use. A movie from a media server or addon carries on. */
const stopPlayback = async () => {
    const { playing, stopVod } = useVodStore.getState();
    if (playing && (playing.series?.source || playing.source || 'xtream') === 'xtream') stopVod();
    useStore.getState().stopRadio();
    useStore.getState().setSelectedChannel(null);
    // The player saves how far you got as it closes: let it, while that's still this playlist's history
    await new Promise((resolve) => setTimeout(resolve));
};

/** Saves the playlist in use's data for when it's switched back to. Throws when it can't (storage full). */
const putAway = async () => {
    const s = useStore.getState();
    const id = s.activePlaylistId;
    if (!id) return;
    const data = Object.fromEntries(Object.keys(PLAYLIST_DATA).map((k) => [k, s[k]]));
    await Promise.all([idbSet(dataKey(id), data), idbSet(vodDataKey(id), providerVodData(useVodStore.getState()))]);
    patchPlaylist(id, { channelCount: data.channels.length + data.radioStations.length });
};

/**
 * Puts a saved playlist in use. channels: just fetched ones; otherwise the ones saved with it, or
 * fetched now when there are none (they were cleared, or the browser dropped them).
 */
const activate = async (id, channels = null) => {
    const playlist = byId(id);
    const [data, vodData, epg] = await Promise.all([idbGet(dataKey(id)), idbGet(vodDataKey(id)), idbGet(epgKey(id))]);
    if (!channels && !data?.channels?.length && !data?.radioStations?.length) channels = await fetchChannels(playlist);

    await stopPlayback();
    await putAway();
    useStore.setState((s) => {
        // Nothing in use yet: the first playlist takes on what's there (favorites from before signing out)
        const own = s.activePlaylistId ? { ...PLAYLIST_DATA, ...data } : { ...data };
        return {
            ...own,
            ...(channels ? sortChannels(channels, own.groupOrder ?? s.groupOrder) : {}),
            ...logins(playlist),
            activePlaylistId: id,
            selectedChannel: null,
            currentGroup: 'All',
            searchQuery: '',
            xmltvData: epg?.data || null,
            xmltvLastRefresh: epg?.timestamp || null,
        };
    });
    useVodStore.getState().setPlaylist(id, vodData);
    await flushPersistStorage();
};

/** Switches to a saved playlist. Rejects with a message to show when it can't, leaving the one in use. */
export const switchPlaylist = (id) => inTurn(async () => {
    if (!byId(id) || useStore.getState().activePlaylistId === id) return;
    useStore.setState({ switchingPlaylist: id });
    try {
        await activate(id);
    } finally {
        useStore.setState({ switchingPlaylist: null });
    }
});

/**
 * After loading the saved state: movies & series are saved apart from the rest, so if the app
 * closed in the middle of a switch they can be the other playlist's. Swaps them if so.
 */
export const alignVodToPlaylist = async () => {
    const id = useStore.getState().activePlaylistId;
    const vod = useVodStore.getState();
    if (!id || vod.playlistId === id) return;
    // (None named: saved before there could be several playlists, so it's this one's)
    if (vod.playlistId) await idbSet(vodDataKey(vod.playlistId), providerVodData(vod));
    vod.setPlaylist(id, await idbGet(vodDataKey(id)));
};

/* ---------- Adding, editing, removing ---------- */

const samePlace = (a, b) => a.kind === b.kind && a.url.replace(/\/+$/, '') === b.url.replace(/\/+$/, '')
    && (a.user || '') === (b.user || '') && (a.mac || '').toLowerCase() === (b.mac || '').toLowerCase();

/** New channels (and login) for a saved playlist, keeping its favorites and categories. */
const refresh = async (id, source, name) => {
    const before = byId(id);
    const channels = await fetchChannels(source);
    await inTurn(async () => {
        if (!byId(id)) return; // removed meanwhile
        patchPlaylist(id, { ...source, name, channelCount: channels.length });
        if (before.kind === 'xtream') clearVodCache(before);
        const moved = !samePlace(before, source); // another server or account: its guide is another one
        if (moved) await idbDel(epgKey(id));
        if (useStore.getState().activePlaylistId === id) {
            useStore.setState({ ...logins(source), ...(moved ? { xmltvData: null, xmltvLastRefresh: null } : {}) });
            useStore.getState().setChannels(channels);
        } else {
            const data = { ...PLAYLIST_DATA, ...await idbGet(dataKey(id)) };
            await idbSet(dataKey(id), { ...data, ...sortChannels(channels, data.groupOrder) });
        }
        await flushPersistStorage();
    });
};

/**
 * Loads a playlist, saves it and switches to it: { kind, url, user, pass, mac, name }. One that's
 * already saved is updated instead. Rejects with a message to show; nothing changes then.
 */
export const addPlaylist = async ({ name = '', ...fields }) => {
    const source = sourceOf(fields);
    const existing = useStore.getState().playlists.find((p) => samePlace(p, source));
    if (existing) {
        await refresh(existing.id, source, name.trim() || existing.name);
        await switchPlaylist(existing.id);
        return;
    }
    const channels = await fetchChannels(source);
    await inTurn(async () => {
        const id = newPlaylistId();
        useStore.setState((s) => ({ playlists: [...s.playlists, { id, name: name.trim(), channelCount: channels.length, ...source }] }));
        try {
            await activate(id, channels);
        } catch (err) {
            useStore.setState((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) }));
            throw err;
        }
    });
};

/** Changes a saved playlist's name or login. A new login is tried first: rejects when it doesn't work. */
export const updatePlaylist = async (id, { name = '', ...fields }) => {
    const before = byId(id);
    const source = sourceOf({ ...fields, kind: before.kind });
    if (samePlace(before, source) && before.pass === source.pass) patchPlaylist(id, { name: name.trim() });
    else await refresh(id, source, name.trim());
};

/** Fetches a playlist's channels again with its saved login. */
export const reloadPlaylist = (id) => {
    const p = byId(id);
    return refresh(id, sourceOf(p), p.name);
};

/**
 * Removes a playlist and what was saved with it; when it's the one in use, the next one takes
 * over. Removing the last one keeps favorites and history, for signing back in.
 */
export const removePlaylist = (id) => inTurn(async () => {
    const playlist = byId(id);
    if (!playlist) return;
    const { activePlaylistId, playlists, signOutPlaylist } = useStore.getState();
    const next = playlists.find((p) => p.id !== id);
    if (!next) {
        await stopPlayback();
        signOutPlaylist();
        useVodStore.setState({ playlistId: null });
    } else {
        if (activePlaylistId === id) {
            // Its channels may need fetching and the server not answer: remove this one all the same
            await activate(next.id).catch(() => activate(next.id, []));
        }
        useStore.setState((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) }));
    }
    if (playlist.kind === 'xtream') clearVodCache(playlist);
    await flushPersistStorage();
    await Promise.all([dataKey(id), vodDataKey(id), epgKey(id)].map((key) => idbDel(key)));
});
