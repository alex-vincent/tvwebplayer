/** The Movies and Series tabs: Continue watching, My list, then rows of lists narrowed to the library. */
import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { useVodStore, progressFraction } from '../../../src/store/useVodStore';
import { rowEntries } from '../../../src/utils/discovery';
import { matchEntries } from '../../../src/utils/libraryIndex';
import { formatClock } from '../../../src/utils/xtreamVod';
import { displayName, mergeVersions } from '../../../src/utils/vodTitles';
import { Bar, Button, Focusable, Message, outlined, Spinner, Txt, useEvent } from '../ui/kit';
import { CardRow, Frame, itemKey, Picture, PosterCard, POSTER_ROW_H, thumb, titleProgress } from '../ui/poster';
import FocusGuide from '../ui/FocusGuide';
import { color, POSTER_H, POSTER_W, SAFE_X } from '../ui/theme';
import { useLibrary } from '../data/library';
import { historyOptions } from '../data/history';
import { discoverCard, recentlyAdded, useDiscoverRows, useResume } from '../data/rows';
import { Featured, useFeaturedHighlighter } from './Featured';
import { nav } from '../nav';

const RESUME_W = 420;
const RESUME_H = 236;
const RESUME_ROW_H = RESUME_H + 122;
const NAMES = { movie: 'movies', series: 'series' };

export const openTitle = (item) => nav.open('title', { item });

/** The menu for a title (a long press). */
export const titleMenu = (item) => {
    const { myList, toggleMyList } = useVodStore.getState();
    const saved = myList.some((x) => x.type === item.type && String(x.id) === String(item.id));
    nav.menu(displayName(item.name), [
        { title: 'Open', icon: 'film', onPress: () => openTitle(item) },
        { title: saved ? 'Remove from My list' : 'Add to My list', icon: saved ? 'check' : 'plus', onPress: () => toggleMyList(item) },
        ...historyOptions(item),
    ]);
};

/** The title a Continue watching card belongs to. */
const titleOf = (e) => (e.series
    ? { type: 'series', id: e.series.id, source: e.series.source || e.source || 'xtream', name: e.series.name, poster: e.series.poster, tmdb: e.series.tmdb || null, imdb: e.series.imdb || null }
    : { type: 'movie', id: e.id, source: e.source || 'xtream', name: e.title, poster: e.poster, ext: e.ext, tmdb: e.tmdb || null, imdb: e.imdb || null });

const ResumeCard = ({ card, onFocus }) => {
    const { entry, item, upNext } = card;
    const name = displayName(entry.series?.name || entry.title);
    const left = Math.max(0, (entry.dur || 0) - (entry.pos || 0));
    const play = () => nav.open('movie', { item });
    return (
        <Focusable
            grow={1.07} label={name} outerStyle={{ width: RESUME_W }} onFocus={() => onFocus(titleOf(entry))} onPress={play}
            onLongPress={() => nav.menu(name, [
                { title: upNext ? 'Play' : 'Resume', icon: 'play', onPress: play },
                { title: 'Open its page', icon: 'film', onPress: () => openTitle(titleOf(entry)) },
                ...historyOptions(titleOf(entry), item),
            ])}
        >
            {(f) => (
                <>
                    <Frame focused={f} width={RESUME_W} height={RESUME_H}>
                        <Picture src={thumb(item.backdrop || item.poster, 'w780')} style={{ width: RESUME_W, height: RESUME_H }} />
                        {upNext && (
                            <View style={{ position: 'absolute', top: 10, left: 10, backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 4 }}>
                                <Txt s={19} bold>Up next</Txt>
                            </View>
                        )}
                        {!upNext && <Bar value={progressFraction(entry)} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 0 }} />}
                    </Frame>
                    <Txt s="small" bold={f} numberOfLines={1} style={{ marginTop: 14 }}>{name}</Txt>
                    <Txt s={19} c={color.subtle} numberOfLines={1}>
                        {upNext ? `S${item.season}:E${item.episode} · ${item.title}` : `${entry.series ? `S${entry.season}:E${entry.episode} · ` : ''}${formatClock(left)} left`}
                    </Txt>
                </>
            )}
        </Focusable>
    );
};

