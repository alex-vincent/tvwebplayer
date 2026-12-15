import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { useVodStore, useFromSourcesOn, continueWatching, progressFraction, resumeGroup } from '../../store/useVodStore';
import { formatClock, vodKey } from '../../utils/xtreamVod';
import { getSource, useVodSources, useAddonItem } from '../../utils/vodSources';
import { displayName, mergeVersions } from '../../utils/vodTitles';
import { rowsFor, rowEntries, tmdbPoster, useTmdbReady } from '../../utils/discovery';
import { useLibraryIndex, matchEntries } from '../../utils/libraryIndex';
import { PosterCard, Poster, posterThumb, titleProgress, RatingBadge } from './PosterGrid';
import { episodeItem } from './VodDetail';
import { useScrollMemory } from '../Shared/useScrollMemory';
import { showUndo } from '../Shared/Toast';
import { MY_LIST, DISCOVER, LABELS, Header, Message, PosterRow } from './vodShared';
import { Loader2, Play, X, Sparkles } from 'lucide-react';

const ROW_SIZE = 24; // titles shown in a row on the home page

/* ---------- Continue watching ---------- */

/** The episode after `entry` in its series, as a play item; null when it was the last one. */
const findNextEpisode = async (entry) => {
    const sourceId = entry.series.source || entry.source;
    const source = getSource(sourceId);
    if (!source) return null;
    const info = await source.seriesInfo(entry.series.id);
    const episodes = info.seasons.flatMap((s) => s.episodes);
    let index = episodes.findIndex((ep) => String(ep.id) === String(entry.id));
    if (index < 0) index = episodes.findLastIndex((ep) => ep.season < entry.season || (ep.season === entry.season && ep.episode <= entry.episode));
    const next = episodes[index + 1];
    if (!next) return null;
    const series = {
        id: entry.series.id, source: sourceId, name: entry.series.name || info.name,
        poster: entry.series.poster || info.poster, backdrop: info.backdrop,
    };
    return episodeItem(series, next, 0, null, entry.quality); // same file quality as before
};

/**
 * Cards for Continue watching: unfinished titles resume; a series whose latest episode was
 * finished offers the next one ("Up next"), looked up from the series' episode list.
 */
const useResumeCards = (type) => {
    const { progress, hidden } = useVodStore(useShallow((s) => ({ progress: s.progress, hidden: s.hiddenResume })));
    const isOn = useFromSourcesOn();
    const entries = useMemo(
        () => continueWatching(progress, hidden).filter((e) => isOn(e) && (type === 'movie' ? e.type === 'movie' : e.type === 'episode')),
        [progress, hidden, type, isOn],
    );
    const [nextUp, setNextUp] = useState({}); // finished episode key -> play item | null (none)

    useEffect(() => {
        let cancelled = false;
        entries.filter((e) => e.finished && !(e.key in nextUp)).forEach((e) => {
            findNextEpisode(e).then(
                (item) => !cancelled && setNextUp((m) => ({ ...m, [e.key]: item })),
                () => !cancelled && setNextUp((m) => ({ ...m, [e.key]: null })),
            );
        });
        return () => { cancelled = true; };
    }, [entries, nextUp]);

    return useMemo(() => entries.flatMap((entry) => {
        if (!entry.finished) return [{ entry, item: entry, upNext: false }];
        const item = nextUp[entry.key];
        return item ? [{ entry, item, upNext: true }] : [];
    }), [entries, nextUp]);
};

/** The movie or series a Continue watching entry belongs to, as openDetail takes it. */
const resumeDetail = (entry) => (entry.series
    ? {
        type: 'series', id: entry.series.id, source: entry.series.source || entry.source || 'xtream',
        name: entry.series.name, poster: entry.series.poster, tmdb: entry.series.tmdb || null, imdb: entry.series.imdb || null,
    }
    : {
        type: 'movie', id: entry.id, source: entry.source || 'xtream', name: entry.title, poster: entry.poster,
        ext: entry.ext, tmdb: entry.tmdb || null, imdb: entry.imdb || null,
    });

/**
 * Wide card: the picture resumes playback (or starts the next episode); the title opens the
 * movie's or series' page instead; × takes it off the row.
 */
