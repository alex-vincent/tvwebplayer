/**
 * Handing a stream to an outside player (VLC) when the browser can't play it.
 *
 * - Android: an intent that opens VLC (or its Play Store page when it isn't installed)
 * - iPhone / iPad: VLC for iOS's x-callback link
 * - Computers: a one-line .m3u playlist download, which opens in VLC or the default player
 *   (browsers can't start desktop apps directly)
 */

export const devicePlatform = () => {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return 'android';
    // iPads report themselves as Macs; touch support gives them away
    if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    return 'desktop';
};

/** A link that opens the VLC app with this stream, or null where there's no such link (computers). */
export const vlcAppLink = (url, title = '', platform = devicePlatform()) => {
    const m = /^(https?):\/\/(.+)$/i.exec(url || '');
    if (!m) return null;
    if (platform === 'android') {
        // The stream URL comes from the provider. Drop any #fragment (a server never sees it anyway):
        // its own "#Intent;…;end" would be read before ours and could open a different app
        const rest = m[2].split('#')[0];
        if (!rest) return null;
        const name = title ? `S.title=${encodeURIComponent(title)};` : '';
        return `intent://${rest}#Intent;scheme=${m[1].toLowerCase()};package=org.videolan.vlc;type=video/*;${name}end`;
    }
    if (platform === 'ios') return `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(url)}`;
    return null;
};

const fileName = (title) => (title || 'stream').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'stream';

/** Saves a one-item .m3u playlist for the stream. */
export const downloadPlaylist = (url, title) => {
    const body = `#EXTM3U\n#EXTINF:-1,${(title || 'Stream').replace(/[\r\n]+/g, ' ')}\n${url}\n`;
    const href = URL.createObjectURL(new Blob([body], { type: 'audio/x-mpegurl' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = `${fileName(title)}.m3u`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
};

/** Opens the stream in VLC. Returns 'app' (handed to the VLC app) or 'file' (playlist downloaded). */
export const openInExternalPlayer = (url, title) => {
    const link = vlcAppLink(url, title);
    if (link) {
        window.location.href = link;
        return 'app';
    }
    downloadPlaylist(url, title);
    return 'file';
};
