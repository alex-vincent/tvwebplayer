/**
 * Audio for song recognition, taken from the HLS segments the radio player has already
 * downloaded, so nothing about playback changes and no tap is needed (which matters on
 * iPhones, where listening in on the audio element itself can silence the station).
 *
 * Handles MPEG-TS segments with AAC (ADTS) or MP3 audio, and packed AAC/MP3 segments
 * (raw frames with an ID3 header). Anything else (fMP4, Dolby) returns null.
 */

const TS_PACKET = 188;
const SYNC = 0x47;

const concat = (parts, length) => {
    const out = new Uint8Array(length);
    let offset = 0;
    for (const p of parts) { out.set(p, offset); offset += p.length; }
    return out;
};

/** Size of an ID3v2 tag at the start, or 0. */
const id3Length = (b, at = 0) => (b[at] === 0x49 && b[at + 1] === 0x44 && b[at + 2] === 0x33 && b.length >= at + 10
    ? 10 + ((b[at + 6] & 0x7f) << 21 | (b[at + 7] & 0x7f) << 14 | (b[at + 8] & 0x7f) << 7 | (b[at + 9] & 0x7f)) + (b[at + 5] & 0x10 ? 10 : 0)
    : 0);

const isAdts = (b, at) => b[at] === 0xff && (b[at + 1] & 0xf6) === 0xf0;
const isMpegAudio = (b, at) => b[at] === 0xff && (b[at + 1] & 0xe0) === 0xe0 && (b[at + 1] & 0x06) !== 0;

/** The audio elementary stream of an MPEG-TS segment: { kind: 'aac' | 'mp3', bytes } or null. */
const fromTs = (b) => {
    let pmtPid = -1;
    let audioPid = -1;
    let kind = null;
    const parts = [];
    let length = 0;

    for (let offset = 0; offset + TS_PACKET <= b.length; offset += TS_PACKET) {
        if (b[offset] !== SYNC) {
            // Lost sync: find the next packet start
            let next = offset + 1;
            while (next + TS_PACKET <= b.length && !(b[next] === SYNC && b[next + TS_PACKET] === SYNC)) next++;
            offset = next - TS_PACKET;
            continue;
        }
        const pid = ((b[offset + 1] & 0x1f) << 8) | b[offset + 2];
        const unitStart = (b[offset + 1] & 0x40) !== 0;
        const afc = (b[offset + 3] >> 4) & 0x3;
        if (afc === 0 || afc === 2) continue;
        let p = afc === 3 ? offset + 5 + b[offset + 4] : offset + 4;
        const end = offset + TS_PACKET;
        if (p >= end) continue;

        if (pid === 0 && unitStart && pmtPid === -1) {
            p += 1 + b[p];
            const sectionEnd = Math.min(p + 3 + (((b[p + 1] & 0x0f) << 8) | b[p + 2]) - 4, end);
            for (let q = p + 8; q + 4 <= sectionEnd; q += 4) {
                if (((b[q] << 8) | b[q + 1]) !== 0) { pmtPid = ((b[q + 2] & 0x1f) << 8) | b[q + 3]; break; }
            }
        } else if (pid === pmtPid && unitStart && audioPid === -1) {
            p += 1 + b[p];
            if (b[p] !== 0x02) continue;
            const sectionEnd = Math.min(p + 3 + (((b[p + 1] & 0x0f) << 8) | b[p + 2]) - 4, end);
            const programInfo = ((b[p + 10] & 0x0f) << 8) | b[p + 11];
            for (let q = p + 12 + programInfo; q + 5 <= sectionEnd; q += 5 + (((b[q + 3] & 0x0f) << 8) | b[q + 4])) {
                const type = b[q];
                if (type === 0x0f || type === 0x03 || type === 0x04) {
                    audioPid = ((b[q + 1] & 0x1f) << 8) | b[q + 2];
                    kind = type === 0x0f ? 'aac' : 'mp3';
                    break;
                }
            }
            if (audioPid === -1) return null; // no AAC/MP3 audio (e.g. Dolby only)
        } else if (pid === audioPid) {
            if (unitStart) {
                // PES header: 00 00 01, stream id, length, flags, flags, header data length
                if (b[p] !== 0 || b[p + 1] !== 0 || b[p + 2] !== 1) continue;
                p += 9 + b[p + 8];
            } else if (!parts.length) {
                continue; // joined mid-PES
            }
            if (p < end) { parts.push(b.subarray(p, end)); length += end - p; }
        }
    }
    return length ? { kind, bytes: concat(parts, length) } : null;
};

