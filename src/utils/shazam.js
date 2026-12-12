/**
 * Shazam song recognition without an API key, the way ShazamIO does it
 * (https://github.com/shazamio/ShazamIO, MIT; fingerprint from shazamio-core, MIT, which
 * follows SongRec). This is Shazam's private app API, not a published one: it can change or
 * stop working at any time.
 *
 * 1. Audio is mixed to mono, resampled to 16 kHz and cut to 12 seconds.
 * 2. A spectrogram (2048-sample Hann frames, 128-sample hops) gives peaks in four bands.
 * 3. The peaks are packed into Shazam's signature format and sent to its tag endpoint.
 *
 * Runs in the browser and in Node (no DOM needed).
 */

export const SAMPLE_RATE_HZ = 16000;
export const SEGMENT_SECONDS = 12;

const FRAME_LENGTH = 2048;
const HOP_LENGTH = 128;
const BIN_COUNT = FRAME_LENGTH / 2 + 1;
const HISTORY_LENGTH = 256;
const PEAK_LAG = 45;
const REFERENCE_LAG = 48;
const FREQUENCY_NEIGHBOUR_DISTANCES = [2, 3, 6, 9];
const TIME_NEIGHBOUR_DISTANCES = [4, 7, 14, 21, 28, 35, 42];
const SPREAD_BACK_LAGS = [1, 3, 6];
const FIRST_PEAK_BIN = 10;
const LAST_PEAK_BIN = 1014;
const MIN_PEAK_POWER = 1 / 64;

const f32 = Math.fround;

/* ---------- Spectrogram ---------- */

// numpy.hanning(FRAME_LENGTH + 2)[1:-1], in f32 like the reference
const HANN = (() => {
    const w = new Float32Array(FRAME_LENGTH);
    for (let i = 1; i <= FRAME_LENGTH; i++) w[i - 1] = Math.sin((Math.PI * i) / (FRAME_LENGTH + 1)) ** 2;
    return w;
})();

// Radix-2 FFT tables for FRAME_LENGTH
const BITS = Math.log2(FRAME_LENGTH);
const REVERSED = (() => {
    const r = new Uint16Array(FRAME_LENGTH);
    for (let i = 0; i < FRAME_LENGTH; i++) {
        let x = i, y = 0;
        for (let b = 0; b < BITS; b++) { y = (y << 1) | (x & 1); x >>= 1; }
        r[i] = y;
    }
    return r;
})();
const COS = new Float64Array(FRAME_LENGTH / 2);
const SIN = new Float64Array(FRAME_LENGTH / 2);
for (let i = 0; i < FRAME_LENGTH / 2; i++) {
    COS[i] = Math.cos((-2 * Math.PI * i) / FRAME_LENGTH);
    SIN[i] = Math.sin((-2 * Math.PI * i) / FRAME_LENGTH);
}

/** |FFT|² / 2^17 of a real frame, bins 0..N/2 (unnormalised forward transform). */
const powerSpectrum = (frame, re, im, out) => {
    for (let i = 0; i < FRAME_LENGTH; i++) { re[REVERSED[i]] = frame[i]; im[REVERSED[i]] = 0; }
    for (let size = 2; size <= FRAME_LENGTH; size <<= 1) {
        const half = size >> 1;
        const step = FRAME_LENGTH / size;
        for (let start = 0; start < FRAME_LENGTH; start += size) {
            for (let k = 0; k < half; k++) {
                const c = COS[k * step], s = SIN[k * step];
                const a = start + k, b = a + half;
                const tr = re[b] * c - im[b] * s;
                const ti = re[b] * s + im[b] * c;
                re[b] = re[a] - tr; im[b] = im[a] - ti;
                re[a] += tr; im[a] += ti;
            }
        }
    }
    for (let bin = 0; bin < BIN_COUNT; bin++) {
        out[bin] = Math.max(f32((re[bin] * re[bin] + im[bin] * im[bin]) / 131072), 1e-10);
    }
};

const logMagnitude = (power) => f32(f32(Math.max(f32(Math.log(power)), 1 / 64) * f32(1477.3)) + 6144);

