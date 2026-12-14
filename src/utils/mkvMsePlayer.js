/**
 * Plays MKV movies whose audio the browser can't decode (DTS, Dolby AC-3/E-AC-3, TrueHD).
 *
 * The file is downloaded once, as normal playback would. We read the Matroska structure
 * ourselves and feed the browser through Media Source Extensions:
 *   - video frames are repackaged untouched into fragmented MP4 (no re-encoding);
 *   - audio is converted to FLAC stereo with the shared FFmpeg (WebAssembly) instance, in
 *     chunks of a few seconds. FLAC has no encoder delay, so the chunks join seamlessly.
 * Seeking uses the file's Cues index. Only a short window around the playhead is buffered.
 */
import { withFFmpeg } from './dolbyTranscoder';
import { SubtitleStore, TEXT_SUBTITLES, PGS_SUBTITLES } from './mkvSubtitles';

/* ---------- EBML ---------- */

const ID = {
    EBML: 0x1a45dfa3, SEGMENT: 0x18538067, SEEKHEAD: 0x114d9b74, SEEK: 0x4dbb, SEEK_ID: 0x53ab, SEEK_POS: 0x53ac,
    INFO: 0x1549a966, TIMESCALE: 0x2ad7b1, DURATION: 0x4489,
    TRACKS: 0x1654ae6b, TRACK: 0xae, TRACK_NUM: 0xd7, TRACK_TYPE: 0x83, CODEC: 0x86, CODEC_PRIVATE: 0x63a2,
    DEFAULT_DURATION: 0x23e383, FLAG_DEFAULT: 0x88, LANGUAGE: 0x22b59c, LANGUAGE_BCP47: 0x22b59d, NAME: 0x536e,
    VIDEO: 0xe0, PIXEL_W: 0xb0, PIXEL_H: 0xba, AUDIO: 0xe1, CHANNELS: 0x9f, SAMPLE_RATE: 0xb5,
    CONTENT_ENCODINGS: 0x6d80, CONTENT_ENCODING: 0x6240, CONTENT_COMPRESSION: 0x5034, COMP_ALGO: 0x4254, COMP_SETTINGS: 0x4255,
    FLAG_FORCED: 0x55aa, BIT_DEPTH: 0x6264,
    COLOUR: 0x55b0, MATRIX: 0x55b1, RANGE: 0x55b9, TRANSFER: 0x55ba, PRIMARIES: 0x55bb, MAX_CLL: 0x55bc, MAX_FALL: 0x55bd,
    MASTERING: 0x55d0, RX: 0x55d1, RY: 0x55d2, GX: 0x55d3, GY: 0x55d4, BX: 0x55d5, BY: 0x55d6, WX: 0x55d7, WY: 0x55d8, LUM_MAX: 0x55d9, LUM_MIN: 0x55da,
    BLOCK_ADDITION_MAPPING: 0x41e4, BLOCK_ADD_ID_TYPE: 0x41e7,
    CLUSTER: 0x1f43b675, CLUSTER_TIME: 0xe7, SIMPLE_BLOCK: 0xa3, BLOCK_GROUP: 0xa0, BLOCK: 0xa1, REFERENCE_BLOCK: 0xfb, BLOCK_DURATION: 0x9b,
    CUES: 0x1c53bb6b, CUE_POINT: 0xbb, CUE_TIME: 0xb3, CUE_TRACK_POSITIONS: 0xb7, CUE_TRACK: 0xf7, CUE_CLUSTER_POS: 0xf1,
};

const CONTAINERS = new Set([ID.SEEKHEAD, ID.SEEK, ID.INFO, ID.TRACKS, ID.TRACK, ID.VIDEO, ID.AUDIO, ID.CONTENT_ENCODINGS, ID.COLOUR, ID.MASTERING, ID.BLOCK_ADDITION_MAPPING,
    ID.CONTENT_ENCODING, ID.CONTENT_COMPRESSION, ID.CUES, ID.CUE_POINT, ID.CUE_TRACK_POSITIONS]);

/** Reads an element ID (marker bits kept). Returns null if more bytes are needed. */
const readId = (b, p) => {
    if (p >= b.length) return null;
    const first = b[p];
    const len = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
    if (!len) throw new Error('Invalid Matroska element ID');
    if (p + len > b.length) return null;
    let v = 0;
    for (let i = 0; i < len; i++) v = v * 256 + b[p + i];
    return { value: v, len };
};

/** Reads an element size (marker bits removed). -1 = unknown size. Returns null if more bytes are needed. */
const readSize = (b, p) => {
    if (p >= b.length) return null;
    const first = b[p];
    let len = 1;
    let mask = 0x80;
    while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8) throw new Error('Invalid Matroska element size');
    if (p + len > b.length) return null;
    let v = first & (mask - 1);
    let allOnes = v === mask - 1;
    for (let i = 1; i < len; i++) {
        v = v * 256 + b[p + i];
        if (b[p + i] !== 0xff) allOnes = false;
    }
    return { value: allOnes ? -1 : v, len };
};

const readUint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
const readFloat = (b, p, n) => {
    const dv = new DataView(b.buffer, b.byteOffset + p, n);
    return n === 4 ? dv.getFloat32(0) : n === 8 ? dv.getFloat64(0) : 0;
};
const readString = (b, p, n) => new TextDecoder().decode(b.subarray(p, p + n)).replace(/\0+$/, '');

/** Walks complete elements in a buffer, calling visit(id, dataStart, size). Descends into known containers. */
const walk = (b, start, end, visit) => {
    let p = start;
    while (p < end) {
        const id = readId(b, p);
        if (!id) return;
        const size = readSize(b, p + id.len);
        if (!size) return;
        const dataStart = p + id.len + size.len;
        const dataEnd = size.value < 0 ? end : dataStart + size.value;
        if (visit(id.value, dataStart, size.value, p) === false) return;
        if (CONTAINERS.has(id.value)) walk(b, dataStart, Math.min(dataEnd, end), visit);
        p = dataEnd;
    }
};

const fetchRange = async (url, start, length, signal) => {
    const response = await fetch(url, { headers: { Range: `bytes=${start}-${start + length - 1}` }, signal });
    if (response.status !== 206 && response.status !== 200) throw new Error(`Server returned ${response.status}`);
    const data = new Uint8Array(await response.arrayBuffer());
    // A server that ignores Range sends the whole file from 0: only usable when we asked for the start
    if (response.status === 200 && start !== 0) throw new Error('The server does not support seeking (byte ranges)');
    return { data: data.length > length ? data.subarray(0, length) : data, finalUrl: response.url };
};

/* ---------- Header: info, tracks, cues ---------- */