const MoreCard = ({ onPress }) => (
    <Focusable
        grow={1.07} label="See all" onPress={onPress}
        style={(f) => ({ width: POSTER_W, height: POSTER_H, borderRadius: 14, alignItems: 'center', justifyContent: 'center', ...outlined(f, color.surface) })}
    >
        <Txt bold>See all</Txt>
    </Focusable>
);

export const Library = ({ type }) => {
    const { index, loading, errors, sources } = useLibrary(type);
    const progress = useVodStore((s) => s.progress);
    const myList = useVodStore((s) => s.myList);
    const resume = useResume(type);
    const { rows: lists, loading: listsLoading } = useDiscoverRows(type, index);
    const recent = useMemo(() => recentlyAdded(index, 24), [index]);

    const trending = lists[0]?.items || recent;
    const highlight = useFeaturedHighlighter();
    const browse = useEvent(() => nav.open('grid', { type, title: `All ${NAMES[type]}`, all: true }));

    const rows = useMemo(() => {
        const saved = myList.filter((x) => x.type === type);
        return [
            ...(resume.length ? [{ id: 'resume', title: 'Continue watching', resume }] : []),
            ...(saved.length ? [{ id: 'mylist', title: 'My list', items: saved }] : []),
            ...lists.slice(0, 1),
            ...(recent.length ? [{ id: 'recent', title: 'Recently added', items: recent }] : []),
            ...lists.slice(1),
            ...(index?.size ? [{ id: 'end' }] : []),
        ];
    }, [resume, myList, type, lists, recent, index]);

    const renderRow = useEvent(({ item: row }) => {
        if (row.id === 'end') {
            return (
                <FocusGuide autoFocus style={{ flexDirection: 'row', alignItems: 'center', gap: 30, paddingLeft: SAFE_X, marginTop: 10 }}>
                    <Button title={`Browse all ${NAMES[type]}`} icon="layers" onPress={browse} />
                    <Txt s="small" c={color.subtle}>{index.size.toLocaleString()} in your library</Txt>
                </FocusGuide>
            );
        }
        if (row.resume) {
            return <CardRow title={row.title} data={row.resume} keyOf={(c) => c.group} cardWidth={RESUME_W} height={RESUME_ROW_H} renderCard={(card) => <ResumeCard card={card} onFocus={highlight} />} />;
        }
        return (
            <CardRow
                title={row.title} data={row.row ? [...row.items, { more: row }] : row.items} keyOf={(x) => (x.more ? 'more' : itemKey(x))} height={POSTER_ROW_H}
                renderCard={(x) => (x.more
                    ? <MoreCard onPress={() => nav.open('grid', { type, title: row.title, row: row.row })} />
                    : <PosterCard item={x} onFocus={highlight} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(x, progress)} />)}
            />
        );
    });

    if (!sources.length) {
        return (
            <Message icon="server" title={`No ${NAMES[type]} yet`} text="Movies and series come from an Xtream provider, or a Silo or Jellyfin server.">
                <Button icon="plus" title="Add a source" onPress={() => nav.open('add')} />
            </Message>
        );
    }
    if (!index && errors.length && !loading) return <Message title={`Couldn't load your ${NAMES[type]}`} text={errors.join('\n')} />;
    if (!index || (listsLoading && !lists.length && !resume.length)) {
        return <Spinner style={{ flex: 1 }} text={`Loading your ${NAMES[type]}… The first time can take a minute.`} />;
    }
    if (!index.size) return <Message icon="film" title={`No ${NAMES[type]} found`} text="Your provider and servers don't list any." />;
    return (
        <View style={{ flex: 1 }}>
            <Featured type={type} items={trending} />
            <FlatList
                data={rows}
                extraData={progress}
                keyExtractor={(r) => r.id}
                renderItem={renderRow}
                initialNumToRender={3}
                maxToRenderPerBatch={2}
                windowSize={5}
                removeClippedSubviews={false}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 60 }}
            />
        </View>
    );
};

