/**
 * Subtitles read from MKV files while they stream: text (SRT/UTF-8, ASS/SSA, WebVTT) and
 * PGS (Blu-ray image subtitles). Cues are collected for every subtitle track as clusters
 * arrive, so switching track shows subtitles straight away for the part already loaded.
 */

export const TEXT_SUBTITLES = new Set(['S_TEXT/UTF8', 'S_TEXT/ASS', 'S_TEXT/SSA', 'S_TEXT/WEBVTT', 'S_ASS', 'S_SSA']);
export const PGS_SUBTITLES = 'S_HDMV/PGS';

const languageNames = (() => {
    try { return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }); } catch { return null; }
})();

// Matroska uses ISO 639-2 codes; Intl wants 639-1 where one exists
const ISO_639_2 = {
    eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', swe: 'sv', nor: 'no',
    dan: 'da', fin: 'fi', pol: 'pl', cze: 'cs', ces: 'cs', slo: 'sk', slk: 'sk', hun: 'hu', rum: 'ro', ron: 'ro', gre: 'el', ell: 'el',
    tur: 'tr', rus: 'ru', ukr: 'uk', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', est: 'et', lav: 'lv', lit: 'lt', ice: 'is', isl: 'is',
    ara: 'ar', heb: 'he', hin: 'hi', tha: 'th', vie: 'vi', ind: 'id', may: 'ms', msa: 'ms', chi: 'zh', zho: 'zh', jpn: 'ja', kor: 'ko',
    pob: 'pt-BR', spn: 'es', spl: 'es-419', zht: 'zh-TW', zhe: 'zh', mne: 'cnr', per: 'fa', fas: 'fa', tam: 'ta', tel: 'te', ben: 'bn', urd: 'ur', fil: 'fil', cat: 'ca', baq: 'eu', eus: 'eu', glg: 'gl',
};

export const languageLabel = (code) => {
    if (!code || code === 'und') return '';
    const short = ISO_639_2[code] || code.split('-')[0];
    try { return languageNames?.of(short) || code; } catch { return code; }
};

/** Menu label for a subtitle track, e.g. "English (SDH)" or "French · Forced". */
export const subtitleLabel = (track) => {
    const language = languageLabel(track.language);
    const name = (track.name || '').trim();
    let label = name && language && !name.toLowerCase().includes(language.toLowerCase()) ? `${language} · ${name}` : name || language || `Track ${track.number}`;
    if (track.forced && !/forced/i.test(label)) label += ' · Forced';
    return label;
};

/* ---------- Text ---------- */

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Subtitle text as safe HTML: only <i>, <b> and <u> survive. */
export const toSafeHtml = (text) => escapeHtml(text)
    .replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>')
    .replace(/&lt;\/?[a-z][^&]*?&gt;/gi, '') // other tags such as <font color=…>
    .replace(/\r?\n/g, '<br>');

const textFromBlock = (codec, bytes) => {
    let text = new TextDecoder().decode(bytes);
    if (/ASS|SSA/.test(codec)) {
        // ReadOrder, Layer, Style, Name, MarginL, MarginR, MarginV, Effect, Text
        const parts = text.split(',');
        text = parts.length >= 9 ? parts.slice(8).join(',') : text;
        const italic = /\{[^}]*\\i1/.test(text);
        text = text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ');
        if (italic) text = `<i>${text}</i>`;
    }
    return text.trim();
};

/* ---------- PGS ---------- */

const ycbcrToRgba = (y, cr, cb, a, hd) => {
    const yy = 1.164 * (y - 16);
    const r = hd ? yy + 1.793 * (cr - 128) : yy + 1.596 * (cr - 128);
    const g = hd ? yy - 0.213 * (cb - 128) - 0.533 * (cr - 128) : yy - 0.392 * (cb - 128) - 0.813 * (cr - 128);
    const b = hd ? yy + 2.112 * (cb - 128) : yy + 2.017 * (cb - 128);
    const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return [c(r), c(g), c(b), a];
};

/** Decodes PGS run-length data into RGBA pixels. */
export const decodePgsObject = (object) => {
    const { width, height, rle, palette } = object;
    const out = new Uint8ClampedArray(width * height * 4);
    let i = 0;
    let x = 0;
    let y = 0;
    const put = (count, color) => {
        const rgba = palette[color] || [0, 0, 0, 0];
        for (let k = 0; k < count && x < width; k++, x++) {
            const o = (y * width + x) * 4;
            out[o] = rgba[0]; out[o + 1] = rgba[1]; out[o + 2] = rgba[2]; out[o + 3] = rgba[3];
        }
    };
    while (i < rle.length && y < height) {
        const b = rle[i++];
        if (b !== 0) { put(1, b); continue; }
        const f = rle[i++];
        if (f === 0) { x = 0; y++; continue; } // end of line
        const long = f & 0x40;
        const colored = f & 0x80;
        const count = long ? ((f & 0x3f) << 8) | rle[i++] : f & 0x3f;
        put(count, colored ? rle[i++] : 0);
    }
    return new ImageData(out, width, height);
};

