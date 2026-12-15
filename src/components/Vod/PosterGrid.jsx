import React, { memo, useEffect, useRef, useState } from 'react';
import { Film, Star, Layers } from 'lucide-react';
import { useVodStore, progressFraction } from '../../store/useVodStore';
import { vodKey } from '../../utils/xtreamVod';
import { cleanTitle, qualityTags } from '../../utils/vodTitles';
import { useBetterPoster } from '../../utils/betterPosters';
import { openFromPoster } from '../../utils/viewTransition';
import { useScrollMemory } from '../Shared/useScrollMemory';

/** Smaller TMDB poster sizes for grids (the API hands out 600px+ images). */
export const posterThumb = (url, size = 'w342') =>
    typeof url === 'string' ? url.replace(/(image\.tmdb\.org\/t\/p\/)[^/]+\//, `$1${size}/`) : '';

/**
 * A poster image, or a film icon when there's none. With `item` (a movie or series: type, tmdb),
 * the BetterPosters artwork when that's on, in place of `src`: the card stays empty until it has
 * loaded (the service draws a poster the first time it's asked, which can take a few seconds),
 * and `src` shows only if it doesn't load. `onBetterShown(bool)` says whether it's showing.
 * The picture fades in once loaded, unless the browser had it ready.
 */
export const Poster = ({ src, item = null, alt = '', className = '', iconSize = 28, onBetterShown }) => {
    const better = useBetterPoster(item);
    const [failed, setFailed] = useState(() => new Set());
    const [loaded, setLoaded] = useState(null); // the address that has loaded
    useEffect(() => setFailed(new Set()), [src, better.src]);
    const fail = (url) => setFailed((f) => new Set(f).add(url));
    const top = better.src && !failed.has(better.src) ? better.src : null;
    const shown = top || (better.waiting ? null : src && !failed.has(src) ? src : null);
    const topShown = !!top && loaded === top;
    useEffect(() => { onBetterShown?.(topShown); }, [topShown]); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <div className={`${/\babsolute\b/.test(className) ? '' : 'relative'} bg-tv-field overflow-hidden ${className}`}>
            {shown && (
                <img
                    key={shown}
                    // Ready already (seen before): shown at once, without the fade
                    ref={(el) => { if (el?.complete && el.naturalWidth && loaded !== shown) setLoaded(shown); }}
                    src={shown}
                    alt={alt}
                    loading="lazy"
                    decoding="async"
                    onLoad={() => setLoaded(shown)}
                    onError={() => fail(shown)}
                    className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${loaded === shown ? 'opacity-100' : 'opacity-0'}`}
                />
            )}
            {!shown && !better.waiting && (
                <div className="absolute inset-0 flex items-center justify-center text-tv-subtle">
                    <Film size={iconSize} aria-hidden="true" />
                </div>
            )}
        </div>
    );
};

export const RatingBadge = ({ rating, className = '' }) => rating ? (
    <span className={`inline-flex items-center gap-1 ${className}`}>
        <Star size={12} className="text-amber-400" fill="currentColor" aria-hidden="true" />
        {rating}
    </span>
) : null;

/** Picture-quality tags across every copy of a title, best first ("4K", "HDR"). */
const posterBadges = (item) => {
    const names = item.versions ? item.versions.map((v) => v.name) : [item.name];
    const tags = new Set(names.flatMap(qualityTags));
    tags.delete('HD'); tags.delete('SD'); // the usual: not worth a badge
    return [...tags];
};

/** Watched share of a title: the furthest of its copies. */
export const titleProgress = (item, progress) => {
    if (item.type !== 'movie') return 0;
    const ids = item.versions ? item.versions.map((v) => v.id) : [item.id];
    return Math.max(0, ...ids.map((id) => progressFraction(progress[vodKey('movie', id)])));
};

/** A poster with title, year and rating. `progress` (0–1) draws a watched bar. */
export const PosterCard = memo(({ item, onOpen, progress = 0, subtitle }) => {
    const { title, year } = cleanTitle(item.name);
    const badges = posterBadges(item);
    const copies = item.versions?.length || 0;
    const better = useBetterPoster(item);
    const [betterShown, setBetterShown] = useState(false);
    return (
        <button
            onClick={(e) => openFromPoster(e.currentTarget.querySelector('[data-poster]'), () => onOpen(item))}
            className="group relative w-full text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tv-accent"
            title={copies > 1 ? `${title} (${copies} versions)` : title}
        >
            <div data-poster={`${item.source || 'xtream'}|${vodKey(item.type, item.id)}`} className="relative aspect-[2/3] rounded-xl overflow-hidden shadow-sm ring-1 ring-tv-border group-hover:ring-2 group-hover:ring-tv-accent transition">
                <Poster src={posterThumb(item.poster)} item={item} onBetterShown={setBetterShown} className="absolute inset-0 group-hover:scale-[1.03] transition-transform duration-300" />
                {badges.length > 0 && (
                    <div className={`absolute ${better.topTag && betterShown ? 'top-[13%]' : 'top-1.5'} left-1.5 flex gap-1`} aria-hidden="true">
                        {badges.slice(0, 2).map((b) => (
                            <span key={b} className="px-1.5 py-px rounded bg-black/70 text-[0.625rem] font-bold tracking-wide text-white backdrop-blur-sm">{b}</span>
                        ))}
                    </div>
                )}
                {progress > 0 && (
                    <div className="absolute left-0 right-0 bottom-0 h-1 bg-black/50" aria-hidden="true">
                        <div className="h-full bg-tv-accent-media" style={{ width: `${Math.round(progress * 100)}%` }} />
                    </div>
                )}
            </div>
            <p className="mt-2 text-sm font-medium text-tv-text line-clamp-2 leading-snug group-hover:text-tv-accent-fg transition-colors">{title}</p>
            <p className="mt-0.5 text-xs text-tv-subtle flex items-center gap-2">
                {subtitle || (
                    <>
                        {(item.year || year) && <span>{item.year || year}</span>}
                        <RatingBadge rating={item.rating} />
                        {copies > 1 && (
                            <span className="inline-flex items-center gap-1" title={`${copies} versions`}>
                                <Layers size={11} aria-hidden="true" />{copies}
                                <span className="sr-only">versions</span>
                            </span>
                        )}
                    </>
                )}
            </p>
        </button>
    );
});

/** Stands in for a title whose page hasn't loaded yet. */
const PosterPlaceholder = () => (
    <div aria-hidden="true" className="animate-pulse">
        <div className="aspect-[2/3] rounded-xl bg-tv-field ring-1 ring-tv-border" />
        <div className="mt-2 h-3.5 w-3/4 rounded bg-tv-field" />
        <div className="mt-2 h-3 w-1/3 rounded bg-tv-field" />
    </div>
);

const GAP = 16;
const TEXT_HEIGHT = 64; // title (2 lines) + meta line under each poster
const OVERSCAN_ROWS = 2;

/**
 * Virtualized poster grid: only the rows in view are rendered, so categories with
 * thousands of titles (or search across the whole catalog) stay fast.
 * Owns its scroll container; `header` scrolls with the grid.
 *
 * `items` may hold `null` for titles still loading (paged categories): those show placeholders,
 * and `onRange(from, to)` hears which titles are in view so their pages can be fetched.
 */
const PosterGrid = ({ items, onOpen, header = null, resetKey, onRange }) => {
    const scrollRef = useRef(null);
    const [width, setWidth] = useState(0);
    const [height, setHeight] = useState(0);
    const [scrollTop, setScrollTop] = useState(0);
    const [headerHeight, setHeaderHeight] = useState(0);
    const headerRef = useRef(null);
    const frame = useRef(0);
    const progress = useVodStore((s) => s.progress);

    useEffect(() => {
        const el = scrollRef.current;
        const observer = new ResizeObserver(() => {
            // Inner width (minus padding)
            const style = getComputedStyle(el);
            setWidth(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
            setHeight(el.clientHeight);
            setHeaderHeight(headerRef.current?.offsetHeight || 0);
        });
        observer.observe(el);
        if (headerRef.current) observer.observe(headerRef.current);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
        setScrollTop(0);
    }, [resetKey]);

    useScrollMemory(scrollRef, resetKey && `grid|${resetKey}`);

    const onScroll = (e) => {
        const top = e.currentTarget.scrollTop;
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => setScrollTop(top));
    };

    const minCard = width < 500 ? 120 : 160;
    const columns = Math.max(2, Math.floor((width + GAP) / (minCard + GAP)));
    const cardWidth = width ? (width - GAP * (columns - 1)) / columns : minCard;
    const rowHeight = cardWidth * 1.5 + TEXT_HEIGHT + GAP;
    const rowCount = Math.ceil(items.length / columns);
    const gridTop = Math.max(0, scrollTop - headerHeight);
    const firstRow = Math.max(0, Math.floor(gridTop / rowHeight) - OVERSCAN_ROWS);
    const lastRow = Math.min(rowCount, Math.ceil((gridTop + height) / rowHeight) + OVERSCAN_ROWS);
    const firstIndex = firstRow * columns;
    const visible = items.slice(firstIndex, lastRow * columns);

    // Report the titles in view (only once the grid has been measured)
    const lastIndex = lastRow * columns;
    useEffect(() => {
        if (onRange && width && height) onRange(firstIndex, Math.max(lastIndex, firstIndex + columns));
    }, [onRange, firstIndex, lastIndex, columns, width, height]);

    return (
        <div ref={scrollRef} data-page-scroll onScroll={onScroll} className="page-room h-full overflow-y-auto overflow-x-hidden custom-scrollbar px-4 sm:px-8">
            <div ref={headerRef}>{header}</div>
            <div className="relative pb-8" style={{ height: rowCount * rowHeight + 32 }}>
                <div
                    className="grid absolute left-0 right-0"
                    style={{
                        top: firstRow * rowHeight,
                        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                        columnGap: GAP,
                        gridAutoRows: rowHeight,
                    }}
                >
                    {visible.map((item, i) => {
                        // Paged lists key by position: a title can move between pages while loading
                        if (!item) return <div key={`slot-${firstIndex + i}`} className="min-w-0"><PosterPlaceholder /></div>;
                        return (
                            <div key={onRange ? `slot-${firstIndex + i}` : `${item.source}|${vodKey(item.type, item.id)}`} className="min-w-0">
                                <PosterCard item={item} onOpen={onOpen} progress={titleProgress(item, progress)} />
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
};

export default PosterGrid;