const ResumeCard = ({ card, onPlay, onOpen, onHide }) => {
    const { entry, item, upNext } = card;
    const left = Math.max(0, (entry.dur || 0) - (entry.pos || 0));
    const name = displayName(entry.series?.name || entry.title);
    const fraction = upNext ? 0 : progressFraction(entry);
    return (
        <div className="group relative w-64 flex-shrink-0">
            <button
                onClick={() => onPlay(item)}
                className="group/play block w-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent"
                aria-label={`${upNext ? 'Play' : 'Resume'} ${name}`}
                title={upNext ? `Play ${name}` : `Resume ${name}`}
            >
                <div className="relative aspect-video rounded-xl overflow-hidden ring-1 ring-tv-border group-hover/play:ring-2 group-hover/play:ring-tv-accent transition">
                    <Poster src={posterThumb(item.backdrop || item.poster, 'w500')} className="absolute inset-0" />
                    {upNext && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[0.6875rem] font-semibold text-white backdrop-blur-sm">Up next</span>
                    )}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/play:opacity-100 transition flex items-center justify-center">
                        <span className="w-12 h-12 rounded-full bg-white/90 text-black flex items-center justify-center"><Play size={22} fill="currentColor" aria-hidden="true" /></span>
                    </div>
                    {fraction > 0 && (
                        <div className="absolute left-0 right-0 bottom-0 h-1 bg-black/50" aria-hidden="true">
                            <div className="h-full bg-tv-accent-media" style={{ width: `${Math.round(fraction * 100)}%` }} />
                        </div>
                    )}
                </div>
            </button>
            <button
                onClick={() => onOpen(resumeDetail(entry))}
                className="group/info block max-w-full mt-2 text-left rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent"
                title={`More about ${name}`}
            >
                <p className="text-sm font-medium text-tv-text truncate group-hover/info:text-tv-accent-fg group-hover/info:underline underline-offset-2">{name}</p>
                <p className="text-xs text-tv-subtle truncate">
                    {upNext
                        ? `S${item.season}:E${item.episode} · ${item.title}`
                        : `${entry.series ? `S${entry.season}:E${entry.episode} · ` : ''}${formatClock(left)} left`}
                </p>
            </button>
            <button
                onClick={() => onHide(resumeGroup(entry), name)}
                aria-label={`Remove ${name} from Continue watching`}
                title="Remove from Continue watching"
                className="absolute top-2 right-2 w-7 h-7 flex items-center justify-center rounded-full bg-black/70 text-white/90 hover:text-white hover:bg-black/90 backdrop-blur-sm opacity-0 group-hover:opacity-100 no-hover:opacity-100 focus-visible:opacity-100 transition"
            >
                <X size={15} aria-hidden="true" />
            </button>
        </div>
    );
};

/* ---------- Rows ---------- */

// Rows already reached on this visit: coming back, they fill in at once instead of when scrolled to,
// so the page is as long as it was
const reached = new Set();

/** True once `ref` comes within a screen of the scroll area `rootRef`, or has before (`name`). */
const useNearScreen = (ref, rootRef, name) => {
    const [near, setNear] = useState(() => reached.has(name));
    useEffect(() => {
        if (near) reached.add(name);
        if (near || !ref.current) return undefined;
        const observer = new IntersectionObserver(
            (entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); },
            { root: rootRef.current, rootMargin: '600px 0px' },
        );
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [near, ref, rootRef, name]);
    return near;
};

/** A discovery row's card: the library's copy, with the list's artwork (and ids) when it has some. */
export const discoverCard = ({ entry, item }) => ({
    ...item,
    poster: entry.poster || item.poster,
    rating: item.rating || entry.rating,
    year: item.year || entry.year,
    tmdb: item.tmdb || entry.tmdb || null,
    imdb: item.imdb || entry.imdb || null,
});

/** A title on the list that isn't in the library (only with "Show titles you don't have"). */
const MissingCard = ({ entry, tmdbKey, tmdbReady }) => {
    const [poster, setPoster] = useState(entry.poster);
    useEffect(() => {
        if (entry.poster || !tmdbReady || !entry.tmdb) return undefined;
        let cancelled = false;
        tmdbPoster(tmdbKey, entry.type, entry.tmdb).then((p) => !cancelled && setPoster(p), () => {});
        return () => { cancelled = true; };
    }, [entry, tmdbKey, tmdbReady]);
    return (
        <div className="w-full" title={`${entry.title} isn't in your library`}>
            <div className="relative aspect-[2/3] rounded-xl overflow-hidden ring-1 ring-tv-border">
                <Poster src={poster} item={entry} className="absolute inset-0 opacity-35 grayscale" />
                <span className="absolute bottom-2 left-2 right-2 text-center px-2 py-1 rounded-md bg-black/70 text-[0.6875rem] font-medium text-white/90 backdrop-blur-sm">Not in your library</span>
            </div>
            <p className="mt-2 text-sm font-medium text-tv-subtle line-clamp-2 leading-snug">{entry.title}</p>
            <p className="mt-0.5 text-xs text-tv-subtle flex items-center gap-2">
                {entry.year && <span>{entry.year}</span>}
                <RatingBadge rating={entry.rating} />
            </p>
        </div>
    );
};

