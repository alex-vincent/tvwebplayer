/** The rows of the Movies and Series pages: the website's discovery lists, narrowed to what the library has. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVodStore, continueWatching, resumeGroup } from '../../../src/store/useVodStore';
import { rowsFor, rowEntries, useTmdbReady } from '../../../src/utils/discovery';
import { matchEntries } from '../../../src/utils/libraryIndex';
import { useAddonItem } from '../../../src/utils/vodSources';
import { mergeVersions } from '../../../src/utils/vodTitles';
import { nextEpisode } from './playItems';

const ROW_SIZE = 24;

/** A list's card: the library's copy, with the list's artwork and ids when it has some. */
export const discoverCard = ({ entry, item }) => ({
    ...item,
    poster: entry.poster || item.poster,
    rating: item.rating || entry.rating,
    year: item.year || entry.year,
    tmdb: item.tmdb || entry.tmdb || null,
    imdb: item.imdb || entry.imdb || null,
});

const recentOf = new WeakMap(); // index -> its newest titles

/** The newest titles, found in one pass: sorting a big library takes long enough here to notice. */
export const recentlyAdded = (index, count) => {
    if (!index) return [];
    if (!recentOf.has(index)) recentOf.set(index, newestIn(index, count));
    return recentOf.get(index);
};

const newestIn = (index, count) => {
    const newest = []; // newest first
    const keep = count * 3; // copies of one title fold into one
    for (const item of index.items) {
        const added = item.added || 0;
        if (newest.length === keep && added <= (newest[keep - 1].added || 0)) continue;
        let at = newest.length;
        while (at > 0 && (newest[at - 1].added || 0) < added) at -= 1;
        newest.splice(at, 0, item);
        if (newest.length > keep) newest.pop();
    }
    return mergeVersions(newest).slice(0, count);
};

// What the rows had last, so a tab gone back to has them at once
const last = { settings: null, movie: {}, series: {} }; // type -> row id -> entries
const matched = { movie: new Map(), series: new Map() }; // type -> row id -> { index, list, addonItem, items }: not matched again unless something changed
const lastEntries = (type, settings) => {
    if (last.settings !== settings) Object.assign(last, { settings, movie: {}, series: {} });
    return last[type];
};

/** Has the rows' lists before the tabs are opened. */
export const readyLists = () => {
    const { discover: settings } = useVodStore.getState();
    for (const type of ['movie', 'series']) {
        Promise.all(rowsFor(type, settings, true).map((row) => rowEntries(row, type, settings).then((list) => [row.id, list], () => null))).then((lists) => {
            if (useVodStore.getState().discover === settings) last[type] = { ...Object.fromEntries(lists.filter(Boolean)), ...lastEntries(type, settings) };
        });
    }
};

/** [{ id, title, items, row? }] with only rows that have something; loading until the lists have arrived. */
export const useDiscoverRows = (type, index) => {
    const settings = useVodStore((s) => s.discover);
    const addonItem = useAddonItem();
    const tmdbReady = useTmdbReady(settings);
    const rows = useMemo(() => rowsFor(type, settings, tmdbReady), [type, settings, tmdbReady]);
    const [entries, setEntries] = useState(() => lastEntries(type, settings)); // row id -> entries
    useEffect(() => {
        let cancelled = false;
        // All at once when they arrive together, as they mostly do (one request holds the usual rows)
        let batch = {};
        let timer = null;
        const put = (id, list) => {
            batch[id] = list;
            timer ||= setTimeout(() => { timer = null; const ready = batch; batch = {}; if (cancelled) return; last[type] = { ...lastEntries(type, settings), ...ready }; setEntries(last[type]); }, 80);
        };
        setEntries(lastEntries(type, settings));
        rows.forEach((row) => rowEntries(row, type, settings).then((list) => put(row.id, list), () => put(row.id, [])));
        return () => { cancelled = true; clearTimeout(timer); };
    }, [rows, type, settings]);

    const shown = useMemo(() => rows.map((row) => {
        const list = entries[row.id];
        if (!list || !index) return null;
        const before = matched[type].get(row.id);
        const same = before && before.index === index && before.list === list && before.addonItem === addonItem;
        const items = same ? before.items : matchEntries(index, list, addonItem).filter((m) => m.item).slice(0, ROW_SIZE).map(discoverCard);
        if (!same) matched[type].set(row.id, { index, list, addonItem, items });
        return items.length ? { id: row.id, title: row.title, items, row } : null;
    }).filter(Boolean), [type, rows, entries, index, addonItem]);
    return { rows: shown, loading: tmdbReady === null || rows.some((r) => !entries[r.id]) };
};

/** What's trending this week that the library has. Just the one list, for Search. */
export const useTrending = (type, index) => {
    const settings = useVodStore((s) => s.discover);
    const tmdbReady = useTmdbReady(settings);
    const [items, setItems] = useState([]);
    useEffect(() => {
        const [row] = tmdbReady === null || !index ? [] : rowsFor(type, settings, tmdbReady);
        if (!row) return undefined;
        let cancelled = false;
        rowEntries(row, type, settings).then(
            (list) => !cancelled && setItems(matchEntries(index, list).filter((m) => m.item).slice(0, ROW_SIZE).map(discoverCard)), () => {},
        );
        return () => { cancelled = true; };
    }, [type, index, settings, tmdbReady]);
    return items;
};

// An entry at 0 is an episode gone back to, which is next (see history.js). The website's list leaves out what's barely
// started, so it's given those as further on
const asStarted = (progress) => Object.fromEntries(Object.entries(progress).map(([key, e]) => [key, e.pos === 0 && e.series ? { ...e, pos: 31, dur: Math.max(e.dur, 60), unstarted: true } : e]));

/** Continue watching: unfinished titles, and the next episode of series whose last one was finished. */
export const useResume = (type) => {
    const progress = useVodStore((s) => s.progress);
    const hidden = useVodStore((s) => s.hiddenResume);
    const servers = useVodStore((s) => s.mediaServers);
    const off = useMemo(() => new Set(servers.filter((x) => x.off).map((x) => `server:${x.id}`)), [servers]);
    const entries = useMemo(
        () => continueWatching(asStarted(progress), hidden)
            .filter((e) => !off.has(e.series?.source || e.source) && (type === 'movie' ? e.type === 'movie' : e.type === 'episode')).slice(0, ROW_SIZE),
        [progress, hidden, type, off],
    );
    const [nextUp, setNextUp] = useState({});
    const asked = useRef(new Set());
    useEffect(() => {
        entries.filter((e) => e.finished && !asked.current.has(e.key)).forEach((e) => {
            asked.current.add(e.key);
            nextEpisode(e).catch(() => null).then((item) => setNextUp((m) => ({ ...m, [e.key]: item })));
        });
    }, [entries]);
    const before = useRef(new Map()); // group -> its card, which stays while the next episode is looked up
    return useMemo(() => {
        const cards = entries.flatMap((entry) => {
            const group = resumeGroup(entry);
            if (entry.unstarted) {
                const { unstarted, ...item } = entry;
                return [{ group, entry, item: { ...item, pos: 0, startAt: 0 }, upNext: true }];
            }
            if (!entry.finished) return [{ group, entry, item: { ...entry, startAt: entry.pos }, upNext: false }];
            if (nextUp[entry.key]) return [{ group, entry, item: nextUp[entry.key], upNext: true }];
            return nextUp[entry.key] === undefined && before.current.has(group) ? [before.current.get(group)] : [];
        });
        before.current = new Map(cards.map((c) => [c.group, c]));
        return cards;
    }, [entries, nextUp]);
};
