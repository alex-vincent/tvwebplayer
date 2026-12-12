/**
 * Xtream Codes API Client
 */
import { requireHttps } from './urlPolicy';

export const loginXtream = async (baseUrl, username, password) => {
    requireHttps(baseUrl, 'The Xtream server URL');
    try {
        const url = `${baseUrl}/player_api.php?username=${username}&password=${password}`;
        const response = await fetch(url);
        const data = await response.json();

        if (data.user_info && data.user_info.auth === 1) {
            return data;
        } else {
            throw new Error("Invalid Xtream credentials or authentication failed.");
        }
    } catch (error) {
        console.error("Xtream Login Error:", error);
        throw error;
    }
};

/**
 * A stream's catch-up, from its tv_archive fields: null when the server keeps no archive of it.
 * timeZone: the server's (server_info.timezone), which its timeshift links are in.
 */
export const xtreamCatchup = (stream, timeZone) => {
    const days = Number(stream.tv_archive_duration);
    return Number(stream.tv_archive) === 1 && days > 0
        ? { mode: 'xc', days, ...(timeZone ? { timeZone } : {}) }
        : null;
};

/** The server's time zone, from the login endpoint ('' when it doesn't say). */
const fetchXtreamTimeZone = async (baseUrl, username, password) => {
    const enc = encodeURIComponent;
    const response = await fetch(`${baseUrl}/player_api.php?username=${enc(username)}&password=${enc(password)}`);
    const data = await response.json();
    return data?.server_info?.timezone || '';
};

/**
 * Catch-up of each live stream, by stream id: for channels loaded before catch-up was read.
 * Returns Map(streamId -> catchup or null).
 */
export const fetchXtreamCatchup = async (baseUrl, username, password) => {
    requireHttps(baseUrl, 'The Xtream server URL');
    const enc = encodeURIComponent;
    const [timeZone, streams] = await Promise.all([
        fetchXtreamTimeZone(baseUrl, username, password).catch(() => ''),
        fetch(`${baseUrl}/player_api.php?username=${enc(username)}&password=${enc(password)}&action=get_live_streams`).then((r) => {
            if (!r.ok) throw new Error(`Server returned ${r.status}`);
            return r.json();
        }),
    ]);
    return new Map((Array.isArray(streams) ? streams : []).map((s) => [String(s.stream_id), xtreamCatchup(s, timeZone)]));
};

export const fetchXtreamChannels = async (baseUrl, username, password) => {
    requireHttps(baseUrl, 'The Xtream server URL');
    try {
        // 1. Fetch categories first to map IDs to Names
        const catUrl = `${baseUrl}/player_api.php?username=${username}&password=${password}&action=get_live_categories`;
        const catResponse = await fetch(catUrl);
        const categories = await catResponse.json();
        const categoryMap = {};
        const categoryOrder = {};
        categories.forEach((cat, index) => {
            categoryMap[cat.category_id] = cat.category_name;
            categoryOrder[cat.category_id] = index;
        });

        // 2. Fetch streams, and the server's time zone, which catch-up links are in
        const url = `${baseUrl}/player_api.php?username=${username}&password=${password}&action=get_live_streams`;
        const [data, timeZone] = await Promise.all([
            fetch(url).then((response) => response.json()),
            fetchXtreamTimeZone(baseUrl, username, password).catch(() => ''),
        ]);

        // Keep the provider's category order, then its channel numbering within each category
        const LAST = Number.MAX_SAFE_INTEGER;
        const ordered = data
            .map((stream, index) => ({ stream, index }))
            .sort((a, b) =>
                (categoryOrder[a.stream.category_id] ?? LAST) - (categoryOrder[b.stream.category_id] ?? LAST) ||
                (Number(a.stream.num) || LAST) - (Number(b.stream.num) || LAST) ||
                a.index - b.index
            )
            .map(({ stream }) => stream);

        return ordered.map(stream => {
            // Radio stations come in the same list, marked by their stream type
            const radio = stream.stream_type === 'radio_streams';
            const channel = {
                id: stream.stream_id,
                name: stream.name,
                logo: stream.stream_icon,
                group: categoryMap[stream.category_id] || (radio ? 'Radio' : 'Uncategorized'),
                url: `${baseUrl}/live/${username}/${password}/${stream.stream_id}.m3u8`,
                epgId: stream.epg_channel_id,
                // Set (null when there's none) on every Xtream channel, so channels saved before can be told apart
                catchup: xtreamCatchup(stream, timeZone),
            };
            if (radio) {
                channel.radio = true;
                // Many radio stations are relays of an internet stream; the original is a fallback
                if (/^https?:\/\//i.test(stream.direct_source || '')) channel.direct = stream.direct_source.trim();
            }
            return channel;
        });
    } catch (error) {
        console.error("Xtream Fetch Error:", error);
        throw error;
    }
};

export const fetchXtreamCategories = async (baseUrl, username, password) => {
    try {
        const url = `${baseUrl}/player_api.php?username=${username}&password=${password}&action=get_live_categories`;
        const response = await fetch(url);
        return await response.json();
    } catch (error) {
        console.error("Xtream Categories Error:", error);
        throw error;
    }
};

export const fetchXtreamEPG = async (baseUrl, username, password, streamId) => {
    const url = `${baseUrl}/player_api.php?username=${username}&password=${password}&action=get_short_epg&stream_id=${streamId}`;

    try {
        requireHttps(baseUrl, 'The Xtream server URL');
        const response = await fetch(url);
        const data = await response.json();
        return data.epg_listings || [];
    } catch (error) {
        // Silent fail to avoid flooding console as per user request
        return [];
    }
};

/**
 * URL of the Xtream server's full XMLTV guide.
 */
export const xtreamXmltvUrl = (baseUrl, username, password) =>
    `${baseUrl}/xmltv.php?username=${username}&password=${password}`;

/**
 * Account details from the Xtream login endpoint: status, expiry, connections…
 * Unlike loginXtream this doesn't reject expired or disabled accounts, so their status can be shown.
 */
export const fetchXtreamAccount = async (baseUrl, username, password) => {
    requireHttps(baseUrl, 'The Xtream server URL');
    const enc = encodeURIComponent;
    const response = await fetch(`${baseUrl}/player_api.php?username=${enc(username)}&password=${enc(password)}`);
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    const data = await response.json();
    const u = data.user_info || {};
    const s = data.server_info || {};
    const toMs = (v) => (Number(v) > 0 ? Number(v) * 1000 : null);
    return {
        authenticated: Number(u.auth) === 1,
        username: u.username || username,
        status: u.status || (Number(u.auth) === 1 ? 'Active' : 'Not signed in'),
        message: u.message || '',
        expiresAt: toMs(u.exp_date),
        createdAt: toMs(u.created_at),
        isTrial: String(u.is_trial) === '1',
        activeConnections: Number(u.active_cons) || 0,
        maxConnections: Number(u.max_connections) || 0,
        formats: Array.isArray(u.allowed_output_formats) ? u.allowed_output_formats : [],
        timezone: s.timezone || '',
        serverTime: s.time_now || '',
        protocol: s.server_protocol || '',
    };
};
