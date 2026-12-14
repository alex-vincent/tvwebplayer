import React from 'react';

/**
 * While the guide refreshes: a soft fill with a glowing leading edge that sweeps to `width`
 * (e.g. "42%"). It sits behind its parent's content, so the parent needs `relative isolate`
 * (or another stacking context) and `overflow-hidden`.
 */
const EpgSweep = ({ width }) => (
    <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 -z-10 pointer-events-none transition-[width] duration-300 ease-out"
        style={{ width }}
    >
        <span className="absolute inset-0 bg-tv-accent-fg/15" />
        <span
            className="absolute inset-y-0 right-0 w-0.5 bg-tv-accent-fg"
            style={{ boxShadow: '0 0 10px rgb(var(--c-accent-fg))' }}
        />
    </span>
);

export default EpgSweep;