/**
 * Audio frames from one downloaded segment: { kind: 'aac' | 'mp3', bytes } or null if this
 * segment's format isn't one we can read.
 */
export const extractSegmentAudio = (payload) => {
    const b = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    if (b.length > TS_PACKET * 2 && b[0] === SYNC && b[TS_PACKET] === SYNC) return fromTs(b);
    // Packed audio: ID3 tag(s), then raw ADTS or MP3 frames
    let at = 0;
    for (let n; (n = id3Length(b, at)); ) at += n;
    if (isAdts(b, at)) return { kind: 'aac', bytes: b.subarray(at) };
    if (isMpegAudio(b, at)) return { kind: 'mp3', bytes: b.subarray(at) };
    return null;
};

/**
 * Keeps the audio of the last minute or so of downloaded segments, by media time, and cuts
 * clips from it for recognition.
 */
export const createSegmentSampler = () => {
    let parts = []; // { start, end, kind, bytes }, by start
    let unreadable = 0;
    let readable = 0;

    return {
        /** frag: hls.js fragment (start, duration in media seconds); payload: its bytes */
        add(frag, payload) {
            let audio = null;
            try { audio = extractSegmentAudio(payload); } catch { /* unreadable */ }
            if (!audio) { unreadable++; return; }
            readable++;
            const start = frag.start;
            const end = frag.start + frag.duration;
            parts = parts.filter((p) => p.start !== start);
            parts.push({ start, end, kind: audio.kind, bytes: audio.bytes.slice() });
            parts.sort((a, b) => a.start - b.start);
            const newest = parts[parts.length - 1].end;
            parts = parts.filter((p) => p.end > newest - 75);
        },
        clear() { parts = []; unreadable = 0; readable = 0; },
        /** True once segments have arrived and none could be read. */
        get unsupported() { return readable === 0 && unreadable >= 2; },
        /**
         * The audio bytes around media time `around` (what's playing now), about `seconds` long.
         * Returns { kind, bytes, mediaStart, duration } or null if there isn't enough yet.
         */
        take(around, seconds) {
            if (!parts.length) return null;
            const kind = parts[parts.length - 1].kind;
            const usable = parts.filter((p) => p.kind === kind);
            // Centre the clip on what's playing; fall back to the newest audio
            let from = around - seconds / 2;
            const last = usable[usable.length - 1].end;
            if (from + seconds > last) from = last - seconds;
            const chosen = usable.filter((p) => p.end > from && p.start < from + seconds);
            const pick = chosen.length ? chosen : usable.slice(-Math.ceil(seconds / Math.max(1, usable[0].end - usable[0].start)));
            const duration = pick.reduce((sum, p) => sum + (p.end - p.start), 0);
            if (duration < seconds * 0.75) return null;
            return {
                kind,
                bytes: concat(pick.map((p) => p.bytes), pick.reduce((n, p) => n + p.bytes.length, 0)),
                mediaStart: pick[0].start,
                duration,
            };
        },
    };
};

/** Decodes AAC (ADTS) or MP3 frames to mono float samples. */
export const decodeToMono = async (bytes) => {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Offline(1, 1, 44100);
    const buffer = await new Promise((resolve, reject) => {
        // The callback form too: older Safari's decodeAudioData doesn't return a promise
        const p = ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), resolve, reject);
        if (p?.then) p.then(resolve, reject);
    });
    const pcm = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < data.length; i++) pcm[i] += data[i] / buffer.numberOfChannels;
    }
    return { pcm, sampleRate: buffer.sampleRate };
};
