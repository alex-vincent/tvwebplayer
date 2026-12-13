import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore } from '../../store/useVodStore';
import { SORTS } from '../../utils/xtreamVod';
import { useVodSources, categoryKey } from '../../utils/vodSources';
import { Search, X, Loader2, AlertTriangle, RotateCcw, ChevronLeft, ChevronRight } from 'lucide-react';

export const MY_LIST = '__mylist';
export const LABELS = { movie: { plural: 'Movies', one: 'movie' }, series: { plural: 'Series', one: 'series' } };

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
export const SearchBox = ({ type }) => {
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

export const Header = ({ type, title, subtitle, showSort }) => {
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

export const Message = ({ icon: Icon = AlertTriangle, children, action }) => (
    <div className="flex flex-col items-center justify-center gap-3 py-24 text-center text-tv-muted text-sm">
        <Icon size={28} className={`text-tv-subtle ${Icon === Loader2 ? 'animate-spin' : ''}`} aria-hidden="true" />
        <div className="max-w-md">{children}</div>
        {action}
    </div>
);

export const RetryButton = ({ onClick }) => (
    <button onClick={onClick} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text font-medium">
        <RotateCcw size={16} aria-hidden="true" /> Try again
    </button>
);

/** A row that scrolls sideways, with arrow buttons on hover when there's more to see. */
export const PosterRow = ({ title, onSeeAll, children }) => {
    const ref = useRef(null);
    const [edges, setEdges] = useState({ left: false, right: false });
    useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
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
        mutation.observe(el, { childList: true });
        return () => { el.removeEventListener('scroll', update); resize.disconnect(); mutation.disconnect(); };
    }, []);
    const page = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
    const arrow = 'absolute top-0 bottom-8 z-10 w-10 flex items-center justify-center text-white bg-black/50 hover:bg-black/70 backdrop-blur-sm opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 transition';

    return (
        <section className="mb-8">
            <div className="flex items-baseline gap-3 mb-3">
                {onSeeAll ? (
                    <button onClick={onSeeAll} className="group/title flex items-center gap-1 min-w-0 text-base font-semibold text-tv-text hover:text-tv-accent-fg">
                        <span className="truncate">{title}</span>
                        <ChevronRight size={16} className="flex-shrink-0 text-tv-subtle group-hover/title:text-tv-accent-fg" aria-hidden="true" />
                    </button>
                ) : (
                    <h2 className="text-base font-semibold text-tv-text truncate">{title}</h2>
                )}
                {onSeeAll && <button onClick={onSeeAll} className="ml-auto flex-shrink-0 text-xs font-medium text-tv-muted hover:text-tv-text">See all</button>}
            </div>
            <div className="group/row relative -mx-1">
                {edges.left && (
                    <button onClick={() => page(-1)} aria-label="Scroll left" className={`${arrow} left-1 rounded-l-xl`}><ChevronLeft size={22} aria-hidden="true" /></button>
                )}
                <div ref={ref} className="flex gap-4 overflow-x-auto no-scrollbar px-1 pb-1 scroll-smooth">{children}</div>
                {edges.right && (
                    <button onClick={() => page(1)} aria-label="Scroll right" className={`${arrow} right-1 rounded-r-xl`}><ChevronRight size={22} aria-hidden="true" /></button>
                )}
            </div>
        </section>
    );
};
