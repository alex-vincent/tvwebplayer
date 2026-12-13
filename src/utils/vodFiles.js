/**
 * Choosing between the files of one title. A media server can keep several files under one
 * movie or episode: Silo typically a 4K HEVC/AV1 copy and a 1080p H.264 one, PenguPlay (Jellyfin
 * media sources) MKV, HLS and MP4 copies. Files look like
 * { fileId, ext, resolution, info? (mediaInfo), codec?, hdr?, size? } (see siloClient).
 */
import { checkPlayability, audioNeedsConversion } from './playability';
import { formatBytes, resolutionLabel, videoCodecName } from './mediaInfo';

/** '2160p' → '4K', '1080p' → '1080p' */
export const resolutionName = (res) => {
    const r = String(res || '').toLowerCase();
    if (r === '2160p' || r === '4k' || r === 'uhd') return '4K';
    if (r === '480p' || r === '576p' || r === 'sd') return 'SD';
    return res || '';
};

// Episode files come with a summary only (no track list): enough to judge the video
const summaryInfo = (f) => ({
    size: f.size || null,
    container: String(f.ext || '').toUpperCase() || null,
    video: f.codec ? { codec: videoCodecName(f.codec), hdr: f.hdr ? 'HDR' : null } : null,
    audio: [],
    subtitles: [],
});

const infoOf = (f) => f.info || summaryInfo(f);

/** "4K · HDR10 · HEVC · 81.8 GB" (a Stremio addon's stream names its addon too: see stremio.js) */
export const fileLabel = (f) => {
    if (f.label) return f.label;
    const info = infoOf(f);
    const v = info.video;
    const res = (v?.width || v?.height) ? resolutionLabel(v.width, v.height) : resolutionName(f.resolution);
    return [res, v?.hdr, v?.codec, formatBytes(info.size)].filter(Boolean).join(' · ') || 'File';
};

/** How well this browser should manage the file: 0 plays, 1 without sound, 2 not at all (it may be wrong). */
const playRank = (f) => ({ silent: 1, none: 2 }[checkPlayability(infoOf(f), f.ext)?.level] ?? 0);

/** Whether this browser should play the file, sound or not. */
export const filePlays = (f) => playRank(f) < 2;

/** "4K", "1080p"… from the file's details, else its resolution field. */
const resolutionOf = (f) => {
    const v = infoOf(f).video;
    return (v?.width || v?.height) ? resolutionLabel(v.width, v.height) : resolutionName(f.resolution);
};

/**
 * The server's default (listed first), unless another file plays better in this browser. Among
 * files that play equally well, one in the same resolution whose audio needs no in-browser
 * conversion beats a Dolby/DTS one (its server may not allow the conversion: no sound).
 */
export const defaultFile = (files) => {
    if (!files?.length) return null;
    const best = Math.min(...files.map(playRank));
    const pool = files.filter((f) => playRank(f) === best);
    const first = pool[0];
    if (!audioNeedsConversion(infoOf(first))) return first;
    return pool.find((f) => !audioNeedsConversion(infoOf(f)) && resolutionOf(f) === resolutionOf(first)) || first;
};

/**
 * An episode's file for a page-wide quality choice ('2160p', '1080p'…): the file in that
 * resolution, else the one this browser plays best. null when the source has no file list.
 */
export const episodeFile = (ep, quality) => {
    const files = ep?.files;
    if (!files?.length) return null;
    return (quality && files.find((f) => f.resolution === quality)) || defaultFile(files);
};

/** Quality choices for a series, from an episode's files: [{ value: '2160p', label: '4K · HEVC' }]. */
export const qualityOptions = (ep) => {
    const seen = new Set();
    return (ep?.files || []).filter((f) => f.resolution && !seen.has(f.resolution) && seen.add(f.resolution)).map((f) => ({
        value: f.resolution,
        label: [resolutionName(f.resolution), f.hdr && 'HDR', videoCodecName(f.codec)].filter(Boolean).join(' · '),
    }));
};
