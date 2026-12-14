/**
 * In-browser audio conversion for formats web players can't decode.
 *
 * Chrome, Firefox and Electron can't play Dolby Digital (AC-3) or Dolby Digital Plus
 * (E-AC-3) audio, and hls.js can't play AAC-LATM or DVB-signalled AAC. When an MPEG-TS
 * segment has no audio the player can use, we convert its audio to AAC stereo with FFmpeg
 * compiled to WebAssembly. Video is copied untouched and timestamps are kept, so the player
 * sees a normal segment and stays in sync.
 *
 * The ~32 MB FFmpeg core is only downloaded the first time a segment needs converting.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
// The package's exports don't allow ?url imports, so reference the files directly (bundled as assets)
import coreURL from '../../node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js?url';
import wasmURL from '../../node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm?url';
import { isAudioCodecSupported } from './audioSupport';

const TS_PACKET = 188;
const SYNC_BYTE = 0x47;
const SCAN_LIMIT = 4 * 1024 * 1024; // PAT/PMT repeat near the start of every segment

const mpegAudioPlayable = () => {
    const MediaSource = window.ManagedMediaSource || window.MediaSource;
    return !!MediaSource && (MediaSource.isTypeSupported('audio/mpeg') || MediaSource.isTypeSupported('audio/mp4; codecs="mp3"'));
};

/** Classify one PMT elementary stream. Returns null for non-audio streams. */
const classifyStream = (streamType, descriptors) => {
    const hasDescriptor = (tag) => descriptors.some((d) => d.tag === tag);
    const registration = descriptors.find((d) => d.tag === 0x05)?.format;
    // hls.js never plays E-AC-3 from MPEG-TS (in any browser); AC-3 only where the browser supports it
    const dolby = (codec) => ({
        codec,
        label: codec === 'ec-3' ? 'E-AC-3' : 'AC-3',
        playable: codec === 'ac-3' && isAudioCodecSupported('ac-3'),
    });

    switch (streamType) {
        case 0x0f: return { codec: 'aac', label: 'AAC', playable: true };
        case 0x03:
        case 0x04: return { codec: 'mp3', label: 'MPEG audio', playable: mpegAudioPlayable() };
        case 0x11: return { codec: 'aac-latm', label: 'AAC-LATM', playable: false }; // hls.js can't demux LATM
        case 0x81: return dolby(registration === 'EAC3' ? 'ec-3' : 'ac-3');
        case 0x87: return dolby('ec-3');
        case 0x06: // DVB private data: identify by descriptor
            if (hasDescriptor(0x7a) || registration === 'EAC3') return dolby('ec-3');
            if (hasDescriptor(0x6a) || registration === 'AC-3') return dolby('ac-3');
            if (hasDescriptor(0x7c)) return { codec: 'aac', label: 'AAC (DVB)', playable: false }; // hls.js ignores this signalling
            return null; // subtitles, teletext, etc.
        default:
            return null;
    }
};

/** Parse a complete PMT section into its audio streams. */
const parsePmt = (section) => {
    const programInfoLength = ((section[10] & 0x0f) << 8) | section[11];
    const end = section.length - 4; // CRC
    const audio = [];
    const aacPids = [];
    let hasType87 = false;
    for (let q = 12 + programInfoLength; q + 5 <= end;) {
        const streamType = section[q];
        if (streamType === 0x0f) aacPids.push(((section[q + 1] & 0x1f) << 8) | section[q + 2]);
        const esInfoLength = ((section[q + 3] & 0x0f) << 8) | section[q + 4];
        const descriptors = [];
        for (let d = q + 5; d + 2 <= Math.min(q + 5 + esInfoLength, end); d += 2 + section[d + 1]) {
            const tag = section[d];
            const length = section[d + 1];
            const format = tag === 0x05 && length >= 4
                ? String.fromCharCode(section[d + 2], section[d + 3], section[d + 4], section[d + 5])
                : undefined;
            descriptors.push({ tag, format });
        }
        const stream = classifyStream(streamType, descriptors);
        if (stream) audio.push(stream);
        if (streamType === 0x87) hasType87 = true;
        q += 5 + esInfoLength;
    }
    return { audio, aacPids, hasType87 };
};

