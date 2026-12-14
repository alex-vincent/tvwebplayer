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

/**
 * Whether the file should play here, judged from its details: null when it should (or there's too
 * little to tell), else { level: 'none' | 'silent', reason } (see checkPlayability). A file whose
 * server refused to let the page convert its Dolby/DTS audio (soundBlocked, see soundCheck.js)
 * plays without sound.
 */
export const fileCheck = (f) => {
    const check = checkPlayability(infoOf(f), f.ext);
    // Its server converts audio the browser can't play (Silo: see siloClient.startPlayback)
    if (f.serverConverts && (check?.level === 'silent' || (!check && f.soundBlocked))) return null;
    if (check || !f.soundBlocked) return check;
    const names = [...new Set((infoOf(f).audio || []).map((a) => a.codec).filter(Boolean))].join(' / ') || 'Dolby or DTS';
    return { level: 'silent', reason: `Its ${names} audio needs converting, and its server doesn't let the browser do that` };
};

/** How well this browser should manage the file: 0 plays, 1 without sound, 2 not at all (it may be wrong). */
const playRank = (f) => ({ silent: 1, none: 2 }[fileCheck(f)?.level] ?? 0);

/** Whether this browser should play the file, sound or not. */
export const filePlays = (f) => playRank(f) < 2;

/** Whether the file should play here, but without sound. */
export const fileSoundless = (f) => playRank(f) === 1;

/** "4K", "1080p"… from the file's details, else its resolution field. */
const resolutionOf = (f) => {
    const v = infoOf(f).video;
    return (v?.width || v?.height) ? resolutionLabel(v.width, v.height) : resolutionName(f.resolution);
};

/**
 * The file to play: of those that play best in this browser (with sound before without), one in
 * the resolution of the server's default (listed first), else the first. Among those, one whose
 * audio needs no in-browser conversion beats a Dolby/DTS one (its server may not allow the
 * conversion: no sound).
 */
export const defaultFile = (files) => {
    if (!files?.length) return null;
    const best = Math.min(...files.map(playRank));
    const pool = files.filter((f) => playRank(f) === best);
    const sameResolution = pool.filter((f) => resolutionOf(f) === resolutionOf(files[0]));
    const candidates = sameResolution.length ? sameResolution : pool;
    return candidates.find((f) => !audioNeedsConversion(infoOf(f))) || candidates[0];
};

/**
 * An episode's file for a page-wide quality choice ('2160p', '1080p'…): the file in that
 * resolution (the best of them here), else the one this browser plays best. null when the source has no file list.
 */
export const episodeFile = (ep, quality) => {
    const files = ep?.files;
    if (!files?.length) return null;
    return (quality && defaultFile(files.filter((f) => f.resolution === quality))) || defaultFile(files);
};

/** Quality choices for a series, from an episode's files: [{ value: '2160p', label: '4K · HEVC' }]. */
export const qualityOptions = (ep) => {
    const seen = new Set();
    return (ep?.files || []).filter((f) => f.resolution && !seen.has(f.resolution) && seen.add(f.resolution)).map((f) => ({
        value: f.resolution,
        label: [resolutionName(f.resolution), f.hdr && 'HDR', videoCodecName(f.codec)].filter(Boolean).join(' · '),
    }));
};
