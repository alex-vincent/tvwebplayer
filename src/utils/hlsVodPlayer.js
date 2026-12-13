/**
 * Plays movie and episode links the browser can't open by itself, through hls.js:
 *  - HLS playlists: some servers (PenguPlay, for one) answer a file link with an .m3u8
 *    playlist, which only Safari plays natively;
 *  - MPEG-TS files (.ts). hls.js already turns MPEG-TS into something the browser plays (for
 *    live TV), so we hand it the file as an HLS playlist of our own making: the file cut into
 *    byte ranges of about six seconds each. Nothing is re-encoded, and seeking downloads only
 *    the part needed. To place the cuts we need the file's size and length: the size comes
 *    from a range request, the length from the timestamps at its start and end, falling back
 *    to the length the source gives.
 */
import Hls from 'hls.js';

const PACKET = 188;
const PROBE_BYTES = 512 * 1024; // read from each end of a TS file to find its timestamps
const SEGMENT_SECS = 6;
const PTS_WRAP = 2 ** 33;
const MAX_SECS = 24 * 3600;

/** File types that go straight to hls.js (others only after the browser refuses them). */
export const needsHls = (ext) => /^(ts|mpegts|m3u8)$/i.test(String(ext || ''));
export const canUseHls = () => Hls.isSupported();

/** Thrown when the link is neither an HLS playlist nor an MPEG-TS file. */
export class NotAStreamError extends Error {}

const blocked = () => new Error('the server didn\'t allow the video to be read from this site');

/** Asks for bytes start..end of the link (the server may send the whole thing instead). */
const fetchRange = async (url, start, end) => {
    let response;
    try {
        response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
    } catch {
        throw blocked(); // the server doesn't allow requests from web pages, or offline
    }
    return response;
};

const isPlaylist = (response, bytes) =>
    /mpegurl/i.test(response.headers.get('content-type') || '') ||
    /\.m3u8$/i.test(new URL(response.url || 'about:blank').pathname) ||
    (bytes && new TextDecoder().decode(bytes.subarray(0, 7)) === '#EXTM3U');

/** What the link serves: { kind: 'hls' } or { kind: 'ts', size, head }. */
const probe = async (url) => {
    const response = await fetchRange(url, 0, PROBE_BYTES - 1);
    if (!response.ok) {
        response.body?.cancel().catch(() => {});
        throw new Error(`the server answered ${response.status}`);
    }
    if (isPlaylist(response)) {
        response.body?.cancel().catch(() => {});
        return { kind: 'hls' };
    }
    if (response.status !== 206) {
        response.body?.cancel().catch(() => {});
        throw new NotAStreamError('the server doesn\'t allow seeking in this file');
    }
    const head = new Uint8Array(await response.arrayBuffer());
    if (isPlaylist(response, head)) return { kind: 'hls' };
    const size = Number((response.headers.get('content-range') || '').split('/')[1]);
    if (!(size > 0)) throw new NotAStreamError('the server didn\'t say how big the file is');
    if (!findSync(head)) throw new NotAStreamError('this isn\'t an MPEG-TS file');
    return { kind: 'ts', size, head };
};

/** Offset of the first of three TS packets in a row, or null. */
const findSync = (b) => {
    for (let o = 0; o + PACKET * 2 < b.length && o < PACKET * 8; o++) {
        if (b[o] === 0x47 && b[o + PACKET] === 0x47 && b[o + PACKET * 2] === 0x47) return { offset: o };
    }
    return null;
};

/** First and last presentation timestamps (90 kHz) in a piece of an MPEG-TS file; video preferred. */
export const scanTimestamps = (b) => {
    let offset = 0;
    while (offset + PACKET * 2 < b.length && !(b[offset] === 0x47 && b[offset + PACKET] === 0x47 && b[offset + PACKET * 2] === 0x47)) offset++;
    const found = { video: { first: null, last: null }, other: { first: null, last: null } };
    for (let p = offset; p + PACKET <= b.length; p += PACKET) {
        if (b[p] !== 0x47 || !(b[p + 1] & 0x40)) continue; // not the start of a PES packet
        const adaptation = (b[p + 3] >> 4) & 3;
        if (!(adaptation & 1)) continue; // no payload
        const q = p + 4 + (adaptation & 2 ? 1 + b[p + 4] : 0);
        if (q + 14 > p + PACKET || b[q] !== 0 || b[q + 1] !== 0 || b[q + 2] !== 1) continue;
        const streamId = b[q + 3];
        const isVideo = streamId >= 0xe0 && streamId <= 0xef;
        if (!isVideo && !(streamId >= 0xc0 && streamId <= 0xdf) && streamId !== 0xbd) continue;
        if (!(b[q + 7] & 0x80)) continue; // no PTS
        const t = q + 9;
        const pts = (b[t] & 0x0e) * 536870912 + b[t + 1] * 4194304 + (b[t + 2] & 0xfe) * 16384 + b[t + 3] * 128 + (b[t + 4] >> 1);
        const slot = isVideo ? found.video : found.other;
        if (slot.first == null) slot.first = pts;
        slot.last = pts;
    }
    return found.video.first != null ? found.video : found.other;
};

