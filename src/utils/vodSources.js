/**
 * Movies & series sources behind one interface: the Xtream provider, any Jellyfin or Silo media
 * servers, and the Stremio addons' streams (one source for all of them, see stremio.js). Items
 * carry `source` (the source id) so pages and the player know where to load details and stream
 * from. Browsing is by discovery lists matched against every source's whole catalog (`all`, see
 * libraryIndex.js), not by each source's own categories. The addons have no catalog of their
 * own: they stream titles of the lists that the library hasn't got (see useAddonItem).
 */
import { useMemo } from 'react';
import { useStore } from '../store/useStore';
import { useVodStore, serversOn } from '../store/useVodStore';
import * as xtream from './xtreamVod';
import * as jellyfin from './jellyfinClient';
import { siloApi } from './siloClient';
import { readMkvHeader } from './mkvMsePlayer';
import { fromMkvHeader, fromJellyfin, fromSilo, fromXtream } from './mediaInfo';
import { reachableLink } from './vodRelay';
import { idbGet, idbSet, idbDel } from './idbStorage';
import * as addons from './stremio';
import { matcher, rankTitles } from './searchMatch';
import { mergeVersions } from './vodTitles';
import { imdbIdFor } from './betterPosters';
import { defaultFile } from './vodFiles';
import { checkSound } from './soundCheck';
import { useTmdbReady, tmdbMovieInfo, tmdbSeriesInfo } from './discovery';
import { languageLabel } from './mkvSubtitles';
import jellyfinLogo from '../assets/sources/jellyfin.png';
import siloLogo from '../assets/sources/silo.png';
import penguplayLogo from '../assets/sources/penguplay.png';
import penguplayLogoLight from '../assets/sources/penguplay-light.png';
import stremioLogo from '../assets/sources/stremio.png';
import iptvLogo from '../assets/sources/iptv.svg';

export const XTREAM = 'xtream';
export const { STREMIO } = addons;
export const SERVER_KINDS = { silo: 'Silo Server', jellyfin: 'Jellyfin' };

/** The server's logo for the version menus: Silo's, Jellyfin's, or PenguPlay's (a Jellyfin server at pengu.uk). */
const isPengu = (server) => {
    let host = '';
    try { host = new URL(server.url).host; } catch { /* no usable address */ }
    return /pengu/i.test(`${host} ${server.name || ''}`);
};
const serverLogo = (server) => {
    if (server.kind === 'silo') return siloLogo;
    if (isPengu(server)) return penguplayLogo;
    return server.kind === 'jellyfin' ? jellyfinLogo : null;
};
/** The logo for light surfaces (menus on the Light theme), where it differs: PenguPlay's is drawn in black. */
const serverLogoLight = (server) => (server.kind !== 'silo' && isPengu(server) ? penguplayLogoLight : null);

const matches = (query) => {
    const test = matcher(query);
    return (item) => test(item.name);
};

// Cache for media-server requests (Xtream has its own in xtreamVod.js). Silo's poster links
// are short-lived, so its entries expire after a while.
const cache = new Map();
const cached = (key, load, ttlMs = Infinity) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
    const entry = { at: Date.now(), value: null };
    entry.promise = load().then((value) => { entry.value = value; return value; }, (err) => { cache.delete(key); throw err; });
    cache.set(key, entry);
    return entry.promise;
};
/** What `cached` already has for a key (any age), or null: never loads or waits. */
const loaded = (key) => cache.get(key)?.value || null;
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

const CATALOG_WAIT_MS = 4000;
/**
 * A media server's search, plus the titles in its catalog that fit by this app's rules: servers
 * take punctuation literally, so on their own "spiderman" misses "Spider-Man". `copy` gives the
 * catalog this app already has, if any. Without one, a search the server finds nothing for
 * waits a moment for `load`; a catalog that takes longer is there for the next search.
 */