/* ---------- A list in full ---------- */

const COLUMNS = 7;
const PAGE = 700; // titles added each time the end comes near: folding 50,000 at once would freeze the screen
const SORTS = [['added', 'Recently added'], ['name', 'A–Z'], ['rating', 'Top rated'], ['year', 'Newest']];

/** Plain comparisons: localeCompare takes many seconds on a big library here. */
const sorted = (items, sort) => {
    if (sort === 'name') {
        return items.map((item) => [displayName(item.name).toLowerCase().replace(/^(the|a|an) /, ''), item])
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item);
    }
    return [...items].sort((a, b) => (b[sort] || 0) - (a[sort] || 0));
};

export const Grid = ({ type, title, row, all }) => {
    const { index } = useLibrary(type);
    const settings = useVodStore((s) => s.discover);
    const progress = useVodStore((s) => s.progress);
    const [entries, setEntries] = useState(null);
    const [sort, setSort] = useState('added');
    const [list, setList] = useState(null); // { sort, items }
    const [count, setCount] = useState(PAGE);
    useEffect(() => {
        if (!row) return undefined;
        let cancelled = false;
        rowEntries(row, type, settings, 25).then((found) => !cancelled && setEntries(found), () => !cancelled && setEntries([]));
        return () => { cancelled = true; };
    }, [row, type, settings]);
    useEffect(() => {
        if (!index || (!all && !entries)) return undefined;
        // After the button has shown its press: sorting a big library takes a moment
        const t = setTimeout(() => {
            setCount(PAGE);
            setList({ sort, items: all ? sorted(index.items, sort) : matchEntries(index, entries).filter((m) => m.item).map(discoverCard) });
        }, 50);
        return () => clearTimeout(t);
    }, [index, entries, all, sort]);
    const shown = useMemo(() => (list && all ? mergeVersions(list.items.slice(0, count)) : list?.items), [list, all, count]);
    return (
        <View style={{ flex: 1, backgroundColor: color.bg, paddingTop: 60 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, paddingHorizontal: SAFE_X, minHeight: 80 }}>
                <Txt s="heading" bold style={{ flex: 1 }}>{title}</Txt>
                {all && SORTS.map(([id, label]) => (
                    <Button
                        key={id} title={label} icon={sort === id ? 'check' : undefined} busy={sort === id && !!list && list.sort !== id}
                        onPress={() => setSort(id)} style={{ minHeight: 60, paddingHorizontal: 24 }}
                    />
                ))}
            </View>
            {!shown ? <Spinner style={{ flex: 1 }} /> : (
                <FlatList
                    key={list.sort}
                    data={shown}
                    numColumns={COLUMNS}
                    keyExtractor={itemKey}
                    renderItem={({ item, index: i }) => (
                        <View style={{ width: (1920 - SAFE_X * 2) / COLUMNS, alignItems: 'center', height: POSTER_ROW_H }}>
                            <PosterCard item={item} first={i === 0} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(item, progress)} />
                        </View>
                    )}
                    getItemLayout={(_, i) => ({ length: POSTER_ROW_H, offset: POSTER_ROW_H * i, index: i })}
                    contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingTop: 30, paddingBottom: 60 }}
                    initialNumToRender={3}
                    windowSize={5}
                    removeClippedSubviews={false}
                    onEndReached={() => all && setCount((n) => (n < list.items.length ? n + PAGE : n))}
                    onEndReachedThreshold={3}
                    ListEmptyComponent={<Message icon="film" text="Nothing from this list is in your library." />}
                />
            )}
        </View>
    );
};
