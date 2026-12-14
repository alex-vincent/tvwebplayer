import { useRef } from 'react';

/** A press this close to the playhead (px) takes hold of it instead of seeking: about the dot's radius plus a little. */
export const SEEK_GRAB_PX = 10;
/** Once holding the playhead, the pointer must move this far (px) before it seeks, so a wobble on click doesn't. */
export const SEEK_MOVE_PX = 3;

/**
 * Pointer handling for a seek bar, spread onto the bar's container (with the range input inside
 * left to keyboards: give it pointer-events-none).
 *
 * Pressing the bar away from the playhead seeks there, and dragging follows the pointer. Pressing
 * on or near the playhead picks it up instead: letting go without moving leaves playback alone,
 * and dragging moves it by how far the pointer moves, so it never jumps to the pointer first.
 */
export const useSeekDrag = ({ position, duration, seekTo }) => {
    const drag = useRef(null);

    const timeAt = (clientX, d) => {
        const pct = (clientX - d.offset - d.rect.left) / d.rect.width;
        return Math.min(1, Math.max(0, pct)) * duration;
    };

    const onPointerDown = (e) => {
        if (!duration || e.button !== 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width) return;
        const headX = rect.left + (Math.min(position, duration) / duration) * rect.width;
        const onHead = Math.abs(e.clientX - headX) <= SEEK_GRAB_PX;
        drag.current = { rect, offset: onHead ? e.clientX - headX : 0, startX: e.clientX, moved: !onHead };
        e.currentTarget.setPointerCapture?.(e.pointerId);
        if (!onHead) seekTo(timeAt(e.clientX, drag.current));
    };

    const onPointerMove = (e) => {
        const d = drag.current;
        if (!d) return;
        if (!d.moved) {
            if (Math.abs(e.clientX - d.startX) < SEEK_MOVE_PX) return;
            d.moved = true;
        }
        seekTo(timeAt(e.clientX, d));
    };

    const end = () => { drag.current = null; };

    return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end };
};
