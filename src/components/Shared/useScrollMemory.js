import { useLayoutEffect } from 'react';
import { useStore } from '../../store/useStore';

/** Where each page (and each row on it) was scrolled to: key -> { top, left }. For this visit only. */
const places = new Map();

const GIVE_UP_MS = 2500; // a page that never gets as long as it was
const SETTLE_MS = 350; // held there this long, while rows above fill in or hide
const TAKES_OVER = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/**
 * Remembers how far `ref` is scrolled under `key`, and goes back there when it's shown again, so
 * Back from a title lands on the poster you came from. Pages fill in over a moment, so it keeps
 * trying until there's enough page to scroll, and stops the moment you scroll yourself.
 * No key: does nothing. Returns nothing.
 */
export const useScrollMemory = (ref, key) => {
    const playlistId = useStore((s) => s.activePlaylistId);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || !key) return undefined;
        const id = `${playlistId}|${key}`;
        const target = places.get(id);
        let timer = 0;
        let restoring = false;

        const stop = () => {
            restoring = false;
            clearTimeout(timer);
            TAKES_OVER.forEach((type) => el.removeEventListener(type, stop));
        };
        const save = () => { if (!restoring) places.set(id, { top: el.scrollTop, left: el.scrollLeft }); };
        el.addEventListener('scroll', save, { passive: true });

        if (target && (target.top || target.left)) {
            restoring = true;
            TAKES_OVER.forEach((type) => el.addEventListener(type, stop, { passive: true }));
            const started = performance.now();
            let arrived = null;
            const step = () => {
                // 'instant': some rows scroll smoothly by default
                el.scrollTo({ top: target.top, left: target.left, behavior: 'instant' });
                const there = Math.abs(el.scrollTop - target.top) < 2 && Math.abs(el.scrollLeft - target.left) < 2;
                const t = performance.now();
                if (!there) arrived = null;
                else arrived ??= t;
                if ((arrived && t - arrived > SETTLE_MS) || t - started > GIVE_UP_MS) { stop(); return; }
                // A timer, not a frame: frames stop while a page transition waits for this (see viewTransition.js)
                timer = setTimeout(step, 16);
            };
            step();
        }
        return () => { stop(); el.removeEventListener('scroll', save); };
    }, [ref, key, playlistId]);
};
