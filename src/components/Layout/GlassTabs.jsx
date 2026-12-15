import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSections, goToSection } from './sections';

const DRAG_PX = 6; // a smaller wobble is still a tap
const PAD = 4; // px around the tabs, inside the glass

const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The sections, in a floating glass bar the page scrolls behind: along the bottom on phones
 * (variant "bottom", the names under their icons), in the top bar on wider screens ("top", beside
 * them). A lens marks the one you're in. It springs from tab to tab, stretching as it goes; hold it
 * and it swells and follows your finger, and letting go opens the tab it's over. A mouse pointing
 * at a tab draws it there, and it springs back when the mouse leaves.
 *
 * The lens moves by CSS transitions on its transform, which keep running smoothly while the
 * section being opened is drawn. It is placed in tab widths (100% = one tab), so nothing is measured.
 */
const GlassTabs = ({ variant }) => {
    const top = variant === 'top';
    const { sections, active } = useSections();
    const navRef = useRef(null);
    const lensRef = useRef(null);
    const blobRef = useRef(null);
    const drag = useRef(null); // { id, startX, moved, index, x, at } while a finger is down
    const at = useRef(null); // where the lens is (or is heading), in tabs; null while hidden
    const pressedAt = useRef(-Infinity); // when a finger last picked a tab, whose click then has nothing left to do
    const relax = useRef(0);
    const [held, setHeld] = useState(null); // the tab under the finger, or just let go of
    const [hovered, setHovered] = useState(null); // the tab the mouse points at

    const count = sections.length;
    const litId = held ?? (sections.some((s) => s.id === hovered) ? hovered : active);
    const lit = sections.findIndex((s) => s.id === litId);

    /** Sends the lens to a tab (or between two, while dragging). */
    const place = (to) => {
        const lens = lensRef.current;
        if (!lens) return;
        const from = at.current;
        at.current = to;
        if (to == null) { lens.style.opacity = '0'; return; }
        if (from == null) {
            // Coming back (from Settings): there already, rather than flying in
            lens.style.transition = 'none';
            lens.style.transform = `translateX(${to * 100}%)`;
            lens.getBoundingClientRect();
            lens.style.transition = '';
        } else {
            lens.style.transform = `translateX(${to * 100}%)`;
            const far = Math.abs(to - from);
            if (far >= 0.5 && !drag.current?.moved && !lessMotion()) {
                blobRef.current.animate([
                    { transform: 'scale(1)' },
                    { transform: `scale(${1 + Math.min(0.34, far * 0.15)}, ${1 - Math.min(0.2, far * 0.09)})`, offset: 0.28 },
                    { transform: 'scale(0.95, 1.05)', offset: 0.66 },
                    { transform: 'scale(1)' },
                ], { duration: 480, easing: 'ease-out', composite: 'accumulate' });
            }
        }
        lens.style.opacity = '1';
    };

    useLayoutEffect(() => {
        if (!drag.current?.moved) place(lit < 0 ? null : lit);
    }, [lit, count]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => clearTimeout(relax.current), []);

    if (count < 2) return null;

    /** Where a finger is along the tabs: 0 in the middle of the first, 1 in the middle of the second… */
    const along = (clientX) => {
        const rect = navRef.current.getBoundingClientRect();
        const tab = (rect.width - 2 * PAD) / count;
        return Math.min(count - 1, Math.max(0, (clientX - rect.left - PAD) / tab - 0.5));
    };
    const wide = top ? 1.06 : 1.12;
    const swell = (x = wide, y = 1.16) => { blobRef.current.style.transform = `scale(${x}, ${y})`; };

    const onPointerDown = (e) => {
        if (!e.isPrimary || e.button !== 0) return;
        navRef.current.setPointerCapture?.(e.pointerId);
        const index = Math.round(along(e.clientX));
        drag.current = { id: e.pointerId, startX: e.clientX, moved: false, index, x: e.clientX, time: e.timeStamp };
        setHeld(sections[index].id);
        swell();
    };
    const onPointerMove = (e) => {
        const d = drag.current;
        if (!d) {
            if (e.pointerType === 'mouse') setHovered(sections[Math.round(along(e.clientX))].id);
            return;
        }
        if (e.pointerId !== d.id) return;
        if (!d.moved) {
            if (Math.abs(e.clientX - d.startX) < DRAG_PX) return;
            d.moved = true;
            lensRef.current.classList.add('tab-lens-held');
        }
        const to = along(e.clientX);
        place(to);
        // The faster it's dragged, the longer and flatter it gets
        const speed = Math.min(0.3, (Math.abs(e.clientX - d.x) / Math.max(1, e.timeStamp - d.time)) * 0.16);
        swell(wide + speed, 1.16 - speed * 0.7);
        clearTimeout(relax.current);
        relax.current = setTimeout(() => { if (drag.current) swell(); }, 70);
        d.x = e.clientX;
        d.time = e.timeStamp;
        const index = Math.round(to);
        if (index !== d.index) {
            d.index = index;
            setHeld(sections[index].id);
        }
    };
    const onPointerEnd = (e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        drag.current = null;
        clearTimeout(relax.current);
        lensRef.current.classList.remove('tab-lens-held');
        blobRef.current.style.transform = '';
        if (e.type === 'pointercancel') {
            setHeld(null);
            const back = sections.findIndex((s) => s.id === active);
            place(back < 0 ? null : back);
            return;
        }
        pressedAt.current = e.timeStamp;
        place(d.index); // settle on the tab it's over
        const { id } = sections[d.index];
        // Once the lens is on its way: drawing the section can take a moment
        requestAnimationFrame(() => setTimeout(() => {
            goToSection(id);
            if (!drag.current) setHeld(null);
        }));
    };

    return (
        <nav
            ref={navRef}
            aria-label="Section"
            style={{ '--tabs': count }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onPointerLeave={() => setHovered(null)}
            className={`glass relative p-[4px] rounded-full touch-none ${top
                ? 'hidden sm:flex h-11 standard:h-9 standard:rounded-lg standard:bg-tv-field standard:ring-1 standard:ring-tv-border'
                : 'flex sm:hidden mx-auto w-[calc(100%-1.25rem)] max-w-[30rem] h-[60px] standard:w-full standard:max-w-none standard:rounded-none standard:bg-tv-surface standard:border-t standard:border-tv-border'}`}
        >
            <span
                ref={lensRef}
                aria-hidden="true"
                className="tab-lens absolute top-[4px] bottom-[4px] left-[4px] opacity-0 pointer-events-none"
                style={{ width: `calc((100% - ${2 * PAD}px) / ${count})` }}
            >
                <span ref={blobRef} className="tab-lens-blob absolute inset-0 rounded-full" />
            </span>
            {sections.map(({ id, label, icon: Icon }) => {
                const on = litId === id;
                return (
                    <button
                        key={id}
                        // Fingers and the mouse are handled above; this is for keyboards and screen readers
                        onClick={(e) => { if (e.timeStamp - pressedAt.current > 600) goToSection(id); }}
                        aria-current={active === id ? 'page' : undefined}
                        className={`relative min-w-0 flex items-center justify-center rounded-full font-semibold transition-colors duration-200 ${top
                            // Narrower where the buttons either side (13rem with their margins) leave less room,
                            // and without its icon once the name would no longer fit beside it
                            ? '[container-type:inline-size] w-[min(5.75rem,calc((100vw-13rem)/var(--tabs)))] lg:w-[6.75rem] gap-1.5 text-[0.8125rem]'
                            : 'flex-1 flex-col gap-[3px] text-[10.5px]'} ${on ? 'text-tv-text' : 'text-tv-text/75'}`}
                    >
                        <Icon size={top ? 15 : 21} aria-hidden="true" className={`tab-icon flex-shrink-0 ${top ? '[@container(max-width:4.5rem)]:hidden' : ''} ${on ? 'scale-110' : ''}`} />
                        <span className="truncate max-w-full leading-tight">{label}</span>
                    </button>
                );
            })}
        </nav>
    );
};

export default GlassTabs;
