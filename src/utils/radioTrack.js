/**
 * What song is on the radio: from the stream's own metadata, or by identifying a recorded clip
 * (Shazam, see shazam.js), plus artwork and links
 * (iTunes Search) and lyrics (LRCLIB).
 *
 * A track: { artist, title, album?, art?, durationMs?, mediaStart?, source: 'stream' | 'identify' | 'feed',
 *            links: { apple?, spotify?, songlink? } }
 * 'feed' is what xmplaylist says a SiriusXM channel is playing (see sxmNowPlaying.js), used
 * until the stream or Shazam says otherwise.
 * mediaStart is where the song starts on the audio element's own timeline (its currentTime, in
 * seconds; negative if it began before you tuned in), if known. Lyrics follow the element from
 * there, so they stop when the sound does and skip when it skips.
 */

import { signatureFromPcm, shazamTagUrl, shazamTagBody, trackFromShazam } from './shazam';
import { isElectron } from './urlPolicy';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * "StreamTitle='Artist - Title';" or "Artist - Title" → { artist, title }.
 * Returns null for empty titles and ones that are just the station name.
 */
export const parseStreamTitle = (raw, stationName = '') => {
    let text = clean(raw);
    const m = text.match(/StreamTitle='(.*?)';/i);
    if (m) text = clean(m[1]);
    if (!text || text.toLowerCase() === clean(stationName).toLowerCase()) return null;
    const parts = text.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) return { artist: clean(parts[0]), title: clean(parts.slice(1).join(' - ')) };
    return { artist: '', title: text };
};

/** ID3 frames from an HLS stream's metadata cues ({ key, data, info }) → { artist, title, album }. */
export const trackFromId3 = (frames, stationName) => {
    const get = (key) => clean(frames.find((f) => f.key === key && typeof f.data === 'string')?.data);
    const streamTitle = frames.find((f) => typeof f.data === 'string' && /StreamTitle=/i.test(f.data));
    if (streamTitle) return parseStreamTitle(streamTitle.data, stationName);
    const title = get('TIT2');
    const artist = get('TPE1');
    if (!title) return null;
    if (!artist) return parseStreamTitle(title, stationName);
    if (title.toLowerCase() === clean(stationName).toLowerCase()) return null;
    return { artist, title, album: get('TALB') || undefined };
};

export const sameSong = (a, b) => !!a && !!b &&
    clean(a.artist).toLowerCase() === clean(b.artist).toLowerCase() &&
    clean(a.title).toLowerCase() === clean(b.title).toLowerCase();

/** Seconds into the song at currentTime of the audio element, or null if we don't know where it starts. */
export const songPosition = (track, currentTime) => (track?.mediaStart == null ? null : currentTime - track.mediaStart);

/* ---------- Artwork and links (iTunes Search) ---------- */

const artCache = new Map();

/** Album art, Apple Music link, album and length for a song, or null. */
export const lookupSong = async ({ artist, title }) => {
    const term = clean(`${artist} ${title}`);
    if (!term) return null;
    if (artCache.has(term)) return artCache.get(term);
    const promise = fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=5&term=${encodeURIComponent(term)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
            const results = data?.results || [];
            const t = clean(title).toLowerCase();
            const hit = results.find((r) => clean(r.trackName).toLowerCase() === t) || results[0];
            if (!hit) return null;
            return {
                album: hit.collectionName,
                art: hit.artworkUrl100?.replace(/100x100bb/, '600x600bb'),
                durationMs: hit.trackTimeMillis,
                apple: hit.trackViewUrl,
            };
        })
        .catch(() => null);
    artCache.set(term, promise);
    return promise;
};

/* ---------- Lyrics (LRCLIB) ---------- */

/** "[01:23.45] line" → [{ t: seconds, text }], in order. */
export const parseLrc = (lrc) => {
    const lines = [];
    for (const row of String(lrc || '').split('\n')) {
        const stamps = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
        if (!stamps.length) continue;
        const text = row.replace(/\[[^\]]*\]/g, '').trim();
        for (const s of stamps) lines.push({ t: Number(s[1]) * 60 + Number(s[2]), text });
    }
    return lines.sort((a, b) => a.t - b.t);
};

const lyricsCache = new Map();

/*
 * LRCLIB's rules (https://lrclib.net/docs, "Implementation requirements"): apps name themselves,
 * and after a 429 or 503 they wait at least the Retry-After seconds, plus a little random extra,
 * or they can be banned for a while. Browsers don't let a page set User-Agent, so the app
 * uses the Lrclib-Client header LRCLIB accepts instead (it allows that header from web pages).
 */
const LRCLIB_HEADERS = {
    'Lrclib-Client': `radio-player ${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'}`,
};
let lrclibPausedUntil = 0;

/** Thrown while LRCLIB has asked us to wait; retryAt says when (Date.now() terms). */
export class LyricsBusyError extends Error {
    constructor(retryAt) {
        super('LRCLIB is busy. Lyrics will load in a moment.');
        this.retryAt = retryAt;
    }
}

/** Seconds from a Retry-After header ("120" or an HTTP date), or null. */
const retryAfterSeconds = (value) => {
    if (!value) return null;
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds);
    const at = Date.parse(value);
    return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : null;
};

const askLrclib = async (path) => {
    if (Date.now() < lrclibPausedUntil) throw new LyricsBusyError(lrclibPausedUntil);
    const response = await fetch(`https://lrclib.net/api/${path}`, { headers: LRCLIB_HEADERS });
    if (response.status === 429 || response.status === 503) {
        // Without the header: a minute for too many requests, a few seconds when overloaded
        const seconds = retryAfterSeconds(response.headers.get('Retry-After')) ?? (response.status === 429 ? 60 : 5);
        const until = Date.now() + Math.max(1, seconds) * 1000 * (1 + Math.random() * 0.3);
        lrclibPausedUntil = Math.max(lrclibPausedUntil, until);
        throw new LyricsBusyError(lrclibPausedUntil);
    }
    return response;
};

