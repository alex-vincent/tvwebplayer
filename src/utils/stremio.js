/**
 * Stremio addons: the open addon protocol Stremio uses
 * (https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md). An addon is a web
 * service described by its manifest.json; everything else is a GET for JSON under the same base:
 *
 *   {base}/manifest.json                          what it offers (resources, types, id prefixes)
 *   {base}/stream/{type}/{id}.json                { streams: [stream] }  (episode ids: tt0944947:1:2)
 *   {base}/subtitles/{type}/{id}[/{extra}].json   { subtitles: [{ id, url, lang }] }
 *
 * Only streams and subtitles are used: titles and their details come from the library and the
 * TMDB lists (an addon's catalogs and metadata aren't asked for).
 *
 * Configured addons keep their settings (often a debrid service's key) in the base path, so the
 * whole manifest link is kept, and only in this browser. Addons allow requests from web pages.
 *
 * Only streams with a direct link play here: torrents (infoHash), YouTube ids, links that open
 * elsewhere and links that need request headers are left out (and counted, to say so).
 */
import { httpsOnly, isInsecureUrl, insecureUrlMessage, withScheme } from './urlPolicy';
import { formatBytes } from './mediaInfo';

export const STREMIO = 'stremio';
const TIMEOUT_MS = 20000;
const TYPES = ['movie', 'series'];
const SUBTITLES_PER_LANGUAGE = 3;
// Subtitles in these languages get a few files each; others one (OpenSubtitles has dozens of languages)
const SUBTITLES_PER_OTHER_LANGUAGE = 1;

/* ---------- Manifest ---------- */

/**
 * The manifest link for what was pasted: "stremio://addon.com/manifest.json", an addon's
 * configure page, or its base address all give "https://addon.com/…/manifest.json".
 */
