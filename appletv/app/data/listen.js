/**
 * Finds out which song a station is playing, and where in it we are, as the website's useAutoIdentify does: a few seconds of
 * the station are given to Shazam, then again once the song should be over. ShazamKit is asked first, and the way the website
 * asks is kept for when Apple refuses.
 *
 * The times here are the station's own. Its list says when each piece of its sound is from, and the player which moment is
 * being heard, so a song's start (mediaStart) and what's heard are both in seconds since 1970. That holds through a pause
 * or a reconnection, and the lyrics follow it.
 */
import { useEffect } from 'react';
import { useStore } from '../../../src/store/useStore';
import { IDENTIFY_SECONDS, sameSong, songPosition } from '../../../src/utils/radioTrack';
import { SHAZAM_HEADERS, shazamTagBody, shazamTagUrl, trackFromShazam } from '../../../src/utils/shazam';
import { extractSegmentAudio } from '../../../src/utils/streamAudio';
import { findSong, songSignature } from '../native';
import { useRadioStatus } from './radio';

const SECOND = 1000;
const TIMEOUT_MS = 8000;

/* ---------- What's heard ---------- */

const last = { date: null, at: 0, running: false }; // the moment heard, when that was, and whether it has gone on since

/** The moment of the station that's heard now, or null. Told by the player twice a second, and worked out in between. */
export const heard = {
    get currentTime() {
        if (last.date == null) return null;
        return last.date + (last.running ? (performance.now() - last.at) / SECOND : 0);
    },
    told(date) { Object.assign(last, { date: date || null, at: performance.now(), running: !!date }); },
    stopped() { if (last.running) Object.assign(last, { date: heard.currentTime, running: false }); },
    forget() { Object.assign(last, { date: null, running: false }); },
};

/** Seconds into the song that's on, or null when that isn't known. */
export const songAt = (track) => (heard.currentTime == null ? null : songPosition(track, heard.currentTime));

/* ---------- The station's sound ---------- */

const ask = async (url, options) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`The server returned ${response.status}`);
    return response;
};

const isPlaylist = (url) => { try { return /\.m3u8$/i.test(new URL(url).pathname); } catch { return false; } };

/**
 * Where a station really is. Providers send each request on to an address of its own, which counts towards the streams an
 * account may have open: the player and the listening share this one.
 */
export const stationAddress = async (url) => {
    if (!isPlaylist(url)) return url;
    try {
        const { url: address } = await ask(url);
        return isPlaylist(address) ? address : url;
    } catch {
        return url; // the player finds out what's wrong with it
    }
};

/** The pieces in a station's list: [{ url, start, duration }], `start` null when the list doesn't give times. */
export const piecesOf = (text, base) => {
    if (/^#EXT-X-KEY:(?!METHOD=NONE)/m.test(text)) return []; // scrambled
    const pieces = [];
    let start = null;
    let duration = 0;
    for (const line of text.split('\n').map((l) => l.trim())) {
        if (line.startsWith('#EXTINF:')) duration = parseFloat(line.slice(8)) || 0;
        else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) start = Date.parse(line.slice(25).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) / SECOND || null;
        else if (line && !line.startsWith('#')) {
            pieces.push({ url: new URL(line, base).href, start, duration });
            if (start != null) start += duration;
        }
    }
    return pieces;
};

/** Those to listen to: from the one that's heard on, or the nearest to it that make up enough. */
export const piecesAt = (pieces, now, seconds) => {
    let first = now == null ? 0 : pieces.findIndex((p) => p.start == null || p.start + p.duration > now);
    if (first < 0) first = pieces.length - 1;
    const length = (from) => pieces.slice(from).reduce((sum, p) => sum + p.duration, 0);
    while (first > 0 && length(first) < seconds) first -= 1;
    const chosen = [];
    for (let i = first, sum = 0; i < pieces.length && sum < seconds; i++) { chosen.push(pieces[i]); sum += pieces[i].duration; }
    return chosen;
};

const playlistOf = async (address) => {
    const response = await ask(address);
    const text = await response.text();
    const variant = /^#EXT-X-STREAM-INF:.*\n\s*([^#\s].*)$/m.exec(text)?.[1];
    if (!variant) return { text, base: response.url || address };
    const url = new URL(variant.trim(), response.url || address).href;
    return { text: await (await ask(url)).text(), base: url };
};

