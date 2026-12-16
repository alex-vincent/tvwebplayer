const KEY = 'iptv-video-volume';

let volume = null; // read from storage once, then kept here (which also covers storage being unavailable)

/** The volume video starts at, Live TV and movies alike: wherever it was last left. Mute isn't remembered. */
export const savedVolume = () => {
    if (volume == null) {
        let v = NaN;
        try { v = parseFloat(localStorage.getItem(KEY)); } catch { /* storage unavailable */ }
        volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
    }
    return volume;
};

export const saveVolume = (v) => {
    if (v === volume) return; // volumechange also fires for mute
    volume = v;
    try { localStorage.setItem(KEY, String(v)); } catch { /* storage unavailable: lasts for this visit */ }
};