// MasteringMetadata children: chromaticity (CIE 1931 x, y) of the mastering display's primaries
// and white point, and its peak and lowest luminance in cd/m²
const MASTERING_KEYS = {
    [ID.RX]: 'rx', [ID.RY]: 'ry', [ID.GX]: 'gx', [ID.GY]: 'gy', [ID.BX]: 'bx', [ID.BY]: 'by',
    [ID.WX]: 'wx', [ID.WY]: 'wy', [ID.LUM_MAX]: 'max', [ID.LUM_MIN]: 'min',
};

const parseTracks = (b, start, end) => {
    const tracks = [];
    let t = null;
    let encoding = null;
    walk(b, start, end, (id, p, size) => {
        if (id === ID.TRACK) { t = { strip: null }; tracks.push(t); return; }
        if (!t) return;
        switch (id) {
            case ID.TRACK_NUM: t.number = readUint(b, p, size); break;
            case ID.TRACK_TYPE: t.type = readUint(b, p, size); break;
            case ID.CODEC: t.codec = readString(b, p, size); break;
            case ID.CODEC_PRIVATE: t.codecPrivate = b.slice(p, p + size); break;
            case ID.DEFAULT_DURATION: t.defaultDuration = readUint(b, p, size) / 1e9; break;
            case ID.FLAG_DEFAULT: t.isDefault = readUint(b, p, size) === 1; break;
            case ID.FLAG_FORCED: t.forced = readUint(b, p, size) === 1; break;
            case ID.BIT_DEPTH: t.bitDepth = readUint(b, p, size); break;
            case ID.TRANSFER: t.transfer = readUint(b, p, size); break; // 16 = PQ (HDR10), 18 = HLG
            // The rest of the colour description (codes as in ITU-T H.273), kept so the repackaged
            // video tells the browser what the original file does: see colourBoxes()
            case ID.PRIMARIES: t.primaries = readUint(b, p, size); break;
            case ID.MATRIX: t.matrix = readUint(b, p, size); break;
            case ID.RANGE: t.range = readUint(b, p, size); break; // 1 = limited, 2 = full
            case ID.MAX_CLL: t.maxCll = readUint(b, p, size); break;
            case ID.MAX_FALL: t.maxFall = readUint(b, p, size); break;
            case ID.MASTERING: t.mastering = {}; break;
            case ID.RX: case ID.RY: case ID.GX: case ID.GY: case ID.BX: case ID.BY: case ID.WX: case ID.WY: case ID.LUM_MAX: case ID.LUM_MIN:
                if (t.mastering) t.mastering[MASTERING_KEYS[id]] = readFloat(b, p, size);
                break;
            case ID.BLOCK_ADD_ID_TYPE: {
                const type = readUint(b, p, size);
                if (type === 0x64766343 || type === 0x64767643) t.dolbyVision = true; // 'dvcC' / 'dvvC'
                break;
            }
            case ID.LANGUAGE: t.language = readString(b, p, size); break;
            case ID.LANGUAGE_BCP47: t.languageBcp47 = readString(b, p, size); break;
            case ID.NAME: t.name = readString(b, p, size); break;
            case ID.PIXEL_W: t.width = readUint(b, p, size); break;
            case ID.PIXEL_H: t.height = readUint(b, p, size); break;
            case ID.CHANNELS: t.channels = readUint(b, p, size); break;
            case ID.SAMPLE_RATE: t.sampleRate = readFloat(b, p, size); break;
            case ID.CONTENT_COMPRESSION: encoding = { algo: 0, settings: null }; t.compression = encoding; break;
            case ID.COMP_ALGO: if (encoding) encoding.algo = readUint(b, p, size); break;
            case ID.COMP_SETTINGS: if (encoding) encoding.settings = b.slice(p, p + size); break;
            default: break;
        }
    });
    for (const track of tracks) {
        if (track.compression) {
            // Header stripping: the removed bytes are prepended back to every frame
            if (track.compression.algo === 3) track.strip = track.compression.settings;
            else track.unsupportedCompression = true;
        }
        if (track.isDefault === undefined) track.isDefault = true;
        // The newer BCP 47 tag wins; with no language at all, Matroska means English
        if (track.languageBcp47) track.language = track.languageBcp47.split('-')[0];
        if (!track.language) track.language = 'eng';
    }
    return tracks;
};

/** Reads the file's header (info, tracks, seek index). Throws if it isn't a usable Matroska file. */
export const readMkvHeader = async (url, signal) => {
    const { data: b, finalUrl } = await fetchRange(url, 0, 1024 * 1024, signal);
    if (readUint(b, 0, 4) !== ID.EBML) throw new Error('Not a Matroska file');

    let segmentStart = -1;
    let segmentSize = -1;
    const seeks = {};
    let info = null;
    let tracks = null;
    let firstCluster = -1;

    // Top level: EBML header, then Segment
    let p = 0;
    while (p < b.length) {
        const id = readId(b, p);
        const size = id && readSize(b, p + id.len);
        if (!id || !size) break;
        if (id.value === ID.SEGMENT) {
            segmentStart = p + id.len + size.len;
            segmentSize = size.value;
            break;
        }
        p += id.len + size.len + size.value;
    }
    if (segmentStart < 0) throw new Error('Matroska segment not found');

    // Segment children until the first cluster
    let seekId = 0;
    walk(b, segmentStart, b.length, (id, q, size, elementStart) => {
        if (id === ID.CLUSTER) { firstCluster = elementStart; return false; }
        if (id === ID.SEEK_ID) seekId = readUint(b, q, size);
        if (id === ID.SEEK_POS) seeks[seekId] = segmentStart + readUint(b, q, size);
        if (id === ID.INFO && q + size <= b.length) {
            info = { timescale: 1e6, duration: 0 };
            walk(b, q, q + size, (cid, cq, csize) => {
                if (cid === ID.TIMESCALE) info.timescale = readUint(b, cq, csize);
                if (cid === ID.DURATION) info.duration = readFloat(b, cq, csize);
            });
        }
        if (id === ID.TRACKS && q + size <= b.length) tracks = parseTracks(b, q, q + size);
        return true;
    });

    // Large headers (e.g. attached fonts): fetch Tracks/Info by their seek positions
    const fetchElement = async (pos) => {
        const { data } = await fetchRange(finalUrl, pos, 2 * 1024 * 1024, signal);
        const id = readId(data, 0);
        const size = readSize(data, id.len);
        return { data, start: id.len + size.len, end: Math.min(data.length, id.len + size.len + size.value) };
    };
    if (!tracks && seeks[ID.TRACKS]) {
        const el = await fetchElement(seeks[ID.TRACKS]);
        tracks = parseTracks(el.data, el.start, el.end);
    }
    if (!info && seeks[ID.INFO]) {
        const el = await fetchElement(seeks[ID.INFO]);
        info = { timescale: 1e6, duration: 0 };
        walk(el.data, el.start, el.end, (cid, cq, csize) => {
            if (cid === ID.TIMESCALE) info.timescale = readUint(el.data, cq, csize);
            if (cid === ID.DURATION) info.duration = readFloat(el.data, cq, csize);
        });
    }
    if (!tracks) throw new Error('Track list not found');
    info = info || { timescale: 1e6, duration: 0 };
    if (firstCluster < 0) firstCluster = seeks[ID.CLUSTER] ?? -1;

    return {
        url: finalUrl,
        segmentStart,
        segmentSize,
        timescale: info.timescale,
        duration: (info.duration * info.timescale) / 1e9,
        tracks,
        cuesPos: seeks[ID.CUES] ?? null,
        firstCluster,
    };
};

