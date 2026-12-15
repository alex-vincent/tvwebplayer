import { useEffect } from 'react';

const DRAG_PX = 8; // a smaller wobble is still a tap
const SLOWDOWN = 0.998; // speed kept per ms after letting go, as iPhones scroll
const STOP_SPEED = 0.03; // px per ms
const RECENT_MS = 100; // the speed at letting go is measured over this long

/**
 * Swiping up and down on one element scrolls another, carrying on after a flick like the browser's
 * own scrolling. The swiped element needs a touch-action that leaves up and down to it.
 *
 * ref: the element swiped on; getTarget: () => the one to scroll (a stable function); enabled.
 */
export const useSwipeScroll = (ref, getTarget, enabled) => {
    useEffect(() => {
        const el = ref.current;
        if (!enabled || !el) return undefined;
        let drag = null; // { target, x, y, top, vertical, moves } while a finger is down
        let frame = 0;
        const stop = () => cancelAnimationFrame(frame);

        const glide = (target, speed) => {
            let top = target.scrollTop; // kept here, as some browsers round scrollTop
            let last = performance.now();
            const step = (now) => {
                const ms = Math.max(0, now - last);
                last = now;
                // Something else scrolled it (a channel picked, another category): leave it there
                if (Math.abs(target.scrollTop - top) > 2) return;
                const max = target.scrollHeight - target.clientHeight;
                top = Math.min(max, Math.max(0, top + speed * ms));
                speed *= SLOWDOWN ** ms;
                target.scrollTop = top;
                if (Math.abs(speed) > STOP_SPEED && top > 0 && top < max) frame = requestAnimationFrame(step);
            };
            frame = requestAnimationFrame(step);
        };

        const onStart = (e) => {
            const target = e.touches.length === 1 && getTarget();
            if (!target) { drag = null; return; }
            const { clientX: x, clientY: y } = e.touches[0];
            drag = { target, x, y, top: target.scrollTop, vertical: null, moves: [] };
        };
        const onMove = (e) => {
            if (!drag) return;
            const { clientX: x, clientY: y } = e.touches[0];
            if (drag.vertical == null) {
                const dx = Math.abs(x - drag.x);
                const dy = Math.abs(y - drag.y);
                if (Math.max(dx, dy) < DRAG_PX) return;
                drag.vertical = dy > dx;
                drag.y = y; // from here, so it doesn't jump
            }
            if (!drag.vertical) return;
            drag.target.scrollTop = drag.top + drag.y - y;
            drag.moves = [...drag.moves.filter((m) => e.timeStamp - m.time < RECENT_MS), { y, time: e.timeStamp }];
        };
        const onEnd = (e) => {
            const d = drag;
            drag = null;
            if (!d?.vertical || e.type === 'touchcancel') return;
            const moves = d.moves.filter((m) => e.timeStamp - m.time < RECENT_MS); // none if the finger had stopped
            if (moves.length < 2) return;
            const [first, last] = [moves[0], moves[moves.length - 1]];
            const speed = (first.y - last.y) / Math.max(1, last.time - first.time);
            if (Math.abs(speed) > STOP_SPEED) glide(d.target, speed);
        };

        // A touch anywhere stops it gliding
        window.addEventListener('touchstart', stop, { passive: true, capture: true });
        el.addEventListener('touchstart', onStart, { passive: true });
        el.addEventListener('touchmove', onMove, { passive: true });
        el.addEventListener('touchend', onEnd);
        el.addEventListener('touchcancel', onEnd);
        return () => {
            stop();
            window.removeEventListener('touchstart', stop, { capture: true });
            el.removeEventListener('touchstart', onStart);
            el.removeEventListener('touchmove', onMove);
            el.removeEventListener('touchend', onEnd);
            el.removeEventListener('touchcancel', onEnd);
        };
    }, [ref, getTarget, enabled]);
};
