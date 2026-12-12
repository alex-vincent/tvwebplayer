/**
 * What song is on the radio: from the stream's own metadata, or by identifying a recorded clip
 * (Shazam, see shazam.js), plus artwork and links
 * (iTunes Search) and lyrics (LRCLIB).
 *
 * A track: { artist, title, album?, art?, durationMs?, startedAt?, source: 'stream' | 'identify',
 *            links: { apple?, spotify?, songlink? } }
 * startedAt is when the song started, in Date.now() terms, if known; lyrics follow it.
 */

import { signatureFromAudioBlob, shazamTagUrl, shazamTagBody, trackFromShazam } from './shazam';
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

/**
 * Lyrics for a song: { synced: [{ t, text }] | null, plain: string | null, instrumental } or null
 * if LRCLIB doesn't have it.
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
            const r = await fetch(`https://lrclib.net/api/get?${exact}`);
            if (r.ok) return toLyrics(await r.json());
        }
        // No exact match (or no artist): search, preferring results with timed lyrics
        const r = await fetch(`https://lrclib.net/api/search?${params}`);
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

const webAudioTaps = new WeakMap(); // audio element → MediaStream, for browsers without captureStream

/** The audio element's sound as a MediaStream, without changing what you hear. */
const captureAudio = (audio) => {
    // Chrome, Edge, Electron. (Not Firefox's mozCaptureStream: it mutes the element while recording.)
    if (audio.captureStream) return audio.captureStream();
    if (!webAudioTaps.has(audio)) {
        // Safari and Firefox: route the element through Web Audio once, to the speakers and to a
        // recordable stream. Only for same-origin audio (hls.js plays from a blob: URL): another
        // site's stream would come through as silence, and the station would go quiet.
        const src = audio.currentSrc || '';
        if (!src.startsWith('blob:') && !src.startsWith(window.location.origin)) throw new Error('cross-origin');
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const source = ctx.createMediaElementSource(audio);
        const dest = ctx.createMediaStreamDestination();
        source.connect(ctx.destination);
        source.connect(dest);
        webAudioTaps.set(audio, { ctx, stream: dest.stream });
    }
    const { ctx, stream } = webAudioTaps.get(audio);
    if (ctx.state === 'suspended') ctx.resume();
    return stream;
};

/** Records what's playing for a few seconds. Resolves { blob, startedAt }. */
export const recordClip = (audio, seconds = IDENTIFY_SECONDS) => new Promise((resolve, reject) => {
    if (typeof MediaRecorder === 'undefined') {
        reject(new Error("This browser can't record audio."));
        return;
    }
    let stream;
    try {
        const tracks = captureAudio(audio).getAudioTracks();
        if (!tracks.length) throw new Error('no audio');
        stream = new MediaStream(tracks);
    } catch {
        reject(new Error("This station's audio can't be sampled in the browser."));
        return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    const startedAt = Date.now();
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = () => reject(new Error('Recording failed.'));
    recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/webm' });
        if (blob.size < 2000) reject(new Error("Couldn't hear anything to identify."));
        else resolve({ blob, startedAt });
    };
    recorder.start();
    setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, seconds * 1000);
});

/** Asks Shazam: straight from the desktop app; through our /api/shazam function on the web (no CORS). */
const askShazam = async (signature) => {
    const json = { 'Content-Type': 'application/json' };
    const response = isElectron
        ? await fetch(shazamTagUrl(), { method: 'POST', headers: json, body: JSON.stringify(shazamTagBody(signature)) })
        : await fetch('/api/shazam', {
            method: 'POST',
            headers: json,
            body: JSON.stringify({ signature, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
    if (response.status === 429) throw new Error('Shazam is busy. Try again in a minute.');
    if (!response.ok) throw new Error(`Shazam returned an error (${response.status}).`);
    return response.json();
};

/** Identifies a clip with Shazam. Resolves a track, or null if nothing matched. */
const identifyWithShazam = async ({ blob, startedAt }) => {
    let signature;
    try {
        signature = await signatureFromAudioBlob(blob);
    } catch {
        throw new Error("Couldn't read the recorded audio.");
    }
    const found = trackFromShazam(await askShazam(signature));
    if (!found) return null;
    const { offsetSeconds, ...track } = found;
    return {
        ...track,
        // Shazam says where in the song the fingerprinted part starts
        startedAt: startedAt + (signature.segmentStartSeconds || 0) * 1000 - offsetSeconds * 1000,
        source: 'identify',
    };
};

/** Identifies a clip with Shazam (free, no key). Resolves a track, or null if nothing matched. */
export const identifyClip = identifyWithShazam;