export const manifestUrlOf = (text) => {
    let u = String(text || '').trim();
    if (!u) return '';
    u = withScheme(u.replace(/^stremio:\/\//i, 'https://'));
    const cut = u.search(/[?#]/);
    const path = cut >= 0 ? u.slice(0, cut) : u;
    const query = cut >= 0 && u[cut] === '?' ? u.slice(cut).replace(/#.*$/, '') : '';
    const base = path.replace(/\/+$/, '').replace(/\/(configure|manifest\.json)$/i, '');
    return `${base}/manifest.json${query}`;
};

const baseOf = (manifestUrl) => manifestUrl.replace(/[?#].*$/, '').replace(/\/manifest\.json$/i, '');

/** "https://torrentio.strem.fun/realdebrid=…/manifest.json" → "torrentio.strem.fun" (never the key) */
export const addonHost = (addon) => {
    try { return new URL(addon.url).host; } catch { return ''; }
};

const fetchJson = async (url, what = 'The addon') => {
    if (httpsOnly && isInsecureUrl(url)) throw new Error(insecureUrlMessage(`${what}'s address`));
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    let response;
    try {
        response = await fetch(url, { headers: { Accept: 'application/json' }, signal: abort.signal });
    } catch (err) {
        throw new Error(abort.signal.aborted ? `${what} took too long to answer` : `Couldn't reach ${what.replace(/^The /, 'the ')}`);
    } finally {
        clearTimeout(timer);
    }
    if (!response.ok) throw Object.assign(new Error(`${what} returned ${response.status}`), { status: response.status });
    try {
        return await response.json();
    } catch {
        throw new Error(`${what} sent something that isn't JSON`);
    }
};

/** What's kept of a manifest: enough to call the addon and describe it. */
const toAddon = (manifest, url) => {
    const resources = (Array.isArray(manifest.resources) ? manifest.resources : [])
        .map((r) => (typeof r === 'string' ? { name: r } : r?.name ? { name: r.name, types: r.types, idPrefixes: r.idPrefixes } : null))
        .filter(Boolean);
    return {
        id: String(manifest.id),
        url,
        base: baseOf(url),
        name: String(manifest.name || manifest.id),
        version: manifest.version ? String(manifest.version) : '',
        description: manifest.description ? String(manifest.description).slice(0, 400) : '',
        logo: typeof manifest.logo === 'string' && /^https:\/\//i.test(manifest.logo) ? manifest.logo : '',
        types: Array.isArray(manifest.types) ? manifest.types.map(String) : [],
        idPrefixes: Array.isArray(manifest.idPrefixes) ? manifest.idPrefixes.map(String) : null,
        resources,
        configurable: !!manifest.behaviorHints?.configurable,
        configurationRequired: !!manifest.behaviorHints?.configurationRequired,
        updated: Date.now(),
    };
};

/** Reads an addon's manifest: the addon as Settings keeps it. */
export const fetchAddon = async (text) => {
    const url = manifestUrlOf(text);
    if (!url) throw new Error('Paste the addon\'s manifest link.');
    let manifest;
    try {
        manifest = await fetchJson(url);
    } catch (err) {
        throw new Error(err.status === 404 ? 'There\'s no addon at that link. Check it ends in manifest.json.' : `${err.message}. Check the link.`);
    }
    if (!manifest?.id || !Array.isArray(manifest.resources)) throw new Error('That link didn\'t give a Stremio addon manifest.');
    return toAddon(manifest, url);
};

/** The addon's configure page (where Stremio's "Configure" button goes). */
export const configureUrl = (addon) => `${addon.base}/configure`;

/* ---------- What an addon offers ---------- */

/** Whether the addon offers `resource` for this type (and id, when it names the ids it knows). */
export const supports = (addon, resource, type, id) => {
    const r = addon.resources?.find((x) => x.name === resource);
    if (!r) return false;
    const types = r.types || addon.types || [];
    if (type && !types.includes(type)) return false;
    const prefixes = r.idPrefixes || addon.idPrefixes;
    if (id && prefixes?.length && !prefixes.some((p) => String(id).startsWith(p))) return false;
    return true;
};

/** The resources TVWebplayer uses from an addon (for movies or series), for Settings: ['stream', 'subtitles']. */
export const usedResources = (addon) => ['stream', 'subtitles'].filter((name) => {
    const r = addon.resources?.find((x) => x.name === name);
    return r && (r.types || addon.types || []).some((t) => TYPES.includes(t));
});

/** Whether any addon has streams for this type (and id: a "tmdb:" id is looked up as an IMDb one). */
export const hasStreams = (addons, type, id) => (addons || []).some((a) => supports(a, 'stream', type, id && !String(id).startsWith('tmdb:') ? id : undefined));

/* ---------- Requests ---------- */

// Ids go in the path as they are, but for characters a path can't hold (":" is fine: "tt1:2:3")
const encodeId = (id) => encodeURIComponent(String(id)).replace(/%3A/gi, ':');

const resourceUrl = (addon, resource, type, id, extra) => {
    const pairs = Object.entries(extra || {}).filter(([, v]) => v != null && v !== '');
    const extraPart = pairs.length ? `/${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
    return `${addon.base}/${resource}/${type}/${encodeId(id)}${extraPart}.json`;
};

const call = (addon, resource, type, id, extra) => fetchJson(resourceUrl(addon, resource, type, id, extra), addon.name);

/* ---------- Streams ---------- */

const RESOLUTIONS = [[/\b(2160p|4k|uhd)\b/i, '2160p'], [/\b1440p\b/i, '1440p'], [/\b1080p\b/i, '1080p'], [/\b720p\b/i, '720p'], [/\b(480p|576p|360p|sd)\b/i, '480p']];
const VIDEO_CODECS = [[/\b(hevc|[xh]\.?265)\b/i, 'HEVC'], [/\bav1\b/i, 'AV1'], [/\b(avc|[xh]\.?264)\b/i, 'H.264'], [/\bvp9\b/i, 'VP9']];
const HDR = [[/\b(dv|dovi|dolby[ .]?vision)\b/i, 'Dolby Vision'], [/hdr10\+|hdr10plus/i, 'HDR10+'], [/\bhdr(10)?\b/i, 'HDR10'], [/\bhlg\b/i, 'HLG']];
const AUDIO = [
    [/\b(truehd|atmos)\b/i, 'Dolby TrueHD'], [/\bdts[- .]?(hd|x|ma)\b/i, 'DTS-HD'], [/\bdts\b/i, 'DTS'],
    [/\b(ddp|dd\+|e-?ac-?3)\b|\bdd\+/i, 'Dolby Digital Plus'], [/\b(dd|ac-?3)(?:[ .]?[257]\.[01])?\b/i, 'Dolby Digital'],
    [/\baac\b/i, 'AAC'], [/\bopus\b/i, 'Opus'], [/\bflac\b/i, 'FLAC'],
];
const EXTENSIONS = /\.(mkv|mp4|m4v|webm|mov|avi|ts|m2ts|m3u8|mpd|wmv|flv)$/i;
const first = (list, text) => list.find(([re]) => re.test(text))?.[1] || null;

const sizeOf = (stream, text) => {
    const hinted = Number(stream.behaviorHints?.videoSize);
    if (hinted > 0) return hinted;
    const m = text.match(/(?:💾|📦|size:?)?\s*(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/i);
    if (!m) return null;
    return Number(m[1].replace(',', '.')) * { TB: 1e12, GB: 1e9, MB: 1e6 }[m[2].toUpperCase()];
};

const extOf = (stream) => {
    const fromName = String(stream.behaviorHints?.filename || '').match(EXTENSIONS)?.[1];
    if (fromName) return fromName.toLowerCase();
    try {
        const path = decodeURIComponent(new URL(stream.url).pathname);
        if (/\.m3u8/i.test(path)) return 'm3u8';
        return path.match(EXTENSIONS)?.[1]?.toLowerCase() || null;
    } catch {
        return null;
    }
};

// A short, stable id for a stream: kept with watch progress, and found again in a later answer
const hash = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
};

/** Why a stream can't play here, or null when it can. */
const unplayable = (stream) => {
    if (!stream?.url) return stream?.infoHash ? 'torrent' : 'other';
    if (!/^https?:\/\//i.test(stream.url)) return 'other';
    if (httpsOnly && isInsecureUrl(stream.url)) return 'http';
    const headers = stream.behaviorHints?.proxyHeaders?.request;
    if (headers && Object.keys(headers).length) return 'headers';
    return null;
};

/** A stream as one of the title's files (see vodFiles.js), with the details its name gives. */
const toFile = (addon, stream) => {
    const text = [stream.name, stream.title, stream.description, stream.behaviorHints?.filename, stream.behaviorHints?.bingeGroup].filter(Boolean).join('\n');
    const ext = extOf(stream);
    const resolution = first(RESOLUTIONS, text);
    const codec = first(VIDEO_CODECS, text);
    const hdr = first(HDR, text);
    const audio = first(AUDIO, text);
    const size = sizeOf(stream, text);
    const release = String(stream.behaviorHints?.filename || (stream.title || stream.description || '').split('\n')[0] || '').trim();
    return {
        fileId: hash(`${addon.id}|${stream.url}`),
        ext,
        resolution,
        url: stream.url,
        addon: addon.name,
        release,
        subtitles: Array.isArray(stream.subtitles) ? stream.subtitles.filter((s) => s?.url) : [],
        filename: stream.behaviorHints?.filename || null,
        info: {
            size,
            container: ext ? ext.toUpperCase() : null,
            durationSecs: null,
            bitrateKbps: null,
            video: codec || hdr ? { codec, hdr } : null,
            audio: audio ? [{ language: null, codec: audio, label: audio, isDefault: true }] : [],
            subtitles: [],
        },
        label: [
            { '2160p': '4K', '480p': 'SD' }[resolution] || resolution,
            hdr,
            codec,
            formatBytes(size),
            addon.name,
        ].filter(Boolean).join(' · '),
    };
};

/**
 * Every playable stream the addons have for a title, in the order of the addons and of their
 * answers: { files, hidden: { torrent, http, headers, other }, errors, asked }. `type` is
 * 'movie' or 'series' (episode ids look like tt0944947:1:2).
 */
export const findStreams = async (addons, type, id) => {
    const asked = addons.filter((a) => supports(a, 'stream', type, id));
    const results = await Promise.allSettled(asked.map((a) => call(a, 'stream', type, id)));
    const files = [];
    const hidden = { torrent: 0, http: 0, headers: 0, other: 0 };
    const errors = [];
    const seen = new Set();
    results.forEach((r, i) => {
        if (r.status === 'rejected') { errors.push(`${asked[i].name}: ${r.reason?.message || 'failed'}`); return; }
        (Array.isArray(r.value?.streams) ? r.value.streams : []).forEach((stream) => {
            const why = unplayable(stream);
            if (why) { hidden[why]++; return; }
            const file = toFile(asked[i], stream);
            if (seen.has(file.fileId)) return;
            seen.add(file.fileId);
            files.push(file);
        });
    });
    return { files, hidden, errors, asked: asked.length };
};

/* ---------- Subtitles ---------- */

/**
 * Subtitles from the addons that offer them: [{ id, url, lang, addon }], a few in each language
 * `isPreferred(lang)` picks (codes as addons give them, e.g. "eng") and one in each other.
 * `extra` may name the file (filename), which some addons use to match timings.
 */
export const findSubtitles = async (addons, type, id, extra, isPreferred = () => true) => {
    const asked = addons.filter((a) => supports(a, 'subtitles', type, id));
    const results = await Promise.allSettled(asked.map((a) => call(a, 'subtitles', type, id, extra)));
    const out = [];
    const perLanguage = new Map();
    results.forEach((r, i) => {
        if (r.status !== 'fulfilled') return;
        (Array.isArray(r.value?.subtitles) ? r.value.subtitles : []).forEach((s) => {
            if (!s?.url || !/^https?:\/\//i.test(s.url) || (httpsOnly && isInsecureUrl(s.url))) return;
            const lang = String(s.lang || 'und');
            const count = perLanguage.get(lang) || 0;
            if (count >= (isPreferred(lang) ? SUBTITLES_PER_LANGUAGE : SUBTITLES_PER_OTHER_LANGUAGE)) return;
            perLanguage.set(lang, count + 1);
            out.push({ id: `${asked[i].id}|${s.id ?? s.url}`, url: s.url, lang, addon: asked[i].name });
        });
    });
    return out;
};
