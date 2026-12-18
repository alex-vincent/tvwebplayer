/**
 * The top of the Movies and Series tabs, which stays put while the rows scroll under it: the title highlighted in
 * them, over its artwork. Until one is, a few of the week's titles, one at a time.
 */
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { create } from 'zustand';
import FocusGuide from '../ui/FocusGuide';
import { useVodStore, movieEntry, progressFraction, WATCHED_AT } from '../../../src/store/useVodStore';
import { formatDuration } from '../../../src/utils/xtreamVod';
import { getSource } from '../../../src/utils/vodSources';
import { displayName, tidyList } from '../../../src/utils/vodTitles';
import { Button, IconButton, Txt, useEvent } from '../ui/kit';
import { itemKey, thumb } from '../ui/poster';
import { color, SAFE_X, TABS_H } from '../ui/theme';
import { libraryIndex } from '../data/library';
import { tmdbIdIn, tmdbTitle, withTmdb } from '../data/tmdb';
import { tmdbIdOf } from '../../../src/utils/libraryIndex';
import { episodeItem, movieItem, seriesOf, upNextIn } from '../data/playItems';
import { nav } from '../nav';

// A title's own page has its artwork, name and facts in these same places, so they stay still as it opens
const NAME_H = 88; // a title's name, or its logo
const HEIGHT = 380;
const ART_H = TABS_H + HEIGHT + 250;
const SHOWN = 5;
const TRIED = 10; // titles asked about, to find that many with artwork
const AT_ONCE = 3;
const SETTLE_MS = 250; // on a poster, before its details are asked for
const PATIENCE_MS = 700; // then its name shows without them

/* ---------- Titles' details ---------- */

const details = new Map(); // title -> its details, kept while the app is open

/** A title's details when they've been loaded already, as on the way to its page. */
export const knownDetails = (item) => details.get(itemKey(item)) || null;

const loadDetails = async (item) => {
    const key = itemKey(item);
    if (!details.has(key)) {
        const source = getSource(item.source);
        // At the same time when its TMDB id is known; some providers only give that with the details
        const id = tmdbIdOf(libraryIndex(item.type), item);
        const asked = id && tmdbTitle(item.type, id);
        const info = await (item.type === 'series' ? source?.seriesInfo(item.id) : source?.movieInfo(item.id))?.catch(() => null);
        const more = await (asked || tmdbTitle(item.type, tmdbIdIn(item, info)));
        if (!info) return more;
        details.set(key, withTmdb(info, more));
    }
    return details.get(key) || null;
};

