/**
 * Audio codec support checks for HLS playback.
 *
 * Many 4K/sports IPTV channels use Dolby Digital (AC-3) or Dolby Digital Plus (E-AC-3)
 * audio. Chrome and Firefox can't decode these in web players (Media Source Extensions);
 * Safari and Microsoft Edge on Windows usually can. hls.js silently drops unsupported
 * AC-3 audio, so the player detects it and tells the user instead of playing in silence.
 */

const getMediaSource = () =>
    (typeof window !== 'undefined' && (window.ManagedMediaSource || window.MediaSource)) || null;

/** True if the browser can play this audio codec (e.g. "mp4a.40.2", "ac-3", "ec-3"). */
export const isAudioCodecSupported = (codec) => {
    if (!codec) return true; // unknown: assume playable
    const MediaSource = getMediaSource();
    if (!MediaSource) return false;
    const normalized = codec.toLowerCase() === 'ac3' ? 'ac-3' : codec.toLowerCase() === 'eac3' ? 'ec-3' : codec;
    return MediaSource.isTypeSupported(`audio/mp4; codecs="${normalized}"`);
};

const CODEC_NAMES = {
    'ac-3': 'Dolby Digital (AC-3)',
    'ec-3': 'Dolby Digital Plus (E-AC-3)',
    opus: 'Opus',
    flac: 'FLAC',
};

/** Human-readable codec name. */
export const describeAudioCodec = (codec) => {
    if (!codec) return 'an unsupported format';
    const key = codec.toLowerCase().replace(/^ac3$/, 'ac-3').replace(/^eac3$/, 'ec-3');
    return CODEC_NAMES[key] || codec;
};

/** Pull the codec out of a mime type like 'audio/mp4;codecs="ac-3"'. */
export const codecFromMimeType = (mimeType = '') => mimeType.match(/codecs="?([^",]+)/)?.[1] || null;