const searchServer = async (query, ask, copy, load) => {
    const [found, have] = await Promise.all([ask(), copy()]);
    const catalog = have || (found.length ? [] : await Promise.race([
        load().catch(() => []),
        new Promise((resolve) => setTimeout(resolve, CATALOG_WAIT_MS, [])),
    ]));
    const ids = new Set(found.map((x) => x.id));
    return [...found, ...catalog.filter(matches(query)).filter((x) => !ids.has(x.id))];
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
    logo: iptvLogo,
    // The saved catalog when there is one (it's replaced as soon as a fresh one arrives), so a
    // search doesn't wait the minute some providers take to send the whole list
    search: async (type, query) => {
        const all = (await xtream.savedAllItems(creds, type)) || (await xtream.fetchAllItems(creds, type));
        return all.filter(matches(query));
    },
    // Every title, for matching discovery lists (see libraryIndex.js)
    all: (type) => xtream.fetchAllItems(creds, type),
    // The catalog saved on an earlier visit (any age), or null: shown while `all` loads
    saved: (type) => xtream.savedAllItems(creds, type),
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
    // What the provider says about the file (its codecs, when its panel probed it), and what
    // the file itself says: its size, and the track list from the header of MKV files (one
    // small range request each). Also whether this page can load the link at all (blocked: an
    // http:// server the relay can't help with, on the web version), and read the file (engine:
    // false when it may not, so Dolby/DTS audio in an MKV can't be converted here).
    fileInfo: (type, id, ext) => cached(`xtream|file|${creds.url}|${creds.user}|${type}|${id}|${ext}`, async () => {
        const direct = type === 'movie' ? xtream.movieUrl(creds, id, ext) : xtream.episodeUrl(creds, id, ext);
        const media = type === 'movie' ? (await xtream.fetchMovieInfo(creds, id).catch(() => null))?.media : xtream.episodeMediaOf(id);
        const provided = fromXtream(media, ext);
        const described = (size) => (provided ? { ...provided, size } : emptyInfo(ext, size));
        const { url, blocked, reason } = await reachableLink(direct);
        if (blocked) {
            // The relay said no: it may be busy only for now, so ask again next time
            if (reason) cache.delete(`xtream|file|${creds.url}|${creds.user}|${type}|${id}|${ext}`);
            return { ...described(null), blocked: true, blockedReason: reason };
        }
        const size = await probeSize(url);
        if (String(ext).toLowerCase() === 'mkv') {
            try {
                return fromMkvHeader(await readMkvHeader(url), size);
            } catch (err) {
                if (err instanceof TypeError) return { ...described(size), engine: false }; // refused (no CORS headers)
            }
        }
        return described(size);
    }),
});

const siloSource = (server) => {
    const id = `server:${server.id}`;
    const api = siloApi(server, id, (tokens) => useVodStore.getState().updateMediaServer(server.id, tokens));
    const key = (...parts) => [id, server.profileId, ...parts].join('|');
    // The fresh catalog; a saved one younger than SILO_TTL counts as fresh
    const all = (type) => cached(key('all', type), async () => {
        const saved = await readSavedCatalog(catalogKey(server, type));
        if (saved && Date.now() - saved.at < SILO_TTL) return saved.items;
        const items = await api.all(type);
        saveCatalog(catalogKey(server, type), items);
        return items;
    }, SILO_TTL);
    // The catalog saved on an earlier visit (any age), or null: shown while `all` loads
    const saved = (type) => readSavedCatalog(catalogKey(server, type)).then((v) => v?.items || null);
    return {
        id,
        kind: 'silo',
        label: server.name || SERVER_KINDS.silo,
        logo: serverLogo(server),
        logoLight: serverLogoLight(server),
        search: (type, query) => searchServer(query, () => api.search(type, query), () => saved(type), () => all(type)),
        all,
        saved,
        movieInfo: (itemId) => cached(key('movie', itemId), () => api.movieInfo(itemId), SILO_TTL),
        seriesInfo: (itemId) => cached(key('series', itemId), () => api.seriesInfo(itemId).then(specialsLast), SILO_TTL),
        // Short-lived links: the player asks again when one expires (streamUrlRenewable).
        // `fileId` picks one of a title's files (see fileVersions); without it, Silo's default.
        streamUrl: (type, itemId, ext, fileId) => api.streamUrl(itemId, fileId),
        streamUrlRenewable: true,
        downloadUrl: (type, itemId, ext, fileId) => api.streamUrl(itemId, fileId),
        fileInfo: (type, itemId, ext, fileId) => cached(key('file', itemId, fileId || 'default'), () => api.fileVersion(itemId, fileId).then(fromSilo), SILO_TTL),
        /** Every file of a title, Silo's default first: [{ fileId, ext, resolution, info }]. */
        // `serverConverts`: Silo converts audio the browser can't play (see startPlayback)
        fileVersions: (type, itemId) => cached(key('files', itemId), () => api.fileVersions(itemId)
            .then((list) => list.map(({ version, ...f }) => ({ ...f, info: fromSilo(version), serverConverts: true }))), SILO_TTL),
        // Streaming in a form this device plays, for files it can't play as they are (see siloClient)
        startPlayback: (type, itemId, fileId, description, startAt) => api.startPlayback(itemId, fileId, description, startAt),
        replanPlayback: api.replanPlayback,
        stopPlayback: api.stopPlayback,
    };
};

