import { flushSync } from 'react-dom';

/**
 * Opening a movie or series grows its poster into the one on its page, and going Back shrinks it
 * into the row again, with the browser's View Transitions. Where they aren't supported (or the
 * device asks for less motion) the page just changes.
 *
 * Cards' posters carry data-poster="source|type:id", the title page's data-title-poster.
 */

const NAME = 'title-poster';
const FIND_MS = 350; // how long Back waits for the row to be there again before it gives up on the poster
const NEAR = 48; // px from where the poster was

let origin = null; // the poster last opened: { key, left, top }

const canAnimate = () => typeof document.startViewTransition === 'function' && !document.hidden
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const name = (el, value) => { if (el) el.style.viewTransitionName = value; };
const titlePoster = () => document.querySelector('[data-title-poster]');

const run = (from, update, findTo) => {
    name(from, NAME);
    let to = null;
    const transition = document.startViewTransition(async () => {
        try {
            flushSync(update);
            name(from, '');
            to = await findTo();
            name(to, NAME);
        } finally {
            if (from !== to) name(from, '');
        }
    });
    transition.ready.catch(() => {}); // skipped (another one started, or the window was hidden): the page changed anyway
    transition.finished.catch(() => {}).finally(() => name(to, ''));
};

/** Runs `update` (which opens the title's page), growing `poster`, the card's element, into it. */
export const openFromPoster = (poster, update) => {
    const rect = poster?.getBoundingClientRect();
    origin = rect ? { key: poster.dataset.poster, left: rect.left, top: rect.top } : null;
    if (!poster || !canAnimate()) { update(); return; }
    run(poster, update, titlePoster);
};

/** The card the title was opened from, once the page (and where it was scrolled to) is back. */
const findOrigin = async () => {
    if (!origin) return null;
    const { key, left, top } = origin;
    const until = performance.now() + FIND_MS;
    for (;;) {
        for (const el of document.querySelectorAll(`[data-poster="${CSS.escape(key)}"]`)) {
            const rect = el.getBoundingClientRect();
            if (Math.abs(rect.left - left) < NEAR && Math.abs(rect.top - top) < NEAR) return el;
        }
        if (performance.now() > until) return null;
        await new Promise((resolve) => { setTimeout(resolve, 12); });
    }
};

/** Runs `update` (which leaves the title's page), shrinking its poster back into the card it came from. */
export const closeToPoster = (update) => {
    const from = titlePoster();
    if (!from || !canAnimate()) { update(); return; }
    run(from, update, findOrigin);
};
