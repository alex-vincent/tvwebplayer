import React, { useEffect, useRef, useState } from 'react';

const DRAG_START_PX = 5; // a smaller wobble is still a click
const FADE_PX = 28;

/**
 * A row that scrolls sideways when it's too narrow for its contents (chips, recent stations).
 * Touch screens scroll it natively; with a mouse it can be dragged, and the scroll wheel moves
 * it sideways until it reaches an end (then the page scrolls). The side with more to see fades
 * out, as a hint. A drag never counts as a click on what it started on.
 */
const ScrollRow = ({ as: Tag = 'div', className = '', children, ...props }) => {
    const ref = useRef(null);
    const [edges, setEdges] = useState({ left: false, right: false });

    // Which sides have more to see, kept up to date as it scrolls, resizes or its contents change
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const update = () => {
            const left = el.scrollLeft > 1;
            const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
            setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
        };
        update();
        el.addEventListener('scroll', update, { passive: true });
        const resize = new ResizeObserver(update);
        resize.observe(el);
        const mutation = new MutationObserver(update);
        mutation.observe(el, { childList: true, subtree: true, characterData: true });
        return () => { el.removeEventListener('scroll', update); resize.disconnect(); mutation.disconnect(); };
    }, []);

    // Mouse drag and wheel. Native listeners: the wheel one must be able to stop the page scrolling
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        let start = null; // { x, scroll, id } while the button is down
        let dragged = false;

        const onDown = (e) => {
            if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
            start = { x: e.clientX, scroll: el.scrollLeft, id: e.pointerId };
            dragged = false;
        };
        const onMove = (e) => {
            if (!start || e.pointerId !== start.id) return;
            const dx = e.clientX - start.x;
            if (!dragged) {
                if (Math.abs(dx) < DRAG_START_PX) return;
                dragged = true;
                // From here the row gets the pointer, so letting go doesn't click the chip under it
                el.setPointerCapture(e.pointerId);
                el.style.cursor = 'grabbing';
                el.style.userSelect = 'none';
            }
            el.scrollLeft = start.scroll - dx;
        };
        const onUp = (e) => {
            if (!start || e.pointerId !== start.id) return;
            start = null;
            el.style.cursor = '';
            el.style.userSelect = '';
            if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
            // The click after a drag comes right after this, if at all; don't swallow a later one
            if (dragged) setTimeout(() => { dragged = false; }, 0);
        };
        // A drag that ended over a chip still shouldn't click it
        const onClick = (e) => {
            if (!dragged) return;
            dragged = false;
            e.preventDefault();
            e.stopPropagation();
        };
        const onWheel = (e) => {
            if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // zoom, or already sideways
            const max = el.scrollWidth - el.clientWidth;
            if (max <= 0) return;
            const step = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
            const next = Math.min(max, Math.max(0, el.scrollLeft + step));
            if (next === el.scrollLeft) return; // at that end: let the page scroll
            e.preventDefault();
            el.scrollLeft = next;
        };

        el.addEventListener('pointerdown', onDown);
        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
        el.addEventListener('click', onClick, true);
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            el.removeEventListener('pointerdown', onDown);
            el.removeEventListener('pointermove', onMove);
            el.removeEventListener('pointerup', onUp);
            el.removeEventListener('pointercancel', onUp);
            el.removeEventListener('click', onClick, true);
            el.removeEventListener('wheel', onWheel);
        };
    }, []);

    const mask = edges.left || edges.right
        ? `linear-gradient(to right, ${edges.left ? 'transparent' : '#000'}, #000 ${FADE_PX}px, #000 calc(100% - ${FADE_PX}px), ${edges.right ? 'transparent' : '#000'})`
        : undefined;

    return (
        <Tag
            ref={ref}
            {...props}
            className={`relative overflow-x-auto no-scrollbar ${edges.left || edges.right ? '[@media(pointer:fine)]:cursor-grab' : ''} ${className}`}
            style={{ WebkitMaskImage: mask, maskImage: mask }}
        >
            {children}
        </Tag>
    );
};

export default ScrollRow;