/** The TS file's length in seconds, from its first and last timestamps. */
const measureTs = async (url, { size, head }, durationHint) => {
    let duration = null;
    try {
        const first = scanTimestamps(head).first;
        let tail = head;
        if (size > PROBE_BYTES) {
            const response = await fetchRange(url, size - PROBE_BYTES, size - 1);
            if (response.status !== 206) throw new Error(`the server answered ${response.status}`);
            tail = new Uint8Array(await response.arrayBuffer());
        }
        const last = scanTimestamps(tail).last;
        if (first != null && last != null) duration = ((last - first + PTS_WRAP) % PTS_WRAP) / 90000;
    } catch (err) {
        console.warn('Could not read the length of the TS file:', err);
    }
    // Trust the timestamps unless they're far from what the source says (a reset mid-file)
    const hint = Number(durationHint) > 0 ? Number(durationHint) : null;
    if (!(duration > 1 && duration < MAX_SECS) || (hint && Math.abs(duration - hint) > hint * 0.25)) duration = hint || duration;
    if (!(duration > 1 && duration < MAX_SECS)) throw new Error('couldn\'t tell how long the video is');
    return duration;
};

/** An HLS playlist cutting the file into ~SEGMENT_SECS byte ranges (whole TS packets). */
export const buildPlaylist = (url, size, duration) => {
    const bytesPerSec = size / duration;
    const segBytes = Math.max(PACKET * 1024, Math.round((bytesPerSec * SEGMENT_SECS) / PACKET) * PACKET);
    const lines = [];
    let longest = 0;
    for (let offset = 0; offset < size; offset += segBytes) {
        const length = Math.min(segBytes, size - offset);
        const secs = length / bytesPerSec;
        longest = Math.max(longest, secs);
        lines.push(`#EXTINF:${secs.toFixed(3)},`, `#EXT-X-BYTERANGE:${length}@${offset}`, url);
    }
    return [
        '#EXTM3U', '#EXT-X-VERSION:4', '#EXT-X-PLAYLIST-TYPE:VOD', `#EXT-X-TARGETDURATION:${Math.ceil(longest)}`, '#EXT-X-MEDIA-SEQUENCE:0',
        ...lines, '#EXT-X-ENDLIST', '',
    ].join('\n');
};

/**
 * Starts playing the link in the video element through hls.js. Resolves once playback is set
 * up; rejects with NotAStreamError when the link is something else (play it directly), or
 * another error when it can't be read. onError(message) reports a problem during playback.
 * Returns { kind: 'hls' | 'ts', destroy }.
 */
export const startHlsPlayback = async (video, url, { startAt = 0, durationHint, onError } = {}) => {
    const found = await probe(url);
    let source = url;
    let playlistBlob = null;
    let duration = Number(durationHint) || Infinity;
    if (found.kind === 'ts') {
        duration = await measureTs(url, found, durationHint);
        playlistBlob = URL.createObjectURL(new Blob([buildPlaylist(url, found.size, duration)], { type: 'application/vnd.apple.mpegurl' }));
        source = playlistBlob;
    }
    const hls = new Hls({
        startPosition: startAt > 0 && startAt < duration - 15 ? startAt : -1,
        maxBufferLength: 30,
        maxMaxBufferLength: 90,
        backBufferLength: 30,
        // Our cuts in TS files don't land on keyframes, so a seek may start a little early
        ...(found.kind === 'ts' ? { maxFragLookUpTolerance: 1 } : {}),
    });
    let networkRetries = 0;
    let mediaRecoveries = 0;
    hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) {
            onError?.('This video is in a format this browser can\'t decode (often 4K HDR or HEVC/H.265).');
            hls.destroy();
            return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
            networkRetries++;
            hls.startLoad(video.currentTime || -1);
            return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
            mediaRecoveries++;
            hls.recoverMediaError();
            return;
        }
        onError?.(data.type === Hls.ErrorTypes.NETWORK_ERROR
            ? 'The video could not be loaded. The server may be busy or the title unavailable.'
            : 'This video\'s format isn\'t supported in the browser.');
        hls.destroy();
    });
    hls.on(Hls.Events.FRAG_LOADED, () => { networkRetries = 0; });
    hls.loadSource(source);
    hls.attachMedia(video);
    return {
        kind: found.kind,
        destroy: () => {
            hls.destroy();
            if (playlistBlob) URL.revokeObjectURL(playlistBlob);
        },
    };
};
