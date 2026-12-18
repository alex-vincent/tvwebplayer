// Arrow keys stand in for the remote in a desktop browser, with a simple version of Apple's focus rules.
import { useEffect, useRef } from 'react';
import { useLayer } from './layers';

const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'pageUp', PageDown: 'pageDown', ' ': 'playPause', Enter: 'select' };

export const togglesPlay = (button, paused) => button === 'playPause' || (button === 'play' && paused) || (button === 'pause' && !paused);

export const useRemote = (handler, on = true) => {
    const { active } = useLayer();
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        if (!on || !active) return undefined;
        const onKey = (e) => { if (KEYS[e.key] && e.target.tagName !== 'INPUT') latest.current(KEYS[e.key], {}); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [on, active]);
};

const move = (dir) => {
    const from = document.activeElement?.getBoundingClientRect?.();
    const all = [...document.querySelectorAll('[tabindex="0"], button, input')].filter((el) => el.offsetParent && !el.disabled);
    if (!from || document.activeElement === document.body) { all[0]?.focus(); return; }
    let best = null;
    for (const el of all) {
        if (el === document.activeElement) continue;
        const r = el.getBoundingClientRect();
        const [ahead, gapAcross] = {
            right: [r.left - from.right, Math.max(0, r.top - from.bottom, from.top - r.bottom)],
            left: [from.left - r.right, Math.max(0, r.top - from.bottom, from.top - r.bottom)],
            down: [r.top - from.bottom, Math.max(0, r.left - from.right, from.left - r.right)],
            up: [from.top - r.bottom, Math.max(0, r.left - from.right, from.left - r.right)],
        }[dir];
        if (ahead < -8) continue;
        if ((dir === 'left' || dir === 'right') && gapAcross > 0) continue;
        const score = ahead + gapAcross * 4;
        if (!best || score < best.score) best = { el, score };
    }
    best?.el.focus();
    best?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
window.addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if (!dir || e.target.tagName === 'INPUT') return;
    e.preventDefault();
    move(dir);
});