// Rust's `as i32` on a float: truncates, saturates, NaN becomes 0
const toI32 = (x) => (Number.isNaN(x) ? 0 : Math.trunc(Math.min(Math.max(x, -2147483648), 2147483647)));

const refineBin = (bin, below, peak, above) => {
    const curvature = f32(f32(f32(peak * 2) - below) - above);
    const vertexOffset = f32(f32(f32(above - below) * 32) / curvature);
    return (bin * 64 + toI32(vertexOffset)) & 0xffff;
};

const bandOf = (hz) => (hz >= 250 && hz <= 519 ? 0 : hz >= 520 && hz <= 1449 ? 1 : hz >= 1450 && hz <= 3499 ? 2 : hz >= 3500 && hz <= 5500 ? 3 : -1);

/**
 * Peaks of 16 kHz mono Int16 samples: { sampleCount, bands: [[{ frame, magnitude, refinedBin }], ×4] }.
 */
export const fingerprintSamples = (samples) => {
    const history = Array.from({ length: HISTORY_LENGTH }, () => ({ power: new Float32Array(BIN_COUNT), spread: new Float32Array(BIN_COUNT) }));
    let count = 0;
    const slot = (lag) => (count + HISTORY_LENGTH - 1 - lag) % HISTORY_LENGTH;
    const ago = (lag) => history[slot(lag)];

    const window = new Int16Array(FRAME_LENGTH);
    const windowed = new Float64Array(FRAME_LENGTH);
    const re = new Float64Array(FRAME_LENGTH);
    const im = new Float64Array(FRAME_LENGTH);
    const bands = [[], [], [], []];

    const pickPeaks = () => {
        const frameIndex = count - 1 - PEAK_LAG;
        const candidate = ago(PEAK_LAG).power;
        const reference = ago(REFERENCE_LAG).spread;
        const neighbours = [];
        for (const d of TIME_NEIGHBOUR_DISTANCES) neighbours.push(ago(REFERENCE_LAG - d).spread, ago(REFERENCE_LAG + d).spread);

        for (let bin = FIRST_PEAK_BIN; bin <= LAST_PEAK_BIN; bin++) {
            const power = candidate[bin];
            const below = bin - 1;
            if (power < MIN_PEAK_POWER || power < reference[below]) continue;
            let ok = true;
            for (const d of FREQUENCY_NEIGHBOUR_DISTANCES) {
                if (!(power > reference[below - d] && power > reference[below + d])) { ok = false; break; }
            }
            if (!ok) continue;
            for (const frame of neighbours) if (!(power > frame[below])) { ok = false; break; }
            if (!ok) continue;

            const magnitude = logMagnitude(power);
            const refinedBin = refineBin(bin, logMagnitude(candidate[bin - 1]), magnitude, logMagnitude(candidate[bin + 1]));
            const band = bandOf(Math.floor((refinedBin * 125) / 1024));
            if (band < 0) continue;
            bands[band].push({ frame: frameIndex, magnitude: Math.min(65535, Math.trunc(magnitude)), refinedBin });
        }
    };

    for (let offset = 0; offset + HOP_LENGTH <= samples.length; offset += HOP_LENGTH) {
        window.copyWithin(0, HOP_LENGTH);
        window.set(samples.subarray(offset, offset + HOP_LENGTH), FRAME_LENGTH - HOP_LENGTH);
        for (let i = 0; i < FRAME_LENGTH; i++) windowed[i] = f32(window[i] * HANN[i]);

        count++;
        const current = history[slot(0)];
        powerSpectrum(windowed, re, im, current.power);
        const { power, spread } = current;
        spread.set(power);
        for (let bin = 0; bin < BIN_COUNT - 2; bin++) spread[bin] = Math.max(power[bin], power[bin + 1], power[bin + 2]);

        for (const lag of SPREAD_BACK_LAGS) {
            const earlier = ago(lag).spread;
            for (let bin = 0; bin < BIN_COUNT; bin++) if (spread[bin] > earlier[bin]) earlier[bin] = spread[bin];
        }
        if (count > PEAK_LAG) pickPeaks();
    }
    return { sampleCount: samples.length, bands };
};

