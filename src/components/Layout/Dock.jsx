import React, { useLayoutEffect, useRef } from 'react';

/**
 * What floats at the bottom of the screen: whatever's playing and, on phones, the tab bar. The page
 * scrolls behind it, and leaves that much room at its end (--dock-h: the page-room and dock-room classes).
 */
const Dock = ({ children }) => {
    const ref = useRef(null);
    useLayoutEffect(() => {
        const el = ref.current;
        const root = document.documentElement;
        const measure = () => root.style.setProperty('--dock-h', `${el.offsetHeight}px`);
        const observer = new ResizeObserver(measure);
        observer.observe(el, { box: 'border-box' }); // its padding counts
        measure();
        return () => { observer.disconnect(); root.style.removeProperty('--dock-h'); };
    }, []);
    return (
        <div
            ref={ref}
            // Space below it only with something showing (from tablets up, its tab bar is hidden)
            // Standard style: attached to the bottom edge instead
            className="absolute inset-x-0 bottom-0 z-30 flex flex-col gap-2 standard:gap-0 standard:bg-tv-surface standard:[&:not(:empty)]:!pb-[env(safe-area-inset-bottom)] pointer-events-none [&>*]:pointer-events-auto max-sm:[&:not(:empty)]:pb-[max(0.625rem,calc(env(safe-area-inset-bottom)-0.625rem))] sm:[&:has(>:not(nav))]:pb-[max(0.625rem,calc(env(safe-area-inset-bottom)-0.625rem))]"
        >
            {children}
        </div>
    );
};

export default Dock;
