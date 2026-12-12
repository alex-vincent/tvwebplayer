import { useEffect, useRef } from 'react';

const NOTCH = 100; // pixels in one wheel notch

/**
 * Scroll over a volume control to turn it up or down, like YouTube, in ten steps from 0 to
 * 100%: one wheel notch a step. A trackpad's small deltas add up to a step every notch's worth.
 * A native listener, because React's wheel handlers are passive and can't stop the page scrolling.
 *
 * getVolume: () => the volume heard now, 0 to 1 (0 when muted)
 * setVolume: (v) => sets it, and unmutes
 * active: attach again when this changes (the control comes and goes)
 * Returns the ref to put on the control.
 */
export const useWheelVolume = (getVolume, setVolume, active) => {
    const ref = useRef(null);
    const latest = useRef({ getVolume, setVolume });
    latest.current = { getVolume, setVolume };

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        let pending = 0;
        let lastAt = 0;
        let set = null; // what we last set, until the player catches up
        const onWheel = (e) => {
            if (!e.deltaY) return;
            e.preventDefault();
            const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
            // Start over after a pause or a change of direction, so leftovers don't add a stray step
            if (e.timeStamp - lastAt > 300 || Math.sign(px) !== Math.sign(pending)) {
                pending = 0;
                set = null;
            }
            lastAt = e.timeStamp;
            pending += px;
            // A fast flick can bring several notches in one event: take a step for each
            const steps = Math.trunc(Math.abs(pending) / NOTCH);
            if (!steps) return;
            pending -= Math.sign(pending) * steps * NOTCH;
            // Land on tenths: from 37%, one step up goes to 40% and one down to 30%
            const tenths = (set ?? latest.current.getVolume()) * 10;
            const next = px < 0 ? Math.floor(tenths + 1e-6) + steps : Math.ceil(tenths - 1e-6) - steps;
            set = Math.min(10, Math.max(0, next)) / 10;
            latest.current.setVolume(set);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [active]);

    return ref;
};
