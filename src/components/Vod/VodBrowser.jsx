import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore } from '../../store/useVodStore';
import { sortItems } from '../../utils/xtreamVod';
import { useVodSources, parseCategoryKey, searchAll } from '../../utils/vodSources';
import { mergeVersions } from '../../utils/vodTitles';
import { findRow, rowEntries } from '../../utils/discovery';
import { useLibraryIndex, matchEntries } from '../../utils/libraryIndex';
import PosterGrid from './PosterGrid';
import VodHome, { discoverCard } from './VodHome';
import { MY_LIST, LABELS, useVodCategories, Header, Message, RetryButton } from './vodShared';
import { Loader2, Bookmark, SearchX } from 'lucide-react';

// The sidebar reaches these through here
export { MY_LIST, useVodCategories };

/** Category ids of the home page's discovery rows ("See all"): "discover:" + the row id. */
const DISCOVER = 'discover:';
const isDiscover = (id) => typeof id === 'string' && id.startsWith(DISCOVER);

/** Loads a category, search results across every source, or nothing (home). */
const useCatalog = (sources, type, categoryId, query) => {
    const [state, setState] = useState({ items: [], loading: false, error: null });
    const [attempt, setAttempt] = useState(0);
    const what = query ? `search:${query}` : categoryId && categoryId !== MY_LIST && !isDiscover(categoryId) ? categoryId : null;

    useEffect(() => {
        if (!what || !sources.length) {
            setState({ items: [], loading: false, error: null });
            return undefined;
        }
        let cancelled = false;
        setState((s) => ({ items: s.items, loading: true, error: null }));
        let load;
        if (query) {
            load = searchAll(sources, type, query).then(({ items, errors }) => {
                if (!items.length && errors.length) throw new Error(errors.join('; '));
                return items;
            });
        } else {
            const { sourceId, categoryId: id } = parseCategoryKey(categoryId);
            const source = sources.find((s) => s.id === sourceId);
            load = source ? source.items(type, id) : Promise.reject(new Error('This source has been removed.'));
        }
        load.then(
            (items) => { if (!cancelled) setState({ items, loading: false, error: null }); },
            (err) => { if (!cancelled) setState({ items: [], loading: false, error: err.message || 'Network error' }); },
        );
        return () => { cancelled = true; };
    }, [sources, type, what, query, categoryId, attempt]);

    return { ...state, retry: () => setAttempt((n) => n + 1) };
};

const PARALLEL_PAGES = 6;
const NO_SOURCES = []; // stable, so useCatalog stays idle while a paged source is shown

/**
 * Loads a large category a page at a time, only where the grid is looking. For sources with
 * `page()` (Silo): the first page gives the size, so the grid has its full height at once, and
 * the pages around what's on screen (plus one ahead) load in parallel as you scroll. The source
 * sorts, since the whole list is never here. `items` has `null` for titles not loaded yet.
 */
const usePagedCatalog = (source, type, categoryId, sort) => {
    const sourceRef = useRef(source);
    sourceRef.current = source;
    const sourceId = source?.page ? source.id : null;
    const [state, setState] = useState({ total: 0, pages: {}, loading: false, error: null });
    const [attempt, setAttempt] = useState(0);
    const run = useRef(null);

    const pump = useCallback(() => {
        const r = run.current;
        const src = sourceRef.current;
        if (!r || !src?.page || r.failed) return;
        const size = src.pageSize;
        const [from, to] = r.range;
        for (let offset = Math.floor(from / size) * size; offset < to && r.inFlight.size < PARALLEL_PAGES; offset += size) {
            if (offset >= r.total) break;
            if (r.loaded.has(offset) || r.inFlight.has(offset)) continue;
            r.inFlight.add(offset);
            src.page(r.type, r.categoryId, r.sort, offset).then(
                (page) => {
                    if (run.current !== r) return;
                    r.inFlight.delete(offset);
                    r.loaded.add(offset);
                    // The size comes from the first page; a short last page (or a server that
                    // doesn't count) settles it
                    if (page.total != null) r.total = page.total;
                    if (!page.hasMore) r.total = offset + page.items.length;
                    else if (page.total == null) r.total = Math.max(r.total, offset + page.items.length + size);
                    setState((s) => ({ ...s, total: r.total, loading: false, pages: { ...s.pages, [offset]: page.items } }));
                    pump();
                },
                (err) => {
                    if (run.current !== r) return;
                    r.inFlight.delete(offset);
                    r.failed = true;
                    setState((s) => ({ ...s, loading: false, error: err.message || 'Network error' }));
                },
            );
        }
    }, []);

    useEffect(() => {
        if (!sourceId) {
            run.current = null;
            setState({ total: 0, pages: {}, loading: false, error: null });
            return undefined;
        }
        const size = sourceRef.current.pageSize;
        const r = { type, categoryId, sort, total: size, range: [0, size], inFlight: new Set(), loaded: new Set(), failed: false };
        run.current = r;
        setState({ total: 0, pages: {}, loading: true, error: null });
        pump();
        return () => { if (run.current === r) run.current = null; };
    }, [sourceId, type, categoryId, sort, attempt, pump]);

    /** The grid reports which titles it shows; load those pages and the next one. */
    const showRange = useCallback((from, to) => {
        const r = run.current;
        if (!r) return;
        r.range = [from, to + (sourceRef.current?.pageSize || 0)];
        pump();
    }, [pump]);

    const items = useMemo(() => {
        const out = new Array(state.total).fill(null);
        for (const [offset, list] of Object.entries(state.pages)) {
            list.forEach((item, i) => { if (+offset + i < out.length) out[+offset + i] = item; });
        }
        return out;
    }, [state.pages, state.total]);

    return { items, total: state.total, loading: state.loading, error: state.error, showRange, retry: () => setAttempt((n) => n + 1) };
};