/** Loads the Cues index: [{ time (s), pos (absolute byte offset) }] for the video track, sorted by time. */
const readCues = async (header, videoTrack, signal) => {
    if (header.cuesPos == null) return [];
    const { data: head } = await fetchRange(header.url, header.cuesPos, 16, signal);
    const id = readId(head, 0);
    const size = readSize(head, id.len);
    if (id.value !== ID.CUES || size.value <= 0) return [];
    const total = id.len + size.len + size.value;
    if (total > 64 * 1024 * 1024) return [];
    const { data: b } = await fetchRange(header.url, header.cuesPos, total, signal);
    const cues = [];
    let time = 0;
    let track = 0;
    walk(b, id.len + size.len, b.length, (cid, p, csize) => {
        if (cid === ID.CUE_TIME) time = readUint(b, p, csize);
        if (cid === ID.CUE_TRACK) track = readUint(b, p, csize);
        if (cid === ID.CUE_CLUSTER_POS && (track === videoTrack || !track)) {
            cues.push({ time: (time * header.timescale) / 1e9, pos: header.segmentStart + readUint(b, p, csize) });
        }
        if (cid === ID.CUE_TRACK_POSITIONS) track = 0;
    });
    cues.sort((a, c) => a.time - c.time);
    return cues;
};

/* ---------- Streaming cluster reader ---------- */

/**
 * Parses clusters from a byte stream that starts at a cluster boundary.
 * Calls onBlock({ track, pts, key, frames }) for every block.
 */
class ClusterReader {
    constructor(timescale, onBlock) {
        this.timescale = timescale;
        this.onBlock = onBlock;
        this.buf = new Uint8Array(0);
        this.off = 0;
        this.skip = 0;
        this.clusterTime = 0;
        this.group = null; // { remaining, block, ref }
        this.pending = []; // chunks not yet merged into buf
        this.pendingLength = 0;
        this.need = 0; // bytes (from off) the parser is waiting for
    }

    push(chunk) {
        this.pending.push(chunk);
        this.pendingLength += chunk.length;
        const available = this.buf.length - this.off + this.pendingLength;
        if (available < this.need && this.skip === 0) return; // wait until a whole element is here
        const rest = this.buf.length - this.off;
        const merged = new Uint8Array(rest + this.pendingLength);
        merged.set(this.buf.subarray(this.off));
        let o = rest;
        for (const c of this.pending) { merged.set(c, o); o += c.length; }
        this.buf = merged;
        this.off = 0;
        this.pending = [];
        this.pendingLength = 0;
        this.need = 0;
        this.parse();
    }

    consume(n) {
        this.off += n;
        if (this.group) {
            this.group.remaining -= n;
            if (this.group.remaining <= 0) this.finishGroup();
        }
    }

    finishGroup() {
        const g = this.group;
        this.group = null;
        if (g.block) {
            g.block.duration = g.duration;
            this.emit(g.block, !g.ref);
        }
    }

    parse() {
        const b = this.buf;
        for (;;) {
            if (this.skip > 0) {
                const n = Math.min(this.skip, b.length - this.off);
                this.skip -= n;
                this.consume(n);
                if (this.skip > 0) return;
            }
            const id = readId(b, this.off);
            const size = id && readSize(b, this.off + id.len);
            if (!id || !size) { this.need = 12; return; }
            const headerLen = id.len + size.len;

            switch (id.value) {
                case ID.SEGMENT:
                case ID.CLUSTER:
                    this.consume(headerLen); // enter
                    break;
                case ID.BLOCK_GROUP:
                    if (this.group) this.finishGroup();
                    this.consume(headerLen);
                    this.group = { remaining: size.value, block: null, ref: false, duration: null };
                    if (size.value === 0) this.finishGroup();
                    break;
                case ID.CLUSTER_TIME:
                case ID.BLOCK_DURATION:
                case ID.SIMPLE_BLOCK:
                case ID.BLOCK: {
                    if (size.value < 0) throw new Error('Unexpected unknown-size element');
                    if (b.length - this.off < headerLen + size.value) { this.need = headerLen + size.value; return; } // wait for all of it
                    const data = b.subarray(this.off + headerLen, this.off + headerLen + size.value);
                    if (id.value === ID.CLUSTER_TIME) {
                        this.clusterTime = readUint(data, 0, data.length);
                    } else if (id.value === ID.BLOCK_DURATION) {
                        if (this.group) this.group.duration = (readUint(data, 0, data.length) * this.timescale) / 1e9;
                    } else {
                        const block = this.parseBlock(data, id.value === ID.SIMPLE_BLOCK);
                        if (id.value === ID.SIMPLE_BLOCK) this.emit(block, block.key);
                        else if (this.group) this.group.block = block;
                    }
                    this.consume(headerLen + size.value);
                    break;
                }
                case ID.REFERENCE_BLOCK:
                    if (this.group) this.group.ref = true;
                    this.consume(headerLen);
                    this.skip = size.value;
                    break;
                default:
                    if (size.value < 0) throw new Error('Unsupported unknown-size element');
                    this.consume(headerLen);
                    this.skip = size.value; // anything else (Cues, Tags, Void, BlockAdditions…)
            }
        }
    }

    parseBlock(d, simple) {
        const track = readSize(d, 0); // track number is a vint
        let p = track.len;
        const rel = (d[p] << 8) | d[p + 1];
        const relTime = rel & 0x8000 ? rel - 0x10000 : rel;
        const flags = d[p + 2];
        p += 3;
        const lacing = (flags >> 1) & 3;
        const frames = [];
        if (lacing === 0) {
            frames.push(d.slice(p));
        } else {
            const count = d[p] + 1;
            p += 1;
            const sizes = [];
            if (lacing === 1) { // Xiph
                for (let i = 0; i < count - 1; i++) {
                    let s = 0;
                    let v;
                    do { v = d[p++]; s += v; } while (v === 255);
                    sizes.push(s);
                }
            } else if (lacing === 3) { // EBML
                const first = readSize(d, p);
                p += first.len;
                sizes.push(first.value);
                for (let i = 1; i < count - 1; i++) {
                    const raw = readSize(d, p);
                    p += raw.len;
                    const bias = 2 ** (7 * raw.len - 1) - 1;
                    sizes.push(sizes[i - 1] + (raw.value - bias));
                }
            } else { // fixed
                const each = (d.length - p) / count;
                for (let i = 0; i < count - 1; i++) sizes.push(each);
            }
            const used = sizes.reduce((a, c) => a + c, 0);
            sizes.push(d.length - p - used);
            for (const s of sizes) {
                frames.push(d.slice(p, p + s));
                p += s;
            }
        }
        return {
            track: track.value,
            pts: ((this.clusterTime + relTime) * this.timescale) / 1e9,
            key: simple ? (flags & 0x80) !== 0 : true,
            frames,
        };
    }

