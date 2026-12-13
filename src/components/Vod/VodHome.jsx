import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore, continueWatching, progressFraction, resumeGroup } from '../../store/useVodStore';
import { sortItems, formatClock, vodKey } from '../../utils/xtreamVod';
import { getSource } from '../../utils/vodSources';
import { displayName, mergeVersions } from '../../utils/vodTitles';
import { PosterCard, Poster, posterThumb, titleProgress } from './PosterGrid';
import { episodeItem } from './VodDetail';
import { MY_LIST, LABELS, useVodCategories, Header, Message, PosterRow } from './vodShared';
import { Loader2, Play, X } from 'lucide-react';

const ROW_SIZE = 24; // titles shown in a category's row on the home page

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
    const entries = useMemo(
        () => continueWatching(progress, hidden).filter((e) => (type === 'movie' ? e.type === 'movie' : e.type === 'episode')),
        [progress, hidden, type],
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

/** Wide card: resumes playback (or starts the next episode) on click; × takes it off the row. */
const ResumeCard = ({ card, onPlay, onHide }) => {
    const { entry, item, upNext } = card;
    const left = Math.max(0, (entry.dur || 0) - (entry.pos || 0));
    const name = displayName(entry.series?.name || entry.title);
    const fraction = upNext ? 0 : progressFraction(entry);
    return (
        <div className="group relative w-64 flex-shrink-0">
            <button onClick={() => onPlay(item)} className="w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent" title={name}>
                <div className="relative aspect-video rounded-xl overflow-hidden ring-1 ring-tv-border group-hover:ring-2 group-hover:ring-tv-accent transition">
                    <Poster src={posterThumb(item.backdrop || item.poster, 'w500')} className="absolute inset-0" />
                    {upNext && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[0.6875rem] font-semibold text-white backdrop-blur-sm">Up next</span>
                    )}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                        <span className="w-12 h-12 rounded-full bg-white/90 text-black flex items-center justify-center"><Play size={22} fill="currentColor" aria-hidden="true" /></span>
                    </div>
                    {fraction > 0 && (
                        <div className="absolute left-0 right-0 bottom-0 h-1 bg-black/50" aria-hidden="true">
                            <div className="h-full bg-tv-accent-media" style={{ width: `${Math.round(fraction * 100)}%` }} />
                        </div>
                    )}
                </div>
                <p className="mt-2 text-sm font-medium text-tv-text truncate group-hover:text-tv-accent-fg">{name}</p>
                <p className="text-xs text-tv-subtle truncate">
                    {upNext
                        ? `S${item.season}:E${item.episode} · ${item.title}`
                        : `${entry.series ? `S${entry.season}:E${entry.episode} · ` : ''}${formatClock(left)} left`}
                </p>
            </button>
            <button
                onClick={() => onHide(resumeGroup(entry))}
                aria-label={`Remove ${name} from Continue watching`}
                title="Remove from Continue watching"
                className="absolute top-2 right-2 w-7 h-7 flex items-center justify-center rounded-full bg-black/70 text-white/90 hover:text-white hover:bg-black/90 backdrop-blur-sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition"
            >
                <X size={15} aria-hidden="true" />
            </button>
        </div>
    );
};

/* ---------- Rows ---------- */

/** True once `ref` comes within a screen of the scroll area `rootRef`. */
const useNearScreen = (ref, rootRef) => {
    const [near, setNear] = useState(false);
    useEffect(() => {
        if (near || !ref.current) return undefined;
        const observer = new IntersectionObserver(
            (entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); },
            { root: rootRef.current, rootMargin: '600px 0px' },
        );
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [near, ref, rootRef]);
    return near;
};