const serverSource = (server) => {
    if (server.kind === 'silo' && server.accessToken) return siloSource(server);
    const id = `server:${server.id}`;
    const key = (...parts) => [id, server.token, ...parts].join('|');
    const all = (type) => cached(key('all', type), () => jellyfin.items(server, id, type));
    return {
        id,
        kind: server.kind,
        label: server.name || SERVER_KINDS[server.kind],
        logo: serverLogo(server),
        logoLight: serverLogoLight(server),
        search: (type, query) => searchServer(
            query,
            () => jellyfin.items(server, id, type, { search: query }),
            () => loaded(key('all', type)),
            () => all(type),
        ),
        all,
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

const CHECK_TIMEOUT_MS = 15000;

/**
 * Asks a media server for one title, as browsing does, to see that it answers and still takes
 * the saved sign-in: { status: 'ok' | 'signin' | 'down', message? }.
 */
export const checkServer = async (server) => {
    const ask = server.kind === 'silo' && server.accessToken
        ? siloApi(server, `server:${server.id}`, (tokens) => useVodStore.getState().updateMediaServer(server.id, tokens)).ping
        : () => jellyfin.ping(server);
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No answer after ${CHECK_TIMEOUT_MS / 1000} seconds.`)), CHECK_TIMEOUT_MS);
    });
    try {
        await Promise.race([ask(), timeout]);
        return { status: 'ok' };
    } catch (err) {
        if (err.problem === 'profile_verification_required') return { status: 'signin', message: err.message };
        if (err.status === 401) return { status: 'signin', message: 'The server no longer accepts the saved sign-in. Add it again to sign back in.' };
        // fetch says only "Failed to fetch" when nothing answers, or the answer isn't for this site
        if (err instanceof TypeError) return { status: 'down', message: 'Couldn\'t reach the server. It may be offline, or not allow requests from this site.' };
        return { status: 'down', message: err.message || 'The server didn\'t answer.' };
    } finally {
        clearTimeout(timer);
    }
};

/* ---------- Stremio addons ---------- */

const ADDON_STREAMS_TTL = 15 * 60 * 1000;
const NO_IMDB = 'Couldn\'t find this title\'s IMDb id, which addons need. It comes from TMDB: check TMDB works in Settings > Movies & series home';

const streamingAddons = (list) => (list || []).filter((a) => a.resources?.some((r) => r.name === 'stream'));
const tmdbKey = () => useVodStore.getState().discover?.tmdbKey || '';

/**
 * The id addons know a title by: its IMDb id, looked up from its TMDB one ("tmdb:603" → "tt0133093",
 * episodes "tmdb:1399:1:2" → "tt0944947:1:2"); null when TMDB doesn't know it. Other ids as they are.
 */
const addonIdOf = async (id) => {
    const m = String(id).match(/^tmdb:(\d+)(?::(\d+):(\d+))?$/);
    if (!m) return String(id);
    const imdb = await imdbIdFor(m[2] ? 'series' : 'movie', m[1], tmdbKey()).catch(() => null);
    if (!imdb) return null;
    return m[2] ? `${imdb}:${Number(m[2])}:${Number(m[3])}` : imdb;
};

/** The TMDB id in a "tmdb:603" title id; an error for anything else. */
const tmdbIdIn = (id) => {
    const m = String(id).match(/^tmdb:(\d+)$/);
    if (!m) throw new Error('This title is no longer available from your addons');
    return m[1];
};

/**
 * The addons' streams as one source. Titles are TMDB titles ("tmdb:603"; episodes
 * "tmdb:1399:1:2"): their details come from TMDB, and each stream the addons find is one of the
 * title's files. Only streams and subtitles are asked of the addons, never catalogs.
 */
const addonSource = (list) => {
    // Answers are kept per set of addons: adding or changing one asks again
    const signature = list.map((a) => `${a.id}@${a.updated || 0}`).join(',');
    const key = (...parts) => [STREMIO, signature, ...parts].join('|');
    const streams = (type, id) => cached(key('streams', id), async () => {
        const addonId = await addonIdOf(id);
        if (!addonId) throw new Error(NO_IMDB);
        const report = await addons.findStreams(list, type === 'movie' ? 'movie' : 'series', addonId);
        // Nothing, because addons didn't answer: not kept, so opening the title again asks again
        if (!report.files.length && report.errors.length) throw new Error(report.errors.join('; '));
        return report;
    }, ADDON_STREAMS_TTL);
    const fileOf = async (type, id, fileId) => {
        const { files } = await streams(type, id);
        const file = (fileId && files.find((f) => f.fileId === fileId)) || defaultFile(files);
        if (!file) throw new Error('None of your addons has a stream for this that plays in a browser');
        return file;
    };
    return {
        id: STREMIO,
        kind: 'stremio',
        label: 'Stremio addons',
        logo: stremioLogo,
        // Titles come from the library and the TMDB lists, not from searching addons
        search: () => Promise.resolve([]),
        movieInfo: (id) => tmdbMovieInfo(useVodStore.getState().discover, tmdbIdIn(id)),
        // With the IMDb id, for subtitle addons
        seriesInfo: async (id) => {
            const tmdb = tmdbIdIn(id);
            const [info, imdb] = await Promise.all([
                tmdbSeriesInfo(useVodStore.getState().discover, tmdb),
                imdbIdFor('series', tmdb, tmdbKey()).catch(() => null),
            ]);
            return specialsLast({ ...info, imdb });
        },
        // `fileId` picks one of the streams (see fileVersions); without it, the one that plays best
        streamUrl: async (type, id, ext, fileId) => (await fileOf(type, id, fileId)).url,
        downloadUrl: async (type, id, ext, fileId) => (await fileOf(type, id, fileId)).url,
        /** Every stream that plays here, as files: [{ fileId, ext, resolution, info, label, url, … }]. */
        fileVersions: async (type, id) => (await streams(type, id)).files,
        /** What the addons answered: { files, hidden: { torrent, http, headers, other }, errors, asked }. */
        streamReport: (type, id) => streams(type, id),
    };
};

/**
 * A source whose file lists say which files won't have sound because their server doesn't let
 * the page convert their audio (soundBlocked, see soundCheck.js), so the file Play picks and the
 * version menus know it before playing.
 */
const withSoundCheck = (source) => (source.fileVersions
    ? { ...source, fileVersions: async (type, id) => checkSound(source, type, id, await source.fileVersions(type, id)) }
    : source);

export const buildSources = (creds, servers, addonList) => [
    ...(creds?.url ? [xtreamSource(creds)] : []),
    ...serversOn(servers).map(serverSource),
    ...(streamingAddons(addonList).length ? [addonSource(addonList)] : []),
].map(withSoundCheck);

/** All sources, kept in step with the saved login, media servers and addons. */
export const useVodSources = () => {
    const creds = useStore((s) => s.xtreamCredentials);
    const servers = useVodStore((s) => s.mediaServers);
    const addonList = useVodStore((s) => s.stremioAddons);
    return useMemo(() => buildSources(creds, servers, addonList), [creds, servers, addonList]);
};

/** A source by id outside React (items saved before sources existed are the provider's). */
export const getSource = (id) => {
    const vod = useVodStore.getState();
    return buildSources(useStore.getState().xtreamCredentials, vod.mediaServers, vod.stremioAddons).find((s) => s.id === (id || XTREAM)) || null;
};

/**
 * For discovery rows and "More like this": a list entry the library hasn't got, as a title the
 * addons can stream (opened and played from them), or null. null altogether without such addons.
 * Entries are found by their TMDB id (its IMDb id is looked up there), so not without TMDB.
 */
export const useAddonItem = () => {
    const addonList = useVodStore((s) => s.stremioAddons);
    const settings = useVodStore((s) => s.discover);
    const tmdbReady = useTmdbReady(settings) !== false;
    return useMemo(() => {
        if (!streamingAddons(addonList).length || !tmdbReady) return null;
        return (entry) => {
            if (!entry.tmdb || !addons.hasStreams(addonList, entry.type)) return null;
            return {
                type: entry.type, source: STREMIO, id: `tmdb:${entry.tmdb}`, name: entry.title, poster: entry.poster, year: entry.year,
                rating: entry.rating, ext: null, tmdb: entry.tmdb, imdb: null, added: 0, num: 0,
            };
        };
    }, [addonList, tmdbReady]);
};

/** The Stremio id of what's playing (a play item, see playVod), or null when addons can't know it. */
const playingAddonId = async (item) => {
    if ((item.series?.source || item.source) === STREMIO) return addonIdOf(item.id);
    if (item.type === 'movie') return item.imdb || (item.tmdb ? addonIdOf(`tmdb:${item.tmdb}`) : null);
    const series = item.series?.imdb || (item.series?.tmdb ? await addonIdOf(`tmdb:${item.series.tmdb}`) : null);
    return series && /^tt\d+$/.test(series) && item.season != null ? `${series}:${item.season}:${item.episode}` : null;
};

// Languages that get a few subtitle files each: your usual one, the browser's, and English
const preferredLanguage = () => {
    let saved = null;
    try { saved = localStorage.getItem('iptv-subtitle-lang'); } catch { /* private mode */ }
    const wanted = new Set([saved && saved !== 'off' ? saved : null, (navigator.language || '').split('-')[0], 'en']
        .filter(Boolean).map((code) => languageLabel(code)));
    return (lang) => wanted.has(languageLabel(lang));
};

/**
 * Subtitles from Stremio addons for a movie or episode (a play item): the stream's own, then the
 * subtitle addons' (a few per language): [{ id, url, lang, addon }]. Empty without any.
 */
export const findAddonSubtitles = async (item) => {
    const list = useVodStore.getState().stremioAddons;
    const subtitleAddons = list.filter((a) => a.resources?.some((r) => r.name === 'subtitles'));
    const kind = item.type === 'movie' ? 'movie' : 'series';
    let file = null;
    if ((item.source || item.series?.source) === STREMIO) {
        const files = await getSource(STREMIO)?.fileVersions(item.type, item.id).catch(() => []) || [];
        file = files.find((f) => f.fileId === item.fileId) || defaultFile(files);
    }
    const attached = (file?.subtitles || []).map((s, i) => ({ id: `stream|${s.id ?? i}`, url: s.url, lang: String(s.lang || 'und'), addon: file.addon }));
    if (!subtitleAddons.length) return attached;
    const id = await playingAddonId(item).catch(() => null);
    if (!id || id.startsWith('tmdb:')) return attached;
    const signature = subtitleAddons.map((a) => `${a.id}@${a.updated || 0}`).join(',');
    // The title's page and the player ask for the same title: ask the addons once
    const found = await cached(`${STREMIO}|subtitles|${signature}|${kind}|${id}|${file?.filename || ''}`,
        () => addons.findSubtitles(subtitleAddons, kind, id, file?.filename ? { filename: file.filename } : null, preferredLanguage()),
        ADDON_STREAMS_TTL).catch(() => []);
    return [...attached, ...found];
};

/**
 * Search every source, best matches first, with copies of one title (HD, 4K, a media server's)
 * as one result. A source that fails is skipped (its error is returned).
 */
export const searchAll = async (sources, type, query) => {
    const results = await Promise.allSettled(sources.map((s) => s.search(type, query)));
    return {
        items: rankTitles(mergeVersions(results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))), query),
        errors: results.map((r, i) => (r.status === 'rejected' ? `${sources[i].label}: ${r.reason?.message || 'failed'}` : null)).filter(Boolean),
    };
};