    emit(block, key) {
        block.key = key;
        this.onBlock(block);
    }
}

/* ---------- Fragmented MP4 (video) ---------- */

const VIDEO_TIMESCALE = 90000;

const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const u64 = (n) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)];
const str4 = (s) => [...s].map((c) => c.charCodeAt(0));

const concatBytes = (parts) => {
    const length = parts.reduce((a, p) => a + p.length, 0);
    const out = new Uint8Array(length);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
};

const box = (type, ...payload) => {
    const parts = payload.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
    const size = 8 + parts.reduce((a, p) => a + p.length, 0);
    return concatBytes([Uint8Array.from([...u32(size), ...str4(type)]), ...parts]);
};
const fullBox = (type, version, flags, ...payload) => box(type, [version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...payload);

const reverseBits32 = (n) => {
    let r = 0;
    for (let i = 0; i < 32; i++) { r = (r << 1) | (n & 1); n >>>= 1; }
    return r >>> 0;
};

/** RFC 6381 codec string from the decoder configuration record. */
const videoCodecString = (track) => {
    const c = track.codecPrivate;
    if (track.codec === 'V_MPEG4/ISO/AVC') {
        const hex = (n) => n.toString(16).padStart(2, '0');
        return `avc1.${hex(c[1])}${hex(c[2])}${hex(c[3])}`;
    }
    // HEVC: hvcC
    const space = c[1] >> 6;
    const tier = (c[1] >> 5) & 1;
    const profile = c[1] & 0x1f;
    const compat = reverseBits32(readUint(c, 2, 4)).toString(16);
    const constraints = [];
    for (let i = 6; i < 12; i++) constraints.push(c[i]);
    while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
    const level = c[12];
    return [`hvc1.${['', 'A', 'B', 'C'][space]}${profile}`, compat, `${tier ? 'H' : 'L'}${level}`, ...constraints.map((x) => x.toString(16).toUpperCase())].join('.');
};

const PQ = 16;
const HLG = 18;
const BT2020 = 9; // primaries, and (non-constant luminance) matrix

/**
 * The video's colour description as MP4 boxes for its sample entry: 'colr' (primaries, transfer,
 * matrix, range), 'mdcv' (mastering display) and 'clli' (content light level). Without them the
 * browser has to guess, and for HDR a wrong guess about the peak brightness makes the picture
 * darker when it's tone mapped for an SDR screen. Only what the file states is written; an HDR
 * file that names its transfer but not its primaries or matrix is BT.2020, as HDR10 and HLG are.
 */
const colourBoxes = (track) => {
    const boxes = [];
    const hdr = track.transfer === PQ || track.transfer === HLG;
    const known = (code) => code != null && code !== 2; // 2 = unspecified
    const primaries = known(track.primaries) ? track.primaries : hdr ? BT2020 : null;
    const matrix = known(track.matrix) ? track.matrix : hdr ? BT2020 : null;
    if (primaries != null && known(track.transfer) && matrix != null) {
        boxes.push(box('colr', str4('nclx'), u16(primaries), u16(track.transfer), u16(matrix), [track.range === 2 ? 0x80 : 0]));
    }
    const m = track.mastering;
    const coordinates = m && ['gx', 'gy', 'bx', 'by', 'rx', 'ry', 'wx', 'wy'].map((k) => m[k]);
    if (coordinates?.every((v) => v > 0 && v <= 1) && m.max > 0) {
        // Chromaticity in steps of 0.00002 (green, blue, red, white point); luminance in 0.0001 cd/m²
        boxes.push(box('mdcv', ...coordinates.map((v) => u16(Math.round(v * 50000))),
            u32(Math.round(m.max * 10000)), u32(Math.round((m.min || 0) * 10000))));
    }
    if (track.maxCll > 0 || track.maxFall > 0) {
        boxes.push(box('clli', u16(Math.min(track.maxCll || 0, 0xffff)), u16(Math.min(track.maxFall || 0, 0xffff))));
    }
    return boxes;
};

const videoInitSegment = (track) => {
    const avc = track.codec === 'V_MPEG4/ISO/AVC';
    const w = track.width || 1920;
    const h = track.height || 1080;
    const matrix = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
    const sampleEntry = box(avc ? 'avc1' : 'hvc1',
        [0, 0, 0, 0, 0, 0, ...u16(1), ...new Array(16).fill(0), ...u16(w), ...u16(h),
            ...u32(0x480000), ...u32(0x480000), ...u32(0), ...u16(1), ...new Array(32).fill(0), ...u16(0x18), ...u16(0xffff)],
        box(avc ? 'avcC' : 'hvcC', track.codecPrivate),
        ...colourBoxes(track));
    const stbl = box('stbl',
        fullBox('stsd', 0, 0, u32(1), sampleEntry),
        fullBox('stts', 0, 0, u32(0)),
        fullBox('stsc', 0, 0, u32(0)),
        fullBox('stsz', 0, 0, u32(0), u32(0)),
        fullBox('stco', 0, 0, u32(0)));
    const trak = box('trak',
        fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), matrix, u32(w << 16), u32(h << 16)),
        box('mdia',
            fullBox('mdhd', 0, 0, u32(0), u32(0), u32(VIDEO_TIMESCALE), u32(0), u16(0x55c4), u16(0)),
            fullBox('hdlr', 0, 0, u32(0), str4('vide'), u32(0), u32(0), u32(0), str4('Video'), [0]),
            box('minf',
                fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
                box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
                stbl)));
    const moov = box('moov',
        fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), matrix, ...new Array(6).fill(u32(0)), u32(2)),
        trak,
        box('mvex', fullBox('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0))));
    return concatBytes([box('ftyp', str4('isom'), u32(0x200), str4('isom'), str4('iso6'), str4('mp41')), moov]);
};

/* ---------- Fragmented MP4 (AAC audio, no conversion needed) ---------- */

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const aacConfig = (track) => {
    const asc = track.codecPrivate?.length >= 2 ? track.codecPrivate : null;
    const rate = asc ? AAC_RATES[((asc[0] & 7) << 1) | (asc[1] >> 7)] : null;
    return { asc: asc || new Uint8Array([0x11, 0x90]), rate: rate || Math.round(track.sampleRate || 48000), channels: track.channels || 2 };
};

const descriptor = (tag, ...payload) => {
    const body = concatBytes(payload.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p))));
    return concatBytes([Uint8Array.from([tag, body.length]), body]);
};