/** A discovery row in full (its "See all"): the list's titles that the library has, in list order. */
const DiscoverGrid = ({ type, rowId, onOpen }) => {
    const settings = useVodStore((s) => s.discover);
    const sources = useVodSources();
    const row = useMemo(() => findRow(type, settings, rowId), [type, settings, rowId]);
    const { index, loading: indexLoading } = useLibraryIndex(sources, type);
    const [state, setState] = useState({ entries: null, error: null });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!row) return undefined;
        let cancelled = false;
        setState({ entries: null, error: null });
        rowEntries(row, type, settings, 15).then(
            (entries) => !cancelled && setState({ entries, error: null }),
            (err) => !cancelled && setState({ entries: [], error: err.message || 'Network error' }),
        );
        return () => { cancelled = true; };
    }, [row, type, settings, attempt]);

    const items = useMemo(
        () => (state.entries && index ? matchEntries(index, state.entries).filter((m) => m.item).map(discoverCard) : []),
        [state.entries, index],
    );
    const loading = !state.entries || (indexLoading && !items.length);

    const header = (
        <>
            <Header type={type} title={row?.title || LABELS[type].plural} subtitle={loading ? 'Loading…' : `${items.length.toLocaleString()} ${items.length === 1 ? 'title' : 'titles'} in your library`} />
            {!row && <Message>This row is no longer available.</Message>}
            {state.error && <Message action={<RetryButton onClick={() => setAttempt((n) => n + 1)} />}>Couldn&apos;t load this list: {state.error}</Message>}
            {row && loading && !state.error && <Message icon={Loader2}>Loading titles…</Message>}
            {row && !loading && !state.error && !items.length && <Message icon={SearchX}>None of this list is in your library.</Message>}
        </>
    );
    return <PosterGrid items={items} onOpen={onOpen} header={header} resetKey={`${type}|${DISCOVER}${rowId}`} />;
};

/** Movies or series section: home, a category, My list, or search results. */
const VodBrowser = ({ type }) => {
    const sources = useVodSources();
    const { categoryId, search, sort, openDetail, myList } = useVodStore(useShallow((s) => ({
        categoryId: s.category[type], search: s.search.trim(), sort: s.sort, openDetail: s.openDetail, myList: s.myList,
    })));
    const { categories } = useVodCategories(type);
    const searching = search.length > 0;

    // Sources that page (Silo) load a category where the grid looks; the rest load it whole
    const where = !searching && categoryId && categoryId !== MY_LIST && !isDiscover(categoryId) ? parseCategoryKey(categoryId) : null;
    const pagedSource = where ? sources.find((s) => s.id === where.sourceId && s.page) || null : null;
    const paged = usePagedCatalog(pagedSource, type, where?.categoryId, sort);
    const whole = useCatalog(pagedSource ? NO_SOURCES : sources, type, categoryId, searching ? search : '');
    const { loading, error, retry } = pagedSource ? paged : whole;

    const shown = useMemo(() => {
        if (pagedSource) return paged.items; // already in order
        // Copies of one title (HD, 4K, a media server's) show as one poster with versions
        const list = categoryId === MY_LIST && !searching ? myList.filter((x) => x.type === type) : mergeVersions(whole.items);
        return sortItems(list, sort);
    }, [pagedSource, paged.items, whole.items, myList, categoryId, searching, sort, type]);

    // Titles remember the category they were opened from, for "More like this"
    const openInCategory = (item) => openDetail({ ...item, categoryId: item.categoryId ?? where?.categoryId ?? null });

    if (!searching && !categoryId) return <VodHome type={type} onOpen={openDetail} />;
    if (!searching && isDiscover(categoryId)) return <DiscoverGrid type={type} rowId={categoryId.slice(DISCOVER.length)} onOpen={openDetail} />;

    const categoryName = categoryId === MY_LIST ? 'My list' : categories.find((c) => c.id === categoryId)?.name || LABELS[type].plural;
    const title = searching ? `Results for “${search}”` : categoryName;
    const subtitle = loading
        ? (searching ? `Searching ${LABELS[type].plural.toLowerCase()}…` : 'Loading…')
        : `${shown.length.toLocaleString()} ${shown.length === 1 ? 'title' : 'titles'}`;

    const header = (
        <>
            <Header type={type} title={title} subtitle={subtitle} showSort />
            {error && <Message action={<RetryButton onClick={retry} />}>Couldn&apos;t load {LABELS[type].plural.toLowerCase()}: {error}</Message>}
            {loading && shown.length === 0 && (
                <Message icon={Loader2}>
                    {searching ? 'Loading the full catalog the first time you search. This can take a few seconds for large providers.' : 'Loading titles…'}
                </Message>
            )}
            {!loading && !error && shown.length === 0 && (
                <Message icon={categoryId === MY_LIST ? Bookmark : SearchX}>
                    {searching ? 'Nothing matches your search.' : categoryId === MY_LIST ? `Nothing saved yet. Use “My list” on a ${LABELS[type].one} to add it here.` : 'This category is empty.'}
                </Message>
            )}
        </>
    );

    return (
        <PosterGrid
            items={shown}
            onOpen={openInCategory}
            header={header}
            resetKey={`${type}|${categoryId}|${search}|${sort}`}
            onRange={pagedSource ? paged.showRange : undefined}
        />
    );
};

export default VodBrowser;
