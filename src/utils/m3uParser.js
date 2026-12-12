import { requireHttps, isElectron } from './urlPolicy';
import { parseCloudLink, dropboxDirectUrl, folderMessage } from './cloudPlaylist';
import { parseCatchup } from './catchup';

// name="value" attributes of an #EXTM3U or #EXTINF line, names in lower case
const attributesOf = (text) => {
    const attrs = {};
    for (const m of text.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[m[1].toLowerCase()] = m[2].trim();
    return attrs;
};

/**
 * Simple yet robust M3U Parser
 * @param {string} m3uString - Raw M3U file content
 * @returns {Array} - Array of channel objects
 */
export const parseM3U = (m3uString) => {
    const lines = m3uString.split('\n');
    const channels = [];
    let currentChannel = null;
    let currentAttrs = null;
    // Catch-up given once for the whole playlist, on the #EXTM3U line
    let playlistAttrs = {};

    for (let line of lines) {
        line = line.trim();

        if (line.startsWith('#EXTM3U')) {
            playlistAttrs = attributesOf(line);
        } else if (line.startsWith('#EXTINF:')) {
            // Parse EXTINF metadata
            const info = line.split('#EXTINF:')[1];
            const nameMatch = info.match(/,(.*)$/);
            const logoMatch = info.match(/tvg-logo="(.*?)"/);
            const groupMatch = info.match(/group-title="(.*?)"/);
            // How the channel is listed in the guide (XMLTV): most guides use tvg-id, some tvg-name
            const epgId = info.match(/\btvg-id="(.*?)"/)?.[1].trim();
            const tvgName = info.match(/\btvg-name="(.*?)"/)?.[1].trim();

            currentChannel = {
                name: nameMatch ? nameMatch[1].trim() : 'Unknown Channel',
                logo: logoMatch ? logoMatch[1] : null,
                group: groupMatch ? groupMatch[1] : 'Uncategorized',
            };
            if (epgId) currentChannel.epgId = epgId;
            if (tvgName) currentChannel.tvgName = tvgName;
            // Playlists mark radio stations with radio="true"
            if (/\bradio="(true|1)"/i.test(info)) currentChannel.radio = true;
            // Catch-up attributes are read once the URL is known
            currentAttrs = attributesOf(info.replace(/,[^"]*$/, ''));
        } else if (line.startsWith('http') && currentChannel) {
            // Add URL to current channel and push to list
            currentChannel.url = line;
            const catchup = parseCatchup(currentAttrs, line, playlistAttrs);
            if (catchup) currentChannel.catchup = catchup;
            channels.push(currentChannel);
            currentChannel = null;
        }
    }

    return channels;
};

const looksLikeWebPage = (text) => /^\s*<(!doctype|html|head|body)\b/i.test(text);

// A response from a server that doesn't allow this site, can't be reached, or isn't a playlist
const fetchText = async (url) => {
    let response;
    try {
        response = await fetch(url);
    } catch {
        throw new Error(isElectron
            ? "The playlist server couldn't be reached. Check the URL and your internet connection."
            : "The playlist server couldn't be reached, or it doesn't allow other sites to load its files (CORS). Check the URL, or use the desktop app, which doesn't have this limit.");
    }
    if (!response.ok) throw new Error(`The playlist server answered with an error (${response.status}). Check the URL.`);
    return response.text();
};

// Dropbox's direct download host allows web pages; null when it refuses this file
const fetchDropboxDirect = async (link) => {
    try {
        const response = await fetch(dropboxDirectUrl(link));
        if (!response.ok || /text\/html/i.test(response.headers.get('content-type') || '')) return null;
        return await response.text();
    } catch {
        return null;
    }
};

// Google Drive and Dropbox files the page can't download itself go through the app's own server
// (/api/playlist), or in the desktop app through its main process (electron/main.cjs)
const fetchViaApp = async (url) => {
    if (isElectron) {
        const { ipcRenderer } = window.require('electron');
        const result = await ipcRenderer.invoke('cloud-playlist:download', url);
        if (result?.error) throw new Error(result.error);
        return result.text;
    }
    let response;
    try {
        response = await fetch('/api/playlist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
        });
        if (response.ok) return await response.text();
    } catch {
        throw new Error('The download stopped partway. The playlist may be too large, or the connection dropped. Try again.');
    }
    const error = await response.json().then((b) => b?.error, () => null);
    throw new Error(error || `The playlist couldn't be downloaded (${response.status}). Try again later.`);
};

const fetchPlaylistText = async (url) => {
    const link = parseCloudLink(url);
    if (!link) return fetchText(url);
    if (link.folder) throw new Error(folderMessage(link));
    if (link.host === 'dropbox') {
        const text = await fetchDropboxDirect(link);
        if (text != null) return text;
    }
    return fetchViaApp(url);
};

/**
 * Fetch and parse playlist from URL.
 * Fetched directly, so the server must allow requests from this site (CORS), except Google Drive and
 * Dropbox share links, which are handled in src/utils/cloudPlaylist.js. Errors are sentences for the user.
 */
export const fetchPlaylist = async (url) => {
    requireHttps(url, 'The playlist URL');
    const text = await fetchPlaylistText(url);
    const channels = parseM3U(text);
    if (channels.length === 0 && looksLikeWebPage(text)) {
        throw new Error('That link opens a web page, not an M3U playlist. Use the link to the playlist file itself.');
    }
    return channels;
};