const aacInitSegment = (track) => {
    const { asc, rate, channels } = aacConfig(track);
    const esds = fullBox('esds', 0, 0, descriptor(0x03, [0, 1, 0],
        descriptor(0x04, [0x40, 0x15, 0, 0, 0, ...u32(0), ...u32(0)], descriptor(0x05, asc)),
        descriptor(0x06, [0x02])));
    const sampleEntry = box('mp4a', [0, 0, 0, 0, 0, 0, ...u16(1), ...u32(0), ...u32(0), ...u16(channels), ...u16(16), ...u16(0), ...u16(0), ...u32(rate << 16 >>> 0)], esds);
    const stbl = box('stbl', fullBox('stsd', 0, 0, u32(1), sampleEntry), fullBox('stts', 0, 0, u32(0)),
        fullBox('stsc', 0, 0, u32(0)), fullBox('stsz', 0, 0, u32(0), u32(0)), fullBox('stco', 0, 0, u32(0)));
    const matrix = [...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x10000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
    const trak = box('trak',
        fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), u32(0), u32(0), u16(0), u16(0), u16(0x100), u16(0), matrix, u32(0), u32(0)),
        box('mdia',
            fullBox('mdhd', 0, 0, u32(0), u32(0), u32(rate), u32(0), u16(0x55c4), u16(0)),
            fullBox('hdlr', 0, 0, u32(0), str4('soun'), u32(0), u32(0), u32(0), str4('Sound'), [0]),
            box('minf', fullBox('smhd', 0, 0, u16(0), u16(0)), box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))), stbl)));
    const moov = box('moov',
        fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), matrix, ...new Array(6).fill(u32(0)), u32(2)),
        trak,
        box('mvex', fullBox('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0))));
    return concatBytes([box('ftyp', str4('isom'), u32(0x200), str4('isom'), str4('iso6'), str4('mp41')), moov]);
};

/** AAC fragment from blocks [{ pts, frames }]: 1024 samples per frame, timed from each block. */
const aacFragment = (blocks, rate, sequence) => {
    const samples = [];
    for (const block of blocks) {
        const base = Math.round((block.pts + SHIFT) * rate);
        block.frames.forEach((data, i) => samples.push({ data, dts: base + i * 1024 }));
    }
    samples.forEach((s, i) => { s.duration = i + 1 < samples.length ? Math.max(1, samples[i + 1].dts - s.dts) : 1024; });
    const entries = [];
    for (const s of samples) entries.push(...u32(s.duration), ...u32(s.data.length));
    const build = (dataOffset) => box('moof',
        fullBox('mfhd', 0, 0, u32(sequence)),
        box('traf',
            fullBox('tfhd', 0, 0x020000, u32(1)),
            fullBox('tfdt', 1, 0, u64(samples[0].dts)),
            fullBox('trun', 0, 0x301, u32(samples.length), u32(dataOffset), entries)));
    const moof = build(build(0).length + 8);
    return concatBytes([moof, box('mdat', concatBytes(samples.map((s) => s.data)))]);
};

/** One fragment from samples [{ data, dts, pts, duration, key }] (times in VIDEO_TIMESCALE). */
const videoFragment = (samples, sequence) => {
    const entries = [];
    for (const s of samples) {
        entries.push(...u32(s.duration), ...u32(s.data.length), ...u32(s.key ? 0x02000000 : 0x01010000), ...u32(s.pts - s.dts));
    }
    const build = (dataOffset) => box('moof',
        fullBox('mfhd', 0, 0, u32(sequence)),
        box('traf',
            fullBox('tfhd', 0, 0x020000, u32(1)),
            fullBox('tfdt', 1, 0, u64(samples[0].dts)),
            fullBox('trun', 0, 0xf01, u32(samples.length), u32(dataOffset), entries)));
    const moofSize = build(0).length;
    const moof = build(moofSize + 8);
    const mdat = box('mdat', concatBytes(samples.map((s) => s.data)));
    return concatBytes([moof, mdat]);
};

/* ---------- Audio conversion ---------- */

/**
 * Audio handling by Matroska codec. 'copy' formats are repackaged untouched; 'convert' formats
 * are decoded and re-encoded as FLAC stereo (the browser can't decode them).
 */
const AUDIO_FORMATS = {
    A_AAC: { mode: 'copy', input: 'aac', rank: 0 },
    A_FLAC: { mode: 'copy', input: 'flac', rank: 1 },
    A_AC3: { mode: 'convert', input: 'ac3', rank: 2, name: 'Dolby Digital', preroll: true },
    A_EAC3: { mode: 'convert', input: 'eac3', rank: 3, name: 'Dolby Digital Plus', preroll: true },
    A_DTS: { mode: 'convert', input: 'dts', rank: 4, name: 'DTS', preroll: true },
    'A_PCM/INT/LIT': { mode: 'convert', input: 'pcm', rank: 5, name: 'PCM' },
    A_TRUEHD: { mode: 'convert', input: 'truehd', rank: 6, name: 'Dolby TrueHD', preroll: true },
};
const audioFormat = (codec) => AUDIO_FORMATS[codec] || (codec?.startsWith('A_AAC') ? AUDIO_FORMATS.A_AAC : null);
// Codecs Chrome plays from MKV on its own
const NATIVE_AUDIO = (codec) => /^A_(AAC|OPUS|VORBIS|FLAC|MPEG\/L3)/.test(codec || '');

/** SourceBuffer type and FFmpeg output options for the chosen track. */
const audioOutput = (format) => {
    if (format.input === 'aac') return { mime: 'audio/mp4; codecs="mp4a.40.2"', direct: true };
    if (format.input === 'flac') return { mime: 'audio/mp4; codecs="flac"', args: ['-c:a', 'copy', '-strict', '-2'] };
    if (window.MediaSource?.isTypeSupported('audio/mp4; codecs="flac"')) {
        return { mime: 'audio/mp4; codecs="flac"', args: ['-ac', '2', '-c:a', 'flac', '-strict', '-2'] };
    }
    return { mime: 'audio/mp4; codecs="mp4a.40.2"', args: ['-ac', '2', '-c:a', 'aac', '-b:a', '192k'] };
};

/** FFmpeg input options for raw frames of this track. */
const audioInputArgs = (format, track) => {
    if (format.input === 'dts') return ['-core_only', '1', '-f', 'dts']; // the DTS core is plenty for stereo, and much faster
    if (format.input === 'pcm') {
        const depth = track.bitDepth || 16;
        return ['-f', depth === 24 ? 's24le' : depth === 32 ? 's32le' : depth === 8 ? 'u8' : 's16le',
            '-ar', String(Math.round(track.sampleRate || 48000)), '-ac', String(track.channels || 2)];
    }
    return ['-f', format.input];
};

let jobCounter = 0;
const runAudioJob = (bytes, inputArgs, output, onStatus) => withFFmpeg(async (ffmpeg) => {
    const id = ++jobCounter;
    const input = `vod${id}.raw`;
    const out = `vod${id}.mp4`;
    await ffmpeg.writeFile(input, bytes);
    const errors = [];
    const onLog = ({ message }) => errors.push(message);
    ffmpeg.on('log', onLog);
    try {
        const code = await ffmpeg.exec([
            '-hide_banner', '-loglevel', 'error',
            ...inputArgs, '-i', input,
            '-vn', ...output.args,
            '-f', 'mp4', '-movflags', '+empty_moov+default_base_moof', '-frag_duration', '2000000', out,
        ]);
        if (code !== 0) throw new Error(errors.slice(-2).join(' | ') || `FFmpeg exited with code ${code}`);
        return await ffmpeg.readFile(out);
    } finally {
        ffmpeg.off('log', onLog);
        ffmpeg.deleteFile(input).catch(() => {});
        ffmpeg.deleteFile(out).catch(() => {});
    }
}, onStatus);

/* ---------- Player ---------- */

/** Offset added to every timestamp so reordered video frames never get a negative decode time. */
const SHIFT = 0.5;
const REORDER = 0.25; // seconds of B-frame reordering allowed for (grows if a file needs more)
// How much to keep loaded ahead of the playhead, counted in bytes actually appended (a busy
// scene can run far above the file's average bitrate). Chrome allows ~150 MB of video and
// only ~12 MB of audio per buffer, and converted (FLAC) audio fills that in about a minute.
const VIDEO_AHEAD_BYTES = 80 * 1024 * 1024;
const AUDIO_AHEAD_BYTES = 6 * 1024 * 1024;
const MAX_AHEAD = 120; // seconds
const KEEP_BEHIND = 8;
const QUOTA_WAIT = 30000; // ms a full buffer may sit with the playhead stuck before giving up
const AUDIO_BATCH = 6; // seconds of audio converted at a time
const FIRST_AUDIO_BATCH = 2;
const MAX_GAP = 5; // seconds of missing media skipped over when playback stalls in front of it

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bufferedEnd = (ranges, t) => {
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= t + 0.3 && ranges.end(i) > t) return ranges.end(i);
    return null;
};