/** A category's newest titles, loaded when the row nears the screen. */
const CategoryRow = ({ source, category, type, rootRef, onOpen, onSeeAll }) => {
    const ref = useRef(null);
    const near = useNearScreen(ref, rootRef);
    const progress = useVodStore((s) => s.progress);
    const [state, setState] = useState({ items: null, error: null });
    const rawId = category.id.slice(category.id.lastIndexOf('|') + 1);

    useEffect(() => {
        if (!near) return undefined;
        let cancelled = false;
        // Sources that page (Silo) sort for us; the rest load the category and sort here
        const load = source.page
            ? source.page(type, rawId, 'added', 0).then((p) => p.items)
            : source.items(type, rawId).then((list) => sortItems(list, 'added'));
        load.then(
            (list) => !cancelled && setState({ items: mergeVersions(list).slice(0, ROW_SIZE), error: null }),
            (err) => !cancelled && setState({ items: [], error: err.message || 'Network error' }),
        );
        return () => { cancelled = true; };
    }, [near, source, type, rawId]);

    if (state.items && !state.items.length && !state.error) return null; // empty category
    return (
        <div ref={ref}>
            <PosterRow title={category.name} onSeeAll={onSeeAll}>
                {state.error ? (
                    <p className="text-sm text-tv-danger py-2">Couldn&apos;t load: {state.error}</p>
                ) : state.items ? state.items.map((item) => (
                    <div key={`${item.source}|${vodKey(item.type, item.id)}`} className="w-36 sm:w-40 flex-shrink-0">
                        <PosterCard item={{ ...item, categoryId: item.categoryId ?? rawId }} onOpen={onOpen} progress={titleProgress(item, progress)} />
                    </div>
                )) : Array.from({ length: 8 }, (_, i) => (
                    <div key={i} aria-hidden="true" className="w-36 sm:w-40 flex-shrink-0 animate-pulse">
                        <div className="aspect-[2/3] rounded-xl bg-tv-field ring-1 ring-tv-border" />
                        <div className="mt-2 h-3.5 w-3/4 rounded bg-tv-field" />
                    </div>
                ))}
            </PosterRow>
        </div>
    );
};

/* ---------- Home ---------- */

/** Movies or Series home: Continue watching, My list, then a row of posters per category. */
const VodHome = ({ type, onOpen }) => {
    const { myList, progress, setCategory, playVod, hideResume } = useVodStore(useShallow((s) => ({
        myList: s.myList, progress: s.progress, setCategory: s.setCategory, playVod: s.playVod, hideResume: s.hideResume,
    })));
    const { groups, categories, loading, error } = useVodCategories(type);
    const resume = useResumeCards(type);
    const saved = myList.filter((x) => x.type === type);
    const scrollRef = useRef(null);
    const shown = groups.filter((g) => g.categories.length || g.error);

    return (
        <div ref={scrollRef} className="h-full overflow-y-auto custom-scrollbar px-4 sm:px-8">
            <Header type={type} title={LABELS[type].plural} subtitle={categories.length ? `${categories.length} categories` : null} />

            {resume.length > 0 && (
                <PosterRow title="Continue watching">
                    {resume.map((card) => <ResumeCard key={card.entry.key} card={card} onPlay={playVod} onHide={hideResume} />)}
                </PosterRow>
            )}

            {saved.length > 0 && (
                <PosterRow title="My list" onSeeAll={() => setCategory(type, MY_LIST)}>
                    {saved.slice(0, ROW_SIZE).map((item) => (
                        <div key={`${item.source}|${vodKey(item.type, item.id)}`} className="w-36 sm:w-40 flex-shrink-0">
                            <PosterCard item={item} onOpen={onOpen} progress={titleProgress(item, progress)} />
                        </div>
                    ))}
                </PosterRow>
            )}

            {error ? (
                <Message>Couldn&apos;t load categories: {error}</Message>
            ) : !categories.length && loading ? (
                <div className="flex items-center gap-2 text-sm text-tv-muted py-6"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading categories…</div>
            ) : (
                <>
                    {/* Every category, by name, to jump straight to one */}
                    <section className="mb-8" aria-label="Categories">
                        {shown.map((g) => (
                            <div key={g.source.id} className="mb-3 last:mb-0">
                                {shown.length > 1 && <h2 className="text-xs font-medium text-tv-subtle mb-2">{g.source.label}</h2>}
                                {g.error ? (
                                    <p className="text-sm text-tv-danger">Couldn&apos;t load: {g.error}</p>
                                ) : (
                                    <div className="flex flex-wrap gap-2">
                                        {g.categories.map((c) => (
                                            <button
                                                key={c.id}
                                                onClick={() => setCategory(type, c.id)}
                                                className="px-3 py-1.5 rounded-full bg-tv-surface border border-tv-border text-sm text-tv-muted hover:text-tv-text hover:border-tv-subtle hover:bg-tv-hover transition"
                                            >
                                                {c.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ))}
                    </section>

                    {/* Media servers first: their rows show what was added lately */}
                    {[...shown].sort((a, b) => Number(a.source.kind === 'xtream') - Number(b.source.kind === 'xtream')).flatMap((g) => g.categories.map((c) => (
                        <CategoryRow
                            key={c.id}
                            source={g.source}
                            category={shown.length > 1 && g.source.kind !== 'xtream' ? { ...c, name: `${c.name} on ${g.source.label}` } : c}
                            type={type}
                            rootRef={scrollRef}
                            onOpen={onOpen}
                            onSeeAll={() => setCategory(type, c.id)}
                        />
                    )))}
                </>
            )}
        </div>
    );
};

export default VodHome;
