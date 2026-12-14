/**
 * File details for a movie or episode, in one shape whatever the source:
 *   { size, container, bitrateKbps, durationSecs,
 *     video: { width, height, codec, hdr } | null,
 *     audio: [{ language, label, isDefault }],
 *     subtitles: [{ language, label, forced, hearingImpaired }] }
 * Plus formatting helpers for the detail pages.
 */
import { languageLabel } from './mkvSubtitles';

export const formatBytes = (bytes) => {
    if (!bytes || bytes < 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = bytes;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};

export const formatBitrate = (kbps) => (!kbps ? '' : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${Math.round(kbps)} kb/s`);

/** "4K", "1080p", "720p", "SD" from the picture size. */
export const resolutionLabel = (width, height) => {
    if (!width && !height) return '';
    const w = width || 0;
    const h = height || 0;
    if (w >= 3200 || h >= 1800) return '4K';
    if (w >= 2200 || h >= 1300) return '1440p';
    if (w >= 1600 || h >= 900) return '1080p';
    if (w >= 1100 || h >= 650) return '720p';
    return 'SD';
};

export const channelsLabel = (n) => ({ 1: 'Mono', 2: 'Stereo', 3: '2.1', 6: '5.1', 7: '6.1', 8: '7.1' }[n] || (n ? `${n} ch` : ''));

const VIDEO_CODECS = {
    hevc: 'HEVC', h265: 'HEVC', 'v_mpegh/iso/hevc': 'HEVC', hvc1: 'HEVC', hev1: 'HEVC',
    h264: 'H.264', avc: 'H.264', avc1: 'H.264', 'v_mpeg4/iso/avc': 'H.264',
    av1: 'AV1', v_av1: 'AV1', vp9: 'VP9', v_vp9: 'VP9', vp8: 'VP8', v_vp8: 'VP8',
    mpeg2video: 'MPEG-2', 'v_mpeg2': 'MPEG-2', mpeg4: 'MPEG-4', 'v_mpeg4/iso/asp': 'MPEG-4', vc1: 'VC-1', 'v_ms/vfw/fourcc': 'VFW',
};
const AUDIO_CODECS = {
    aac: 'AAC', a_aac: 'AAC', ac3: 'Dolby Digital', a_ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', a_eac3: 'Dolby Digital Plus',
    truehd: 'Dolby TrueHD', a_truehd: 'Dolby TrueHD', dts: 'DTS', a_dts: 'DTS', 'dts-hd': 'DTS-HD', dca: 'DTS',
    flac: 'FLAC', a_flac: 'FLAC', opus: 'Opus', a_opus: 'Opus', vorbis: 'Vorbis', a_vorbis: 'Vorbis',
    mp3: 'MP3', 'a_mpeg/l3': 'MP3', pcm: 'PCM', 'a_pcm/int/lit': 'PCM', alac: 'ALAC',
};
export const videoCodecName = (c) => VIDEO_CODECS[String(c || '').toLowerCase()] || (c ? String(c).toUpperCase() : '');
export const audioCodecName = (c) => {
    const key = String(c || '').toLowerCase();
    return AUDIO_CODECS[key] || AUDIO_CODECS[key.replace(/^a_/, '')] || (c ? String(c).toUpperCase() : '');
};

/**
 * A track title that already names the format ("DTS-HD MA 5.1", "TrueHD Atmos 7.1") beats a
 * generic one; a standard's name ("ATSC A/52B (AC-3, E-AC-3)", from MediaInfo) or a bare codec
 * id ("E-AC-3") doesn't: the codec and channels say it better ("Dolby Digital Plus 5.1").
 */
const SPEC_NAME = /ATSC|A\/52|^\s*\(?e?-?ac-?3\)?\s*$/i;
const looksLikeFormat = (title) => !SPEC_NAME.test(title || '') && /dts|dolby|truehd|atmos|ac-?3|aac|flac|opus|pcm|\d\.\d/i.test(title || '');

const audioLabel = ({ codec, channels, title, profile }) => {
    if (looksLikeFormat(title)) return title.trim();
    const name = audioCodecName(codec);
    let format = name;
    if (profile && /ma|hd|x|atmos/i.test(profile) && !name.includes(profile)) {
        // A profile may name the codec already ("Dolby Digital Plus + Dolby Atmos"): then it's the whole name
        format = name && profile.toLowerCase().includes(name.toLowerCase()) ? profile : `${name} ${profile}`;
    }
    format = format.replace(/\s*\+\s*Dolby Atmos/i, ' Atmos'); // "Dolby Digital Plus Atmos", "Dolby TrueHD Atmos"
    return [format, channelsLabel(channels)].filter(Boolean).join(' ');
};

const subtitleEntry = ({ language, title, forced, hearingImpaired }) => {
    const lang = languageLabel(language) || '';
    const name = (title || '').trim();
    let label = name && lang && !name.toLowerCase().includes(lang.toLowerCase()) ? `${lang} (${name})` : name || lang || 'Unknown';
    if (hearingImpaired && !/sdh|hearing/i.test(label)) label += ' (SDH)';
    if (forced && !/forced/i.test(label)) label += ' (Forced)';
    return { language, label, forced: !!forced, hearingImpaired: !!hearingImpaired };
};

/** From a Matroska header read by mkvMsePlayer.readMkvHeader. */
export const fromMkvHeader = (header, size) => {
    const video = header.tracks.find((t) => t.type === 1);
    const audio = header.tracks.filter((t) => t.type === 2);
    const subs = header.tracks.filter((t) => t.type === 17);
    const durationSecs = header.duration || null;
    return {
        size: size || null,
        container: 'MKV',
        durationSecs,
        bitrateKbps: size && durationSecs ? Math.round((size * 8) / durationSecs / 1000) : null,
        video: video ? {
            width: video.width, height: video.height, codec: videoCodecName(video.codec),
            hdr: video.dolbyVision ? 'Dolby Vision' : video.transfer === 16 ? 'HDR10' : video.transfer === 18 ? 'HLG' : null,
        } : null,
        audio: audio.map((t) => ({ language: t.language, codec: audioCodecName(t.codec), label: audioLabel({ codec: t.codec, channels: t.channels, title: t.name }), isDefault: t.isDefault })),
        subtitles: subs.map((t) => subtitleEntry({ language: t.language, title: t.name, forced: t.forced, hearingImpaired: /sdh/i.test(t.name || '') })),
    };
};

/**
 * From what an Xtream provider says about a movie or episode (get_vod_info's `info`, an
 * episode's `info`): ffprobe's first video and audio streams, when the panel has probed the
 * file ({ video: { codec_name, width, height, color_transfer }, audio: { codec_name, channels,
 * tags: { language } }, bitrate }). Only the first audio track is known. null when it hasn't.
 */
export const fromXtream = (raw, ext) => {
    const one = (x) => (Array.isArray(x) ? x[0] : x);
    const v = one(raw?.video);
    const a = one(raw?.audio);
    if (!v?.codec_name && !a?.codec_name) return null;
    const transfer = String(v?.color_transfer || '');
    return {
        size: null,
        container: ext ? String(ext).toUpperCase() : null,
        durationSecs: Number(raw.duration_secs) || null,
        bitrateKbps: Number(raw.bitrate) || null,
        video: v?.codec_name ? {
            width: Number(v.width) || null, height: Number(v.height) || null, codec: videoCodecName(v.codec_name),
            hdr: /smpte2084/i.test(transfer) ? 'HDR10' : /arib-std-b67/i.test(transfer) ? 'HLG' : null,
        } : null,
        audio: a?.codec_name ? [{
            language: a.tags?.language, isDefault: true, codec: audioCodecName(a.codec_name),
            label: audioLabel({ codec: a.codec_name, channels: Number(a.channels) || null, title: a.tags?.title, profile: a.profile }),
        }] : [],
        subtitles: [],
    };
};

/** From a Jellyfin MediaSource. */
export const fromJellyfin = (source) => {
    const streams = source?.MediaStreams || [];
    const v = streams.find((s) => s.Type === 'Video');
    const range = String(v?.VideoRangeType || v?.VideoRange || '');
    return {
        size: source?.Size || null,
        container: String(source?.Container || '').split(',')[0].toUpperCase() || null,
        durationSecs: source?.RunTimeTicks ? Math.round(source.RunTimeTicks / 1e7) : null,
        bitrateKbps: source?.Bitrate ? Math.round(source.Bitrate / 1000) : null,
        video: v ? {
            width: v.Width, height: v.Height, codec: videoCodecName(v.Codec),
            hdr: /dovi|dolby/i.test(range) ? 'Dolby Vision' : /hdr10plus/i.test(range) ? 'HDR10+' : /hdr10|pq/i.test(range) ? 'HDR10' : /hlg/i.test(range) ? 'HLG' : null,
        } : null,
        audio: streams.filter((s) => s.Type === 'Audio').map((s) => ({
            language: s.Language, isDefault: s.IsDefault, codec: audioCodecName(s.Codec),
            label: audioLabel({ codec: s.Codec, channels: s.Channels, title: s.Title, profile: s.Profile }),
        })),
        subtitles: streams.filter((s) => s.Type === 'Subtitle').map((s) => subtitleEntry({
            language: s.Language, title: s.Title, forced: s.IsForced, hearingImpaired: s.IsHearingImpaired,
        })),
    };
};

/** From a Silo FileVersion (/catalog/items/{id}/versions). */
export const fromSilo = (version) => {
    const v = version?.video_tracks?.[0];
    const width = v?.width;
    const height = v?.height;
    const range = String(v?.video_range_type || v?.video_range || v?.color_transfer || '');
    return {
        size: version?.file_size || null,
        container: String(version?.container || '').split(',')[0].replace(/^matroska.*/i, 'mkv').toUpperCase() || null,
        durationSecs: version?.duration || null,
        bitrateKbps: version?.bitrate || null,
        video: v || version?.codec_video ? {
            width, height, codec: videoCodecName(v?.codec || version?.codec_video),
            hdr: v?.dolby_vision || v?.dv_profile ? 'Dolby Vision'
                : v?.hdr10_plus ? 'HDR10+'
                : /hlg|arib/i.test(range) ? 'HLG'
                : /pq|hdr|smpte2084/i.test(range) || version?.hdr ? 'HDR10' : null,
        } : null,
        audio: (version?.audio_tracks || []).map((a) => ({
            language: a.language, isDefault: a.default, codec: audioCodecName(a.codec),
            label: audioLabel({ codec: a.codec, channels: a.channels, title: a.title || a.embedded_title, profile: a.profile }),
        })),
        subtitles: (version?.subtitle_tracks || []).map((s) => subtitleEntry({
            language: s.language, title: s.title || s.embedded_title, forced: s.forced, hearingImpaired: s.hearing_impaired,
        })),
    };
};
