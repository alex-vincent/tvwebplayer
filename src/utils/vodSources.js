/**
 * Movies & series sources behind one interface: the Xtream provider plus any Jellyfin or
 * Silo media servers. Items carry `source` (the source id) so pages and the player know
 * where to load details and stream from. Browsing is by discovery lists matched against every
 * source's whole catalog (`all`, see libraryIndex.js), not by each source's own categories.
 */
import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { useVodStore } from '../store/useVodStore';
import * as xtream from './xtreamVod';
import * as jellyfin from './jellyfinClient';
import { siloApi } from './siloClient';
import { readMkvHeader } from './mkvMsePlayer';
import { fromMkvHeader, fromJellyfin, fromSilo } from './mediaInfo';
import { idbGet, idbSet, idbDel } from './idbStorage';

export const XTREAM = 'xtream';
export const SERVER_KINDS = { silo: 'Silo Server', jellyfin: 'Jellyfin' };

const normalizeText = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const matches = (query) => {
    const words = normalizeText(query).split(/\s+/).filter(Boolean);
    return (item) => {
        const name = normalizeText(item.name);
        return words.every((w) => name.includes(w));
    };
};

// Cache for media-server requests (Xtream has its own in xtreamVod.js). Silo's poster links
// are short-lived, so its entries expire after a while.
const cache = new Map();
const cached = (key, load, ttlMs = Infinity) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
    const promise = load().catch((err) => { cache.delete(key); throw err; });
    cache.set(key, { promise, at: Date.now() });
    return promise;
};
const SILO_TTL = 20 * 60 * 1000;

// A Silo library runs to tens of thousands of titles and takes 10-20 s to read, so its whole
// catalog is also kept in IndexedDB: a reload shows the saved copy at once and, when that copy
// is older than SILO_TTL, reads the server again in the background (see useLibraryIndex).
const catalogKey = (server, type) => `silo-catalog|${server.id}|${server.profileId}|${type}`;
const savedCatalogs = new Map(); // key -> Promise<{ at, items } | null>, read once per session
const readSavedCatalog = (key) => {
    if (!savedCatalogs.has(key)) {
        savedCatalogs.set(key, idbGet(key).then((v) => (Array.isArray(v?.items) ? v : null), () => null));
    }
    return savedCatalogs.get(key);
};
const saveCatalog = (key, items) => {
    const value = { at: Date.now(), items };
    savedCatalogs.set(key, Promise.resolve(value));
    idbSet(key, value).catch((err) => console.warn('Silo: could not save the catalog for next time:', err));
};
/** Drops a server's saved catalogs (when it's removed). */
export const forgetSavedCatalogs = (server) => {
    ['movie', 'series'].forEach((type) => {
        const key = catalogKey(server, type);
        savedCatalogs.delete(key);
        idbDel(key).catch(() => {});
    });
};

// Specials (season 0) go after the numbered seasons, so a series opens on (and plays on from)
// Season 1 and the season tabs read 1, 2, 3 … Specials.
const specialsLast = (info) => (info?.seasons?.some((s) => s.number === 0)
    ? { ...info, seasons: [...info.seasons.filter((s) => s.number !== 0), ...info.seasons.filter((s) => s.number === 0)] }
    : info);

/** Total size of a file from a 1-byte range request (Content-Range: bytes 0-0/TOTAL). */
const probeSize = async (url) => {
    try {
        const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
        const total = Number((response.headers.get('content-range') || '').split('/')[1]);
        response.body?.cancel().catch(() => {});
        if (total > 0) return total;
        const length = Number(response.headers.get('content-length'));
        return response.status === 200 && length > 1 ? length : null;
    } catch {
        return null;
    }
};

const emptyInfo = (ext, size) => ({ size, container: ext ? String(ext).toUpperCase() : null, durationSecs: null, bitrateKbps: null, video: null, audio: [], subtitles: [] });

const xtreamSource = (creds) => ({
    id: XTREAM,
    kind: 'xtream',
    label: 'IPTV provider',
    search: (type, query) => xtream.fetchAllItems(creds, type).then((all) => all.filter(matches(query))),
    // Every title, for matching discovery lists (see libraryIndex.js)
    all: (type) => xtream.fetchAllItems(creds, type),
    movieInfo: (id) => xtream.fetchMovieInfo(creds, id),
    seriesInfo: (id) => xtream.fetchSeriesInfo(creds, id).then(specialsLast),
    streamUrl: (type, id, ext) => (type === 'movie' ? xtream.movieUrl(creds, id, ext) : xtream.episodeUrl(creds, id, ext)),
    // Xtream links carry the username and password. Providers usually redirect them to a
    // streaming server with a one-time token instead, so download from there when that link
    // is password-free (it then never shows in the browser's download list or history).
    downloadUrl: async (type, id, ext) => {
        const url = type === 'movie' ? xtream.movieUrl(creds, id, ext) : xtream.episodeUrl(creds, id, ext);
        try {
            const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
            response.body?.cancel().catch(() => {});
            const final = response.url;
            const leaks = [creds.pass, encodeURIComponent(creds.pass)].some((p) => p && final.includes(p));
            if (response.ok && final && final !== url && !leaks) return final;
        } catch { /* fall back to the direct link */ }
        return url;
    },
    // The provider doesn't describe files, so look at the file itself: its size, and the
    // track list from the header of MKV files (one small range request each)
    fileInfo: (type, id, ext) => cached(`xtream|file|${type}|${id}`, async () => {
        const url = type === 'movie' ? xtream.movieUrl(creds, id, ext) : xtream.episodeUrl(creds, id, ext);
        const size = await probeSize(url);
        if (String(ext).toLowerCase() === 'mkv') {
            try { return fromMkvHeader(await readMkvHeader(url), size); } catch { /* fall back to the size alone */ }
        }
        return emptyInfo(ext, size);
    }),
});

