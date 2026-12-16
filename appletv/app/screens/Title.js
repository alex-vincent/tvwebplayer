/** A movie's or series' page: its story, Play, its files and copies, and a series' episodes. */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVodStore, progressFraction, WATCHED_AT } from '../../../src/store/useVodStore';
import { formatClock, formatDuration, vodKey } from '../../../src/utils/xtreamVod';
import { getSource } from '../../../src/utils/vodSources';
import { displayName, tidyList, versionLabel } from '../../../src/utils/vodTitles';
import { defaultFile, fileLabel } from '../../../src/utils/vodFiles';
import { recommendedEntries } from '../../../src/utils/discovery';
import { matchEntries, tmdbIdOf } from '../../../src/utils/libraryIndex';
import { Bar, Button, Focusable, IconButton, Icon, Message, Spinner, Txt, useEvent } from '../ui/kit';
import { CardRow, itemKey, Picture, PosterCard, POSTER_ROW_H, thumb, titleProgress } from '../ui/poster';
import { color, SAFE_X } from '../ui/theme';
import { useLibrary } from '../data/library';
import { discoverCard } from '../data/rows';
import { copiesOf, episodeItem, movieItem } from '../data/playItems';
import { openTitle, titleMenu } from './Library';
import { nav } from '../nav';

const sourceKey = (x) => `${x.source || 'xtream'}|${x.id}`;

/** Loads something for `key`: { value, error, loading, retry }. What was loaded for another key never shows. */
const useLoad = (key, load) => {
    const [state, setState] = useState({ key: null });
    const [attempt, setAttempt] = useState(0);
    const run = useEvent(load);
    useEffect(() => {
        if (!key) return undefined;
        let cancelled = false;
        setState({ key });
        Promise.resolve().then(run).then(
            (value) => !cancelled && setState({ key, value }),
            (err) => !cancelled && setState({ key, error: err.message || 'Network error' }),
        );
        return () => { cancelled = true; };
    }, [key, attempt, run]);
    const mine = state.key === key ? state : {};
    return { value: mine.value, error: mine.error, loading: !!key && mine.value === undefined && !mine.error, retry: () => setAttempt((n) => n + 1) };
};

const Episode = memo(({ ep, entry, current, onPress, onLongPress }) => {
    const fraction = progressFraction(entry);
    const watched = fraction >= WATCHED_AT;
    return (
        <Focusable grow={1.06} label={`Episode ${ep.episode}: ${ep.title}`} outerStyle={{ width: 400 }} onPress={() => onPress(ep)} onLongPress={() => onLongPress(ep)}>
            {(f) => (
                <>
                    <View style={{ borderRadius: 14, overflow: 'hidden', borderWidth: 4, borderColor: f ? color.focus : current ? 'rgba(255,255,255,0.35)' : 'transparent' }}>
                        <Picture src={thumb(ep.image, 'w500')} style={{ width: 392, height: 218 }} />
                        {watched && (
                            <View style={{ position: 'absolute', top: 10, right: 10, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.75)', alignItems: 'center', justifyContent: 'center' }}>
                                <Icon name="check" s={24} />
                            </View>
                        )}
                        {fraction > 0 && !watched && <Bar value={fraction} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, borderRadius: 0 }} />}
                    </View>
                    <Txt s="small" bold numberOfLines={1} style={{ marginTop: 10 }}>{ep.episode}. {ep.title}</Txt>
                    <Txt s={19} c={color.subtle} numberOfLines={3}>{ep.plot || formatDuration(ep.durationSecs)}</Txt>
                </>
            )}
        </Focusable>
    );
});
Episode.displayName = 'Episode';