/**
 * Whether to play this file through MSE: when its audio needs converting, or when it has
 * subtitles (the browser never shows subtitles from MKV files it plays itself).
 * Returns null to play the file directly.
 */
export const planMkvPlayback = (header) => {
    const video = header.tracks.find((t) => t.type === 1);
    const audios = header.tracks.filter((t) => t.type === 2);
    if (!video || !audios.length || !window.MediaSource) return null;
    if (video.codec !== 'V_MPEGH/ISO/HEVC' && video.codec !== 'V_MPEG4/ISO/AVC') return null;
    if (!video.codecPrivate || video.unsupportedCompression || video.strip) return null;

    // Same language as the default track, preferring formats that are copied or quick to convert
    // (e.g. Dolby Digital 5.1 over TrueHD 7.1 of the same mix)
    const usable = audios.filter((t) => audioFormat(t.codec) && !t.unsupportedCompression);
    const preferred = usable.find((t) => t.isDefault) || usable[0];
    if (!preferred) return null;
    const audio = usable
        .filter((t) => (t.language || 'und') === (preferred.language || 'und'))
        .sort((x, y) => audioFormat(x.codec).rank - audioFormat(y.codec).rank)[0] || preferred;
    const format = audioFormat(audio.codec);

    const subtitles = header.tracks.filter((t) => t.type === 17 && !t.unsupportedCompression &&
        (TEXT_SUBTITLES.has(t.codec) || t.codec === PGS_SUBTITLES));
    const needsConversion = !audios.some((t) => NATIVE_AUDIO(t.codec));
    if (!needsConversion && !subtitles.length) return null;

    const videoMime = `video/mp4; codecs="${videoCodecString(video)}"`;
    const output = audioOutput(format);
    if (!MediaSource.isTypeSupported(videoMime) || !MediaSource.isTypeSupported(output.mime)) return null;
    return {
        video,
        audio,
        format,
        output,
        videoMime,
        subtitles,
        audioName: format.mode === 'convert' ? format.name : null, // shown as "… audio · converted"
    };
};

/**
 * Drives a <video> element through MSE. Call start(), and destroy() when done.
 * onStatus(event, detail): 'loading' (FFmpeg download), 'ready', 'error'.
 */
export class MkvMsePlayer {
    constructor(video, header, plan, options, onStatus) {
        this.video = video;
        this.renewUrl = options?.renewUrl || null; // for short-lived links (Silo): fetch a fresh one when refused
        this.header = header;
        this.plan = plan;
        this.onStatus = onStatus;
        this.output = plan.output;
        this.subtitles = new SubtitleStore(plan.subtitles);
        this.subtitleTracks = new Map(plan.subtitles.map((t) => [t.number, t]));
        this.aacRate = plan.output.direct ? aacConfig(plan.audio).rate : 0;
        this.audioSequence = 0;
        this.generation = 0;
        this.sequence = 0;
        this.destroyed = false;
        this.reorder = REORDER;
        this.keyframes = [];
        this.ledger = { video: [], audio: [] }; // { end, bytes } of what's been queued, to budget the buffer
        this.appendQueue = { video: Promise.resolve(), audio: Promise.resolve() };
        this.onSeeking = this.onSeeking.bind(this);
    }

    async start(startAt = 0) {
        const ms = new MediaSource();
        this.ms = ms;
        this.objectUrl = URL.createObjectURL(ms);
        this.video.src = this.objectUrl;
        await new Promise((resolve) => ms.addEventListener('sourceopen', resolve, { once: true }));
        if (this.destroyed) return;
        if (this.header.duration) ms.duration = this.header.duration + SHIFT;
        this.videoSB = ms.addSourceBuffer(this.plan.videoMime);
        this.audioSB = ms.addSourceBuffer(this.output.mime);
        this.cues = await readCues(this.header, this.plan.video.number).catch(() => []);
        await this.append('video', videoInitSegment(this.plan.video));
        if (this.output.direct) await this.append('audio', aacInitSegment(this.plan.audio));
        this.video.addEventListener('seeking', this.onSeeking);
        this.gapTimer = setInterval(() => this.skipGap(), 500);
        this.load(startAt);
    }

    destroy() {
        this.destroyed = true;
        this.generation++;
        clearInterval(this.gapTimer);
        this.abort?.abort();
        this.video.removeEventListener('seeking', this.onSeeking);
        if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    }

    /* Appending */

