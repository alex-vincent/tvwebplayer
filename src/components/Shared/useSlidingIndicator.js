import { useLayoutEffect, useRef } from 'react';

/**
 * A pill behind a row of tabs that slides and stretches to the selected tab.
 * Placed straight on the element (no re-render per move); jumps without sliding on first show,
 * on resize and when coming back with nothing selected, so it only animates when the user switches tabs.
 * The row (navRef) must be positioned; give the pill `absolute top-0 left-0 opacity-0` and its transition.
 */
export const useSlidingIndicator = (activeId, ids) => {
    const navRef = useRef(null);
    const pillRef = useRef(null);
    const tabRefs = useRef({});
    const shown = useRef(false);
    const active = useRef(activeId);
    const placedAt = useRef(''); // the tab's place and size when the pill was put on it
    const spotOf = (tab) => [tab.offsetLeft, tab.offsetTop, tab.offsetWidth, tab.offsetHeight].join();
    active.current = activeId;

    const place = (animate) => {
        const pill = pillRef.current;
        if (!navRef.current || !pill) { shown.current = false; return; }
        const tab = active.current && tabRefs.current[active.current];
        if (!tab) {
            pill.style.opacity = '0';
            shown.current = false;
            return;
        }
        pill.style.transition = animate ? '' : 'none';
        pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
        pill.style.width = `${tab.offsetWidth}px`;
        pill.style.height = `${tab.offsetHeight}px`;
        pill.style.opacity = '1';
        if (!animate) {
            pill.getBoundingClientRect(); // apply the jump before turning transitions back on
            pill.style.transition = '';
        }
        shown.current = true;
        placedAt.current = spotOf(tab);
    };

    useLayoutEffect(() => place(shown.current), [activeId, ids]); // eslint-disable-line react-hooks/exhaustive-deps

    // Labels change width (hidden on narrow screens, counts, a font that loads late): follow without sliding.
    // An observer reports once as soon as it starts watching: that first report only counts if the tab has
    // already moved since (the interface size being applied, say), so it doesn't cut a slide short.
    useLayoutEffect(() => {
        if (!navRef.current) return undefined;
        let started = false;
        const observer = new ResizeObserver(() => {
            const tab = active.current && tabRefs.current[active.current];
            if (started || (tab && spotOf(tab) !== placedAt.current)) place(false);
            started = true;
        });
        observer.observe(navRef.current);
        Object.values(tabRefs.current).forEach((el) => el && observer.observe(el));
        return () => observer.disconnect();
    }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps

    return { navRef, pillRef, tabRef: (id) => (el) => { tabRefs.current[id] = el; } };
};

/** The pill's look and motion, shared so every sliding tab row moves the same way. */
export const SLIDING_PILL_CLASS = 'absolute top-0 left-0 opacity-0 pointer-events-none will-change-transform transition-[transform,width,height,opacity,background-color] duration-[420ms] ease-[cubic-bezier(0.34,1.3,0.5,1)]';