/**
 * Reads the MPEG-TS program table (PAT/PMT, reassembled across packets) and reports the
 * segment's audio streams and whether the player needs them converted.
 * @returns {{ audio: Array<{codec, label, playable}>, needsConversion: boolean, dolby: string|null }|null}
 *          null if the segment isn't MPEG-TS
 */
export const inspectTsAudio = (bytes) => {
    if (bytes.length < TS_PACKET || bytes[0] !== SYNC_BYTE) return null;

    const limit = Math.min(bytes.length - TS_PACKET, SCAN_LIMIT);
    let pmtPid = -1;
    let pmt = null; // { buffer, filled } while reassembling

    for (let offset = 0; offset <= limit; offset += TS_PACKET) {
        if (bytes[offset] !== SYNC_BYTE) continue;
        const pid = ((bytes[offset + 1] & 0x1f) << 8) | bytes[offset + 2];
        const unitStart = (bytes[offset + 1] & 0x40) !== 0;
        const afc = (bytes[offset + 3] >> 4) & 0x3;
        if (afc === 0 || afc === 2) continue; // no payload
        let p = afc === 3 ? offset + 5 + bytes[offset + 4] : offset + 4;
        const packetEnd = offset + TS_PACKET;
        if (p >= packetEnd) continue;

        if (pid === 0 && pmtPid === -1 && unitStart) {
            p += 1 + bytes[p]; // pointer field
            if (bytes[p] !== 0x00) continue;
            const sectionEnd = Math.min(p + 3 + (((bytes[p + 1] & 0x0f) << 8) | bytes[p + 2]) - 4, packetEnd);
            for (let q = p + 8; q + 4 <= sectionEnd; q += 4) {
                if (((bytes[q] << 8) | bytes[q + 1]) !== 0) { // skip the network PID entry
                    pmtPid = ((bytes[q + 2] & 0x1f) << 8) | bytes[q + 3];
                    break;
                }
            }
        } else if (pmtPid !== -1 && pid === pmtPid) {
            if (unitStart) {
                p += 1 + bytes[p];
                if (p >= packetEnd || bytes[p] !== 0x02) continue;
                const sectionLength = ((bytes[p + 1] & 0x0f) << 8) | bytes[p + 2];
                pmt = { buffer: new Uint8Array(3 + sectionLength), filled: 0 };
            } else if (!pmt) {
                continue;
            }
            const take = Math.min(packetEnd - p, pmt.buffer.length - pmt.filled);
            pmt.buffer.set(bytes.subarray(p, p + take), pmt.filled);
            pmt.filled += take;
            if (pmt.filled === pmt.buffer.length) {
                const { audio, aacPids, hasType87 } = parsePmt(pmt.buffer);
                return {
                    audio,
                    pmtPid,
                    // ADTS AAC tracks, for relabelAacMain
                    aacPids,
                    // hls.js stops reading the stream table at an E-AC-3 (0x87) entry, hiding any
                    // AAC tracks listed after it; see hideEac3FromPlayer
                    hasType87,
                    // hls.js plays the first audio it supports; convert only when there's none
                    needsConversion: audio.length > 0 && !audio.some((a) => a.playable),
                    dolby: audio.find((a) => a.codec === 'ac-3' || a.codec === 'ec-3')?.codec || null,
                };
            }
        }
    }
    return { audio: [], pmtPid, aacPids: [], hasType87: false, needsConversion: false, dolby: null };
};

/* ---------- Stream-table fix for hls.js ---------- */

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let crc = i << 24;
        for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
        table[i] = crc >>> 0;
    }
    return table;
})();