/**
 * Lyrics for a song: { synced: [{ t, text }] | null, plain: string | null, instrumental } or null
 * if LRCLIB doesn't have it. Rejects with LyricsBusyError while LRCLIB asks us to wait.
 */
export const fetchLyrics = ({ artist, title, durationMs }) => {
    const key = `${clean(artist)}\n${clean(title)}`.toLowerCase();
    if (lyricsCache.has(key)) return lyricsCache.get(key);
    const toLyrics = (hit) => hit && {
        synced: hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : null,
        plain: hit.plainLyrics || null,
        instrumental: !!hit.instrumental,
    };
    const params = new URLSearchParams({ track_name: clean(title) });
    if (artist) params.set('artist_name', clean(artist));
    const promise = (async () => {
        if (artist) {
            const exact = new URLSearchParams(params);
            if (durationMs) exact.set('duration', String(Math.round(durationMs / 1000)));
            const r = await askLrclib(`get?${exact}`);
            if (r.ok) return toLyrics(await r.json());
        }
        // No exact match (or no artist): search, preferring results with timed lyrics
        const r = await askLrclib(`search?${params}`);
        if (!r.ok) return null;
        const results = await r.json();
        return toLyrics(results.find((x) => x.syncedLyrics) || results.find((x) => x.plainLyrics) || results[0]);
    })().catch((err) => {
        lyricsCache.delete(key); // network trouble: try again next time
        throw err;
    });
    lyricsCache.set(key, promise);
    return promise;
};

/* ---------- Identify (record a clip, ask Shazam) ---------- */

export const IDENTIFY_SECONDS = 12; // what Shazam fingerprints (ShazamIO's default)

/**
 * Records what's playing for a few seconds as raw mono samples, for stations whose downloaded
 * audio can't be read (see streamAudio.js). Only where the browser can copy an element's sound
 * (Chrome, Edge, Android, the desktop app); nothing here changes what you hear.
 * Resolves { pcm: Float32Array, sampleRate, mediaStart }.
 */
export const recordClip = (audio, seconds = IDENTIFY_SECONDS) => new Promise((resolve, reject) => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx, source;
    try {
        if (!audio.captureStream || !AudioCtx) throw new Error('unsupported');
        const stream = audio.captureStream();
        if (!stream.getAudioTracks().length) throw new Error('no audio track');
        ctx = new AudioCtx();
        source = ctx.createMediaStreamSource(stream);
    } catch {
        reject(new Error("This station can't be sampled on this device."));
        return;
    }
    ctx.resume?.().catch(() => {});
    const recorder = ctx.createScriptProcessor(4096, 1, 1); // one input channel mixes down to mono
    const chunks = [];
    let length = 0;
    const mediaStart = audio.currentTime;
    recorder.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(data));
        length += data.length;
    };
    source.connect(recorder);
    recorder.connect(ctx.destination); // it only runs while connected; it outputs silence
    setTimeout(() => {
        recorder.onaudioprocess = null;
        source.disconnect();
        recorder.disconnect();
        const sampleRate = ctx.sampleRate;
        ctx.close();
        const pcm = new Float32Array(length);
        let offset = 0, peak = 0;
        for (const c of chunks) { pcm.set(c, offset); offset += c.length; }
        for (let i = 0; i < pcm.length; i += 7) peak = Math.max(peak, Math.abs(pcm[i]));
        if (length < sampleRate * 3 || peak < 1e-4) reject(new Error("Couldn't hear anything to identify."));
        else resolve({ pcm, sampleRate, mediaStart });
    }, seconds * 1000);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Asks Shazam: straight from the desktop app; through our /api/shazam function on the web (no CORS). */
const askShazam = async (signature) => {
    const json = { 'Content-Type': 'application/json' };
    // The web function already retries when Shazam is busy; the desktop app does it here
    for (let attempt = 0; ; attempt++) {
        const response = isElectron
            ? await fetch(shazamTagUrl(), { method: 'POST', headers: json, body: JSON.stringify(shazamTagBody(signature)) })
            : await fetch('/api/shazam', {
                method: 'POST',
                headers: json,
                body: JSON.stringify({ signature, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
            });
        if (response.status === 429 && isElectron && attempt < 2) { await wait(800 * (attempt + 1)); continue; }
        if (response.status === 429) throw new Error('Shazam is busy. Try again in a minute.');
        if (!response.ok) throw new Error(`Shazam returned an error (${response.status}).`);
        return response.json();
    }
};

/** Identifies a clip with Shazam. Resolves a track, or null if nothing matched. */
const identifyWithShazam = async ({ pcm, sampleRate, mediaStart }) => {
    const signature = signatureFromPcm(pcm, sampleRate);
    const found = trackFromShazam(await askShazam(signature));
    if (!found) return null;
    const { offsetSeconds, ...track } = found;
    return {
        ...track,
        // Shazam says where in the song the fingerprinted part starts
        mediaStart: mediaStart + (signature.segmentStartSeconds || 0) - offsetSeconds,
        source: 'identify',
    };
};

/**
 * Identifies mono samples ({ pcm, sampleRate, mediaStart: where they are on the audio element's
 * timeline }) with Shazam (free, no key). Resolves a track, or null if nothing matched.
 */
export const identifyClip = identifyWithShazam;