const Skeleton = () => Array.from({ length: 8 }, (_, i) => (
    <div key={i} aria-hidden="true" className="w-36 sm:w-40 flex-shrink-0 animate-pulse">
        <div className="aspect-[2/3] rounded-xl bg-tv-field ring-1 ring-tv-border" />
        <div className="mt-2 h-3.5 w-3/4 rounded bg-tv-field" />
    </div>
));

/**
 * One list (TMDB or MDBList), loaded when the row nears the screen and narrowed to what the
 * library has. Rows with nothing to show hide themselves; they report how many titles they
 * show (or their error) through `onResult`.
 */
const DiscoverRow = ({ row, type, settings, tmdbReady, index, indexLoading, rootRef, onOpen, onSeeAll, onResult }) => {
    const ref = useRef(null);
    const near = useNearScreen(ref, rootRef, `${type}|${row.id}`);
    const progress = useVodStore((s) => s.progress);
    const addonItem = useAddonItem(); // titles you haven't got, from Stremio addons
    const [state, setState] = useState({ entries: null, error: null });

    useEffect(() => {
        if (!near) return undefined;
        let cancelled = false;
        rowEntries(row, type, settings).then(
            (entries) => !cancelled && setState({ entries, error: null }),
            (err) => !cancelled && setState({ entries: [], error: err.message || 'Network error' }),
        );
        return () => { cancelled = true; };
    }, [near, row, type, settings]);

    const matched = useMemo(() => (state.entries ? matchEntries(index, state.entries, addonItem) : null), [index, state.entries, addonItem]);
    const available = matched ? matched.filter((m) => m.item) : [];
    const cards = settings.showMissing ? (matched || []).slice(0, ROW_SIZE) : available.slice(0, ROW_SIZE);
    const settled = !!state.entries && !indexLoading;
    const empty = settled && (state.error || !cards.length);

    useEffect(() => {
        if (settled) onResult(row.id, state.error ? { error: state.error } : { count: available.length });
    }, [settled, row.id, state.error, available.length, onResult]);

    if (empty) return null;
    return (
        <div ref={ref}>
            <PosterRow title={row.title} memoryKey={`${type}|${row.id}`} onSeeAll={available.length ? onSeeAll : undefined}>
                {cards.length ? cards.map((m) => (
                    <div key={m.item ? `${m.item.source}|${vodKey(m.item.type, m.item.id)}` : `missing|${m.entry.tmdb || m.entry.title}`} className="w-36 sm:w-40 flex-shrink-0">
                        {m.item
                            ? <PosterCard item={discoverCard(m)} onOpen={onOpen} progress={titleProgress(m.item, progress)} />
                            : <MissingCard entry={m.entry} tmdbKey={settings.tmdbKey} tmdbReady={tmdbReady} />}
                    </div>
                )) : <Skeleton />}
            </PosterRow>
        </div>
    );
};

/** Opens Settings at the discovery section. */
const openDiscoverSettings = () => {
    useStore.getState().setForceShowPlaylistManager(true);
    const started = Date.now();
    const scrollToSection = () => {
        const el = document.getElementById('discover-settings');
        if (el) el.scrollIntoView({ block: 'start' });
        else if (Date.now() - started < 2000) requestAnimationFrame(scrollToSection);
    };
    setTimeout(scrollToSection, 50);
};

/* ---------- Home ---------- */

/**
 * Movies or Series home, like a discovery app: Continue watching, My list, Recently added, then
 * rows from TMDB and MDBList (see discovery.js), each showing only titles in the library, once.
 * The provider's and media servers' own categories aren't shown: the lists sort the library.
 */