/** The middle SEGMENT_SECONDS of a longer clip, where recognition odds are best. */
export const middleSegment = (samples, seconds = SEGMENT_SECONDS) => {
    const length = seconds * SAMPLE_RATE_HZ;
    if (samples.length <= length) return samples;
    const start = (samples.length >> 1) - (length >> 1);
    return samples.subarray(start, start + length);
};

/* ---------- Signature format ---------- */

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
const crc32 = (bytes) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
};

const encodePeaks = (peaks) => {
    const out = [];
    let previous = 0;
    for (const p of peaks) {
        let delta = p.frame - previous;
        if (delta >= 0xff) {
            out.push(0xff, p.frame & 0xff, (p.frame >>> 8) & 0xff, (p.frame >>> 16) & 0xff, (p.frame >>> 24) & 0xff);
            delta = 0;
        }
        out.push(delta, p.magnitude & 0xff, p.magnitude >>> 8, p.refinedBin & 0xff, p.refinedBin >>> 8);
        previous = p.frame;
    }
    return out;
};

/** Shazam's binary signature for a fingerprint. */
export const encodeSignature = ({ sampleCount, bands }) => {
    const body = [];
    const u32 = (arr, v) => arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
    bands.forEach((peaks, band) => {
        if (!peaks.length) return;
        const encoded = encodePeaks(peaks);
        u32(body, 0x60030040 + band);
        u32(body, encoded.length);
        body.push(...encoded);
        while (body.length % 4) body.push(0);
    });
    const bodyLength = body.length + 8;
    const header = [];
    for (const word of [
        0xcafe2580, 0, bodyLength, 0x94119c00, 0, 0, 0, (3 << 27) >>> 0 /* 16 kHz */, 0, 0,
        sampleCount + (SAMPLE_RATE_HZ * 24) / 100, 0x007c0000, 0x40000000, bodyLength,
    ]) u32(header, word >>> 0);
    const bytes = Uint8Array.from([...header, ...body]);
    const checksum = crc32(bytes.subarray(8));
    bytes.set([checksum & 0xff, (checksum >>> 8) & 0xff, (checksum >>> 16) & 0xff, (checksum >>> 24) & 0xff], 4);
    return bytes;
};

const toBase64 = (bytes) => {
    if (typeof btoa === 'function') {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }
    return Buffer.from(bytes).toString('base64');
};

/**
 * { uri, samplems } as Shazam's tag endpoint expects, for 16 kHz mono Int16 samples.
 * Also says where in the samples the fingerprinted segment starts (not sent to Shazam).
 */
export const signatureFromSamples = (samples) => {
    const segment = middleSegment(samples);
    const fingerprint = fingerprintSamples(segment);
    const signature = {
        uri: `data:audio/vnd.shazam.sig;base64,${toBase64(encodeSignature(fingerprint))}`,
        samplems: Math.trunc(f32(f32(segment.length / SAMPLE_RATE_HZ) * 1000)),
    };
    // Not sent to Shazam (not enumerable, so JSON leaves it out)
    Object.defineProperty(signature, 'segmentStartSeconds', { value: (segment.byteOffset - samples.byteOffset) / 2 / SAMPLE_RATE_HZ, writable: true });
    return signature;
};

/**
 * Resamples mono float samples (-1..1) at any rate to 16 kHz Int16, with a windowed-sinc
 * low-pass so nothing above 8 kHz folds back. Plain JavaScript, so it behaves the same in
 * every browser (Safari limits OfflineAudioContext's sample rates).
 */
