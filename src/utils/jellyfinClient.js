/**
 * Jellyfin API client. Also used for Silo Server, which offers a Jellyfin-compatible API
 * (port 8096 by default). Only a session token is stored, never the password.
 */
import { requireHttps } from './urlPolicy';

const CLIENT = 'Plexify';
const VERSION = '1.0.0';
const TICKS_PER_SECOND = 10_000_000;

const deviceId = (() => {
    const KEY = 'iptv-device-id';
    try {
        let id = localStorage.getItem(KEY);
        if (!id) {
            id = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
            localStorage.setItem(KEY, id);
        }
        return id;
    } catch {
        return 'plexify-web';
    }
})();

const authHeader = (token) =>
    `MediaBrowser Client="${CLIENT}", Device="Web browser", DeviceId="${deviceId}", Version="${VERSION}"${token ? `, Token="${token}"` : ''}`;

/** "https://media.example.com:8096/" -> "https://media.example.com:8096" */
export const normalizeServerUrl = (url) => {
    let u = String(url || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\//i.test(u)) u = `https://${u}`;
    return u.replace(/\/web(\/index\.html)?(#.*)?$/i, '');
};

const request = async (server, path, { method = 'GET', params, body, token = server?.token } = {}) => {
    const base = server.url;
    requireHttps(base, 'The media server URL');
    const query = params ? `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString()}` : '';
    const auth = authHeader(token);
    const response = await fetch(`${base}${path}${query}`, {
        method,
        headers: {
            Authorization: auth,
            'X-Emby-Authorization': auth, // older Jellyfin / compatible servers
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) throw Object.assign(new Error('The server rejected the sign-in. Check the username and password.'), { status: 401 });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
};

/**
 * Addresses to try for the Jellyfin-compatible API, in order: as entered, then the usual
 * alternatives (a /jellyfin path, port 8096, or a "-jellyfin" sister host such as
 * silo-jellyfin.example.com for silo.example.com, as some Silo deployments use).
 */
const candidateUrls = (entered) => {
    const base = normalizeServerUrl(entered);
    const out = [base];
    try {
        const u = new URL(base);
        const origin = `${u.protocol}//${u.host}`;
        if (!/\/jellyfin$/i.test(u.pathname)) out.push(`${base}/jellyfin`);
        if (u.port !== '8096') out.push(`${u.protocol}//${u.hostname}:8096`);
        const [first, ...rest] = u.hostname.split('.');
        if (rest.length && !/-jellyfin$/i.test(first)) out.push(`${u.protocol}//${first}-jellyfin.${rest.join('.')}${u.port ? `:${u.port}` : ''}`);
        if (u.pathname && u.pathname !== '/' && !out.includes(origin)) out.push(origin);
    } catch { /* not a URL: only try it as entered */ }
    return [...new Set(out)];
};

/** The first address that answers like a Jellyfin server: { url, name, serverId }. */
const findServer = async (entered) => {
    for (const url of candidateUrls(entered)) {
        try {
            const info = await request({ url }, '/System/Info/Public', { token: null });
            if (info && (info.Id || info.ServerName || info.Version)) return { url, name: info.ServerName || '', serverId: info.Id || '' };
        } catch (err) {
            if (/http:\/\//.test(err.message)) throw err; // http:// in the web build
        }
    }
    throw new Error('Couldn\'t reach a Jellyfin-compatible server at that address. For Silo, use the address of its Jellyfin-compatible API (usually port 8096), and check it allows requests from this site.');
};

const authenticate = (server, username, password) => request(server, '/Users/AuthenticateByName', {
    method: 'POST',
    token: null,
    body: { Username: username, Pw: password || '' },
});

/**
 * Signs in and returns what to keep: { url, name, serverId, userId, userName, token }.
 * Silo's Jellyfin-compatible API signs in to a profile ("name#Profile"); when a plain
 * username is rejected we quietly retry with the default profile, "#Main".
 */
export const signIn = async (enteredUrl, username, password) => {
    const found = await findServer(enteredUrl);
    const server = { url: found.url };
    const names = [username.trim()];
    if (!names[0].includes('#')) names.push(`${names[0]}#Main`);

    let auth = null;
    let lastError = null;
    for (const name of names) {
        try {
            auth = await authenticate(server, name, password);
            if (auth?.AccessToken) break;
        } catch (err) {
            lastError = err;
        }
    }
    if (!auth?.AccessToken || !auth?.User?.Id) {
        throw lastError || new Error('Sign-in failed.');
    }
    return {
        url: found.url,
        name: found.name || new URL(found.url).host,
        serverId: found.serverId,
        userId: auth.User.Id,
        userName: auth.User.Name || names[0],
        token: auth.AccessToken,
    };
};

export const signOut = (server) => request(server, '/Sessions/Logout', { method: 'POST' }).catch(() => {});

/* ---------- Normalizing (to the same shapes the Xtream code uses) ---------- */

export const imageUrl = (server, itemId, { type = 'Primary', tag, maxHeight = 600 } = {}) => {
    if (!itemId) return '';
    const params = new URLSearchParams({ maxHeight: String(maxHeight), quality: '90', api_key: server.token });
    if (tag) params.set('tag', tag);
    return `${server.url}/Items/${itemId}/Images/${type}?${params}`;
};

const year = (item) => item.ProductionYear || (item.PremiereDate ? new Date(item.PremiereDate).getFullYear() : null);
const rating = (item) => (item.CommunityRating ? Math.round(item.CommunityRating * 10) / 10 : null);
const secs = (ticks) => (ticks ? Math.round(ticks / TICKS_PER_SECOND) : null);
const container = (item) => String(item.MediaSources?.[0]?.Container || item.Container || '').split(',')[0].toLowerCase() || null;

const normalizeItem = (server, sourceId, item) => ({
    type: item.Type === 'Series' ? 'series' : 'movie',
    source: sourceId,
    id: item.Id,
    name: item.Name || 'Untitled',
    poster: item.ImageTags?.Primary ? imageUrl(server, item.Id, { tag: item.ImageTags.Primary, maxHeight: 450 }) : '',
    rating: rating(item),
    year: year(item),
    ext: container(item),
    tmdb: item.ProviderIds?.Tmdb ? String(item.ProviderIds.Tmdb) : null,
    imdb: item.ProviderIds?.Imdb || null,
    added: item.DateCreated ? Date.parse(item.DateCreated) / 1000 : 0,
    num: 0,
});

const ITEM_FIELDS = 'ProductionYear,PremiereDate,CommunityRating,DateCreated,MediaSources,ImageTags,ProviderIds';
const KIND = { movie: 'Movie', series: 'Series' };
const LIBRARY = { movie: ['movies', 'homevideos', 'mixed', ''], series: ['tvshows', 'mixed', ''] };

/** Libraries that hold this type, as categories: [{ id, name }]. */
export const libraries = async (server, type) => {
    const data = await request(server, `/Users/${server.userId}/Views`);
    return (data?.Items || [])
        .filter((v) => LIBRARY[type].includes((v.CollectionType || '').toLowerCase()))
        .map((v) => ({ id: v.Id, name: v.Name }));
};

/** Titles in a library (or matching a search across the server). */
export const items = async (server, sourceId, type, { parentId, search } = {}) => {
    const data = await request(server, `/Users/${server.userId}/Items`, {
        params: {
            ParentId: parentId,
            SearchTerm: search,
            IncludeItemTypes: KIND[type],
            Recursive: 'true',
            Fields: ITEM_FIELDS,
            SortBy: 'SortName',
            Limit: search ? '300' : undefined,
            EnableTotalRecordCount: 'false',
        },
    });
    return (data?.Items || []).map((item) => normalizeItem(server, sourceId, item));
};

/** Asks for one title: fails when the server is down or the sign-in is no longer good. */
export const ping = (server) => request(server, `/Users/${server.userId}/Items`, {
    params: { IncludeItemTypes: 'Movie,Series', Recursive: 'true', Limit: '1', EnableTotalRecordCount: 'false' },
});

const people = (item, kind) => (item.People || []).filter((p) => p.Type === kind).map((p) => p.Name).slice(0, 8).join(', ');
const trailer = (item) => {
    const url = item.RemoteTrailers?.[0]?.Url || '';
    const m = url.match(/(?:v=|youtu\.be\/)([\w-]{6,})/);
    return m ? m[1] : '';
};
const backdrop = (server, item) => (item.BackdropImageTags?.length
    ? imageUrl(server, item.Id, { type: 'Backdrop', tag: item.BackdropImageTags[0], maxHeight: 1080 })
    : '');

export const movieInfo = async (server, id) => {
    const item = await request(server, `/Users/${server.userId}/Items/${id}`);
    return {
        name: item.Name,
        poster: item.ImageTags?.Primary ? imageUrl(server, item.Id, { tag: item.ImageTags.Primary }) : '',
        backdrop: backdrop(server, item),
        plot: item.Overview || '',
        genre: (item.Genres || []).join(', '),
        cast: people(item, 'Actor'),
        director: people(item, 'Director'),
        rating: rating(item),
        year: year(item),
        durationSecs: secs(item.RunTimeTicks),
        trailer: trailer(item),
        ext: container(item),
    };
};

export const seriesInfo = async (server, id) => {
    const [item, seasonsData, episodesData] = await Promise.all([
        request(server, `/Users/${server.userId}/Items/${id}`),
        request(server, `/Shows/${id}/Seasons`, { params: { userId: server.userId } }),
        request(server, `/Shows/${id}/Episodes`, { params: { userId: server.userId, Fields: 'Overview,MediaSources' } }),
    ]);
    const bySeason = new Map();
    for (const ep of episodesData?.Items || []) {
        const n = ep.ParentIndexNumber ?? 0;
        if (!bySeason.has(n)) bySeason.set(n, []);
        bySeason.get(n).push({
            id: ep.Id,
            season: n,
            episode: ep.IndexNumber ?? 0,
            title: ep.Name || `Episode ${ep.IndexNumber}`,
            plot: ep.Overview || '',
            image: ep.ImageTags?.Primary ? imageUrl(server, ep.Id, { tag: ep.ImageTags.Primary, maxHeight: 300 }) : '',
            durationSecs: secs(ep.RunTimeTicks),
            ext: container(ep) || 'mkv',
        });
    }
    const seasonNames = new Map((seasonsData?.Items || []).map((s) => [s.IndexNumber ?? 0, s.Name]));
    const seasons = [...bySeason.keys()].sort((a, b) => a - b).map((n) => ({
        number: n,
        name: seasonNames.get(n) || (n === 0 ? 'Specials' : `Season ${n}`),
        poster: '',
        episodes: bySeason.get(n).sort((a, b) => a.episode - b.episode),
    }));
    return {
        name: item.Name,
        poster: item.ImageTags?.Primary ? imageUrl(server, item.Id, { tag: item.ImageTags.Primary }) : '',
        backdrop: backdrop(server, item),
        plot: item.Overview || '',
        genre: (item.Genres || []).join(', '),
        cast: people(item, 'Actor'),
        director: people(item, 'Director'),
        rating: rating(item),
        year: year(item),
        trailer: trailer(item),
        seasons,
    };
};

/** The original file, streamed as-is (supports seeking). */
/** Link to the original file. `mediaSourceId`: one of the item's media sources (versions); the first without it. */
export const streamUrl = (server, id, mediaSourceId) =>
    `${server.url}/Videos/${id}/stream?${new URLSearchParams({ static: 'true', mediaSourceId: mediaSourceId || id, api_key: server.token, deviceId })}`;

/**
 * The item's media sources: a title can have several versions (PenguPlay lists e.g. a 4K MKV
 * with Dolby audio, a 4K HLS stream with AAC and a few 1080p copies), the server's default first.
 */
export const mediaSources = async (server, id) => {
    const item = await request(server, `/Users/${server.userId}/Items/${id}`, { params: { Fields: 'MediaSources,MediaStreams' } });
    return item?.MediaSources || [];
};

/** File details (size, tracks…) from one of the item's media sources (the first without `mediaSourceId`). */
export const fileInfo = async (server, id, mediaSourceId) => {
    const sources = await mediaSources(server, id);
    return (mediaSourceId && sources.find((s) => s.Id === mediaSourceId)) || sources[0] || null;
};

/** Jellyfin's own download endpoint for the original file. */
export const downloadUrl = (server, id) => `${server.url}/Items/${id}/Download?${new URLSearchParams({ api_key: server.token })}`;
