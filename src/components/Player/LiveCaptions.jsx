import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { contentRect } from '../Vod/SubtitleOverlay';

/**
 * Closed captions for live TV.
 *
 * Most channels carry their captions (CEA-608/708) inside the video itself. hls.js reads them
 * and, with renderTextTracksNatively off, hands us the cues, so we draw them ourselves: big,
 * high-contrast text that moves up out of the way of the controls. Subtitle tracks listed in the
 * stream's playlist (WebVTT) come the same way. Safari's own HLS player shows them as the
 * video's text tracks instead, which we read the same way.
 *
 * The player has one CC button, shown only once the channel turns out to have captions (they
 * may take a few seconds to arrive). "On" is remembered, so captions come back on by themselves
 * on the next channel that has them.
 */

export const HLS_CAPTION_CONFIG = { renderTextTracksNatively: false };

const PREF_KEY = 'iptv-live-captions'; // { on, label }
const KEEP_SECS = 120; // cues further behind than this are dropped

const loadPrefs = () => {
    try { return { on: false, label: null, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch { return { on: false, label: null }; }
};
const savePrefs = (prefs) => {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
};

// Caption text: tags removed (WebVTT <i>, <c.x>, <v Name>...), entities decoded
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&lrm;': '', '&rlm;': '', '&quot;': '"', '&#39;': "'" };
const cueText = (cue) => (cue.text || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|nbsp|lrm|rlm|quot|#39);/g, (m) => ENTITIES[m])
    .trim();

const ccLabel = (id, name) => {
    const n = /textTrack(\d)/.exec(id)?.[1];
    // hls.js guesses English/Spanish for CC1/CC2 when the playlist doesn't say: show the channel number instead
    return name && !/^(English|Spanish|Unknown CC)$/.test(name) ? `${name} (CC${n})` : `CC${n}`;
};

/**
 * One stream's captions: the tracks found so far, which one is showing and its cues.
 * attachHls / attachNative return a function that detaches it again.
 */
class CaptionSource {
    constructor(onChange) {
        this.onChange = onChange;
        this.reset();
    }

    reset() {
        this.tracks = []; // [{ id, label, kind: 'cc' | 'sub' | 'native', index?, textTrack? }]
        this.selected = null;
        this.cues = new Map(); // track id -> [cue]
        this.hls = null;
        this.video = null;
    }

    changed() {
        this.onChange();
    }

    addTrack(track) {
        if (this.tracks.some((t) => t.id === track.id)) return;
        this.tracks = [...this.tracks, track];
        this.changed();
    }

    attachHls(hls, video) {
        this.reset();
        this.hls = hls;
        this.video = video;
        const onTracks = (_, { tracks }) => {
            tracks.forEach((t) => {
                if (t.subtitleTrack) {
                    const { id, lang, forced } = t.subtitleTrack;
                    this.addTrack({ id: `sub${id}`, index: id, kind: 'sub', isDefault: !!t.default, forced: !!forced, label: t.label || lang || `Subtitles ${id + 1}` });
                } else if (t.kind === 'captions' && t._id) {
                    this.addTrack({ id: t._id, kind: 'cc', label: ccLabel(t._id, t.closedCaptions?.name || t.label) });
                }
            });
        };
        const onCues = (_, { type, cues, track }) => {
            // Playlist subtitles are named "default" (the playlist's default track) or "subtitles<n>"
            let id = track;
            if (type === 'subtitles') {
                id = track === 'default'
                    ? this.tracks.find((t) => t.kind === 'sub' && t.isDefault)?.id
                    : `sub${/(\d+)$/.exec(track)?.[1]}`;
                if (!id) return;
            }
            const list = this.cues.get(id) || [];
            const now = this.video?.currentTime ?? 0;
            const kept = list.filter((c) => c.end > now - KEEP_SECS);
            cues.forEach((c) => kept.push({ start: c.startTime, end: c.endTime, line: typeof c.line === 'number' ? c.line : 99, text: cueText(c) }));
            this.cues.set(id, kept);
        };
        // hls.js picks the playlist's default subtitles by itself: only download the ones chosen here
        const onSubtitleSwitch = (_, { id }) => {
            const sel = this.tracks.find((t) => t.id === this.selected);
            const wanted = sel?.kind === 'sub' ? sel.index : -1;
            if (id !== wanted) hls.subtitleTrack = wanted;
        };
        hls.on(Hls.Events.NON_NATIVE_TEXT_TRACKS_FOUND, onTracks);
        hls.on(Hls.Events.CUES_PARSED, onCues);
        hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, onSubtitleSwitch);
        return () => {
            hls.off(Hls.Events.NON_NATIVE_TEXT_TRACKS_FOUND, onTracks);
            hls.off(Hls.Events.CUES_PARSED, onCues);
            hls.off(Hls.Events.SUBTITLE_TRACK_SWITCH, onSubtitleSwitch);
            this.reset();
            this.changed();
        };
    }

    // Safari's own HLS player: captions are the video's text tracks
    attachNative(video) {
        this.reset();
        this.video = video;
        const scan = () => {
            Array.from(video.textTracks).forEach((tt, i) => {
                if (tt.kind !== 'captions' && tt.kind !== 'subtitles') return;
                if (!tt.__ccId) tt.__ccId = `native${i}-${tt.label}-${tt.language}`;
                if (this.selected !== tt.__ccId && tt.mode === 'showing') tt.mode = 'disabled'; // we draw them
                this.addTrack({ id: tt.__ccId, kind: 'native', textTrack: tt, label: tt.label || tt.language || `Captions ${i + 1}` });
            });
        };
        video.textTracks.addEventListener('addtrack', scan);
        scan();
        return () => {
            video.textTracks.removeEventListener('addtrack', scan);
            this.tracks.forEach((t) => { if (t.textTrack) t.textTrack.mode = 'disabled'; });
            this.reset();
            this.changed();
        };
    }

    select(id) {
        const track = this.tracks.find((t) => t.id === id) || null;
        this.selected = track ? track.id : null;
        if (this.hls) {
            // Playlist subtitles only download while selected
            this.hls.subtitleTrack = track?.kind === 'sub' ? track.index : -1;
        }
        this.tracks.forEach((t) => {
            if (t.textTrack) t.textTrack.mode = t.id === this.selected ? 'hidden' : 'disabled';
        });
        this.changed();
    }

    /** The lines showing at this moment, top to bottom. */
    linesAt(time) {
        const track = this.tracks.find((t) => t.id === this.selected);
        if (!track) return [];
        if (track.textTrack) {
            return Array.from(track.textTrack.activeCues || [])
                .map((c) => ({ line: typeof c.line === 'number' ? c.line : 99, text: cueText(c) }))
                .filter((c) => c.text)
                .sort((a, b) => a.line - b.line)
                .map((c) => c.text);
        }
        return (this.cues.get(track.id) || [])
            .filter((c) => c.start <= time && time < c.end && c.text)
            .sort((a, b) => a.line - b.line)
            .map((c) => c.text);
    }
}

/**
 * Which track CC turns on: the one picked last time if this channel has it, else the captions
 * in the picture, else the playlist's subtitles (its default first). Forced subtitles only
 * translate the odd foreign line, so they don't count.
 */
const bestTrack = (tracks, label) => {
    const usable = tracks.filter((t) => !t.forced);
    return usable.find((t) => t.label === label)
        || usable.find((t) => t.kind !== 'sub')
        || usable.find((t) => t.isDefault)
        || usable[0]
        || null;
};

/**
 * The player's captions: whether this channel has any, whether they're on, and the remembered
 * choice. While on, a track is shown as soon as one turns up.
 */
export const useLiveCaptions = () => {
    const [, setTick] = useState(0);
    const source = useMemo(() => new CaptionSource(() => setTick((n) => n + 1)), []);
    const [prefs, setPrefs] = useState(loadPrefs);
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;

    const updatePrefs = useCallback((change) => {
        setPrefs((p) => {
            const next = { ...p, ...change };
            savePrefs(next);
            return next;
        });
    }, []);

    const { tracks, selected } = source;
    const best = bestTrack(tracks, prefs.label);
    useEffect(() => {
        if (prefs.on && !selected && best) source.select(best.id);
    }, [prefs.on, selected, best, source]);

    // Does nothing on a channel without captions (there's no button for it either)
    const toggle = useCallback(() => {
        const track = bestTrack(source.tracks, prefsRef.current.label);
        if (!track) return;
        if (prefsRef.current.on) {
            source.select(null);
            updatePrefs({ on: false });
            return;
        }
        source.select(track.id);
        updatePrefs({ on: true, label: track.label });
    }, [source, updatePrefs]);

    return {
        source,
        available: !!best,
        on: prefs.on && !!selected,
        selected,
        toggle,
    };
};

/** Draws the showing captions over the picture, lifted above the controls while they show. */
export const LiveCaptionOverlay = ({ captions, videoRef, lifted }) => {
    const { source, selected } = captions;
    const [lines, setLines] = useState([]);
    const [rect, setRect] = useState(null);

    // Follow playback while a track is showing
    useEffect(() => {
        if (!selected) { setLines([]); return undefined; }
        let frame = 0;
        let lastKey = null;
        const tick = () => {
            const video = videoRef.current;
            if (video) {
                const next = source.linesAt(video.currentTime);
                const key = next.join('\n');
                if (key !== lastKey) { lastKey = key; setLines(next); }
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [selected, source, videoRef]);

    // Where the picture sits, for placing and sizing the text
    useEffect(() => {
        const video = videoRef.current;
        if (!video) return undefined;
        const measure = () => setRect(contentRect(video));
        const observer = new ResizeObserver(measure);
        observer.observe(video);
        video.addEventListener('loadedmetadata', measure);
        measure();
        return () => { observer.disconnect(); video.removeEventListener('loadedmetadata', measure); };
    }, [videoRef]);

    if (!lines.length || !rect || !rect.w) return null;
    const fontSize = Math.max(16, Math.min(56, rect.h * 0.055));
    const lift = lifted ? Math.min(130, rect.outerH * 0.2) : 0;
    return (
        <div
            className="absolute pointer-events-none z-[5] flex flex-col items-center gap-0.5 px-[5%] transition-[bottom] duration-300"
            style={{ left: rect.x, width: rect.w, bottom: rect.outerH - (rect.y + rect.h) + rect.h * 0.06 + lift }}
            aria-hidden="true"
        >
            {lines.map((text, i) => (
                <p
                    key={i}
                    className="text-center text-white font-medium leading-snug px-2.5 py-0.5 rounded bg-black/80 whitespace-pre-line"
                    style={{ fontSize }}
                >
                    {text}
                </p>
            ))}
        </div>
    );
};
