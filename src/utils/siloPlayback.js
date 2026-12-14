/**
 * What this browser can play, in the shape Silo's playback API (protocol 3) asks for, so Silo
 * can decide how to send a file: as it is (original_http), repackaged, or converted.
 *
 * The app plays Silo files as they are wherever it can (see siloClient.streamUrl). This is for
 * the files it can't: on an iPhone, any MKV (Safari doesn't open MKV, and the MKV engine needs
 * Media Source Extensions, which iPhones lack). Silo then repackages the file as HLS, which
 * iPhones play natively, copying the video and converting only audio the device can't decode.
 *
 * The detection follows what Silo's own web app declares (the codec and container probes, and
 * the three deliveries). Subtitles aren't offered: the app doesn't show Silo's subtitle tracks
 * in a stream, and without a chosen track Silo sends none.
 */

const supports = (type) => {
    try {
        if (window.MediaSource?.isTypeSupported?.(type)) return true;
    } catch { /* not supported */ }
    try {
        return document.createElement(type.startsWith('audio/') ? 'audio' : 'video').canPlayType(type) !== '';
    } catch {
        return false;
    }
};

const VIDEO = {
    h264: ['video/mp4; codecs="avc1.640028"'],
    hevc: ['video/mp4; codecs="hvc1.1.6.L120.90"', 'video/mp4; codecs="hev1.1.6.L120.90"'],
    av1: ['video/mp4; codecs="av01.0.08M.08"'],
    vp9: ['video/mp4; codecs="vp09.00.10.08"', 'video/webm; codecs="vp9"'],
};
const AUDIO = {
    aac: ['audio/mp4; codecs="mp4a.40.2"', 'video/mp4; codecs="mp4a.40.2"'],
    mp3: ['audio/mpeg'],
    opus: ['audio/mp4; codecs="opus"', 'audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"'],
    vorbis: ['audio/ogg; codecs="vorbis"', 'audio/webm; codecs="vorbis"'],
    flac: ['audio/flac', 'audio/mp4; codecs="flac"'],
    ac3: ['audio/mp4; codecs="ac-3"', 'video/mp4; codecs="ac-3"'],
    eac3: ['audio/mp4; codecs="ec-3"', 'video/mp4; codecs="ec-3"'],
};
const CONTAINERS = {
    mp4: ['video/mp4; codecs="avc1.640028"', 'audio/mp4; codecs="mp4a.40.2"'],
    webm: ['video/webm; codecs="vp9"'],
    mkv: ['video/x-matroska; codecs="avc1.640028"'],
};
// Dolby Vision profiles Silo can send as they are, when the device says it plays them for sure
const DOLBY_VISION = { 5: 'video/mp4; codecs="dvh1.05.06"', 8: 'video/mp4; codecs="dvh1.08.06"' };

const which = (table) => Object.entries(table).filter(([, types]) => types.some(supports)).map(([name]) => name);

/** Whether the page plays HLS itself (Safari, every iPhone browser). */
export const nativeHls = () => {
    try {
        return document.createElement('video').canPlayType('application/vnd.apple.mpegurl') !== '';
    } catch {
        return false;
    }
};

/** Safari (on a Mac, iPad or iPhone), not another browser that names it in its user agent. */
export const isSafari = () => {
    const ua = navigator.userAgent || '';
    return /Safari\//.test(ua) && !/(?:Chrome|Chromium|CriOS|Edg|EdgiOS|OPR|OPiOS|Firefox|FxiOS)\//.test(ua);
};

const formFactor = () => {
    const ua = (navigator.userAgent || '').toLowerCase();
    if (/\b(smart-?tv|smarttv|googletv|appletv|hbbtv|netcast|webos|tizen)\b/.test(ua)) return 'tv';
    if (/\b(ipad|tablet)\b/.test(ua) || (/macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'tablet';
    if (/\b(iphone|ipod|android.*mobile|mobile)\b/.test(ua)) return 'phone';
    return 'desktop';
};

const hdrScreen = () => {
    try {
        return matchMedia('(dynamic-range: high)').matches || matchMedia('(video-dynamic-range: high)').matches;
    } catch {
        return false;
    }
};

/**
 * { client_capabilities, client_playback_context } for POST /playback/start and replan.
 * `hlsWithoutNative`: whether hls.js can play HLS here when the browser can't by itself.
 */
export const siloClientDescription = ({ hlsWithoutNative = false } = {}) => {
    const video = which(VIDEO);
    const audio = which(AUDIO);
    const containers = which(CONTAINERS);
    const dvProfiles = Object.entries(DOLBY_VISION)
        .filter(([, type]) => { try { return document.createElement('video').canPlayType(type) === 'probably'; } catch { return false; } })
        .map(([profile]) => Number(profile));
    const hdr = hdrScreen();
    const hdr10 = hdr && video.includes('hevc') && supports('video/mp4; codecs="hvc1.2.4.L150.90"');
    const hdrDetails = {
        hdr10,
        hdr10_plus: false,
        hlg: false,
        dolby_vision_profiles: hdr ? dvProfiles : [],
        dolby_vision_profile_levels: hdr ? dvProfiles.map((profile) => ({ profile, max_level: 6, ...(profile === 8 ? { bl_compatibility_ids: [1] } : {}) })) : [],
    };
    const noHdr = { hdr10: false, hdr10_plus: false, hlg: false, dolby_vision_profiles: [], dolby_vision_profile_levels: [] };
    const bitDepths = supports('video/mp4; codecs="avc1.6e0028"') ? [8, 10] : [8];
    const noSubtitles = { embedded_text: false, sidecar_text: false, ass_styling: false, embedded_bitmap: false, sidecar_bitmap: false, font_attachments: false };
    const hls = nativeHls() || hlsWithoutNative;
    const delivery = (overrides) => ({
        enabled: true,
        supported_on_device: true,
        containers,
        video_codecs: video,
        audio_decode_codecs: audio,
        audio_passthrough_codecs: [],
        hdr_details: hdrDetails,
        subtitles: noSubtitles,
        features: [],
        auth_header_refresh: false,
        validated_claims: [],
        transformations: [],
        ...overrides,
    });
    const userAgent = (navigator.userAgent || '').trim().slice(0, 128);
    return {
        client_capabilities: {
            video_evidence: 'declared',
            audio_evidence: 'declared',
            codecs_video: video,
            codecs_video_hardware: video,
            codecs_audio: audio,
            containers,
            max_resolution: '2160p',
            hdr: hdr10 || hdrDetails.dolby_vision_profiles.length > 0,
            hdr_details: hdrDetails,
            ...(video.includes('h264') ? { video_decode: [{ codec: 'h264', bit_depths: bitDepths, hardware: false }] } : {}),
        },
        client_playback_context: {
            protocol_version: 3,
            form_factor: formFactor(),
            app_version: '1.0.0',
            device: { platform: 'web', ...(userAgent ? { platform_details: { user_agent: userAgent } } : {}) },
            output: { hdr_details: hdrDetails },
            deliveries: {
                // The file as it is: what the player does by itself already, offered so Silo can
                // pick it when the browser turns out to play the file after all
                original_http: delivery({ hdr_details: noHdr }),
                // A repackaged file in one piece can't be sought in without asking Silo again: HLS instead
                progressive: delivery({ enabled: false, supported_on_device: false, failure_reason: 'client_prefers_hls' }),
                hls: delivery({
                    supported_on_device: hls,
                    ...(hls ? {} : { failure_reason: 'media_source_extensions_unavailable' }),
                    containers: ['hls'],
                }),
            },
        },
    };
};
