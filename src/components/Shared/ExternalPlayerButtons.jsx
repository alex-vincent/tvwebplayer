import React, { useState } from 'react';
import { ExternalLink, Copy, Check, Loader2 } from 'lucide-react';
import { devicePlatform, vlcAppLink, downloadPlaylist } from '../../utils/externalPlayer';

/**
 * Ways to watch something outside the browser, when it can't play here.
 *
 * Phones and tablets: "Open in VLC" opens the VLC app with the stream.
 * Computers (browsers can't start desktop apps):
 *  - live channels: "Open in VLC" saves a one-line .m3u that opens in VLC
 *  - movies/episodes ('file'): the file's own link, to paste into VLC or open in a new tab
 *
 * url, or getUrl() for links fetched on demand (short-lived links, pages before playing).
 * onBeforeOpen: stop playback here first (providers often allow one stream at a time).
 * light: white primary button, for when it's the main action.
 * tabProblem: why the file won't play properly in a browser tab (e.g. no sound): "Open in new
 * tab" is turned off, saying so.
 */
const ExternalPlayerButtons = ({ url, getUrl, title, kind = 'live', onBeforeOpen, light = false, tabProblem = null, className = '' }) => {
    const [state, setState] = useState(null); // 'file' | 'copied'
    const [busy, setBusy] = useState(false);
    const platform = devicePlatform();
    const desktop = platform === 'desktop';
    const disabled = (!url && !getUrl) || busy;

    const flash = (value) => {
        setState(value);
        setTimeout(() => setState((s) => (s === value ? null : s)), value === 'copied' && !desktop ? 2000 : 6000);
    };

    const withUrl = async (e, action) => {
        e.stopPropagation();
        let link = url;
        if (!link && getUrl) {
            setBusy(true);
            try { link = await getUrl(); } catch { link = null; } finally { setBusy(false); }
        }
        // Stream links come from the provider (a Stalker portal's `cmd`, a server's download link):
        // only ever open web addresses, never javascript: or other schemes
        if (link && /^https?:\/\//i.test(link)) action(link);
    };

    const openApp = (e) => withUrl(e, (link) => {
        onBeforeOpen?.();
        const app = vlcAppLink(link, title, platform);
        if (app) window.location.href = app;
        else { downloadPlaylist(link, title); flash('file'); }
    });

    const copy = (e) => withUrl(e, (link) => navigator.clipboard?.writeText(link).then(() => flash('copied')));

    const openTab = (e) => withUrl(e, (link) => {
        onBeforeOpen?.();
        window.open(link, '_blank', 'noopener');
    });

    const primary = `inline-flex items-center gap-2 rounded-lg font-semibold transition disabled:opacity-50 ${light
        ? 'px-4 py-2 text-sm bg-white text-black hover:bg-white/90'
        : 'px-3 py-1.5 text-xs bg-white/15 text-white hover:bg-white/25'}`;
    const secondary = `inline-flex items-center gap-1.5 rounded-lg font-medium transition disabled:opacity-50 bg-white/15 text-white hover:bg-white/25 ${light ? 'px-3.5 py-2 text-sm' : 'px-3 py-1.5 text-xs'}`;
    const copyIcon = busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
        : state === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />;
    const fileOnDesktop = desktop && kind === 'file';

    return (
        <div className={`flex flex-col items-center gap-2 ${className}`}>
            <div className="flex flex-wrap justify-center gap-2">
                {fileOnDesktop ? (
                    <>
                        <button onClick={copy} disabled={disabled} className={primary}
                            title="Copy the video's link (it includes your login). In VLC: Media › Open Network Stream, then paste.">
                            {copyIcon}
                            {state === 'copied' ? 'Link copied' : 'Copy link for VLC'}
                        </button>
                        <button onClick={openTab} disabled={disabled || !!tabProblem} className={`${secondary} disabled:cursor-not-allowed`}
                            title={tabProblem ? `Won't work in a browser tab: ${tabProblem}` : 'Open the video\'s link in a new tab'}>
                            <ExternalLink size={14} aria-hidden="true" /> Open in new tab
                        </button>
                    </>
                ) : (
                    <>
                        <button onClick={openApp} disabled={disabled} className={primary}
                            title={desktop ? 'Saves a small playlist file: open it to play in VLC (or your default video player)' : 'Opens this in the VLC app'}>
                            {busy ? <Loader2 size={light ? 16 : 14} className="animate-spin" aria-hidden="true" /> : <ExternalLink size={light ? 16 : 14} aria-hidden="true" />}
                            Open in VLC
                        </button>
                        <button onClick={copy} disabled={disabled} className={secondary}
                            title="Copy the stream link (it includes your login). In VLC: Media › Open Network Stream.">
                            {state === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                            {state === 'copied' ? 'Copied' : 'Copy link'}
                        </button>
                    </>
                )}
            </div>
            {state === 'file' && (
                <p role="status" className="text-xs text-white/70 max-w-xs text-center">Saved a playlist file: open it and it plays in VLC.</p>
            )}
            {state === 'copied' && fileOnDesktop && (
                <p role="status" className="text-xs text-white/70 max-w-xs text-center">In VLC, choose Media › Open Network Stream and paste it.</p>
            )}
        </div>
    );
};

export default ExternalPlayerButtons;
