import React, { useState } from 'react';
import { ExternalLink, Copy, Check } from 'lucide-react';
import { openInExternalPlayer, devicePlatform } from '../../utils/externalPlayer';

/**
 * "Open in VLC" and "Copy link" for streams the browser can't play.
 * onBeforeOpen: stop playback here first (providers often allow one stream at a time).
 * light: white primary button, for when it's the main action of an error message.
 */
const ExternalPlayerButtons = ({ url, title, onBeforeOpen, light = false, className = '' }) => {
    const [state, setState] = useState(null); // 'file' | 'copied'
    const desktop = devicePlatform() === 'desktop';
    const disabled = !url;

    const flash = (value) => {
        setState(value);
        setTimeout(() => setState((s) => (s === value ? null : s)), value === 'file' ? 6000 : 2000);
    };

    const open = (e) => {
        e.stopPropagation();
        onBeforeOpen?.();
        if (openInExternalPlayer(url, title) === 'file') flash('file');
    };

    const copy = (e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(url).then(() => flash('copied'));
    };

    return (
        <div className={`flex flex-col items-center gap-2 ${className}`}>
            <div className="flex flex-wrap justify-center gap-2">
                <button
                    onClick={open}
                    disabled={disabled}
                    title={desktop
                        ? 'Downloads a small playlist file: open it to play in VLC (or your default video player)'
                        : 'Opens this in the VLC app'}
                    className={`inline-flex items-center gap-2 rounded-lg font-semibold transition disabled:opacity-50 ${light
                        ? 'px-4 py-2 text-sm bg-white text-black hover:bg-white/90'
                        : 'px-3 py-1.5 text-xs bg-white/15 text-white hover:bg-white/25'}`}
                >
                    <ExternalLink size={light ? 16 : 14} aria-hidden="true" />
                    Open in VLC
                </button>
                <button
                    onClick={copy}
                    disabled={disabled}
                    title="Copy the stream link (it includes your provider login). In VLC: Media › Open Network Stream."
                    className={`inline-flex items-center gap-1.5 rounded-lg font-medium transition disabled:opacity-50 bg-white/15 text-white hover:bg-white/25 ${light ? 'px-3.5 py-2 text-sm' : 'px-3 py-1.5 text-xs'}`}
                >
                    {state === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    {state === 'copied' ? 'Copied' : 'Copy link'}
                </button>
            </div>
            {state === 'file' && (
                <p role="status" className="text-xs text-white/70 max-w-xs text-center">
                    Downloaded a playlist file: open it and it plays in VLC.
                </p>
            )}
        </div>
    );
};

export default ExternalPlayerButtons;
