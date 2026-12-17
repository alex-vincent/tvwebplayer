import { useEffect } from 'react';

/**
 * The pop-out player (picture-in-picture): the video in a small window over other apps, the
 * phone's home screen included.
 *
 * Android and computers: Chrome can pop it out by itself when you leave the page (see useAutoPip).
 * iPhone and iPad: Safari only does that from its own fullscreen player, so otherwise it takes a
 * tap on the button first. Sites opened from a home screen icon can't pop out there at all, and
 * the button doesn't show.
 */

export const pipSupported = typeof document !== 'undefined' && !!document.pictureInPictureEnabled;

/** Pops the video out, or puts it back. Call it straight from a tap or click: browsers insist on one. */
export const togglePip = async (video) => {
    try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video?.requestPictureInPicture();
    } catch { /* not available for this video */ }
};

/**
 * Lets the browser pop the playing video out when you leave the page for another tab or app. The
 * browser decides whether to (it has to be playing with sound, and the visitor can turn it off
 * for the site), and puts it back when you return.
 */
export const useAutoPip = (videoRef) => {
    useEffect(() => {
        if (!pipSupported || !navigator.mediaSession) return undefined;
        const set = (handler) => {
            try { navigator.mediaSession.setActionHandler('enterpictureinpicture', handler); } catch { /* unsupported action */ }
        };
        set(() => {
            const video = videoRef.current;
            if (video && !video.paused && !document.pictureInPictureElement) video.requestPictureInPicture().catch(() => {});
        });
        return () => set(null);
    }, [videoRef]);
};