const crc32Mpeg = (bytes, start, end) => {
    let crc = 0xffffffff;
    for (let i = start; i < end; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
    return crc;
};

/**
 * hls.js aborts stream-table parsing when it meets an E-AC-3 entry (stream type 0x87), so
 * AAC tracks listed after it are never played (e.g. Sky: E-AC-3, E-AC-3, AAC, AAC). Relabel
 * those entries as private data (0x06), which hls.js skips, and fix the table checksum.
 * Edits the segment in place.
 * @returns {boolean} false if a table spans several packets (caller should convert instead)
 */
export const hideEac3FromPlayer = (bytes, pmtPid) => {
    for (let offset = 0; offset + TS_PACKET <= bytes.length; offset += TS_PACKET) {
        if (bytes[offset] !== SYNC_BYTE || (bytes[offset + 1] & 0x40) === 0) continue;
        if ((((bytes[offset + 1] & 0x1f) << 8) | bytes[offset + 2]) !== pmtPid) continue;
        const afc = (bytes[offset + 3] >> 4) & 0x3;
        if (afc === 0 || afc === 2) continue;
        let p = afc === 3 ? offset + 5 + bytes[offset + 4] : offset + 4;
        p += 1 + bytes[p]; // pointer field
        if (bytes[p] !== 0x02) continue;
        const sectionEnd = p + 3 + (((bytes[p + 1] & 0x0f) << 8) | bytes[p + 2]);
        if (sectionEnd > offset + TS_PACKET) return false;

        const programInfoLength = ((bytes[p + 10] & 0x0f) << 8) | bytes[p + 11];
        let changed = false;
        for (let q = p + 12 + programInfoLength; q + 5 <= sectionEnd - 4;) {
            if (bytes[q] === 0x87) {
                bytes[q] = 0x06;
                changed = true;
            }
            q += 5 + (((bytes[q + 3] & 0x0f) << 8) | bytes[q + 4]);
        }
        if (changed) {
            const crc = crc32Mpeg(bytes, p, sectionEnd - 4);
            bytes[sectionEnd - 4] = crc >>> 24;
            bytes[sectionEnd - 3] = (crc >>> 16) & 0xff;
            bytes[sectionEnd - 2] = (crc >>> 8) & 0xff;
            bytes[sectionEnd - 1] = crc & 0xff;
        }
    }
    return true;
};

/* ---------- AAC Main profile fix ---------- */

/**
 * Whether an ADTS frame's audio uses Main-profile prediction, which an AAC-LC decoder can't play.
 * Reads the first channel element's ics_info. Frames that start with any other element pass.
 */
const usesPrediction = (es, start) => {
    let bit = start * 8;
    const read = (n) => {
        let v = 0;
        for (let k = 0; k < n; k++, bit++) v = (v << 1) | ((es[bit >> 3] >> (7 - (bit & 7))) & 1);
        return v;
    };
    const element = read(3);
    read(4); // element_instance_tag
    if (element === 0) read(8); // single channel: global_gain
    else if (element === 1) { if (!read(1)) read(8); } // channel pair: common_window, else global_gain
    else return false;
    read(1); // ics_reserved_bit
    const windowSequence = read(2);
    read(1); // window_shape
    if (windowSequence === 2) return false; // eight short windows: no prediction
    read(6); // max_sfb
    return read(1) === 1; // predictor_data_present
};

/**
 * Some channels label their AAC audio as AAC Main (ADTS profile 0, "mp4a.40.1"). Browsers
 * refuse that format outright, which stops the whole stream. When no frame uses Main-only
 * prediction the audio is plain AAC-LC, so relabel each frame's ADTS header as LC.
 * Edits the segment in place, and only once every frame is known to be safe.
 * @param {number[]} pids ADTS AAC elementary stream PIDs (inspectTsAudio's aacPids)
 * @returns {boolean} false if some frame uses prediction (caller should convert instead)
 */
export const relabelAacMain = (bytes, pids) => {
    for (const pid of pids || []) {
        // Gather the stream's audio bytes, remembering where each one sits in the segment
        const positions = [];
        for (let offset = 0; offset + TS_PACKET <= bytes.length; offset += TS_PACKET) {
            if (bytes[offset] !== SYNC_BYTE) continue;
            if ((((bytes[offset + 1] & 0x1f) << 8) | bytes[offset + 2]) !== pid) continue;
            const afc = (bytes[offset + 3] >> 4) & 0x3;
            if (afc === 0 || afc === 2) continue;
            let p = afc === 3 ? offset + 5 + bytes[offset + 4] : offset + 4;
            const packetEnd = offset + TS_PACKET;
            if (bytes[offset + 1] & 0x40) {
                // PES packet start: skip its header
                if (p + 9 > packetEnd || bytes[p] !== 0 || bytes[p + 1] !== 0 || bytes[p + 2] !== 1) continue;
                p += 9 + bytes[p + 8];
            }
            for (; p < packetEnd; p++) positions.push(p);
        }
        if (positions.length < 7) continue;
        const es = Uint8Array.from(positions, (p) => bytes[p]);

        const mainFrames = [];
        for (let i = 0; i + 7 <= es.length;) {
            if (es[i] !== 0xff || (es[i + 1] & 0xf6) !== 0xf0) { i++; continue; }
            const length = ((es[i + 3] & 0x03) << 11) | (es[i + 4] << 3) | (es[i + 5] >> 5);
            if (length < 7) { i++; continue; }
            if ((es[i + 2] >> 6) === 0) {
                const headerLength = es[i + 1] & 0x01 ? 7 : 9;
                if (usesPrediction(es, i + headerLength)) return false;
                mainFrames.push(i);
            }
            i += length;
        }
        for (const i of mainFrames) bytes[positions[i + 2]] = (bytes[positions[i + 2]] & 0x3f) | 0x40; // profile 1: LC
    }
    return true;
};

/* ---------- FFmpeg (loaded on first use) ---------- */

let ffmpegPromise = null;
let loadedFFmpeg = null;
// Work done by the loaded instance: every FFmpeg run reads the whole segment, failed runs too
let runsSinceLoad = 0;
let bytesSinceLoad = 0;
let queue = Promise.resolve();
let segmentCounter = 0;

// FFmpeg's WebAssembly memory isn't all given back between runs, so after enough segments it
// crashes ("memory access out of bounds": after ~120 runs / ~630 MB of 1080p segments in testing,
// sooner on some channels). Swap in a fresh instance well before that, whichever limit comes first.
// A swap costs ~0.25 s on the next segment, and the next instance is loaded ahead of time.
const RECYCLE_AFTER_RUNS = 20;
const RECYCLE_AFTER_BYTES = 100 * 1024 * 1024;

const loadFFmpeg = (onStatus) => {
    if (!ffmpegPromise) {
        onStatus?.('loading');
        const ffmpeg = new FFmpeg();
        ffmpegPromise = ffmpeg.load({ coreURL, wasmURL }).then(() => {
            loadedFFmpeg = ffmpeg;
            runsSinceLoad = 0;
            bytesSinceLoad = 0;
            return ffmpeg;
        }).catch((err) => {
            ffmpegPromise = null; // allow a retry later
            throw err;
        });
    }
    return ffmpegPromise;
};

/** Stop an instance; the next job loads a fresh one. */
const discardFFmpeg = (ffmpeg) => {
    try { ffmpeg.terminate(); } catch { /* already gone */ }
    if (loadedFFmpeg === ffmpeg) {
        loadedFFmpeg = null;
        ffmpegPromise = null;
    }
};

// A crashed FFmpeg rejects with a bare string (e.g. "RuntimeError: memory access out of bounds")
// and stays unusable. Ordinary failures (a track it can't decode) are Errors with FFmpeg's log.
const isCrash = (err) => !(err instanceof Error) || /Aborted|RuntimeError|terminated|memory/i.test(err.message);
const toError = (err) => (err instanceof Error ? err : new Error(String(err ?? 'FFmpeg stopped unexpectedly')));

/** After enough work, replace the instance with a fresh one (loading it right away). */
const recycleIfWorn = (ffmpeg) => {
    if (ffmpeg !== loadedFFmpeg) return;
    if (runsSinceLoad < RECYCLE_AFTER_RUNS && bytesSinceLoad < RECYCLE_AFTER_BYTES) return;
    discardFFmpeg(ffmpeg);
    loadFFmpeg().catch(() => {}); // have the next one ready before the next segment
};

const runConversion = async (ffmpeg, input, output, audioIndex, inputBytes) => {
    runsSinceLoad += 1;
    bytesSinceLoad += inputBytes;
    const errors = [];
    const onLog = ({ message }) => errors.push(message);
    ffmpeg.on('log', onLog);
    try {
        const exitCode = await ffmpeg.exec([
            '-hide_banner', '-loglevel', 'error',
            '-probesize', '32M', '-analyzeduration', '20M', // look at the whole segment to identify every stream
            '-copyts', // keep original timestamps so the player stays in sync
            '-i', input,
            '-map', '0:v:0?', '-map', `0:a:${audioIndex}`,
            '-c:v', 'copy',
            '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
            '-muxdelay', '0', '-muxpreload', '0',
            '-f', 'mpegts', output,
        ]);
        if (exitCode !== 0) throw new Error(errors.slice(-3).join(' | ') || `FFmpeg exited with code ${exitCode}`);
    } finally {
        ffmpeg.off('log', onLog);
    }
};

/**
 * Convert a segment's audio to AAC stereo. Video and timestamps are copied as-is.
 * Tries each audio track in turn (some, like empty audio-description tracks, can't be decoded).
 * Calls are queued: FFmpeg processes one segment at a time.
 * @param {Uint8Array} bytes MPEG-TS segment
 * @param {number} audioCount number of audio tracks found in the segment
 * @returns {Promise<{ data: Uint8Array, ms: number }>}
 */
export const convertDolbySegment = (bytes, onStatus, audioCount = 1) => {
    const convertWith = async (ffmpeg) => {
        const id = ++segmentCounter;
        const input = `in${id}.ts`;
        const output = `out${id}.ts`;
        // FFmpeg takes ownership of (transfers) the buffer it's given, so pass a copy:
        // the original must stay intact in case we need to fall back to it
        await ffmpeg.writeFile(input, bytes.slice());
        try {
            let lastError;
            for (let index = 0; index < Math.max(1, audioCount); index++) {
                try {
                    await runConversion(ffmpeg, input, output, index, bytes.length);
                    return { data: await ffmpeg.readFile(output), track: index + 1 };
                } catch (err) {
                    if (isCrash(err)) throw err; // no use trying other tracks on a dead instance
                    lastError = err;
                }
            }
            throw lastError;
        } finally {
            ffmpeg.deleteFile(input).catch(() => {});
            ffmpeg.deleteFile(output).catch(() => {});
        }
    };

    const run = async () => {
        const started = performance.now();
        // If FFmpeg crashes, start a fresh one and try the segment once more, so the sound carries on
        for (let attempt = 1; ; attempt++) {
            const ffmpeg = await loadFFmpeg(onStatus);
            try {
                const { data, track } = await convertWith(ffmpeg);
                const ms = Math.round(performance.now() - started);
                console.debug(`Audio converted: ${(bytes.length / 1048576).toFixed(1)} MB segment in ${ms} ms (track ${track})`);
                recycleIfWorn(ffmpeg);
                onStatus?.('ready');
                return { data, ms };
            } catch (err) {
                if (!isCrash(err)) {
                    recycleIfWorn(ffmpeg); // failed runs use up memory too
                    throw toError(err);
                }
                discardFFmpeg(ffmpeg);
                if (attempt >= 2) throw toError(err);
                console.warn('Audio converter crashed, restarting it:', String(err));
            }
        }
    };
    const job = queue.then(run, run);
    queue = job.catch(() => {});
    return job;
};

/**
 * Run a job with the shared FFmpeg instance (loaded on first use). Jobs run one at a time,
 * in the same queue as live-TV segment conversion.
 * @param {(ffmpeg: FFmpeg) => Promise<T>} task
 * @returns {Promise<T>}
 */
export const withFFmpeg = (task, onStatus) => {
    const run = async () => {
        const ffmpeg = await loadFFmpeg(onStatus);
        onStatus?.('ready');
        try {
            return await task(ffmpeg);
        } catch (err) {
            // A crashed (aborted) FFmpeg stays unusable: start a fresh one for the next job
            if (isCrash(err)) discardFFmpeg(ffmpeg);
            throw toError(err);
        }
    };
    const job = queue.then(run, run);
    queue = job.catch(() => {});
    return job;
};
