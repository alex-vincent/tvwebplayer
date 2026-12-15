import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectVisibleChannels } from '../../store/useStore';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { useVodSources, searchAll } from '../../utils/vodSources';
import { displayName } from '../../utils/vodTitles';
import { matcher, rankChannels } from '../../utils/searchMatch';
import { findProgrammes, getCurrentAndNextProgram } from '../../utils/xmltvParser';
import { Poster, RatingBadge, posterThumb } from '../Vod/PosterGrid';
import { useSearchTerm, tooShort } from '../../utils/useSearchTerm';
import { ArrowLeft, Search, X, Monitor, Clock, Loader2, Tv, Film, Clapperboard, List, ArrowRight } from 'lucide-react';

/**
 * Search. Phones get a full-screen page (big box, keyboard up straight away); tablets and
 * larger get a modal that drops from the top: suggestions on the left, rich results on the
 * right, and "Search for …" to see everything. Live TV / Movies / Series filters in both.
 *
 * It stays mounted (hidden) so the top bar can focus the box inside the same tap that opens
 * it: iPhones only raise the keyboard for a focus that happens during the tap itself.
 */

let inputElement = null;
/** Call from the tap handler that opens search, so the keyboard comes up. */
export const focusSearchInput = () => {
    // The closed screen is visibility:hidden, which can't take focus: show it now, in this tap,
    // rather than waiting for React to render it open (iPhones only raise the keyboard in the tap).
    const screen = inputElement?.closest('[data-search-screen]');
    if (screen) {
        screen.style.transitionProperty = 'opacity';
        screen.style.visibility = 'visible';
    }
    inputElement?.focus({ preventScroll: true });
};

const RECENT_KEY = 'iptv-recent-searches';
const RECENT_MAX = 8;
const LIVE_LIMIT = 80;

const loadRecent = () => {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; }
};
const saveRecent = (query) => {
    const q = query.trim();
    if (q.length < 2) return;
    const list = [q, ...loadRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* private mode */ }
};

const SCOPES = [
    { id: 'live', label: 'Live TV', icon: Tv },
    { id: 'movie', label: 'Movies', icon: Film },
    { id: 'series', label: 'Series', icon: Clapperboard },
];

/** A channel logo, or the TV icon when there is none or it fails to load. */
const ChannelLogo = ({ src, size }) => {
    const [failed, setFailed] = useState(false);
    return src && !failed
        ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={`${size} object-contain`} />
        : <Monitor size={18} className="text-tv-subtle" aria-hidden="true" />;
};

const ChannelRow = ({ id, picked, channel, now, xmltvData, onPick }) => {
    const { current } = getCurrentAndNextProgram(findProgrammes(xmltvData, channel), now);
    return (
        <li>
            <button id={id} onClick={() => onPick(channel)} className={`w-full flex items-center gap-3 px-4 py-2.5 text-left active:bg-tv-hover ${picked ? 'bg-tv-hover' : ''}`}>
                <span className="w-11 h-11 rounded-lg bg-tv-field flex items-center justify-center flex-shrink-0 overflow-hidden">
                    <ChannelLogo src={channel.logo} size="w-9 h-9" />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-[0.9375rem] font-medium text-tv-text truncate">{channel.name}</span>
                    <span className="block text-xs text-tv-subtle truncate">
                        {current ? <><span className="text-tv-muted">{current.title}</span> · {channel.group}</> : channel.group}
                    </span>
                </span>
            </button>
        </li>
    );
};

const TitleRow = ({ id, picked, item, sourceLabel, onPick }) => (
    <li>
        <button id={id} onClick={() => onPick(item)} className={`w-full flex items-center gap-3 px-4 py-2 text-left active:bg-tv-hover ${picked ? 'bg-tv-hover' : ''}`}>
            <Poster src={posterThumb(item.poster, 'w154')} className="w-11 h-16 rounded-md flex-shrink-0" iconSize={16} />
            <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] font-medium text-tv-text line-clamp-2 leading-snug">{displayName(item.name)}</span>
                <span className="flex items-center gap-2 mt-0.5 text-xs text-tv-subtle">
                    {item.year && <span>{item.year}</span>}
                    <RatingBadge rating={item.rating} />
                    {sourceLabel && <span className="truncate">{item.versions?.length > 1 ? `${item.versions.length} versions` : sourceLabel}</span>}
                </span>
            </span>
        </button>
    </li>
);