/** A few seconds of the station from about what's heard: { kind, bytes, start }. Null when its sound can't be read. */
const listenTo = async (address) => {
    const { text, base } = await playlistOf(address);
    const pieces = piecesAt(piecesOf(text, base), heard.currentTime, IDENTIFY_SECONDS);
    const sounds = [];
    for (const piece of pieces) { // one by one: never more than one request at a time beside the player's
        const sound = extractSegmentAudio(await (await ask(piece.url)).arrayBuffer());
        if (!sound) return null;
        sounds.push(sound);
    }
    if (!sounds.length) return null;
    const bytes = new Uint8Array(sounds.reduce((n, s) => n + s.bytes.length, 0));
    sounds.reduce((at, s) => { bytes.set(s.bytes, at); return at + s.bytes.length; }, 0);
    return { kind: sounds[0].kind, bytes, start: pieces[0].start };
};

const withShazamKit = async ({ kind, bytes, start }) => {
    const song = await findSong(bytes, kind);
    if (!song?.title) return null;
    return {
        artist: song.artist, title: song.title, art: song.art || undefined, links: { apple: song.apple || undefined },
        mediaStart: start == null ? null : start + song.start - song.offset, source: 'identify', by: 'ShazamKit',
    };
};

const asTheWebsite = async ({ kind, bytes, start }) => {
    const { start: skipped, ...signature } = await songSignature(bytes, kind);
    const response = await ask(shazamTagUrl(), { method: 'POST', headers: SHAZAM_HEADERS, body: JSON.stringify(shazamTagBody(signature)) });
    const found = trackFromShazam(await response.json());
    if (!found) return null;
    const { offsetSeconds, ...track } = found;
    return { ...track, mediaStart: start == null ? null : start + skipped - offsetSeconds, source: 'identify', by: 'Shazam' };
};

/** The song in it, or null. */
const identify = (clip) => withShazamKit(clip).catch((err) => {
    console.warn('Finding the song: ShazamKit refused:', err?.message);
    return asTheWebsite(clip);
});

/* ---------- Listening while it plays ---------- */

/** A new song, or the one that's known with its timing. */
const put = (track) => {
    const { radioTrack: known, setRadioTrack } = useStore.getState();
    if (!sameSong(known, track)) setRadioTrack(track);
    else if (track.mediaStart != null && (known.mediaStart == null || Math.abs(known.mediaStart - track.mediaStart) > 0.5)) {
        setRadioTrack({ ...known, ...track, art: known.art || track.art, album: known.album || track.album, links: { ...known.links, ...track.links } });
    }
};

/** Keeps the store's radioTrack up to date. `address`: the one playing (see stationAddress). */
export const useListening = (address, active) => {
    useEffect(() => {
        const set = (listening) => useRadioStatus.setState({ listening });
        if (!address || !active) return undefined;
        if (!isPlaylist(address)) { set('unsupported'); return undefined; }
        let cancelled = false;
        let timer;
        const later = (ms, fn = run) => { clearTimeout(timer); timer = setTimeout(fn, ms); };

        // Once its length is known (see useSongDetails), which is a moment later
        const next = () => later(3 * SECOND, () => {
            const track = useStore.getState().radioTrack;
            const at = songAt(track);
            const left = at == null || !track.durationMs ? null : track.durationMs - at * SECOND;
            later(left == null ? 90 * SECOND : Math.min(Math.max(left + 5 * SECOND, 30 * SECOND), 8 * 60 * SECOND));
        });

        async function run() {
            set('listening');
            try {
                const clip = await listenTo(address);
                if (cancelled) return;
                if (!clip) { set('unsupported'); return; }
                const track = await identify(clip);
                if (cancelled) return;
                if (!track) { set('nomatch'); later(60 * SECOND); return; }
                set('found');
                // What was listened to is a little ahead: the next song, when it's that, shows as it starts
                const ahead = track.mediaStart == null || heard.currentTime == null ? 0 : track.mediaStart - heard.currentTime;
                if (ahead > 1) later(ahead * SECOND, () => { put(track); next(); });
                else { put(track); next(); }
            } catch (err) {
                if (cancelled) return;
                console.warn('Finding the song:', err?.message);
                set('error');
                later(2 * 60 * SECOND);
            }
        }
        // Back after a moment's buffering, in a song whose timing is known: that still holds
        const track = useStore.getState().radioTrack;
        later(2 * SECOND, () => {
            const at = songAt(track);
            if (at != null && track.durationMs && at * SECOND < track.durationMs) { set('found'); next(); } else run();
        });
        return () => { cancelled = true; clearTimeout(timer); };
    }, [address, active]);
};
