import React, { useLayoutEffect, useRef } from 'react';

/**
 * The playing video lives in one element that moves around the page instead of being
 * remounted: the full watch page or movie player when that tab is open, the bar at the bottom
 * while you browse the others. Moving an element keeps its video playing (no reload, no gap),
 * as long as it never leaves the document, so between places it waits in a hidden parking spot.
 */
let host = null;
let parking = null;

export const videoHost = () => {
    if (!host) {
        host = document.createElement('div');
        host.style.cssText = 'width:100%;height:100%';
    }
    return host;
};

const park = () => {
    if (!parking) {
        parking = document.createElement('div');
        parking.hidden = true;
        parking.setAttribute('aria-hidden', 'true');
        document.body.appendChild(parking);
    }
    parking.appendChild(videoHost());
};

/** Where the playing video shows. Only one is on the page at a time. */
export const VideoSlot = ({ className = 'w-full h-full' }) => {
    const ref = useRef(null);
    useLayoutEffect(() => {
        const el = ref.current;
        el.appendChild(videoHost());
        return () => {
            if (videoHost().parentNode === el) park();
        };
    }, []);
    return <div ref={ref} className={className} />;
};
