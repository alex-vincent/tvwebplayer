/**
 * Choosing between the files of one title. A media server (Silo) can keep several files under one
 * movie or episode, typically a 4K HEVC/AV1 copy and a 1080p H.264 one. Files look like
 * { fileId, ext, resolution, info? (mediaInfo), codec?, hdr?, size? } (see siloClient).
 */
import { checkPlayability } from './playability';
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

/** "4K · HDR10 · HEVC · 81.8 GB" */
export const fileLabel = (f) => {
    const info = infoOf(f);
    const v = info.video;
    const res = (v?.width || v?.height) ? resolutionLabel(v.width, v.height) : resolutionName(f.resolution);
    return [res, v?.hdr, v?.codec, formatBytes(info.size)].filter(Boolean).join(' · ') || 'File';
};

/** How well this browser should manage the file: 0 plays, 1 without sound, 2 not at all (it may be wrong). */
const playRank = (f) => ({ silent: 1, none: 2 }[checkPlayability(infoOf(f), f.ext)?.level] ?? 0);

/** Whether this browser should play the file, sound or not. */
export const filePlays = (f) => playRank(f) < 2;

/** The server's default (listed first), unless another file plays better in this browser. */
export const defaultFile = (files) => {
    if (!files?.length) return null;
    const best = Math.min(...files.map(playRank));
    return playRank(files[0]) === best ? files[0] : files.find((f) => playRank(f) === best);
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
