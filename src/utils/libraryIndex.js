/**
 * Every movie or series in the library (all sources), indexed so discovery lists can be matched
 * against it: by TMDB id first, else by plain title and year (a year off by one counts, since
 * providers mix up release and production years). Copies of one title found in several places
 * come back merged, with `versions`, like everywhere else (see mergeVersions).
 */
import { useEffect, useMemo, useState } from 'react';
import { cleanTitle, titleKey, mergeCopies } from './vodTitles';

/** The index of a list of library items (exported for tests). */
export const buildIndex = (items) => {
    const byTmdb = new Map();
    const byTitle = new Map(); // "title|year" -> items
    const byKey = new Map(); // "source|id" -> item
    for (const item of items) {
        byKey.set(`${item.source || 'xtream'}|${item.id}`, item);
        if (item.tmdb) {
            if (!byTmdb.has(item.tmdb)) byTmdb.set(item.tmdb, []);
            byTmdb.get(item.tmdb).push(item);
        }
        const { title, year: nameYear } = cleanTitle(item.name);
        const year = item.year || nameYear;
        if (!year) continue; // without a year a title alone is too loose ("Dune")
        const key = `${titleKey(title)}|${year}`;
        if (!byTitle.has(key)) byTitle.set(key, []);
        byTitle.get(key).push(item);
    }
    return { byTmdb, byTitle, byKey, items, size: items.length };
};

/** The TMDB id of a title in the library (any of its copies), for titles opened without one. */
export const tmdbIdOf = (index, title) => {
    if (title.tmdb) return title.tmdb;
    if (!index) return null;
    for (const copy of [title, ...(title.versions || [])]) {
        const item = index.byKey.get(`${copy.source || 'xtream'}|${copy.id}`);
        if (item?.tmdb) return item.tmdb;
    }
    return null;
};

/** The library's copies of a list entry, merged into one item; null when it isn't there. */
const matchEntry = (index, entry) => {
    const copies = [...(entry.tmdb ? index.byTmdb.get(entry.tmdb) || [] : [])];
    if (entry.year) {
        const titles = new Set([entry.title, entry.altTitle].filter(Boolean).map(titleKey));
        for (const title of titles) {
            for (const year of [entry.year, entry.year - 1, entry.year + 1]) {
                for (const item of index.byTitle.get(`${title}|${year}`) || []) {
                    // A copy that names another TMDB id is another film of the same name
                    if (!item.tmdb || !entry.tmdb || item.tmdb === entry.tmdb) copies.push(item);
                }
            }
        }
    }
    if (!copies.length) return null;
    const seen = new Set();
    const unique = copies.filter((x) => { const k = `${x.source}|${x.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
    return mergeCopies(unique);
};

/**
 * Entries matched to the library, in list order, one card per title:
 * [{ entry, item }] where `item` is null for titles not in the library.
 */
export const matchEntries = (index, entries) => {
    const seen = new Set();
    const out = [];
    for (const entry of entries) {
        const item = index ? matchEntry(index, entry) : null;
        const key = item ? `${item.source}|${item.id}` : `missing|${entry.tmdb || entry.title}|${entry.year}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ entry, item });
    }
    return out;
};

const built = new Map(); // type -> { lists, index }: the same catalogs (by identity) give the same index

const buildOnce = (type, lists) => {
    const last = built.get(type);
    const same = last && lists.length === last.lists.length && lists.every((l, i) => l === last.lists[i]);
    if (!same) built.set(type, { lists, index: buildIndex(lists.flat()) });
    return built.get(type).index;
};

/**
 * The library index for a type, built as each source's catalog arrives (a large Xtream catalog
 * can take a few seconds the first time; sources keep their catalogs, so later visits are quick).
 * `index` is null until the first source answers.
 */
export const useLibraryIndex = (sources, type) => {
    const [state, setState] = useState({ lists: {}, errors: [], left: sources.length });

    useEffect(() => {
        let cancelled = false;
        setState({ lists: {}, errors: [], left: sources.length });
        sources.forEach((source) => {
            const load = source.all ? source.all(type) : Promise.resolve([]);
            load.then(
                (items) => !cancelled && setState((s) => ({ ...s, lists: { ...s.lists, [source.id]: items }, left: s.left - 1 })),
                (err) => !cancelled && setState((s) => ({ ...s, errors: [...s.errors, `${source.label}: ${err.message || 'failed'}`], left: s.left - 1 })),
            );
        });
        return () => { cancelled = true; };
    }, [sources, type]);

    const index = useMemo(() => {
        const lists = sources.map((s) => state.lists[s.id]).filter(Boolean);
        return lists.length ? buildOnce(type, lists) : null;
    }, [sources, type, state.lists]);

    return { index, loading: state.left > 0, errors: state.errors };
};