    /** Queues data (or a promise of it, for audio still being converted) to append in order. */
    append(kind, data, setup) {
        const sb = kind === 'video' ? this.videoSB : this.audioSB;
        const gen = this.generation;
        const job = this.appendQueue[kind].then(async () => {
            if (this.destroyed || gen !== this.generation) return;
            const bytes = await data;
            if (!bytes || this.destroyed || gen !== this.generation) return;
            let lastTime = null;
            let stuckSince = 0;
            for (;;) {
                // trimBehind() removes outside this queue: never start while a removal runs
                while (sb.updating) await sleep(20);
                if (this.destroyed || gen !== this.generation) return;
                setup?.(sb);
                try {
                    await new Promise((resolve, reject) => {
                        const off = () => { sb.removeEventListener('updateend', done); sb.removeEventListener('error', fail); };
                        const done = () => { off(); resolve(); };
                        const fail = () => { off(); reject(new Error('append failed')); };
                        sb.addEventListener('updateend', done);
                        sb.addEventListener('error', fail);
                        try { sb.appendBuffer(bytes); } catch (err) { off(); reject(err); }
                    });
                    return;
                } catch (err) {
                    if (err.name !== 'QuotaExceededError') throw err;
                    if (this.destroyed || gen !== this.generation) return;
                    await this.trimBehind(true);
                    // Still full of what's yet to play: wait for playback to use some of it up,
                    // and only give up if the playhead stops moving for a long while
                    const t = this.video.currentTime;
                    if (t !== lastTime || this.video.paused) { lastTime = t; stuckSince = Date.now(); }
                    else if (Date.now() - stuckSince > QUOTA_WAIT) throw err;
                    await sleep(500);
                }
            }
        });
        this.appendQueue[kind] = job.catch((err) => {
            if (!this.destroyed && gen === this.generation) {
                console.warn('MSE append failed:', err);
                this.onStatus?.('error', err.message);
            }
        });
        return job;
    }

    removeRange(sb, start, end) {
        if (end <= start) return Promise.resolve();
        return new Promise((resolve) => {
            const done = () => { sb.removeEventListener('updateend', done); resolve(); };
            sb.addEventListener('updateend', done);
            try { sb.remove(start, end); } catch { sb.removeEventListener('updateend', done); resolve(); }
        });
    }

    async trimBehind(force) {
        const t = this.video.currentTime;
        const until = t - (force ? 2 : KEEP_BEHIND);
        if (until <= 0) return;
        // Browsers extend a video removal up to the next keyframe, so only cut at a keyframe
        // that's already behind the playhead (long GOPs would otherwise delete what's playing)
        let keyframe = null;
        for (const k of this.keyframes) {
            if (k <= until) keyframe = k;
            else break;
        }
        if (keyframe != null) this.keyframes = this.keyframes.filter((k) => k >= keyframe);
        const cuts = [['video', this.videoSB, keyframe != null ? keyframe - 0.001 : 0], ['audio', this.audioSB, until]];
        for (const [kind, sb, end] of cuts) {
            if (end <= 0) continue;
            this.ledger[kind] = this.ledger[kind].filter((e) => e.end > end);
            if (!sb.buffered.length || sb.buffered.start(0) >= end) continue;
            while (sb.updating) await sleep(20);
            await this.removeRange(sb, 0, end);
        }
    }

    bytesAhead(kind, t) {
        let bytes = 0;
        for (const e of this.ledger[kind]) if (e.end > t) bytes += e.bytes;
        return bytes;
    }

    /**
     * Jumps the playhead over a short hole in front of it. Audio and video rarely start at the
     * same instant (an audio track that begins 0.7 s after the picture is common), and the
     * browser only plays what both buffers hold: it won't skip more than ~1 s on its own, so
     * the player would wait forever at the start of the film or after a seek.
     */
    skipGap() {
        const v = this.video;
        if (this.destroyed || v.readyState >= 3 || v.ended) { this.stalledAt = null; return; } // HAVE_FUTURE_DATA
        const t = v.currentTime;
        const b = v.buffered;
        let next = null;
        for (let i = 0; i < b.length; i++) {
            if (b.start(i) <= t + 0.1 && b.end(i) > t + 0.1) { this.stalledAt = null; return; } // data is here: just decoding
            if (b.start(i) > t && b.start(i) - t <= MAX_GAP) { next = b.start(i); break; }
        }
        if (next == null) { this.stalledAt = null; return; }
        // Only once it has sat in front of the hole for a moment (buffers may still be filling it)
        if (this.stalledAt !== t) { this.stalledAt = t; return; }
        this.stalledAt = null;
        v.currentTime = next + 0.05;
    }

    /* Loading */

    cueFor(t) {
        const target = Math.max(0, t - SHIFT);
        let best = null;
        for (const c of this.cues) {
            if (c.time <= target) best = c;
            else break;
        }
        return best || { time: 0, pos: this.header.firstCluster };
    }

    onSeeking() {
        const t = this.video.currentTime;
        const v = bufferedEnd(this.videoSB.buffered, t);
        const a = bufferedEnd(this.audioSB.buffered, t);
        if (v != null && a != null) return;
        // Already loading the stretch that contains t?
        if (this.loading && t >= this.loading.from - 0.5 && t <= this.loading.reached + 15) return;
        this.load(t, true);
    }

    async load(t, clearFirst) {
        const gen = ++this.generation;
        this.abort?.abort();
        const abort = new AbortController();
        this.abort = abort;

        // Start from the cluster before t (the decoder needs to begin at a keyframe)
        const cue = this.cueFor(t);
        this.loading = { from: cue.time + SHIFT, reached: cue.time + SHIFT };
        this.gop = [];
        this.keyframes = []; // start times of the GOPs appended, for safe trimming
        this.waitingForKey = true;
        this.audioFrames = [];
        this.audioBlocks = [];
        this.audioStart = null;
        this.audioBatch = FIRST_AUDIO_BATCH;
        this.pendingAudio = 0;
        this.lastAudioBlock = null; // decoded again at the start of the next chunk, then trimmed

        if (clearFirst) {
            this.ledger = { video: [], audio: [] };
            for (const kind of ['video', 'audio']) {
                const sb = kind === 'video' ? this.videoSB : this.audioSB;
                this.appendQueue[kind] = this.appendQueue[kind].then(async () => {
                    while (sb.updating) await sleep(20);
                    if (sb.buffered.length) await this.removeRange(sb, 0, Infinity);
                });
            }
        }

        const reader = new ClusterReader(this.header.timescale, (block) => this.onBlock(block, gen));
        let pos = cue.pos;
        let retries = 0;
        while (!this.destroyed && gen === this.generation) {
            try {
                let response = await fetch(this.header.url, { headers: { Range: `bytes=${pos}-` }, signal: abort.signal });
                if ([401, 403, 410].includes(response.status) && this.renewUrl) {
                    this.header.url = await this.renewUrl(); // the link expired
                    response = await fetch(this.header.url, { headers: { Range: `bytes=${pos}-` }, signal: abort.signal });
                }
                if (response.status !== 206) throw new Error(`Server returned ${response.status}`);
                const body = response.body.getReader();
                for (;;) {
                    // Don't run too far ahead of playback
                    while (await this.aheadEnough(gen)) await sleep(300);
                    if (this.destroyed || gen !== this.generation) { body.cancel().catch(() => {}); return; }
                    const { value, done } = await body.read();
                    if (done) {
                        await this.finish(gen);
                        return;
                    }
                    pos += value.length;
                    retries = 0;
                    reader.push(value);
                }
            } catch (err) {
                if (this.destroyed || gen !== this.generation || err.name === 'AbortError') return;
                if (++retries > 5) {
                    this.onStatus?.('error', err.message);
                    return;
                }
                // Connection dropped: restart from the last keyframe we know of
                console.warn('VOD stream interrupted, reconnecting:', err.message);
                await sleep(1000 * retries);
                if (gen === this.generation) this.load(this.loading.reached, false);
                return;
            }
        }
    }