/** Per-track PGS decoder state: palettes and objects persist across display sets within an epoch. */
class PgsTrack {
    constructor() {
        this.palettes = new Map();
        this.objects = new Map(); // id -> { width, height, chunks, length }
    }

    /** Parses one display set. Returns { width, height, objects: [{ x, y, width, height, rle, palette }] }. */
    parse(data) {
        let p = 0;
        let pcs = null;
        while (p + 3 <= data.length) {
            const type = data[p];
            const size = (data[p + 1] << 8) | data[p + 2];
            const s = data.subarray(p + 3, p + 3 + size);
            p += 3 + size;
            if (type === 0x16) { // presentation composition
                const state = s[7];
                if (state & 0x80) { this.palettes.clear(); this.objects.clear(); } // epoch start
                pcs = { width: (s[0] << 8) | s[1], height: (s[2] << 8) | s[3], paletteId: s[9], objects: [] };
                let q = 11;
                for (let n = 0; n < s[10]; n++) {
                    const cropped = s[q + 3] & 0x80;
                    pcs.objects.push({ id: (s[q] << 8) | s[q + 1], x: (s[q + 4] << 8) | s[q + 5], y: (s[q + 6] << 8) | s[q + 7] });
                    q += cropped ? 16 : 8;
                }
            } else if (type === 0x14) { // palette
                const id = s[0];
                const hd = (pcs?.height || 1080) > 576;
                const palette = this.palettes.get(id) || [];
                for (let q = 2; q + 5 <= s.length; q += 5) palette[s[q]] = ycbcrToRgba(s[q + 1], s[q + 2], s[q + 3], s[q + 4], hd);
                this.palettes.set(id, palette);
            } else if (type === 0x15) { // object (bitmap), possibly split over several segments
                const id = (s[0] << 8) | s[1];
                const flags = s[3];
                if (flags & 0x80) {
                    this.objects.set(id, { width: (s[7] << 8) | s[8], height: (s[9] << 8) | s[10], chunks: [s.slice(11)] });
                } else {
                    this.objects.get(id)?.chunks.push(s.slice(4));
                }
            }
        }
        if (!pcs) return null;
        const palette = this.palettes.get(pcs.paletteId) || [];
        return {
            width: pcs.width,
            height: pcs.height,
            objects: pcs.objects.map((o) => {
                const obj = this.objects.get(o.id);
                if (!obj) return null;
                if (!obj.rle) {
                    const length = obj.chunks.reduce((a, c) => a + c.length, 0);
                    obj.rle = new Uint8Array(length);
                    let off = 0;
                    for (const c of obj.chunks) { obj.rle.set(c, off); off += c.length; }
                }
                return { x: o.x, y: o.y, width: obj.width, height: obj.height, rle: obj.rle, palette: palette.slice() };
            }).filter(Boolean),
        };
    }
}

/* ---------- Store ---------- */

const MAX_CUES = 4000; // per track; far more than a film needs

const insertSorted = (list, cue) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].start < cue.start) lo = mid + 1;
        else hi = mid;
    }
    if (list[lo] && Math.abs(list[lo].start - cue.start) < 0.001) return false; // already have it
    list.splice(lo, 0, cue);
    if (list.length > MAX_CUES) list.shift();
    return true;
};

const findAt = (list, t) => {
    let lo = 0;
    let hi = list.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].start <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
};

/** Collects cues for every subtitle track of a file. Times are on the player's timeline. */
export class SubtitleStore {
    constructor(tracks) {
        this.tracks = new Map(tracks.map((t) => [t.number, { info: t, cues: [], pgs: t.codec === PGS_SUBTITLES ? new PgsTrack() : null }]));
        this.version = 0; // bumps when cues are added, so the overlay knows to re-check
    }

    add(trackNumber, start, duration, bytes) {
        const track = this.tracks.get(trackNumber);
        if (!track) return;
        if (track.pgs) {
            const set = track.pgs.parse(bytes);
            if (set && insertSorted(track.cues, { start, ...set })) this.version++;
            return;
        }
        const html = toSafeHtml(textFromBlock(track.info.codec, bytes));
        if (!html) return;
        if (insertSorted(track.cues, { start, end: duration ? start + duration : null, html })) this.version++;
    }

    /** What to show at time t: { kind: 'text', html, key } | { kind: 'pgs', set, key } | null. */
    at(trackNumber, t) {
        const track = this.tracks.get(trackNumber);
        if (!track) return null;
        const list = track.cues;
        const i = findAt(list, t);
        if (i < 0) return null;
        const cue = list[i];
        if (track.pgs) {
            // A display set stays until the next one (an empty set clears the screen)
            if (!cue.objects.length) return null;
            const next = list[i + 1];
            if (next && next.start <= t) return null;
            return { kind: 'pgs', set: cue, key: `${trackNumber}:${cue.start}` };
        }
        const end = cue.end ?? (list[i + 1]?.start ?? cue.start + 4);
        if (t >= end) return null;
        return { kind: 'text', html: cue.html, key: `${trackNumber}:${cue.start}` };
    }
}