export const resampleTo16k = (pcm, sampleRate) => {
    const ratio = sampleRate / SAMPLE_RATE_HZ;
    const outLength = Math.floor(pcm.length / ratio);
    const out = new Int16Array(outLength);
    const cutoff = (0.475 * SAMPLE_RATE_HZ) / sampleRate; // ~7.6 kHz, in cycles per input sample
    const halfWidth = Math.max(8, Math.ceil(8 * Math.max(1, ratio))); // ~8 sinc lobes each side
    // The filter, sampled every 1/STEPS of an input sample, so the loop below is lookups only
    const STEPS = 64;
    const table = new Float32Array(halfWidth * STEPS + 2);
    for (let n = 0; n < table.length; n++) {
        const d = n / STEPS;
        const x = 2 * cutoff * d;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        const w = d >= halfWidth ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * d) / halfWidth) + 0.08 * Math.cos((2 * Math.PI * d) / halfWidth); // Blackman
        table[n] = sinc * w;
    }
    for (let i = 0; i < outLength; i++) {
        const t = i * ratio;
        const first = Math.max(0, Math.ceil(t - halfWidth));
        const last = Math.min(pcm.length - 1, Math.floor(t + halfWidth));
        let sum = 0, weights = 0;
        for (let k = first; k <= last; k++) {
            const pos = Math.abs(k - t) * STEPS;
            const n = pos | 0;
            const h = table[n] + (table[n + 1] - table[n]) * (pos - n);
            sum += pcm[k] * h;
            weights += h;
        }
        const y = weights ? sum / weights : 0;
        out[i] = Math.max(-32768, Math.min(32767, Math.trunc(y * 32767)));
    }
    return out;
};

/** Signature of recorded mono samples at any sample rate. Only the middle 12 seconds are used. */
export const signatureFromPcm = (pcm, sampleRate) => {
    const wanted = SEGMENT_SECONDS * sampleRate;
    const start = pcm.length > wanted ? Math.floor((pcm.length - wanted) / 2) : 0;
    const signature = signatureFromSamples(resampleTo16k(start ? pcm.subarray(start, start + wanted) : pcm, sampleRate));
    signature.segmentStartSeconds += start / sampleRate;
    return signature;
};

/* ---------- Asking Shazam ---------- */

const uuid = () => (crypto.randomUUID?.() || `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`).toUpperCase();

/** Shazam's tag URL; ShazamIO's query string. */
export const shazamTagUrl = (language = 'en', country = 'US') =>
    `https://amp.shazam.com/discovery/v5/${language}/${country}/iphone/-/tag/${uuid()}/${uuid()}` +
    '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&hubv5minorversion=v5.1&hidelb=true&video=v3';

/** Request body for the tag endpoint. */
export const shazamTagBody = (signature) => ({
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris',
    signature,
    timestamp: Date.now(),
    context: {},
    geolocation: {},
});

export const SHAZAM_HEADERS = {
    'X-Shazam-Platform': 'IPHONE',
    'X-Shazam-AppVersion': '14.1.0',
    Accept: '*/*',
    'Accept-Language': 'en',
    'Content-Type': 'application/json',
    'User-Agent': 'Shazam/3685 CFNetwork/1197 Darwin/20.0.0',
};

/**
 * A Shazam answer → a track for the radio player, or null for no match.
 * offsetSeconds is how far into the song the clip started.
 */
export const trackFromShazam = (data) => {
    const t = data?.track;
    if (!t) return null;
    const meta = (t.sections || []).find((s) => s.type === 'SONG')?.metadata || [];
    const field = (title) => meta.find((m) => m.title === title)?.text;
    const apple = t.hub?.options?.find((o) => /apple/i.test(o.caption || '') || o.providername === 'applemusic')
        ?.actions?.find((a) => a.uri?.startsWith('http'))?.uri;
    const spotify = t.hub?.providers?.find((p) => p.type === 'SPOTIFY')?.actions?.find((a) => a.uri?.startsWith('spotify:search'))?.uri;
    return {
        artist: t.subtitle,
        title: t.title,
        album: field('Album'),
        art: t.images?.coverarthq || t.images?.coverart,
        offsetSeconds: Number(data.matches?.[0]?.offset) || 0,
        links: {
            apple,
            // spotify:search:<already URL-encoded query>
            spotify: spotify ? `https://open.spotify.com/search/${spotify.replace(/^spotify:search:/, '')}` : undefined,
            shazam: t.url,
        },
    };
};
