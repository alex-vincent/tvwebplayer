import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore, continueWatching, progressFraction } from '../../store/useVodStore';
import { sortItems, SORTS, formatClock, vodKey } from '../../utils/xtreamVod';
import { useVodSources, categoryKey, parseCategoryKey, searchAll } from '../../utils/vodSources';
import PosterGrid, { PosterCard, Poster, posterThumb } from './PosterGrid';
import { Search, X, Loader2, AlertTriangle, RotateCcw, Film, Tv, Play, ChevronRight, Bookmark, SearchX } from 'lucide-react';

export const MY_LIST = '__mylist';
const LABELS = { movie: { plural: 'Movies', one: 'movie' }, series: { plural: 'Series', one: 'series' } };

/** Loads a category, search results across every source, or nothing (home). */
const useCatalog = (sources, type, categoryId, query) => {
    const [state, setState] = useState({ items: [], loading: false, error: null });
    const [attempt, setAttempt] = useState(0);
    const what = query ? `search:${query}` : categoryId && categoryId !== MY_LIST ? categoryId : null;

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

/**
 * Categories from every source, grouped: [{ source, categories: [{ id, name }], error }].
 * Category ids are namespaced per source (see vodSources.js). `categories` is the flat list.
 */
export const useVodCategories = (type) => {
    const sources = useVodSources();
    const [groups, setGroups] = useState([]);
    useEffect(() => {
        let cancelled = false;
        setGroups(sources.map((source) => ({ source, categories: [], loading: true, error: null })));
        sources.forEach((source, i) => {
            source.categories(type).then(
                (list) => !cancelled && setGroups((g) => g.map((x, j) => (j === i
                    ? { ...x, loading: false, categories: list.map((c) => ({ id: categoryKey(source.id, c.id), name: c.name })) }
                    : x))),
                (err) => !cancelled && setGroups((g) => g.map((x, j) => (j === i ? { ...x, loading: false, error: err.message || 'Network error' } : x))),
            );
        });
        return () => { cancelled = true; };
    }, [sources, type]);
    const categories = groups.flatMap((g) => g.categories);
    const loading = groups.some((g) => g.loading);
    const error = !loading && !categories.length ? groups.find((g) => g.error)?.error || null : null;
    return { groups, categories, loading, error };
};

/** Search box that updates the store after a short pause. */
const SearchBox = ({ type }) => {
    const { search, setSearch } = useVodStore(useShallow((s) => ({ search: s.search, setSearch: s.setSearch })));
    const [value, setValue] = useState(search);
    useEffect(() => setValue(search), [search]);
    useEffect(() => {
        if (value === search) return;
        const t = setTimeout(() => setSearch(value), 250);
        return () => clearTimeout(t);
    }, [value, search, setSearch]);

    return (
        <div className="relative group w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle group-focus-within:text-tv-accent-fg pointer-events-none" size={16} aria-hidden="true" />
            <input
                type="search"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setValue(''); }}
                placeholder={`Search all ${LABELS[type].plural.toLowerCase()}…`}
                aria-label={`Search ${LABELS[type].plural.toLowerCase()}`}
                className="w-full bg-tv-field border border-tv-border rounded-lg py-2 pl-9 pr-8 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent outline-none transition placeholder:text-tv-subtle [&::-webkit-search-cancel-button]:hidden"
            />
            {value && (
                <button onClick={() => setValue('')} aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-tv-subtle hover:text-tv-text">
                    <X size={14} />
                </button>
            )}
        </div>
    );
};

