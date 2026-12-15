import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8; // px between the anchor and the panel, and from the window's edges

/** Where floating things are drawn: the page, or the part of it that's fullscreen (nothing else shows then). */
export const overlayRoot = () => document.fullscreenElement || document.body;

/**
 * A small floating panel beside or below something in the guide (anchor: its DOMRect, or the same
 * shape), kept inside the window. Closes on Escape, a click outside, a resize, or when what's
 * behind it scrolls.
 * place: 'beside' (under it when there's no room beside) or 'below' (above when there's no room).
 * ignore: a selector for what opened it, whose own click then switches or closes the panel.
 * measure: changes when the content does, to place it again.
 */
const AnchoredPanel = ({ anchor, width, place = 'beside', label, ignore, measure, onClose, children }) => {
    const ref = useRef(null);
    const [pos, setPos] = useState({ left: anchor.right + GAP, top: anchor.top, maxHeight: 480 });

    useLayoutEffect(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const maxHeight = Math.min(480, vh - 2 * GAP);
        const height = Math.min(ref.current?.offsetHeight || 0, maxHeight);
        const besideFits = place === 'beside' && anchor.right + GAP + width <= vw - GAP;
        const left = besideFits ? anchor.right + GAP : Math.max(GAP, Math.min(anchor.left, vw - width - GAP));
        const belowFits = anchor.bottom + GAP + height <= vh - GAP;
        const wanted = besideFits ? anchor.top - 12
            : place === 'below' && !belowFits ? anchor.top - GAP - height
                : anchor.bottom + GAP;
        setPos({ left, top: Math.max(GAP, Math.min(wanted, vh - GAP - height)), maxHeight });
    }, [anchor, width, place, measure]);

    const close = useRef(onClose);
    close.current = onClose;
    useEffect(() => {
        ref.current?.querySelector('[data-autofocus]')?.focus({ preventScroll: true });
        const inside = (e) => ref.current?.contains(e.target);
        const outside = (e) => { if (!inside(e) && !(ignore && e.target.closest?.(ignore))) close.current(); };
        const scrolled = (e) => { if (!inside(e)) close.current(); };
        const resized = () => close.current();
        const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); } };
        window.addEventListener('pointerdown', outside, true);
        window.addEventListener('scroll', scrolled, true);
        window.addEventListener('resize', resized);
        window.addEventListener('keydown', key, true);
        return () => {
            window.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('scroll', scrolled, true);
            window.removeEventListener('resize', resized);
            window.removeEventListener('keydown', key, true);
        };
    }, [ignore]);

    return createPortal(
        <div
            ref={ref}
            role="dialog"
            aria-label={label}
            // Space and the arrows belong to the panel while it's open, not to the player behind it
            onKeyDown={(e) => e.stopPropagation()}
            className="menu-in fixed z-[70] flex flex-col rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl overflow-hidden"
            style={{ left: pos.left, top: pos.top, width, maxHeight: pos.maxHeight, transformOrigin: 'top left' }}
        >
            {children}
        </div>,
        overlayRoot(),
    );
};

export default AnchoredPanel;
