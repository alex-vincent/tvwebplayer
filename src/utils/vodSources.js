/**
 * Movies & series sources behind one interface: the Xtream provider plus any Jellyfin or
 * Silo media servers. Items carry `source` (the source id) so pages and the player know
 * where to load details and stream from.
 *
 * Category ids are namespaced as "sourceId|categoryId" (plain ids are the Xtream provider's,
 * for categories saved before media servers existed).
 */
import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { useVodStore } from '../store/useVodStore';
import * as xtream from './xtreamVod';
import * as jellyfin from './jellyfinClient';
import { siloApi } from './siloClient';

export const XTREAM = 'xtream';
export const SERVER_KINDS = { jellyfin: 'Jellyfin', silo: 'Silo Server' };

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

const xtreamSource = (creds) => ({
    id: XTREAM,
    kind: 'xtream',
    label: 'IPTV provider',
    categories: (type) => xtream.fetchCategories(creds, type),
    items: (type, categoryId) => xtream.fetchCategoryItems(creds, type, categoryId),
    search: (type, query) => xtream.fetchAllItems(creds, type).then((all) => all.filter(matches(query))),
    movieInfo: (id) => xtream.fetchMovieInfo(creds, id),
    seriesInfo: (id) => xtream.fetchSeriesInfo(creds, id),
    streamUrl: (type, id, ext) => (type === 'movie' ? xtream.movieUrl(creds, id, ext) : xtream.episodeUrl(creds, id, ext)),
});

const siloSource = (server) => {
    const id = `server:${server.id}`;
    const api = siloApi(server, id, (tokens) => useVodStore.getState().updateMediaServer(server.id, tokens));
    const key = (...parts) => [id, server.profileId, ...parts].join('|');
    return {
        id,
        kind: 'silo',
        label: server.name || SERVER_KINDS.silo,
        categories: (type) => cached(key('libraries', type), () => api.libraries(type), SILO_TTL),
        items: (type, categoryId) => cached(key('items', type, categoryId), () => api.items(type, categoryId), SILO_TTL),
        search: (type, query) => api.search(type, query),
        movieInfo: (itemId) => cached(key('movie', itemId), () => api.movieInfo(itemId), SILO_TTL),
        seriesInfo: (itemId) => cached(key('series', itemId), () => api.seriesInfo(itemId), SILO_TTL),
        // Short-lived links: the player asks again when one expires (streamUrlRenewable)
        streamUrl: (type, itemId) => api.streamUrl(itemId),
        streamUrlRenewable: true,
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
        categories: (type) => cached(key('libraries', type), () => jellyfin.libraries(server, type)),
        items: (type, categoryId) => cached(key('items', type, categoryId), () => jellyfin.items(server, id, type, { parentId: categoryId })),
        search: (type, query) => jellyfin.items(server, id, type, { search: query }),
        movieInfo: (itemId) => cached(key('movie', itemId), () => jellyfin.movieInfo(server, itemId)),
        seriesInfo: (itemId) => cached(key('series', itemId), () => jellyfin.seriesInfo(server, itemId)),
        streamUrl: (type, itemId) => jellyfin.streamUrl(server, itemId),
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

export const categoryKey = (sourceId, categoryId) => `${sourceId}|${categoryId}`;
export const parseCategoryKey = (key) => {
    const i = String(key).lastIndexOf('|');
    return i < 0 ? { sourceId: XTREAM, categoryId: String(key) } : { sourceId: key.slice(0, i), categoryId: key.slice(i + 1) };
};

/** Search every source; a source that fails is skipped (its error is returned). */
export const searchAll = async (sources, type, query) => {
    const results = await Promise.allSettled(sources.map((s) => s.search(type, query)));
    return {
        items: results.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
        errors: results.map((r, i) => (r.status === 'rejected' ? `${sources[i].label}: ${r.reason?.message || 'failed'}` : null)).filter(Boolean),
    };
};