const siloSource = (server) => {
    const id = `server:${server.id}`;
    const api = siloApi(server, id, (tokens) => useVodStore.getState().updateMediaServer(server.id, tokens));
    const key = (...parts) => [id, server.profileId, ...parts].join('|');
    return {
        id,
        kind: 'silo',
        label: server.name || SERVER_KINDS.silo,
        search: (type, query) => api.search(type, query),
        // The fresh catalog; a saved one younger than SILO_TTL counts as fresh
        all: (type) => cached(key('all', type), async () => {
            const saved = await readSavedCatalog(catalogKey(server, type));
            if (saved && Date.now() - saved.at < SILO_TTL) return saved.items;
            const items = await api.all(type);
            saveCatalog(catalogKey(server, type), items);
            return items;
        }, SILO_TTL),
        // The catalog saved on an earlier visit (any age), or null: shown while `all` loads
        saved: (type) => readSavedCatalog(catalogKey(server, type)).then((v) => v?.items || null),
        movieInfo: (itemId) => cached(key('movie', itemId), () => api.movieInfo(itemId), SILO_TTL),
        seriesInfo: (itemId) => cached(key('series', itemId), () => api.seriesInfo(itemId).then(specialsLast), SILO_TTL),
        // Short-lived links: the player asks again when one expires (streamUrlRenewable).
        // `fileId` picks one of a title's files (see fileVersions); without it, Silo's default.
        streamUrl: (type, itemId, ext, fileId) => api.streamUrl(itemId, fileId),
        streamUrlRenewable: true,
        downloadUrl: (type, itemId, ext, fileId) => api.streamUrl(itemId, fileId),
        fileInfo: (type, itemId, ext, fileId) => cached(key('file', itemId, fileId || 'default'), () => api.fileVersion(itemId, fileId).then(fromSilo), SILO_TTL),
        /** Every file of a title, Silo's default first: [{ fileId, ext, resolution, info }]. */
        fileVersions: (type, itemId) => cached(key('files', itemId), () => api.fileVersions(itemId)
            .then((list) => list.map(({ version, ...f }) => ({ ...f, info: fromSilo(version) }))), SILO_TTL),
    };
};

const serverSource = (server) => {
    if (server.kind === 'silo' && server.accessToken) return siloSource(server);
    const id = `server:${server.id}`;
    const key = (...parts) => [id, server.token, ...parts].join('|');
    return {
        id,
        kind: server.kind,
        label: server.name || SERVER_KINDS[server.kind],
        search: (type, query) => jellyfin.items(server, id, type, { search: query }),
        all: (type) => cached(key('all', type), () => jellyfin.items(server, id, type)),
        movieInfo: (itemId) => cached(key('movie', itemId), () => jellyfin.movieInfo(server, itemId)),
        seriesInfo: (itemId) => cached(key('series', itemId), () => jellyfin.seriesInfo(server, itemId).then(specialsLast)),
        // `fileId` is one of the item's media sources (see fileVersions); without it, the first
        streamUrl: (type, itemId, ext, fileId) => jellyfin.streamUrl(server, itemId, fileId),
        // Jellyfin's download endpoint only gives the first version; others come from their file link
        downloadUrl: (type, itemId, ext, fileId) => (fileId && !/^(ts|m3u8)$/i.test(String(ext || ''))
            ? jellyfin.streamUrl(server, itemId, fileId)
            : jellyfin.downloadUrl(server, itemId)),
        fileInfo: (type, itemId, ext, fileId) => cached(key('file', itemId, fileId || 'default'), () => jellyfin.fileInfo(server, itemId, fileId).then(fromJellyfin)),
        /** The item's versions (media sources), the server's default first: [{ fileId, ext, resolution, info }]. */
        fileVersions: (type, itemId) => cached(key('files', itemId), () => jellyfin.mediaSources(server, itemId).then((list) => list
            .filter((s) => s.Id)
            .map((s) => {
                const info = fromJellyfin(s);
                const height = info.video?.height;
                return {
                    fileId: s.Id,
                    ext: String(s.Container || '').split(',')[0].toLowerCase() || null,
                    resolution: height ? `${height >= 1800 ? 2160 : height}p` : null,
                    info,
                };
            }))),
    };
};

export const buildSources = (creds, servers) => [
    ...(creds?.url ? [xtreamSource(creds)] : []),
    ...(servers || []).map(serverSource),
];

/** All sources, kept in step with the saved login and media servers. */
export const useVodSources = () => {
    const creds = useStore((s) => s.xtreamCredentials);
    const servers = useVodStore((s) => s.mediaServers);
    return useMemo(() => buildSources(creds, servers), [creds, servers]);
};

/** A source by id outside React (items saved before sources existed are the provider's). */
export const getSource = (id) =>
    buildSources(useStore.getState().xtreamCredentials, useVodStore.getState().mediaServers).find((s) => s.id === (id || XTREAM)) || null;

/** Search every source; a source that fails is skipped (its error is returned). */
export const searchAll = async (sources, type, query) => {
    const results = await Promise.allSettled(sources.map((s) => s.search(type, query)));
    return {
        items: results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
        errors: results.map((r, i) => (r.status === 'rejected' ? `${sources[i].label}: ${r.reason?.message || 'failed'}` : null)).filter(Boolean),
    };
};
