/**
 * Whether a movie or episode file can play in this browser, judged from its file details
 * (mediaInfo) before pressing Play. Mirrors what VodPlayer can do:
 *  - MKV with H.264/HEVC video goes through the MKV engine, which converts Dolby, DTS and
 *    TrueHD audio itself, so only the video format matters there.
 *  - MPEG-TS goes through hls.js (tsVodPlayer), which needs Media Source Extensions.
 *  - Everything else is played by the browser directly, so its audio has to be one the
 *    browser plays (Chrome has no Dolby or DTS).
 *
 * Returns null when it should play (or there's too little to tell), otherwise
 * { level: 'none' | 'silent', reason } where 'none' means it won't play at all and
 * 'silent' means picture without sound.
 *
 * Besides the tracks, `info` may say what was found reaching the file: `blocked` (the page
 * can't load the link at all: an http:// server, on the web version) and `engine: false` (the
 * page may not read the file itself, so the MKV engine can't convert its audio).
 */

let probe;
const video = () => (probe ||= document.createElement('video'));
const mse = (type) => !!window.MediaSource?.isTypeSupported?.(type);
const element = (type) => video().canPlayType(type) !== '';
const supports = (type) => mse(type) || element(type);

const NEVER_CONTAINERS = new Set(['AVI', 'WMV', 'ASF', 'FLV', 'MPG', 'MPEG', 'VOB', 'TS', 'M2TS', 'MTS', 'DIVX', 'XVID', 'RM', 'RMVB', '3GP', 'OGM']);
const NEVER_VIDEO = new Set(['MPEG-2', 'MPEG-4', 'VC-1', 'VFW', 'WMV', 'XVID', 'DIVX', 'MPEG2VIDEO', 'MSMPEG4V3', 'WMV3', 'H.263']);

/** Can the browser decode this video codec (named as mediaInfo names it)? null when unknown. */
const videoSupported = (codec, hdr) => {
    switch (codec) {
        case 'H.264': return true;
        case 'HEVC':
            // 10-bit (HDR) needs Main10; plain HEVC needs Main
            return hdr
                ? supports('video/mp4; codecs="hvc1.2.4.L150.90"') || supports('video/mp4; codecs="hev1.2.4.L150.90"')
                : supports('video/mp4; codecs="hvc1.1.6.L150.90"') || supports('video/mp4; codecs="hev1.1.6.L150.90"');
        case 'AV1': return supports('video/mp4; codecs="av01.0.08M.08"') || supports('video/webm; codecs="av01.0.08M.08"');
        case 'VP9': return supports('video/webm; codecs="vp9"');
        case 'VP8': return supports('video/webm; codecs="vp8"');
        default:
            if (NEVER_VIDEO.has(String(codec || '').toUpperCase())) return false;
            return null;
    }
};

/** Can the browser play this audio codec by itself (no conversion)? */
const audioPlaysNatively = (codec) => {
    switch (codec) {
        case 'AAC': case 'MP3': case 'Opus': case 'Vorbis': case 'FLAC': return true;
        case 'Dolby Digital': return supports('audio/mp4; codecs="ac-3"');
        case 'Dolby Digital Plus': return supports('audio/mp4; codecs="ec-3"');
        case 'ALAC': return element('audio/mp4; codecs="alac"');
        case 'PCM': return false;
        case 'DTS': case 'DTS-HD': case 'Dolby TrueHD': return false;
        default: return null;
    }
};

// Audio the MKV engine converts (or copies) for the browser
const ENGINE_AUDIO = new Set(['AAC', 'FLAC', 'Dolby Digital', 'Dolby Digital Plus', 'DTS', 'DTS-HD', 'PCM', 'Dolby TrueHD']);

export const checkPlayability = (info, ext) => {
    if (!info) return null;
    if (info.blocked) {
        return { level: 'none', reason: 'Its server uses http://, which the web version can\'t load (the desktop app can)', blocked: true };
    }
    const container = String(ext || info.container || '').toUpperCase().replace(/^MATROSKA$/, 'MKV');
    if (NEVER_CONTAINERS.has(container) && !(container === 'TS' && window.MediaSource)) {
        return { level: 'none', reason: `${container} files don't play in web browsers` };
    }

    const v = info.video;
    const canVideo = v ? videoSupported(v.codec, v.hdr) : null;
    if (canVideo === false) {
        const what = v.codec === 'HEVC' ? `${v.hdr ? '10-bit ' : ''}HEVC (H.265)` : v.codec;
        return { level: 'none', reason: `This browser can't decode its ${what} video` };
    }

    const audio = info.audio || [];
    if (!audio.length || audio.every((a) => !a.codec)) return null;
    const viaEngine = container === 'MKV' && !!window.MediaSource && info.engine !== false && (v?.codec === 'H.264' || v?.codec === 'HEVC');
    // The MKV engine can use any track; played directly, the browser uses the default one only
    // (Chrome can't switch audio tracks), so an MP4 with Dolby first and AAC second is silent
    const tracks = viaEngine ? audio : [audio.find((a) => a.isDefault) || audio[0]];
    const playable = tracks.some((a) => audioPlaysNatively(a.codec) || (viaEngine && ENGINE_AUDIO.has(a.codec)));
    if (playable) return null;
    if (tracks.some((a) => audioPlaysNatively(a.codec) === null)) return null; // a format we don't know: let it try
    const names = [...new Set(tracks.map((a) => a.codec))].join(' / ');
    return { level: 'silent', reason: `Its ${names} audio won't play in this browser` };
};

/**
 * The same for the file opened in a browser tab of its own ("Open in new tab"): the browser's
 * own player, which doesn't convert audio and plays the default track only. An http:// link
 * opens there fine. When that link kept this page from reading an MKV's tracks, it's taken to
 * have no sound there: nearly all do (Dolby or DTS audio, in 11 of 12 sampled from a provider).
 */
export const checkInTab = (info, ext) => {
    const container = String(ext || info?.container || '').toUpperCase();
    if (info?.blocked && container === 'MKV' && !info.audio?.some((a) => a.codec)) {
        return { level: 'silent', reason: 'MKV files like this nearly always have Dolby or DTS audio, which a browser tab can\'t play' };
    }
    const check = checkPlayability(info && { ...info, blocked: false, engine: false }, ext);
    return check && { ...check, reason: check.reason.replace('in this browser', 'in a browser tab') };
};

/**
 * Whether none of the file's audio tracks plays in the browser as it is, so it only has sound
 * through the MKV engine's in-browser conversion. That needs the server to let this site read
 * the file, which some don't (PenguPlay's remote MKV copies), so a version with audio the
 * browser plays itself is the safer pick. False when the tracks aren't known.
 */
export const audioNeedsConversion = (info) => {
    const audio = info?.audio || [];
    if (!audio.length || audio.every((a) => !a.codec)) return false;
    return audio.every((a) => audioPlaysNatively(a.codec) === false);
};