    async aheadEnough(gen) {
        if (this.destroyed || gen !== this.generation) return false;
        if (this.pendingAudio > 2) return true;
        // Before the start position is applied the playhead can sit outside what's loaded
        const t = Math.max(this.video.currentTime, this.loading?.from ?? 0);
        const end = bufferedEnd(this.videoSB.buffered, t);
        if (end == null) return false;
        if (end - t > MAX_AHEAD
            || this.bytesAhead('video', t) > VIDEO_AHEAD_BYTES
            || this.bytesAhead('audio', t) > AUDIO_AHEAD_BYTES) {
            this.trimBehind(false);
            return true;
        }
        return false;
    }

    onBlock(block, gen) {
        if (gen !== this.generation) return;
        const { video, audio } = this.plan;
        if (block.track === video.number) {
            if (block.key && this.gop.length) this.flushGop(gen);
            if (this.waitingForKey && !block.key) return;
            this.waitingForKey = false;
            for (const frame of block.frames) this.gop.push({ data: frame, pts: block.pts });
        } else if (block.track === audio.number) {
            if (this.audioStart == null) this.audioStart = block.pts;
            const frames = audio.strip ? block.frames.map((f) => concatBytes([audio.strip, f])) : block.frames;
            this.audioFrames.push(...frames);
            this.audioBlocks.push({ pts: block.pts, frames });
            if (block.pts - this.audioStart >= this.audioBatch) this.flushAudio(gen);
        } else if (this.subtitleTracks.has(block.track)) {
            const sub = this.subtitleTracks.get(block.track);
            const data = sub.strip ? concatBytes([sub.strip, block.frames[0]]) : block.frames[0];
            this.subtitles.add(block.track, block.pts + SHIFT, block.duration, data);
        }
    }

    flushGop(gen) {
        const frames = this.gop;
        this.gop = [];
        if (!frames.length) return;
        const ts = (s) => Math.round((s + SHIFT) * VIDEO_TIMESCALE);
        const sorted = frames.map((f) => f.pts).sort((a, b) => a - b);
        // Decode times: the presentation times in order, moved back enough to cover reordering
        let need = 0;
        frames.forEach((f, i) => { need = Math.max(need, sorted[i] - f.pts); });
        if (need > this.reorder) this.reorder = need;
        const frameDur = this.plan.video.defaultDuration || (frames.length > 1 ? (sorted[sorted.length - 1] - sorted[0]) / (frames.length - 1) : 1 / 24);
        const samples = frames.map((f, i) => ({
            data: f.data,
            pts: ts(f.pts),
            dts: ts(sorted[i] - this.reorder),
            key: i === 0,
        }));
        samples.forEach((s, i) => {
            s.duration = i + 1 < samples.length ? samples[i + 1].dts - s.dts : Math.round(frameDur * VIDEO_TIMESCALE);
            if (s.duration <= 0) s.duration = 1;
        });
        const end = sorted[sorted.length - 1] + frameDur + SHIFT;
        this.keyframes.push(frames[0].pts + SHIFT);
        const fragment = videoFragment(samples, ++this.sequence);
        this.ledger.video.push({ end, bytes: fragment.byteLength });
        this.append('video', fragment).then(() => {
            if (gen === this.generation && this.loading) this.loading.reached = Math.max(this.loading.reached, end);
        });
    }

    flushAudio(gen) {
        const frames = this.audioFrames;
        const blocks = this.audioBlocks;
        const start = this.audioStart;
        this.audioFrames = [];
        this.audioBlocks = [];
        this.audioStart = null;
        this.audioBatch = AUDIO_BATCH;
        if (!frames.length) return;
        const end = blocks[blocks.length - 1].pts + SHIFT;

        // AAC: repackaged as-is, no FFmpeg needed
        if (this.output.direct) {
            const data = aacFragment(blocks, this.aacRate, ++this.audioSequence);
            this.ledger.audio.push({ end, bytes: data.byteLength });
            this.append('audio', data, (sb) => { sb.appendWindowStart = 0; sb.timestampOffset = 0; });
            return;
        }

        // Decoders that carry state between frames (Dolby, DTS) start each chunk one block early;
        // that extra audio is trimmed off when appending, so chunks join without a click
        const { format, audio } = this.plan;
        const preroll = format.preroll ? this.lastAudioBlock : null;
        this.lastAudioBlock = blocks[blocks.length - 1] || null;
        const parts = preroll ? [...preroll.frames, ...frames] : frames;
        if (format.input === 'flac' && audio.codecPrivate) parts.unshift(audio.codecPrivate); // stream header
        const origin = preroll ? preroll.pts : start;

        this.pendingAudio++;
        const converted = runAudioJob(concatBytes(parts), audioInputArgs(format, audio), this.output, this.onStatus)
            .then((data) => {
                if (gen === this.generation) this.ledger.audio.push({ end, bytes: data.byteLength });
                return data;
            }, (err) => { throw new Error(`Audio conversion failed: ${err.message}`); })
            .finally(() => { this.pendingAudio--; });
        converted.catch(() => {}); // reported by append() if it's still wanted
        // Appended in order once converted, retried like video if the buffer is full
        this.append('audio', converted, (sb) => {
            sb.appendWindowStart = 0;
            sb.timestampOffset = origin + SHIFT;
            sb.appendWindowStart = preroll ? start + SHIFT : 0;
        });
    }

    async finish(gen) {
        this.flushGop(gen);
        this.flushAudio(gen);
        await Promise.all([this.appendQueue.video, this.appendQueue.audio]);
        if (gen !== this.generation || this.destroyed) return;
        try { if (this.ms.readyState === 'open') this.ms.endOfStream(); } catch { /* already ended */ }
    }
}