const VodHome = ({ type, onOpen }) => {
    const { myList, progress, setCategory, playVod, hideResume, unhideResume, settings } = useVodStore(useShallow((s) => ({
        myList: s.myList, progress: s.progress, setCategory: s.setCategory, playVod: s.playVod, hideResume: s.hideResume, unhideResume: s.unhideResume, settings: s.discover,
    })));
    const sources = useVodSources();
    const { index, loading: indexLoading, errors: indexErrors } = useLibraryIndex(sources, type);
    const resume = useResumeCards(type);
    const isOn = useFromSourcesOn();
    const saved = myList.filter((x) => x.type === type && isOn(x));
    const scrollRef = useRef(null);
    useScrollMemory(scrollRef, `home|${type}`);
    const tmdbReady = useTmdbReady(settings); // null while checking whether the site has a key
    const rows = useMemo(() => rowsFor(type, settings, tmdbReady), [type, settings, tmdbReady]);
    const [results, setResults] = useState({}); // row id -> { count } | { error }
    const onResult = useCallback((id, result) => setResults((r) => (r[id]?.count === result.count && r[id]?.error === result.error ? r : { ...r, [id]: result })), []);
    useEffect(() => setResults({}), [type, settings, tmdbReady]);

    // Newest titles across every source, one card per title; off unless turned on in Settings
    const showRecent = !!settings.showRecent;
    const recent = useMemo(() => {
        if (!index || !showRecent) return [];
        return mergeVersions([...index.items].sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, ROW_SIZE * 3)).slice(0, ROW_SIZE);
    }, [index, showRecent]);

    const takeOff = (group, name) => {
        hideResume(group);
        showUndo(`${name} removed from Continue watching`, () => unhideResume(group));
    };

    const reported = rows.filter((r) => results[r.id]);
    const allEmpty = !indexLoading && rows.length > 0 && reported.length === rows.length && reported.every((r) => !results[r.id].count);
    const rowErrors = [...new Set(reported.map((r) => results[r.id].error).filter(Boolean))];

    return (
        <div ref={scrollRef} data-page-scroll className="page-room h-full overflow-y-auto overflow-x-hidden custom-scrollbar px-4 sm:px-8">
            <Header type={type} title={LABELS[type].plural} subtitle={index?.size ? `${index.size.toLocaleString()} in your library` : null} />

            <div className="flex flex-wrap items-center gap-2 -mt-1 mb-6">
                <button
                    onClick={openDiscoverSettings}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-tv-surface border border-tv-border text-sm text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                >
                    <Sparkles size={14} aria-hidden="true" /> Choose rows
                </button>
            </div>

            {tmdbReady === false && (
                <div className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 p-4 rounded-xl bg-tv-surface border border-tv-border text-sm">
                    <Sparkles size={18} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                    <p className="flex-1 min-w-[14rem] text-tv-muted">
                        Add a free TMDB API key to get Trending, genre and streaming-service rows.
                    </p>
                    <button onClick={openDiscoverSettings} className="px-3 py-1.5 rounded-lg bg-tv-accent text-tv-on-accent text-sm font-semibold">Add key</button>
                </div>
            )}

            {resume.length > 0 && (
                <PosterRow title="Continue watching" memoryKey={`${type}|resume`}>
                    {resume.map((card) => <ResumeCard key={card.entry.key} card={card} onPlay={playVod} onOpen={onOpen} onHide={takeOff} />)}
                </PosterRow>
            )}

            {saved.length > 0 && (
                <PosterRow title="My list" memoryKey={`${type}|my-list`} onSeeAll={() => setCategory(type, MY_LIST)}>
                    {saved.slice(0, ROW_SIZE).map((item) => (
                        <div key={`${item.source}|${vodKey(item.type, item.id)}`} className="w-36 sm:w-40 flex-shrink-0">
                            <PosterCard item={item} onOpen={onOpen} progress={titleProgress(item, progress)} />
                        </div>
                    ))}
                </PosterRow>
            )}

            {recent.length > 0 && (
                <PosterRow title="Recently added" memoryKey={`${type}|recent`}>
                    {recent.map((item) => (
                        <div key={`${item.source}|${vodKey(item.type, item.id)}`} className="w-36 sm:w-40 flex-shrink-0">
                            <PosterCard item={item} onOpen={onOpen} progress={titleProgress(item, progress)} />
                        </div>
                    ))}
                </PosterRow>
            )}

            {!index && indexLoading && (
                <div className="flex items-center gap-2 text-sm text-tv-muted py-6">
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading your library… The first time can take a few seconds for large providers.
                </div>
            )}
            {!index && !indexLoading && indexErrors.length > 0 && (
                <Message>Couldn&apos;t load your library: {indexErrors.join('; ')}</Message>
            )}
            {index && indexErrors.length > 0 && (
                <p className="mb-6 text-sm text-tv-danger">
                    Some sources couldn&apos;t load, so their titles are missing: {indexErrors.join('; ')}
                </p>
            )}

            {index && rows.map((row) => (
                <DiscoverRow
                    key={row.id}
                    row={row}
                    type={type}
                    settings={settings}
                    tmdbReady={tmdbReady}
                    index={index}
                    indexLoading={indexLoading}
                    rootRef={scrollRef}
                    onOpen={onOpen}
                    onSeeAll={() => setCategory(type, `${DISCOVER}${row.id}`)}
                    onResult={onResult}
                />
            ))}

            {rowErrors.length > 0 && (
                <p className="mb-8 text-sm text-tv-danger">Some rows couldn&apos;t load: {rowErrors.join('; ')}</p>
            )}
            {allEmpty && !rowErrors.length && (
                <Message action={(
                    <button onClick={openDiscoverSettings} className="px-4 py-2 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text font-medium">Choose rows</button>
                )}
                >
                    None of the titles on your rows are in your library yet. Try other rows, or add your own MDBList lists.
                </Message>
            )}
        </div>
    );
};

export default VodHome;
