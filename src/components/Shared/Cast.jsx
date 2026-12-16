import React from 'react';
import { Cast, Loader2, AlertTriangle } from 'lucide-react';
import { stopCasting } from '../../utils/cast';

/**
 * The player's cast button: shown only when Chrome finds a Chromecast on the network.
 * cast: what useCasting returns.
 */
export const CastButton = ({ cast, size = 22 }) => {
    if (!cast.available && !cast.casting) return null;
    const label = cast.casting ? `Playing on ${cast.device}` : 'Cast to TV';
    return (
        <button
            onClick={(e) => { e.stopPropagation(); cast.start(); }}
            aria-label={label}
            title={label}
            className={`p-2 rounded-full transition hover:bg-white/10 ${cast.casting ? 'text-tv-accent-media bg-white/10' : 'text-white/80 hover:text-white'}`}
        >
            <Cast size={size} />
        </button>
    );
};

const castErrorMessage = (device) => `${device} couldn't play this. Its format may not be supported there.`;

/** What the mini player's bar shows while this is on the TV. */
export const castStatus = (cast) => ({
    playing: !cast.remote.paused,
    buffering: cast.remote.loading && !cast.error,
    error: cast.error ? castErrorMessage(cast.device) : null,
    muted: cast.remote.muted,
    volume: cast.remote.volume,
});

/** Over the picture while it plays on the TV (the controls below work on the TV). */
export const CastingOverlay = ({ cast, mini, image }) => {
    if (!cast.casting) return null;
    if (mini) {
        return (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70 pointer-events-none" title={`Playing on ${cast.device}`}>
                <Cast size={18} className="text-white/90" aria-hidden="true" />
            </div>
        );
    }
    return (
        <div className="absolute inset-0 flex items-center justify-center p-6 bg-black/85 video-round overflow-hidden pointer-events-none">
            {image && <img src={image} alt="" className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm" />}
            <div className="relative flex flex-col items-center gap-3 text-center text-white max-w-md">
                {cast.error ? (
                    <>
                        <AlertTriangle size={36} className="text-amber-400" aria-hidden="true" />
                        <p role="alert" className="text-sm">{castErrorMessage(cast.device)}</p>
                        <button
                            onClick={(e) => { e.stopPropagation(); stopCasting(); }}
                            className="pointer-events-auto mt-1 px-4 py-2 rounded-lg bg-white text-black text-sm font-medium hover:bg-white/90"
                        >
                            Stop casting and play here
                        </button>
                    </>
                ) : (
                    <>
                        {cast.remote.loading
                            ? <Loader2 size={40} className="animate-spin text-white/80" aria-hidden="true" />
                            : <Cast size={40} className="text-white/80" aria-hidden="true" />}
                        <p className="text-xs uppercase tracking-wide text-white/60">Playing on</p>
                        <p className="text-lg sm:text-xl font-semibold -mt-2">{cast.device}</p>
                        <button
                            onClick={(e) => { e.stopPropagation(); stopCasting(); }}
                            className="pointer-events-auto mt-1 px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-sm font-medium hover:bg-white/20"
                        >
                            Stop casting
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};
