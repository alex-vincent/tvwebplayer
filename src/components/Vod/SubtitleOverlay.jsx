import React, { useEffect, useRef, useState } from 'react';
import { decodePgsObject } from '../../utils/mkvSubtitles';

/** Where the picture actually sits inside the <video> element (object-fit: contain). */
export const contentRect = (video) => {
    const w = video.clientWidth;
    const h = video.clientHeight;
    const vw = video.videoWidth || 16;
    const vh = video.videoHeight || 9;
    const scale = Math.min(w / vw, h / vh);
    const cw = vw * scale;
    const ch = vh * scale;
    return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch, outerH: h };
};

/**
 * Draws the selected subtitle track over the video: text as styled HTML, PGS (Blu-ray image
 * subtitles) on a canvas scaled to the picture. Lifts up while the player controls are showing.
 */
const SubtitleOverlay = ({ engine, videoRef, track, lifted }) => {
    const [cue, setCue] = useState(null);
    const [rect, setRect] = useState(null);
    const canvasRef = useRef(null);
    const keyRef = useRef(null);

    // Follow playback: check for a new cue every frame (a binary search, so cheap)
    useEffect(() => {
        if (!engine || track == null) { setCue(null); keyRef.current = null; return undefined; }
        let frame = 0;
        let lastVersion = -1;
        const tick = () => {
            const video = videoRef.current;
            if (video) {
                const next = engine.subtitles.at(track, video.currentTime);
                const key = next?.key ?? null;
                if (key !== keyRef.current || engine.subtitles.version !== lastVersion) {
                    lastVersion = engine.subtitles.version;
                    if (key !== keyRef.current) {
                        keyRef.current = key;
                        setCue(next);
                    }
                }
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [engine, track, videoRef]);

    // Keep the picture's position for placing subtitles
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

    // Paint image subtitles
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || cue?.kind !== 'pgs') return;
        const { set } = cue;
        canvas.width = set.width;
        canvas.height = set.height;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, set.width, set.height);
        for (const object of set.objects) {
            try { ctx.putImageData(decodePgsObject(object), object.x, object.y); } catch { /* damaged object */ }
        }
    }, [cue]);

    if (!cue || !rect) return null;
    const lift = lifted ? Math.min(110, rect.outerH * 0.16) : 0;

    if (cue.kind === 'pgs') {
        return (
            <canvas
                ref={canvasRef}
                aria-hidden="true"
                className="absolute pointer-events-none z-[5] transition-transform duration-300"
                style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, transform: `translateY(-${lift}px)` }}
            />
        );
    }

    const fontSize = Math.max(14, Math.min(44, rect.h * 0.048));
    return (
        <div
            className="absolute pointer-events-none z-[5] flex justify-center px-[5%] transition-[bottom] duration-300"
            style={{ left: rect.x, width: rect.w, bottom: rect.outerH - (rect.y + rect.h) + rect.h * 0.06 + lift }}
            aria-live="off"
        >
            <p
                className="text-center text-white font-medium leading-snug px-2 py-0.5 rounded bg-black/45"
                style={{ fontSize, textShadow: '0 0 3px #000, 0 1px 2px #000, 0 0 1px #000' }}
                // Sanitized in mkvSubtitles.js: only <i>, <b>, <u> and <br> remain
                dangerouslySetInnerHTML={{ __html: cue.html }}
            />
        </div>
    );
};

export default SubtitleOverlay;