/** The week's titles that have wide artwork: { list: [{ item, info }], searching }. */
const useFeatured = (items) => {
    const [state, setState] = useState({ list: [], searching: true });
    const ids = items.slice(0, TRIED).map(itemKey).join();
    useEffect(() => {
        if (!ids) { setState({ list: [], searching: false }); return undefined; }
        let cancelled = false;
        (async () => {
            const list = [];
            const tried = items.slice(0, TRIED);
            const asked = [];
            for (const [i, item] of tried.entries()) {
                // The next few are asked about meanwhile, and still shown in order
                for (let n = i; n < Math.min(i + AT_ONCE, tried.length); n++) asked[n] ??= loadDetails(tried[n]);
                const info = await asked[i];
                if (cancelled) return;
                if (!info?.backdrop) continue;
                list.push({ item, info });
                setState({ list: [...list], searching: true }); // each as soon as it's known
                if (list.length === SHOWN) break;
            }
            setState({ list, searching: false });
        })();
        return () => { cancelled = true; };
    }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
    return state;
};

/* ---------- What's highlighted ---------- */

// Apart from the page's own state, so moving around doesn't draw all its rows again
const useHighlight = create(() => ({ shown: null })); // { item, info, loading? }

/**
 * A function for a row's cards to call with their title as the focus reaches them, or with null once it has left.
 * `onShow` gets what to show: { item, info, loading? }, or null.
 */
export const useHighlighter = (onShow) => {
    const timers = useRef([]);
    const latest = useRef(null);
    const show = useEvent(onShow);
    const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
    useEffect(() => () => { clear(); latest.current = null; }, []);
    return useEvent((item) => {
        clear();
        latest.current = item;
        if (!item) { show(null); return; }
        const put = (shown) => { if (latest.current === item) show({ item, ...shown }); };
        const known = details.get(itemKey(item));
        timers.current.push(setTimeout(() => {
            if (known) { put({ info: known }); return; }
            // What was there stays until the new one can take its place whole, unless that takes long
            const slow = setTimeout(() => put({ info: null, loading: true }), PATIENCE_MS);
            timers.current.push(slow);
            loadDetails(item).then((info) => { clearTimeout(slow); put({ info }); });
        }, known ? 80 : SETTLE_MS));
    });
};

/** For the Movies and Series tabs: shows it in their top. */
export const useFeaturedHighlighter = () => {
    useEffect(() => { useHighlight.setState({ shown: null }); }, []);
    return useHighlighter((shown) => useHighlight.setState({ shown }));
};

/** A title's name in its own lettering where TMDB has that, on the same line either way. */
export const Name = ({ info, name, height = NAME_H }) => {
    const [failed, setFailed] = useState(null);
    const logo = info?.logo && failed !== info.logo.uri ? info.logo : null;
    const width = logo && Math.min(640, height * logo.shape);
    return (
        <View style={{ minHeight: height, justifyContent: 'flex-end' }}>
            {logo
                ? <Image source={logo.uri} accessibilityLabel={name} contentFit="contain" contentPosition="left bottom" transition={200} onError={() => setFailed(logo.uri)} style={{ width, height: width / logo.shape }} />
                : <Txt s={60} bold numberOfLines={1} style={{ maxWidth: 1300 }}>{name}</Txt>}
        </View>
    );
};

/** The line under a name: its age rating in a box, then the rest. */
export const Facts = ({ shown, style }) => (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 18, height: 34 }, style]}>
        {shown.info?.age ? (
            <View style={{ borderWidth: 2, borderColor: color.subtle, borderRadius: 6, paddingHorizontal: 9, height: 30, justifyContent: 'center' }}>
                <Txt s={18} bold c={color.muted}>{shown.info.age}</Txt>
            </View>
        ) : null}
        <Txt s="small" c={color.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{factsOf(shown)}</Txt>
    </View>
);

/** A title's year, length, rating and genres, in one line. */
const factsOf = ({ item, info }) => [
    info?.year || item.year, item.type === 'movie' ? formatDuration(info?.durationSecs) : info?.seasons && `${info.seasons.length} season${info.seasons.length === 1 ? '' : 's'}`,
    (info?.rating || item.rating) && `★ ${info?.rating || item.rating}`, tidyList(info?.genre), info?.network,
].filter(Boolean).join('   ·   ');

/* ---------- The top itself ---------- */

/** A title's artwork, from the top of the screen. `top`: where that is from its parent. */
export const Art = ({ shown: { item, info }, top = 0 }) => {
    const wide = thumb(info?.backdrop, 'w1280');
    const drawn = useRef(false); // the first one is just there: only a change of artwork fades
    useEffect(() => { drawn.current = true; }, []);
    return (
        <View pointerEvents="none" style={{ position: 'absolute', top, left: 0, right: 0, height: ART_H }}>
            <Image source={wide || thumb(item.poster)} blurRadius={wide ? 0 : 40} contentFit="cover" contentPosition="top" cachePolicy="memory-disk" transition={drawn.current ? 300 : 0} style={[StyleSheet.absoluteFill, { opacity: wide ? 0.85 : 0.35 }]} />
            <LinearGradient colors={['rgba(17,17,17,0.92)', 'rgba(17,17,17,0.55)', 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 0.85, y: 0 }} style={StyleSheet.absoluteFill} />
            <LinearGradient colors={['rgba(17,17,17,0.75)', 'transparent']} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 220 }} />
            <LinearGradient colors={['transparent', 'rgba(17,17,17,0.85)', color.bg]} locations={[0, 0.6, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 480 }} />
        </View>
    );
};