const Header = ({ type, title, subtitle, showSort }) => {
    const { sort, setSort } = useVodStore(useShallow((s) => ({ sort: s.sort, setSort: s.setSort })));
    return (
        <header className="flex flex-wrap items-center gap-x-4 gap-y-3 pt-5 sm:pt-7 pb-5">
            <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-bold text-tv-text truncate">{title}</h1>
                    {subtitle && <p className="text-sm text-tv-muted truncate">{subtitle}</p>}
                </div>
            </div>
            {showSort && (
                <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                    aria-label="Sort by"
                    className="bg-tv-field border border-tv-border rounded-lg py-2 pl-3 pr-8 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent outline-none"
                >
                    {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
            )}
            <SearchBox type={type} />
        </header>
    );
};

const Message = ({ icon: Icon = AlertTriangle, children, action }) => (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center text-tv-muted text-sm">
        <Icon size={28} className={`text-tv-subtle ${Icon === Loader2 ? 'animate-spin' : ''}`} aria-hidden="true" />
        <div className="max-w-md">{children}</div>
        {action}
    </div>
);

const RetryButton = ({ onClick }) => (
    <button onClick={onClick} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text font-medium">
        <RotateCcw size={16} aria-hidden="true" /> Try again
    </button>
);

/** Horizontal row on the home page. */
const Row = ({ title, children }) => (
    <section className="mb-8">
        <h2 className="text-base font-semibold text-tv-text mb-3">{title}</h2>
        <div className="flex gap-4 overflow-x-auto pb-2 custom-scrollbar -mx-1 px-1">{children}</div>
    </section>
);

/** Continue-watching card: wide image, resumes playback on click. */
const ResumeCard = ({ entry, onPlay }) => {
    const left = Math.max(0, (entry.dur || 0) - (entry.pos || 0));
    return (
        <button onClick={() => onPlay(entry)} className="group w-64 flex-shrink-0 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent" title={entry.title}>
            <div className="relative aspect-video rounded-xl overflow-hidden ring-1 ring-tv-border group-hover:ring-2 group-hover:ring-tv-accent transition">
                <Poster src={posterThumb(entry.backdrop || entry.poster, 'w500')} className="absolute inset-0" />
                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                    <span className="w-12 h-12 rounded-full bg-white/90 text-black flex items-center justify-center"><Play size={22} fill="currentColor" aria-hidden="true" /></span>
                </div>
                <div className="absolute left-0 right-0 bottom-0 h-1 bg-black/50" aria-hidden="true">
                    <div className="h-full bg-tv-accent-media" style={{ width: `${Math.round(progressFraction(entry) * 100)}%` }} />
                </div>
            </div>
            <p className="mt-2 text-sm font-medium text-tv-text truncate group-hover:text-tv-accent-fg">{entry.series?.name || entry.title}</p>
            <p className="text-xs text-tv-subtle truncate">
                {entry.series ? `S${entry.season}:E${entry.episode} · ` : ''}{formatClock(left)} left
            </p>
        </button>
    );
};

const Home = ({ type, onOpen }) => {
    const { progress, myList, setCategory, playVod } = useVodStore(useShallow((s) => ({
        progress: s.progress, myList: s.myList, setCategory: s.setCategory, playVod: s.playVod,
    })));
    const { groups, categories, loading, error } = useVodCategories(type);
    const resume = useMemo(() => continueWatching(progress).filter((e) => (type === 'movie' ? e.type === 'movie' : e.type === 'episode')), [progress, type]);
    const saved = myList.filter((x) => x.type === type);
    const Icon = type === 'movie' ? Film : Tv;

    return (
        <div className="h-full overflow-y-auto custom-scrollbar px-4 sm:px-8">
            <Header type={type} title={LABELS[type].plural} subtitle={categories.length ? `${categories.length} categories` : null} />

            {resume.length > 0 && (
                <Row title="Continue watching">
                    {resume.map((e) => <ResumeCard key={e.key} entry={e} onPlay={playVod} />)}
                </Row>
            )}

            {saved.length > 0 && (
                <Row title="My list">
                    {saved.slice(0, 20).map((item) => (
                        <div key={vodKey(item.type, item.id)} className="w-36 sm:w-40 flex-shrink-0">
                            <PosterCard item={item} onOpen={onOpen} />
                        </div>
                    ))}
                    {saved.length > 20 && (
                        <button onClick={() => setCategory(type, MY_LIST)} className="w-36 flex-shrink-0 aspect-[2/3] rounded-xl border border-dashed border-tv-border text-sm text-tv-muted hover:text-tv-text hover:border-tv-subtle">
                            See all {saved.length}
                        </button>
                    )}
                </Row>
            )}

            {error ? (
                <Message>Couldn&apos;t load categories: {error}</Message>
            ) : !categories.length && loading ? (
                <div className="flex items-center gap-2 text-sm text-tv-muted py-6"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading categories…</div>
            ) : groups.filter((g) => g.categories.length || g.error).map((g) => (
                <section key={g.source.id} className="pb-8">
                    <h2 className="text-base font-semibold text-tv-text mb-3">
                        {groups.length > 1 ? g.source.label : 'Categories'}
                        {groups.length > 1 && g.source.kind !== 'xtream' && <span className="ml-2 text-xs font-medium text-tv-subtle">Media server</span>}
                    </h2>
                    {g.error ? (
                        <p className="text-sm text-tv-danger">Couldn&apos;t load: {g.error}</p>
                    ) : (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
                            {g.categories.map((c) => (
                                <button
                                    key={c.id}
                                    onClick={() => setCategory(type, c.id)}
                                    className="group flex items-center gap-3 p-4 rounded-xl bg-tv-surface border border-tv-border hover:border-tv-accent hover:bg-tv-hover text-left transition"
                                >
                                    <span className="p-2 rounded-lg bg-tv-accent/15 text-tv-accent-fg flex-shrink-0"><Icon size={18} aria-hidden="true" /></span>
                                    <span className="flex-1 min-w-0 text-sm font-medium text-tv-text truncate" title={c.name}>{c.name}</span>
                                    <ChevronRight size={16} className="text-tv-subtle group-hover:text-tv-text flex-shrink-0" aria-hidden="true" />
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            ))}
        </div>
    );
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
    const where = !searching && categoryId && categoryId !== MY_LIST ? parseCategoryKey(categoryId) : null;
    const pagedSource = where ? sources.find((s) => s.id === where.sourceId && s.page) || null : null;
    const paged = usePagedCatalog(pagedSource, type, where?.categoryId, sort);
    const whole = useCatalog(pagedSource ? NO_SOURCES : sources, type, categoryId, searching ? search : '');
    const { loading, error, retry } = pagedSource ? paged : whole;

    const shown = useMemo(() => {
        if (pagedSource) return paged.items; // already in order
        const list = categoryId === MY_LIST && !searching ? myList.filter((x) => x.type === type) : whole.items;
        return sortItems(list, sort);
    }, [pagedSource, paged.items, whole.items, myList, categoryId, searching, sort, type]);

    if (!searching && !categoryId) return <Home type={type} onOpen={openDetail} />;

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
            onOpen={openDetail}
            header={header}
            resetKey={`${type}|${categoryId}|${search}|${sort}`}
            onRange={pagedSource ? paged.showRange : undefined}
        />
    );
};

export default VodBrowser;