const SearchScreen = () => {
    const { open, closeSearch, channels, xmltvData } = useStore(useShallow((s) => ({
        open: s.searchOpen, closeSearch: s.closeSearch, channels: selectVisibleChannels(s), xmltvData: s.xmltvData,
    })));
    const section = useVodStore((s) => s.section);
    const vodAvailable = useVodAvailable();
    const sources = useVodSources();
    const inputRef = useRef(null);
    const setInput = (el) => { inputRef.current = el; if (el) inputElement = el; };
    const [wide, setWide] = useState(() => window.innerWidth >= 768);
    useEffect(() => {
        const onResize = () => setWide(window.innerWidth >= 768);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    const [query, setQuery] = useState('');
    const [scope, setScope] = useState('live');
    const [recent, setRecent] = useState(loadRecent);
    const [vod, setVod] = useState({ items: [], loading: false, error: null, for: '' });
    const now = Date.now();

    useEffect(() => () => { inputElement = null; }, []);

    // Hand visibility back to the classes once React has rendered the new state
    // (focusSearchInput may have shown the screen early). Closed, it is visibility:hidden rather
    // than only transparent, so no invisible layer sits over the top edge, where iOS Safari
    // picks the status bar colour from.
    useEffect(() => {
        const style = inputElement?.closest('[data-search-screen]')?.style;
        style?.removeProperty('visibility');
        style?.removeProperty('transition-property');
    }, [open]);

    // Each time it opens: start from the section you're in, with a fresh box
    useEffect(() => {
        if (!open) return;
        setScope(vodAvailable && (section === 'movie' || section === 'series') ? section : 'live');
        setQuery('');
        setRecent(loadRecent());
        // Fallback for anything that opened it without focusing in the tap (e.g. the / key)
        const t = setTimeout(() => { if (document.activeElement !== inputRef.current) inputRef.current?.focus({ preventScroll: true }); }, 60);
        return () => clearTimeout(t);
    }, [open, section, vodAvailable]);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    });

    const close = () => {
        inputRef.current?.blur();
        closeSearch();
        // iPhones can leave the page nudged up after the keyboard; put it back
        window.scrollTo(0, 0);
    };

    const q = query.trim();
    // What the results are for: the box's text once typing pauses, from 3 characters. Matching
    // every channel (or a whole movie library) on each keystroke made typing stall.
    const term = useSearchTerm(query);
    const short = tooShort(query); // 1–2 characters: "Keep typing…"
    const shownTerm = short ? '' : term;
    const liveResults = useMemo(() => {
        if (scope !== 'live' || !term) return [];
        const matches = matcher(term);
        return rankChannels(channels.filter((c) => matches(c.name, c.group)), term).slice(0, LIVE_LIMIT);
    }, [scope, term, channels]);

    // Movies & series: search every source, a moment after typing stops. A slower, older search
    // that finishes late is dropped, so it can't replace the results for what's typed now.
    useEffect(() => {
        if (scope === 'live' || !term) {
            setVod({ items: [], loading: false, error: null, for: '' });
            return undefined;
        }
        let cancelled = false;
        setVod((v) => ({ ...v, loading: true, error: null }));
        searchAll(sources, scope, term).then(({ items, errors }) => {
            if (cancelled) return;
            setVod({ items: items.slice(0, 150), loading: false, error: !items.length && errors.length ? errors.join('; ') : null, for: term });
        });
        return () => { cancelled = true; };
    }, [scope, term, sources]);

    const pickChannel = (channel) => {
        saveRecent(q);
        close();
        useVodStore.getState().setSection('live');
        useStore.getState().setForceShowPlaylistManager(false);
        useStore.getState().setSelectedChannel(channel);
    };

    const pickTitle = (item) => {
        saveRecent(q);
        close();
        const vodStore = useVodStore.getState();
        vodStore.setSection(item.type);
        vodStore.openDetail(item);
    };

    const sourceLabels = sources.length > 1 ? Object.fromEntries(sources.map((s) => [s.id, s.label])) : null;
    const scopes = vodAvailable ? SCOPES : SCOPES.slice(0, 1);

    // Live TV: categories whose name matches, offered as suggestions
    const groups = useStore((s) => s.groups);
    const matchingGroups = useMemo(() => {
        if (scope !== 'live' || !term) return [];
        const matches = matcher(term);
        return groups.filter((g) => g !== 'All' && matches(g)).slice(0, 6);
    }, [scope, term, groups]);

    const pickGroup = (group) => {
        saveRecent(q);
        close();
        useVodStore.getState().setSection('live');
        const store = useStore.getState();
        store.setForceShowPlaylistManager(false);
        store.setCurrentGroup(group); // a channel that's playing keeps playing, docked above the guide
    };

    /** "Search for …": the full results — the filtered guide, or the movies/series results page. */
    const viewAll = () => {
        if (!q) return;
        saveRecent(q);
        close();
        const store = useStore.getState();
        store.setForceShowPlaylistManager(false);
        if (scope === 'live') {
            useVodStore.getState().setSection('live');
            store.setCurrentGroup('All');
            store.setSearchQuery(q);
        } else {
            const vodStore = useVodStore.getState();
            vodStore.setSection(scope);
            vodStore.searchFor(q);
        }
    };

    // The result picked out with the arrow keys: its place in the list, -1 for none, or the list's
    // length for "Search for …" under it
    const [picked, setPicked] = useState(-1);
    useEffect(() => setPicked(-1), [open, scope, term, vod.items]);
    useEffect(() => {
        if (picked >= 0) document.getElementById(`search-result-${picked}`)?.scrollIntoView({ block: 'nearest' });
    }, [picked]);

    const results = short || !q ? [] : !wide ? (scope === 'live' ? liveResults : vod.items)
        : scope === 'live' ? liveResults.slice(0, 12) : vod.items.slice(0, 15);
    const onArrows = (e) => {
        const count = results.length;
        if (!count || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        const last = wide ? count : count - 1; // "Search for …" follows the list on wide screens
        // As many as the grids below have side by side
        const columns = !wide ? 1 : window.innerWidth >= 1024 ? (scope === 'live' ? 2 : 5) : scope === 'live' ? 1 : 3;
        const inList = picked >= 0 && picked < count;
        let to = picked;
        if (e.key === 'ArrowDown') to = picked < 0 ? 0 : Math.min(last, picked + columns);
        else if (e.key === 'ArrowUp') to = picked >= count ? count - 1 : picked - columns < 0 ? -1 : picked - columns;
        else if (e.key === 'ArrowRight' && inList) to = Math.min(count - 1, picked + 1);
        else if (e.key === 'ArrowLeft' && inList) to = Math.max(0, picked - 1);
        else if (e.key === 'Enter' && inList) {
            e.preventDefault();
            (scope === 'live' ? pickChannel : pickTitle)(results[picked]);
            return;
        } else return; // typing, moving in the text, or Enter for every result
        e.preventDefault();
        setPicked(to);
    };
    const ringed = (i) => (picked === i ? 'ring-2 ring-inset ring-tv-accent bg-tv-hover' : '');

    if (wide) {
        const label = scope === 'live' ? 'Channels' : scope === 'movie' ? 'Movies' : 'Series';
        const total = scope === 'live' ? liveResults.length : vod.items.length;
        return (
            <div
                data-search-screen
                className={`fixed inset-0 z-[80] flex justify-center items-start px-4 pt-[8vh] duration-150 ${open ? 'transition-opacity opacity-100 visible' : 'transition-[opacity,visibility] opacity-0 invisible pointer-events-none'}`}
                aria-hidden={!open}
            >
                {/* Dimmed page behind; click to close */}
                <div className="absolute inset-0 bg-black/55 backdrop-blur-sm" onClick={close} aria-hidden="true" />

                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Search"
                    className={`relative w-full max-w-5xl max-h-[82vh] flex flex-col rounded-2xl bg-tv-surface border border-tv-border shadow-2xl overflow-hidden transition-transform duration-200 ${open ? 'translate-y-0' : '-translate-y-3'}`}
                >
                    {/* Search box */}
                    <form
                        role="search"
                        onSubmit={(e) => { e.preventDefault(); viewAll(); }}
                        className="flex items-center gap-3 px-5 border-b border-tv-border"
                    >
                        <Search size={22} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                        <input
                            ref={setInput}
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            onKeyDown={onArrows}
                            role="combobox"
                            aria-expanded={results.length > 0}
                            aria-controls="search-results"
                            aria-activedescendant={picked >= 0 ? `search-result-${picked}` : undefined}
                            tabIndex={open ? 0 : -1}
                            placeholder={scope === 'live' ? 'Search channels and categories' : scope === 'movie' ? 'Search movies' : 'Search series'}
                            aria-label="Search"
                            enterKeyHint="search"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            className="flex-1 min-w-0 h-16 bg-transparent text-lg text-tv-text placeholder:text-tv-subtle outline-none focus-visible:ring-0 focus-visible:ring-offset-0 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {query && (
                            <button type="button" onClick={() => { setQuery(''); inputRef.current?.focus(); }} className="text-sm font-medium text-tv-muted hover:text-tv-text px-2 py-1 rounded">
                                Clear
                            </button>
                        )}
                        <button type="button" onClick={close} aria-label="Close search" tabIndex={open ? 0 : -1} className="w-9 h-9 flex items-center justify-center rounded-full text-tv-muted hover:text-tv-text hover:bg-tv-hover flex-shrink-0">
                            <X size={20} />
                        </button>
                    </form>

                    {/* Filters */}
                    {scopes.length > 1 && (
                        <div role="tablist" aria-label="Search in" className="flex gap-1 px-5 pt-3">
                            {scopes.map(({ id, label: l, icon: Icon }) => (
                                <button
                                    key={id}
                                    role="tab"
                                    aria-selected={scope === id}
                                    tabIndex={open ? 0 : -1}
                                    onClick={() => { setScope(id); inputRef.current?.focus(); }}
                                    className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-medium transition ${scope === id
                                        ? 'bg-tv-accent text-tv-on-accent'
                                        : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                                >
                                    <Icon size={15} aria-hidden="true" />
                                    {l}
                                </button>
                            ))}
                        </div>
                    )}

                    <div className="flex-1 min-h-0 flex overflow-hidden">
                        {/* Left: suggestions */}
                        <aside className="w-60 flex-shrink-0 border-r border-tv-border overflow-y-auto thin-scrollbar py-4 hidden md:block">
                            {shownTerm && matchingGroups.length > 0 && (
                                <section className="mb-4">
                                    <h3 className="px-5 mb-1 text-xs font-medium text-tv-subtle">Categories</h3>
                                    <ul>
                                        {matchingGroups.map((g) => (
                                            <li key={g}>
                                                <button onClick={() => pickGroup(g)} className="w-full flex items-center gap-2.5 px-5 py-2 text-left text-sm text-tv-text hover:bg-tv-hover">
                                                    <List size={15} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                                                    <span className="truncate">{g}</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                            <section>
                                <h3 className="px-5 mb-1 text-xs font-medium text-tv-subtle">{shownTerm ? 'Suggestions' : 'Recent searches'}</h3>
                                <ul>
                                    {(shownTerm
                                        ? [...new Set((scope === 'live' ? liveResults.map((c) => c.name) : vod.items.map((i) => displayName(i.name))).slice(0, 6))]
                                        : recent
                                    ).map((text) => (
                                        <li key={text}>
                                            <button
                                                onClick={() => { setQuery(text); inputRef.current?.focus(); }}
                                                className="w-full flex items-center gap-2.5 px-5 py-2 text-left text-sm text-tv-text hover:bg-tv-hover"
                                            >
                                                {shownTerm ? <Search size={14} className="text-tv-subtle flex-shrink-0" aria-hidden="true" /> : <Clock size={14} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />}
                                                <span className="truncate">{text}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                                {!shownTerm && !recent.length && <p className="px-5 text-sm text-tv-subtle">Your searches will show here.</p>}
                            </section>
                        </aside>

                        {/* Right: results */}
                        <div id="search-results" className="flex-1 min-w-0 overflow-y-auto thin-scrollbar p-5">
                            {!q ? (
                                <p className="py-16 text-center text-sm text-tv-subtle">
                                    {scope === 'live' ? 'Search every channel and category.' : `Search all ${scope === 'movie' ? 'movies' : 'series'}${sources.length > 1 ? ' across your sources' : ''}.`}
                                </p>
                            ) : short ? (
                                <p className="py-16 text-center text-sm text-tv-subtle">Keep typing…</p>
                            ) : !term || (scope !== 'live' && vod.loading && !vod.items.length) ? (
                                <p className="py-16 flex items-center justify-center gap-2 text-sm text-tv-muted"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Searching…</p>
                            ) : scope !== 'live' && vod.error ? (
                                <p className="py-16 text-center text-sm text-tv-danger">Couldn&apos;t search: {vod.error}</p>
                            ) : total === 0 ? (
                                <p className="py-16 text-center text-sm text-tv-subtle">Nothing matches “{term}”.</p>
                            ) : (
                                <>
                                    <h3 className="mb-3 text-xs font-medium text-tv-subtle">{label}</h3>
                                    {scope === 'live' ? (
                                        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-x-2">
                                            {results.map((c, i) => {
                                                const { current } = getCurrentAndNextProgram(findProgrammes(xmltvData, c), now);
                                                return (
                                                    <li key={`${c.id || c.name}-${i}`}>
                                                        <button id={`search-result-${i}`} onClick={() => pickChannel(c)} className={`w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-tv-hover ${ringed(i)}`}>
                                                            <span className="w-12 h-12 rounded-lg bg-tv-field flex items-center justify-center flex-shrink-0 overflow-hidden">
                                                                <ChannelLogo src={c.logo} size="w-10 h-10" />
                                                            </span>
                                                            <span className="min-w-0">
                                                                <span className="block text-sm font-medium text-tv-text truncate">{c.name}</span>
                                                                <span className="block text-xs text-tv-subtle truncate">{current ? current.title : c.group}</span>
                                                            </span>
                                                        </button>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    ) : (
                                        <ul className="grid grid-cols-3 lg:grid-cols-5 gap-4">
                                            {results.map((item, i) => (
                                                <li key={`${item.source}:${item.id}`}>
                                                    <button id={`search-result-${i}`} onClick={() => pickTitle(item)} className="group w-full text-left scroll-my-4">
                                                        <Poster src={posterThumb(item.poster)} item={item} className={`aspect-[2/3] rounded-xl group-hover:ring-2 group-hover:ring-tv-accent transition ${picked === i ? 'ring-2 ring-tv-accent' : 'ring-1 ring-tv-border'}`} />
                                                        <span className="block mt-2 text-sm font-medium text-tv-text line-clamp-2 leading-snug group-hover:text-tv-accent-fg">{displayName(item.name)}</span>
                                                        <span className="flex items-center gap-2 mt-0.5 text-xs text-tv-subtle">
                                                            {item.year && <span>{item.year}</span>}
                                                            <RatingBadge rating={item.rating} />
                                                        </span>
                                                        {sourceLabels && <span className="block text-[0.6875rem] text-tv-subtle truncate">{item.versions?.length > 1 ? `${item.versions.length} versions` : sourceLabels[item.source]}</span>}
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    {/* Footer: all results */}
                    {q && !short && (
                        <button
                            id={`search-result-${results.length}`}
                            onClick={viewAll}
                            className={`${ringed(results.length)} flex items-center justify-between gap-3 px-5 py-3.5 border-t border-tv-border text-sm font-medium text-tv-text hover:bg-tv-hover transition`}
                        >
                            <span className="truncate">
                                Search for “{q}”{total ? <span className="text-tv-subtle font-normal"> · {total >= (scope === 'live' ? LIVE_LIMIT : 150) ? `${total}+` : total} {total === 1 ? 'result' : 'results'}</span> : null}
                            </span>
                            <span className="flex items-center gap-3 flex-shrink-0">
                                {results.length > 0 && <span className="text-xs font-normal text-tv-subtle no-hover:hidden" aria-hidden="true">↑ ↓ to choose, Enter to open</span>}
                                <ArrowRight size={16} aria-hidden="true" />
                            </span>
                        </button>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label="Search"
            aria-hidden={!open}
            data-search-screen
            className={`fixed inset-0 z-[80] flex flex-col bg-tv-bg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] duration-150 ${open ? 'transition-opacity opacity-100 visible' : 'transition-[opacity,visibility] opacity-0 invisible pointer-events-none'}`}
        >
            {/* Search box */}
            <div className="flex items-center gap-1.5 px-2 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2 border-b border-tv-border bg-tv-surface">
                <button onClick={close} aria-label="Close search" tabIndex={open ? 0 : -1} className="w-10 h-10 flex items-center justify-center rounded-full text-tv-muted active:bg-tv-hover flex-shrink-0">
                    <ArrowLeft size={20} />
                </button>
                <form
                    role="search"
                    className="relative flex-1 min-w-0"
                    onSubmit={(e) => { e.preventDefault(); saveRecent(q); inputRef.current?.blur(); }}
                >
                    <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle pointer-events-none" aria-hidden="true" />
                    <input
                        ref={setInput}
                        type="search"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        tabIndex={open ? 0 : -1}
                        placeholder={scope === 'live' ? 'Search channels' : scope === 'movie' ? 'Search movies' : 'Search series'}
                        aria-label="Search"
                        enterKeyHint="search"
                        inputMode="search"
                        onKeyDown={onArrows}
                        aria-activedescendant={picked >= 0 ? `search-result-${picked}` : undefined}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        // 16px text: smaller makes iPhone Safari zoom the page on focus
                        className="w-full h-11 bg-tv-field border border-tv-border rounded-full pl-10 pr-10 text-base text-tv-text placeholder:text-tv-subtle outline-none focus:border-tv-accent [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query && (
                        <button
                            type="button"
                            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
                            aria-label="Clear search"
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full text-tv-subtle active:bg-tv-hover"
                        >
                            <X size={16} />
                        </button>
                    )}
                </form>
            </div>

            {/* What to search */}
            {scopes.length > 1 && (
                <div role="tablist" aria-label="Search in" className="flex gap-2 px-4 py-2.5 border-b border-tv-border">
                    {scopes.map(({ id, label, icon: Icon }) => (
                        <button
                            key={id}
                            role="tab"
                            aria-selected={scope === id}
                            tabIndex={open ? 0 : -1}
                            onClick={() => setScope(id)}
                            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-medium transition ${scope === id
                                ? 'bg-tv-accent text-tv-on-accent'
                                : 'bg-tv-field text-tv-muted border border-tv-border'}`}
                        >
                            <Icon size={14} aria-hidden="true" />
                            {label}
                        </button>
                    ))}
                </div>
            )}

            {/* Results */}
            <div className="flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
                {!q ? (
                    recent.length > 0 ? (
                        <section className="py-2">
                            <h2 className="px-4 py-2 text-xs font-medium text-tv-subtle">Recent searches</h2>
                            <ul>
                                {recent.map((r) => (
                                    <li key={r}>
                                        <button
                                            onClick={() => { setQuery(r); inputRef.current?.focus(); }}
                                            className="w-full flex items-center gap-3 px-4 py-2.5 text-left text-[0.9375rem] text-tv-text active:bg-tv-hover"
                                        >
                                            <Clock size={16} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                                            <span className="truncate">{r}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : (
                        <p className="px-6 py-12 text-center text-sm text-tv-subtle">
                            {scope === 'live' ? 'Search every channel by name or category.' : `Search all ${scope === 'movie' ? 'movies' : 'series'}${sources.length > 1 ? ' across your sources' : ''}.`}
                        </p>
                    )
                ) : short ? (
                    <p className="px-6 py-12 text-center text-sm text-tv-subtle">Keep typing…</p>
                ) : !term ? (
                    <p className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-tv-muted"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Searching…</p>
                ) : scope === 'live' ? (
                    liveResults.length ? (
                        <ul className="py-1">
                            {liveResults.map((c, i) => <ChannelRow key={`${c.id || c.name}-${i}`} id={`search-result-${i}`} picked={picked === i} channel={c} now={now} xmltvData={xmltvData} onPick={pickChannel} />)}
                        </ul>
                    ) : (
                        <p className="px-6 py-12 text-center text-sm text-tv-subtle">No channels match “{term}”.</p>
                    )
                ) : vod.loading && !vod.items.length ? (
                    <p className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-tv-muted"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Searching…</p>
                ) : vod.error ? (
                    <p className="px-6 py-12 text-center text-sm text-tv-danger">Couldn&apos;t search: {vod.error}</p>
                ) : vod.items.length ? (
                    <ul className="py-1">
                        {vod.items.map((item, i) => (
                            <TitleRow key={`${item.source}:${item.id}`} id={`search-result-${i}`} picked={picked === i} item={item} sourceLabel={sourceLabels?.[item.source]} onPick={pickTitle} />
                        ))}
                    </ul>
                ) : (
                    <p className="px-6 py-12 text-center text-sm text-tv-subtle">Nothing matches “{term}”.</p>
                )}
            </div>
        </div>
    );
};

export default SearchScreen;