const MoreLikeThis = ({ title }) => {
    const { index } = useLibrary(title.type);
    const settings = useVodStore((s) => s.discover);
    const progress = useVodStore((s) => s.progress);
    const tmdb = tmdbIdOf(index, title);
    const { value: entries } = useLoad(tmdb && `${title.type}|${tmdb}`, () => recommendedEntries(title.type, tmdb, settings).catch(() => []));
    const items = useMemo(() => {
        if (!entries || !index) return [];
        const mine = new Set([title, ...(title.versions || [])].map(sourceKey));
        return matchEntries(index, entries).filter((m) => m.item && !mine.has(sourceKey(m.item))).map(discoverCard).slice(0, 20);
    }, [entries, index, title]);
    if (!items.length) return null;
    return (
        <CardRow
            title="More like this" data={items} keyOf={itemKey} height={POSTER_ROW_H}
            renderCard={(x) => <PosterCard item={x} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(x, progress)} />}
        />
    );
};

export const Title = ({ item }) => {
    const isSeries = item.type === 'series';
    // The copy of the title being shown: the library can have it in several places
    const [copy, setCopy] = useState(item);
    const title = useMemo(() => ({ ...item, ...copy, versions: item.versions, name: item.name }), [item, copy]);
    const source = getSource(title.source);
    const progress = useVodStore((s) => s.progress);
    const saved = useVodStore((s) => s.myList.some((x) => x.type === item.type && String(x.id) === String(title.id)));
    const { toggleMyList, markWatched, markUnwatched } = useVodStore.getState();

    const { value: info, error, loading, retry } = useLoad(`${title.type}|${sourceKey(title)}`, () => {
        if (!source) throw new Error('This title\'s source has been removed, or is turned off in Settings.');
        return isSeries ? source.seriesInfo(title.id) : source.movieInfo(title.id);
    });

    /* ---------- Episodes ---------- */

    const episodes = useMemo(() => (isSeries && info?.seasons ? info.seasons.flatMap((s) => s.episodes) : []), [isSeries, info]);
    const series = useMemo(() => ({
        id: title.id, source: title.source || 'xtream', name: displayName(info?.name || title.name), poster: info?.poster || title.poster, backdrop: info?.backdrop,
        copies: copiesOf(title), imdb: info?.imdb || title.imdb || null, tmdb: info?.tmdb || title.tmdb || null,
    }), [title, info]);
    // Where to pick up: the last episode touched, or the one after it if it was finished
    const upNext = useMemo(() => {
        let latest = null;
        for (const e of Object.values(progress)) {
            if (e.series && String(e.series.id) === String(title.id) && (!latest || e.updated > latest.updated)) latest = e;
        }
        const at = latest ? episodes.findIndex((ep) => String(ep.id) === String(latest.id)) : -1;
        if (at < 0) return { ep: episodes[0], startAt: 0 };
        if (progressFraction(latest) >= WATCHED_AT) return { ep: episodes[at + 1] || episodes[0], startAt: 0 };
        return { ep: episodes[at], startAt: latest.pos > 30 ? latest.pos : 0 };
    }, [progress, episodes, title.id]);
    const [picked, setPicked] = useState(null); // an episode chosen in the list, shown at the top
    const focusEp = episodes.find((ep) => ep === picked) || upNext.ep;
    const [season, setSeason] = useState(null);
    const shownSeason = info?.seasons?.find((s) => s.number === (season ?? focusEp?.season)) || info?.seasons?.[0];

    /* ---------- Files ---------- */

    const playId = isSeries ? focusEp?.id : title.id;
    const files = useLoad(source?.fileVersions && playId != null ? `${sourceKey(title)}|${playId}` : null, () => source.fileVersions(isSeries ? 'episode' : 'movie', playId).catch(() => []));
    const [fileId, setFileId] = useState(null);
    const [quality, setQuality] = useState(null); // carries over to other episodes
    const list = files.value || [];
    const file = list.find((f) => f.fileId === fileId) || defaultFile(list.filter((f) => quality && f.resolution === quality)) || defaultFile(list);

    const versions = title.versions?.length > 1 ? title.versions : [];
    const chooseVersion = () => nav.menu('Which copy to play', [
        ...(list.length ? list.map((f) => ({
            title: fileLabel(f), detail: versions.length ? source?.label : '', selected: f.fileId === file?.fileId, onPress: () => { setFileId(f.fileId); setQuality(f.resolution); },
        })) : versions.length ? [{ title: versionLabel(title, source?.label) || source?.label || 'This copy', selected: true, onPress: () => {} }] : []),
        ...versions.filter((v) => sourceKey(v) !== sourceKey(title)).map((v) => ({
            title: versionLabel(v, getSource(v.source)?.label) || getSource(v.source)?.label || 'Another copy', detail: getSource(v.source)?.label,
            onPress: () => { setFileId(null); setPicked(null); setSeason(null); setCopy(v); },
        })),
    ]);

    /* ---------- Playing ---------- */

    const entry = isSeries ? focusEp && progress[vodKey('episode', focusEp.id)] : progress[vodKey('movie', title.id)];
    const watched = progressFraction(entry) >= WATCHED_AT;
    const resumeAt = entry && entry.pos > 30 && !watched ? entry.pos : 0;
    const itemAt = (startAt) => (isSeries ? episodeItem(series, focusEp, startAt, quality || file?.resolution, file) : movieItem(title, info, file, startAt));
    const play = (startAt) => nav.open('movie', { item: itemAt(startAt) });
    const ready = isSeries ? !!focusEp && !files.loading : !files.loading && (!!info || !!title.ext);
    const toggleWatched = () => (watched ? markUnwatched([itemAt(0).key]) : markWatched([itemAt(0)]));

    const onEpisode = useEvent((ep) => {
        if (ep === focusEp) { play(resumeAt); return; }
        const e = progress[vodKey('episode', ep.id)];
        nav.open('movie', { item: episodeItem(series, ep, e && e.pos > 30 && progressFraction(e) < WATCHED_AT ? e.pos : 0, quality || file?.resolution) });
    });
    const onEpisodeMenu = useEvent((ep) => {
        const done = progressFraction(progress[vodKey('episode', ep.id)]) >= WATCHED_AT;
        const upTo = episodes.slice(0, episodes.indexOf(ep) + 1);
        nav.menu(`${ep.episode}. ${ep.title}`, [
            { title: 'Play', icon: 'play', onPress: () => onEpisode(ep) },
            { title: 'Choose its copy', icon: 'layers', detail: 'Shows it at the top of the page', onPress: () => setPicked(ep) },
            { title: done ? 'Mark as not watched' : 'Mark as watched', icon: 'check', onPress: () => (done ? markUnwatched([vodKey('episode', ep.id)]) : markWatched([episodeItem(series, ep)])) },
            { title: 'Mark watched up to here', icon: 'check', onPress: () => markWatched(upTo.map((x) => episodeItem(series, x))) },
        ]);
    });

    const backdrop = thumb(info?.backdrop, 'w1280');
    const facts = [
        info?.year || title.year, !isSeries && formatDuration(info?.durationSecs), isSeries && info?.seasons && `${info.seasons.length} season${info.seasons.length === 1 ? '' : 's'}`,
        (info?.rating || title.rating) && `★ ${info?.rating || title.rating}`, tidyList(info?.genre),
    ].filter(Boolean).join('   ·   ');
    const name = displayName(info?.name || title.name);
    const epLabel = focusEp && `S${focusEp.season}:E${focusEp.episode}`;
    const playLabel = isSeries
        ? `${resumeAt ? 'Resume' : 'Play'} ${epLabel || ''}`.trim()
        : resumeAt ? `Resume from ${formatClock(resumeAt)}` : 'Play';
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 60 }}>
                <View style={{ minHeight: isSeries ? 640 : 760, justifyContent: 'flex-end', paddingHorizontal: SAFE_X, paddingTop: 110 }}>
                    <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
                        <Image source={backdrop || thumb(title.poster)} blurRadius={backdrop ? 0 : 40} contentFit="cover" contentPosition="top" transition={250} style={[StyleSheet.absoluteFill, { opacity: backdrop ? 0.75 : 0.4 }]} />
                        <LinearGradient colors={['rgba(17,17,17,0.95)', 'rgba(17,17,17,0.6)', 'transparent']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
                        <LinearGradient colors={['transparent', color.bg]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 360 }} />
                    </View>
                    <Txt s="title" bold numberOfLines={2} style={{ maxWidth: 1300 }}>{name}</Txt>
                    {facts ? <Txt s="small" c={color.muted} numberOfLines={1} style={{ marginTop: 8 }}>{facts}</Txt> : null}
                    {isSeries && focusEp && <Txt bold numberOfLines={1} style={{ marginTop: 20 }}>{epLabel} · {focusEp.title}</Txt>}
                    <Txt s="small" c={color.muted} numberOfLines={isSeries ? 3 : 4} style={{ marginTop: 10, maxWidth: 1180, lineHeight: 36 }}>
                        {(isSeries && focusEp?.plot) || info?.plot || (loading ? 'Loading…' : '')}
                    </Txt>
                    {!isSeries && info?.cast ? <Txt s="tiny" c={color.subtle} numberOfLines={1} style={{ marginTop: 10, maxWidth: 1180 }}>With {info.cast}</Txt> : null}
                    {file && <Txt s="tiny" c={color.subtle} numberOfLines={1} style={{ marginTop: 10 }}>{fileLabel(file)}</Txt>}
                    {error ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24, marginTop: 24 }}>
                            <Txt s="small" c={color.danger} style={{ flexShrink: 1 }}>Couldn&apos;t load its details: {error}</Txt>
                            <Button title="Try again" icon="back" onPress={retry} />
                        </View>
                    ) : null}
                    <FocusGuide autoFocus style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 24, marginTop: 28, height: 124 }}>
                        <Button first icon="play" fillIcon title={playLabel} busy={!ready && !error} onPress={() => ready && play(resumeAt)} />
                        {resumeAt > 0 && <Button icon="back" title="Start over" disabled={!ready} onPress={() => play(0)} />}
                        {(list.length > 1 || versions.length > 1) && <IconButton icon="layers" title="Copies" onPress={chooseVersion} />}
                        <IconButton
                            icon={saved ? 'check' : 'plus'} title={saved ? 'In My list' : 'Add to My list'}
                            onPress={() => toggleMyList({ ...title, year: info?.year || title.year, rating: info?.rating || title.rating, poster: title.poster || info?.poster })}
                        />
                        {ready && <IconButton icon="check" on={false} title={watched ? 'Mark as not watched' : 'Mark as watched'} onPress={toggleWatched} />}
                    </FocusGuide>
                </View>

                {isSeries && loading && <Spinner />}
                {isSeries && info && !episodes.length && <Message icon="film" text="This series has no episodes to play." style={{ padding: 60 }} />}
                {isSeries && shownSeason && (
                    <View style={{ marginTop: 10 }}>
                        {info.seasons.length > 1 && (
                            <FocusGuide autoFocus>
                                <FlatList
                                    horizontal data={info.seasons} keyExtractor={(s) => String(s.number)} showsHorizontalScrollIndicator={false} extraData={shownSeason}
                                    contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingVertical: 10, gap: 16 }}
                                    renderItem={({ item: s }) => (
                                        <Button title={s.name} icon={s === shownSeason ? 'check' : undefined} onPress={() => setSeason(s.number)} style={{ minHeight: 60, paddingHorizontal: 26 }} />
                                    )}
                                />
                            </FocusGuide>
                        )}
                        <FlatList
                            key={shownSeason.number}
                            horizontal data={shownSeason.episodes} keyExtractor={(ep) => String(ep.id)} showsHorizontalScrollIndicator={false} extraData={progress}
                            contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingVertical: 24, gap: 30 }}
                            getItemLayout={(_, i) => ({ length: 430, offset: SAFE_X + 430 * i, index: i })}
                            initialScrollIndex={Math.max(0, shownSeason.episodes.indexOf(focusEp))}
                            initialNumToRender={5} windowSize={5} removeClippedSubviews={false}
                            renderItem={({ item: ep }) => <Episode ep={ep} entry={progress[vodKey('episode', ep.id)]} current={ep === focusEp} onPress={onEpisode} onLongPress={onEpisodeMenu} />}
                        />
                    </View>
                )}
                <MoreLikeThis title={title} />
            </ScrollView>
        </View>
    );
};
