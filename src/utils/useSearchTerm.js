import { useEffect, useState } from 'react';

/** Searches start at this many characters (trimmed): fewer match too much of a big library to be useful. */
export const SEARCH_MIN = 3;
/** Typing pause before a search runs. */
export const SEARCH_DELAY = 300;

/**
 * What to search for, given what's typed: the trimmed text once typing pauses, and only from
 * SEARCH_MIN characters. An empty box clears it at once; 1–2 characters keep the last search,
 * so the view doesn't jump while you're still typing.
 */
export const searchTarget = (text) => {
    const q = text.trim();
    if (!q) return '';
    return q.length >= SEARCH_MIN ? q : null; // null: keep what's there
};

export const useSearchTerm = (text, delay = SEARCH_DELAY) => {
    const target = searchTarget(text);
    const [term, setTerm] = useState(target ?? '');
    useEffect(() => {
        if (target === null || target === term) return undefined;
        if (!target) { setTerm(''); return undefined; }
        const t = setTimeout(() => setTerm(target), delay);
        return () => clearTimeout(t);
    }, [target, term, delay]);
    return term;
};

/** Typed something, but not enough to search yet. */
export const tooShort = (text) => searchTarget(text) === null;
