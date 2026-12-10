import { requireHttps } from './urlPolicy';

/**
 * Stalker Middleware API Client
 * Mimics the behavior of a MAG STB
 */

const DEFAULT_TIMEZONE = 'Europe/London'; // Common default
const DEFAULT_MAC = '00:1A:79:00:00:00';

/**
 * Perform a handshake with the Stalker portal to initialize the session.
 * @param {string} baseUrl - The portal URL (e.g., http://host/c/)
 * @param {string} mac - The MAC address
 * @returns {Promise<string>} - The token (though often handled via cookies)
 */
export const loginStalker = async (baseUrl, mac) => {
    requireHttps(baseUrl, 'The Stalker portal URL');
    // Ensure URL ends with /
    if (!baseUrl.endsWith('/')) baseUrl += '/';

    // Construct the API URL. Usually it's just baseUrl + 'server/load.php'
    // But sometimes it's baseUrl + 'c/server/load.php' if the user only gave the host.
    // We'll rely on the user providing the full path to the directory containing server/load.php logic.
    // If the user provided 'http://host/c/', we append 'server/load.php'.

    // Clean up mac
    mac = mac.trim();

    // 1. Handshake
    const handshakeParams = new URLSearchParams({
        type: 'stb',
        action: 'handshake',
        token: '',
        flash_version_ver: 'IMAGEVERSION',
        mac: mac,
        stb_type: 'MAG250', // Emulate a common box
        sn: '0000000000000', // Serial number, often needed but can be generic
        device_id: mac,
        device_id2: mac,
        signature: '',
        auth_second_step: '0',
        hw_version: '1.0',
        not_valid_token: '0'
    });

    try {
        // We need to use a proxy if in browser to handle cookies/CORS if the server doesn't support it.
        // However, standard fetch might work if the server allows it or if we are in Electron.
        // For now, we'll try direct fetch. If it fails, we might need a workaround.
        // Note: Stalker relies heavily on the 'Cookie' header being sent back and forth.
        // In a browser, 'credentials: "include"' is required.

        const handshakeUrl = `${baseUrl}server/load.php?${handshakeParams.toString()}`;
        console.log('[Stalker] Handshake:', handshakeUrl);

        // We use a custom header to mimic the STB
        const headers = {
            'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 STB Qt/4.7.1 Safari/533.3',
            'Referer': baseUrl,
            'Cookie': `mac=${encodeURIComponent(mac)}; stb_lang=en; timezone=${encodeURIComponent(DEFAULT_TIMEZONE)}`
        };

        // Note: We cannot easily set 'Cookie' header in browser fetch due to forbidden header name.
        // This is a major limitation in pure web apps connecting to Stalker.
        // If we are in Electron, we can remove the 'unsafe-forbidden-headers' protection or use a proxy.
        // Since we see 'electron' folder in the file list, maybe this is intended for Electron? 
        // Or maybe the user has a proxy. 
        // For now, we will try to pass it. If blocked, we might need a different approach.

        // Attempting to use a CORS proxy that forwards headers might be needed if direct fails.
        // But for local dev (Vite proxy) or Electron, it might work.

        const response = await fetch(handshakeUrl, {
            // headers: headers // Browser will block 'Cookie'
        });

        // If we can't set cookies, Stalker might fail. 
        // Let's assume for a moment we are using a proxy or server that accepts params or we're in an environment that allows it.
        // Actually, many Stalker servers accept `mac` in the GET query which helps, but session/token is often in keys.

        const data = await response.json();
        console.log('[Stalker] Handshake response:', data);

        if (!data || !data.js) {
            // Sometimes successful handshake returns a JS object with 'token'
        }

        // 2. Get Profile
        // We need the token from the handshake if provided, or just rely on the session cookie (which browser handles automatically).
        const token = data.js?.token || '';

        const profileParams = new URLSearchParams({
            type: 'stb',
            action: 'get_profile',
            mac: mac,
            stb_type: 'MAG250',
            sn: '0000000000000'
        });

        if (token) profileParams.append('handshake_token', token);

        const profileUrl = `${baseUrl}server/load.php?${profileParams.toString()}`;
        const profileRes = await fetch(profileUrl);
        const profileData = await profileRes.json();

        console.log('[Stalker] Profile response:', profileData);

        if (!profileData || !profileData.js || !profileData.js.id) {
            throw new Error('Stalker login failed: Invalid profile response');
        }

        return {
            token: token, // Might be empty if cookie-based
            profile: profileData.js
        };

    } catch (e) {
        console.error('[Stalker] Login error:', e);
        throw e;
    }
};

/**
 * Fetch all channels from the Stalker portal.
 * @param {string} baseUrl 
 * @param {string} mac 
 * @param {string} token 
 */
export const fetchStalkerChannels = async (baseUrl, mac, token) => {
    requireHttps(baseUrl, 'The Stalker portal URL');
    if (!baseUrl.endsWith('/')) baseUrl += '/';

    // 1. Get Genres
    const genresParams = new URLSearchParams({
        type: 'itv',
        action: 'get_genres',
        mac: mac
    });

    const genresUrl = `${baseUrl}server/load.php?${genresParams.toString()}`;
    const genresRes = await fetch(genresUrl);
    const genresData = await genresRes.json();
    const genres = genresData.js || [];
    const genreMap = {};
    const genreOrder = {};
    genres.forEach((g, index) => {
        genreMap[g.id] = g.title;
        genreOrder[g.id] = index;
    });

    // 2. Get All Channels
    const channelsParams = new URLSearchParams({
        type: 'itv',
        action: 'get_all_channels',
        mac: mac,
        force_ch_link_check: 0
    });

    const channelsUrl = `${baseUrl}server/load.php?${channelsParams.toString()}`;
    const channelsRes = await fetch(channelsUrl);
    const channelsData = await channelsRes.json();
    const channels = channelsData.js?.data || [];

    // Keep the portal's genre order, then its channel numbering within each genre
    const LAST = Number.MAX_SAFE_INTEGER;
    const ordered = channels
        .map((ch, index) => ({ ch, index }))
        .sort((a, b) =>
            (genreOrder[a.ch.tv_genre_id] ?? LAST) - (genreOrder[b.ch.tv_genre_id] ?? LAST) ||
            (Number(a.ch.number) || LAST) - (Number(b.ch.number) || LAST) ||
            a.index - b.index
        )
        .map(({ ch }) => ch);

    // Map to our app's channel format
    return ordered.map(ch => {
        let streamUrl = ch.cmd;

        // Clean up 'ffmpeg ' or 'ffrt ' prefixes
        if (streamUrl) {
            streamUrl = streamUrl.replace(/^ffmpeg\s+/, '').replace(/^ffrt\s+/, '');
        }

        // If the URL is basically `ch_id` or requires creating a link, we might need a sophisticated link resolver.
        // Some servers send `http://...` directly. Others send `udp://...` or `igmp://...`.
        // If it's `http://localhost...`, we have to replace localhost.

        return {
            id: ch.id,
            name: ch.name,
            logo: ch.logo ? (ch.logo.startsWith('http') ? ch.logo : `${baseUrl}${ch.logo}`) : '',
            group: genreMap[ch.tv_genre_id] || 'All',
            url: streamUrl,
            epgId: ch.xmltv_id
        };
    });
};