/** What plays, and what its button says: from where it was left, or a series' next episode. */
export const playOf = ({ item, info }, progress) => {
    if (item.type === 'series') {
        const { ep, startAt } = upNextIn(item.id, (info?.seasons || []).flatMap((s) => s.episodes), progress);
        return ep && { label: `${startAt ? 'Resume' : 'Play'} S${ep.season}:E${ep.episode}`, item: episodeItem(seriesOf(item, info), ep, startAt) };
    }
    if (!info && !item.ext) return null;
    // Whichever of its copies it was left part way through, that one goes on
    const entry = movieEntry(item, progress);
    const startAt = entry && entry.pos > 30 && progressFraction(entry) < WATCHED_AT ? entry.pos : 0;
    if (startAt) return { label: 'Resume', item: { ...entry, startAt } };
    return { label: 'Play', item: movieItem(item, info, null, 0) };
};

/** `items`: what to choose the week's titles from. */
export const Featured = ({ type, items }) => {
    const { list, searching } = useFeatured(items);
    const highlighted = useHighlight((s) => s.shown);
    const [at, setAt] = useState(0);
    const progress = useVodStore((s) => s.progress);
    const myList = useVodStore((s) => s.myList);
    const shown = highlighted?.item.type === type ? highlighted : list[Math.min(at, list.length - 1)];
    // Its room is kept while there may be one, so the rows don't jump
    if (!shown) return <View style={{ height: searching ? HEIGHT : 20 }} />;
    const { item, info, loading } = shown;
    const place = list.findIndex((x) => itemKey(x.item) === itemKey(item));
    const next = () => { setAt((place < 0 ? at : place + 1) % list.length); useHighlight.setState({ shown: null }); };
    const saved = myList.some((x) => x.type === type && String(x.id) === String(item.id));
    const play = playOf(shown, progress);
    return (
        // The artwork goes on below this, behind the rows
        <View style={{ height: HEIGHT }}>
            <Art shown={shown} top={-TABS_H} />
            <View style={{ paddingHorizontal: SAFE_X }}>
                <Name info={info} name={displayName(info?.name || item.name)} />
                <Facts shown={shown} style={{ marginTop: 10, maxWidth: 1150 }} />
                {/* Always room for three lines, so the top stays still from one title to the next */}
                <Txt s="small" c={color.muted} numberOfLines={3} style={{ marginTop: 10, maxWidth: 1100, lineHeight: 36, height: 108 }}>{info?.plot || ''}</Txt>
                <FocusGuide autoFocus style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 24, marginTop: 18, height: 112 }}>
                    <Button icon="play" fillIcon title={play?.label || 'Play'} busy={loading} disabled={!play && !loading} onPress={() => play && nav.open('movie', { item: play.item })} />
                    <Button title="More info" onPress={() => nav.open('title', { item })} />
                    <IconButton
                        icon={saved ? 'check' : 'plus'} title={saved ? 'In My list' : 'Add to My list'}
                        onPress={() => useVodStore.getState().toggleMyList({ ...item, year: info?.year || item.year, rating: info?.rating || item.rating, poster: item.poster || info?.poster })}
                    />
                    {list.length > 1 && <IconButton icon="next" title="Next title" onPress={next} />}
                    {list.length > 1 && (
                        <View style={{ flexDirection: 'row', gap: 10, height: 72, alignItems: 'center' }}>
                            {list.map((x, i) => <View key={itemKey(x.item)} style={{ width: i === place ? 26 : 10, height: 10, borderRadius: 5, backgroundColor: i === place ? color.text : 'rgba(255,255,255,0.35)' }} />)}
                        </View>
                    )}
                </FocusGuide>
            </View>
        </View>
    );
};
