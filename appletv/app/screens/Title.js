/** A movie's or series' page: its story, Play, its files and copies, and a series' episodes. */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, FlatList, StyleSheet, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { useVodStore, isOfMovie, movieEntry, progressFraction, WATCHED_AT } from '../../../src/store/useVodStore';
import { formatClock, formatDuration, vodKey } from '../../../src/utils/xtreamVod';
import { getSource } from '../../../src/utils/vodSources';
import { displayName, versionLabel } from '../../../src/utils/vodTitles';
import { defaultFile, fileLabel } from '../../../src/utils/vodFiles';
import { recommendedEntries } from '../../../src/utils/discovery';
import { matchEntries, tmdbIdOf } from '../../../src/utils/libraryIndex';
import { Bar, Button, Focusable, IconButton, Icon, Message, Spinner, Txt, useEvent } from '../ui/kit';
import { CardRow, Frame, itemKey, Picture, PosterCard, POSTER_ROW_H, thumb, titleProgress } from '../ui/poster';
import { color, SAFE_X, TABS_H } from '../ui/theme';
import { focusNode, useBack, useLayer } from '../ui/layers';
import { PageRow, RowsPage } from '../ui/rows';
import { useLibrary } from '../data/library';
import { discoverCard } from '../data/rows';
import { episodeItem, episodeTitle, movieItem, seriesOf, upNextIn } from '../data/playItems';
import { tmdbIdIn, useTmdbSeason, useTmdbTitle, withTmdb } from '../data/tmdb';
import { Art, Facts, knownDetails, Name, playOf, useHighlighter } from './Featured';
import { openTitle, titleMenu } from './Library';
import { nav } from '../nav';

const sourceKey = (x) => `${x.source || 'xtream'}|${x.id}`;

/**
 * Where a movie's page starts: on the copy, and file, it was left part way through, so Resume goes on with the same one.
 * Otherwise the best copy, and the file that plays best.
 */
const startingCopy = (item) => {
    const entry = item.type === 'movie' && item.versions?.length > 1 ? movieEntry(item, useVodStore.getState().progress) : null;
    const copy = entry && progressFraction(entry) < WATCHED_AT && item.versions.find((v) => sourceKey(v) === sourceKey(entry));
    return copy ? { copy, fileId: entry.fileId || null } : { copy: item, fileId: null };
};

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

const EPISODE_W = 440;
const EPISODE_H = 248;
const EPISODE_GAP = 30;

const styles = StyleSheet.create({
    buttons: { flexDirection: 'row', alignItems: 'flex-start', gap: 24, height: 100 },
});

/** Just its picture, number, length and name: the top of the page tells what it's about. */
const Episode = memo(({ ep, entry, current, onFocus, onPress, onLongPress }) => {
    const fraction = progressFraction(entry);
    const watched = fraction >= WATCHED_AT;
    return (
        <Focusable grow={1.06} label={`Episode ${ep.episode}: ${ep.title}`} outerStyle={{ width: EPISODE_W }} onFocus={() => onFocus(ep)} onPress={() => onPress(ep)} onLongPress={() => onLongPress(ep)}>
            {(f) => (
                <>
                    <Frame focused={f} mark={current} width={EPISODE_W} height={EPISODE_H}>
                        <Picture src={thumb(ep.image, 'w780')} style={{ width: EPISODE_W, height: EPISODE_H, opacity: watched && !f ? 0.55 : 1 }} />
                        {watched && (
                            <View style={{ position: 'absolute', top: 12, right: 12, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.75)', alignItems: 'center', justifyContent: 'center' }}>
                                <Icon name="check" s={24} />
                            </View>
                        )}
                        {fraction > 0 && !watched && <Bar value={fraction} style={{ position: 'absolute', left: 16, right: 16, bottom: 14 }} />}
                    </Frame>
                    <Txt s={19} bold c={f ? color.muted : color.subtle} numberOfLines={1} style={{ marginTop: 16 }}>
                        {[`Episode ${ep.episode}`, formatDuration(ep.durationSecs)].filter(Boolean).join('   ·   ')}
                    </Txt>
                    <Txt s="small" bold c={f || current ? color.text : color.muted} numberOfLines={1} style={{ marginTop: 2 }}>{ep.title}</Txt>
                </>
            )}
        </Focusable>
    );
});
Episode.displayName = 'Episode';

const MoreLikeThis = ({ title, onHighlight, onEnter, onLeave }) => {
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
        <FocusGuide onFocusEnter={onEnter} onFocusLeave={onLeave}>
            <CardRow
                title="More like this" data={items} keyOf={itemKey} height={POSTER_ROW_H}
                renderCard={(x) => <PosterCard item={x} onFocus={onHighlight} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(x, progress)} />}
            />
        </FocusGuide>
    );
};

const PERSON_W = 180;
const Person = memo(({ person }) => (
    <Focusable grow={1.06} label={[person.name, person.role].filter(Boolean).join(', ')} outerStyle={{ width: PERSON_W }} style={{ alignItems: 'center' }}>
        {(f) => (
            <>
                <View style={{ width: 150, height: 150, borderRadius: 75, borderWidth: 4, borderColor: f ? color.focus : 'transparent', padding: 4 }}>
                    {person.photo
                        ? <Picture src={person.photo} style={{ flex: 1, borderRadius: 67 }} />
                        : (
                            <View style={{ flex: 1, borderRadius: 67, backgroundColor: color.field, alignItems: 'center', justifyContent: 'center' }}>
                                <Txt s={40} bold c={color.subtle}>{person.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</Txt>
                            </View>
                        )}
                </View>
                <Txt s="tiny" bold c={f ? color.text : color.muted} numberOfLines={1} style={{ marginTop: 10, textAlign: 'center' }}>{person.name}</Txt>
                <Txt s={18} c={color.subtle} numberOfLines={1} style={{ textAlign: 'center' }}>{person.role || ' '}</Txt>
            </>
        )}
    </Focusable>
));
Person.displayName = 'Person';

const Cast = ({ people }) => (
    <CardRow title="Cast" data={people} keyOf={(p, i) => `${p.id}|${i}`} cardWidth={PERSON_W} height={280} renderCard={(p) => <Person person={p} />} />
);

/** "2024-12-19" as "Dec 19, 2024". */
const airDate = (day) => (/^\d{4}-\d\d-\d\d$/.test(day || '') ? new Date(`${day}T12:00:00`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : '');

/** Over the page's own title, which is hidden meanwhile. */
const Other = ({ shown, lines }) => (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Name info={shown.info} name={displayName(shown.info?.name || shown.item.name)} />
        <Facts shown={shown} style={{ marginTop: 10 }} />
        <Txt s="small" c={color.muted} numberOfLines={lines} style={{ marginTop: lines > 3 ? 20 : 10, maxWidth: 1180, lineHeight: 36 }}>{shown.info?.plot || (shown.loading ? 'Loading…' : '')}</Txt>
    </View>
);

/** The buttons of the title highlighted in More like this, over the page's own while it's shown at the top. */
const OtherButtons = ({ shown, onEnter, onLeave }) => {
    const { item, info, loading } = shown;
    const progress = useVodStore((s) => s.progress);
    const saved = useVodStore((s) => s.myList.some((x) => x.type === item.type && String(x.id) === String(item.id)));
    const { toggleMyList, markWatched, markUnwatched } = useVodStore.getState();
    const play = playOf(shown, progress);
    const startAt = play?.item.startAt || 0;
    const label = !play ? 'Play' : item.type === 'movie' && startAt ? `Resume from ${formatClock(startAt)}` : play.label;
    const isMovie = item.type === 'movie';
    const watched = isMovie && progressFraction(movieEntry(item, progress)) >= WATCHED_AT;
    const open = (at) => play && nav.open('movie', { item: { ...play.item, startAt: at } });
    const toggleWatched = () => (watched
        ? markUnwatched(Object.entries(progress).filter(([, e]) => isOfMovie(item)(e)).map(([key]) => key))
        : markWatched([movieItem(item, info, null, 0)]));
    return (
        <FocusGuide autoFocus onFocusEnter={onEnter} onFocusLeave={onLeave} style={[StyleSheet.absoluteFill, styles.buttons]}>
            <Button icon="play" fillIcon title={label} busy={loading} disabled={!play && !loading} onPress={() => open(startAt)} />
            {startAt > 0 && <Button icon="back" title="Start over" onPress={() => open(0)} />}
            {/* Its sources, and all the rest, are on its own page */}
            <Button title="More info" onPress={() => nav.open('title', { item })} />
            <IconButton
                icon={saved ? 'check' : 'plus'} title={saved ? 'In My list' : 'Add to My list'}
                onPress={() => toggleMyList({ ...item, year: info?.year || item.year, rating: info?.rating || item.rating, poster: item.poster || info?.poster })}
            />
            {isMovie && (info || item.ext) && <IconButton icon="check" on={false} title={watched ? 'Mark as not watched' : 'Mark as watched'} onPress={toggleWatched} />}
        </FocusGuide>
    );
};

export const Title = ({ item }) => {
    const isSeries = item.type === 'series';
    // The copy of the title being shown: the library can have it in several places
    const [start] = useState(() => startingCopy(item));
    const [copy, setCopy] = useState(start.copy);
    const title = useMemo(() => ({ ...item, ...copy, versions: item.versions, name: item.name }), [item, copy]);
    const source = getSource(title.source);
    const progress = useVodStore((s) => s.progress);
    const saved = useVodStore((s) => s.myList.some((x) => x.type === item.type && String(x.id) === String(title.id)));
    const { toggleMyList, markWatched, markUnwatched } = useVodStore.getState();

    const { value: loaded, error, loading: asking, retry } = useLoad(`${title.type}|${sourceKey(title)}`, () => {
        if (!source) throw new Error('This title\'s source has been removed, or is turned off in Settings.');
        return isSeries ? source.seriesInfo(title.id) : source.movieInfo(title.id);
    });

    // Those from where it was opened show at once
    const [known] = useState(() => knownDetails(item));
    const fromSource = loaded || (copy === item ? known : undefined);
    const loading = asking && !fromSource;
    const { index } = useLibrary(title.type);
    const tmdb = tmdbIdOf(index, title) || tmdbIdIn(title, fromSource);
    const more = useTmdbTitle(title.type, tmdb);
    const info = useMemo(() => withTmdb(fromSource, more), [fromSource, more]);

    /* ---------- Episodes ---------- */

    const episodes = useMemo(() => (isSeries && fromSource?.seasons ? fromSource.seasons.flatMap((s) => s.episodes) : []), [isSeries, fromSource]);
    const series = useMemo(() => seriesOf(title, info), [title, info]);
    const upNext = useMemo(() => upNextIn(title.id, episodes, progress), [progress, episodes, title.id]);
    const [picked, setPicked] = useState(null); // the episode last highlighted in the list, shown at the top
    const focusEp = episodes.find((ep) => ep === picked) || upNext.ep;
    const [season, setSeason] = useState(null);
    const shownSeason = info?.seasons?.find((s) => s.number === (season ?? focusEp?.season)) || info?.seasons?.[0];

    // What TMDB says of the season on show, over what the provider does
    const told = useTmdbSeason(isSeries ? tmdb : null, shownSeason?.number);
    const full = useMemo(() => {
        const made = new Map(); // the source's episode -> that one with TMDB's details
        for (const ep of shownSeason?.episodes || []) made.set(ep, withTmdb({ ...ep, title: episodeTitle(ep) }, told?.[ep.episode]));
        return (ep) => made.get(ep) || (ep && { ...ep, title: episodeTitle(ep) });
    }, [shownSeason, told]);
    const sourceOf = (ep) => episodes.find((x) => x.id === ep.id);

    // As the focus settles on one: passing over them doesn't ask the server about each
    const settle = useRef(null);
    useEffect(() => () => clearTimeout(settle.current), []);
    const onEpisodeFocus = useEvent((ep) => {
        clearTimeout(settle.current);
        settle.current = setTimeout(() => setPicked(sourceOf(ep)), 150);
    });
    // A season starts from the episode that's next, when it's in there
    const chooseSeason = (s) => {
        clearTimeout(settle.current);
        setSeason(s.number);
        setPicked(s.episodes.includes(upNext.ep) ? upNext.ep : s.episodes[0]);
    };

    /* ---------- Files ---------- */

    const playId = isSeries ? focusEp?.id : title.id;
    const files = useLoad(source?.fileVersions && playId != null ? `${sourceKey(title)}|${playId}` : null, () => source.fileVersions(isSeries ? 'episode' : 'movie', playId).catch(() => []));
    const [fileId, setFileId] = useState(start.fileId);
    const [quality, setQuality] = useState(null); // carries over to other episodes
    const list = files.value || [];
    const file = list.find((f) => f.fileId === fileId) || defaultFile(list.filter((f) => quality && f.resolution === quality)) || defaultFile(list);

    const versions = title.versions?.length > 1 ? title.versions : [];

    /* ---------- Playing ---------- */

    // A movie's copies share one place: the latest of them
    const movieWas = useMemo(() => (isSeries ? null : movieEntry(title, progress)), [isSeries, title, progress]);
    const entry = isSeries ? focusEp && progress[vodKey('episode', focusEp.id)] : movieWas;
    const watched = progressFraction(entry) >= WATCHED_AT;
    const resumeAt = entry && entry.pos > 30 && !watched ? entry.pos : 0;
    const itemAt = (startAt) => (isSeries ? episodeItem(series, full(focusEp), startAt, quality || file?.resolution, file) : movieItem(title, info, file, startAt));
    const play = (startAt) => nav.open('movie', { item: itemAt(startAt) });
    const ready = isSeries ? !!focusEp && !files.loading : !files.loading && (!!info || !!title.ext);
    const toggleWatched = () => {
        if (!watched) { markWatched([itemAt(0)]); return; }
        markUnwatched(isSeries ? [itemAt(0).key] : Object.entries(progress).filter(([, e]) => isOfMovie(title)(e)).map(([key]) => key));
    };

    /* ---------- Sources ---------- */

    // Another copy chosen to play, which plays once its details (and a series' episodes) are in: { copy, startAt, season, episode }
    const [pending, setPending] = useState(null);
    const playFile = (f, startAt) => {
        setFileId(f.fileId);
        setQuality(f.resolution);
        nav.open('movie', { item: isSeries ? episodeItem(series, full(focusEp), startAt, f.resolution, f) : movieItem(title, info, f, startAt) });
    };
    const playCopy = (v, startAt) => {
        setFileId(null); setPicked(null); setSeason(null); setCopy(v);
        setPending({ copy: sourceKey(v), startAt, season: focusEp?.season, episode: focusEp?.episode });
    };
    const goOn = useEvent(() => {
        if (sourceKey(title) !== pending.copy) return;
        if (error) { setPending(null); return; }
        if (asking) return;
        if (isSeries) {
            const ep = episodes.find((x) => x.season === pending.season && x.episode === pending.episode);
            if (!ep) {
                setPending(null);
                nav.menu(`This source doesn't have S${pending.season}:E${pending.episode}`, [{ title: 'OK' }]);
                return;
            }
            if (focusEp !== ep) { setPicked(ep); return; }
        }
        if (!ready) return;
        setPending(null);
        play(pending.startAt);
    });
    useEffect(() => { if (pending) goOn(); }, [pending, title, error, asking, episodes, focusEp, ready, goOn]);

    const hasSources = list.length > 1 || versions.length > 1;
    /** Every source of what's on show; the one chosen plays straight away, from where it was left. */
    const chooseSource = () => nav.menu('Which source to play', [
        ...(list.length ? list.map((f) => ({
            title: fileLabel(f), detail: versions.length ? source?.label : '', selected: f.fileId === file?.fileId, onPress: () => playFile(f, resumeAt),
        })) : versions.length ? [{ title: versionLabel(title, source?.label) || source?.label || 'This copy', selected: true, onPress: () => ready && play(resumeAt) }] : []),
        ...versions.filter((v) => sourceKey(v) !== sourceKey(title)).map((v) => ({
            title: versionLabel(v, getSource(v.source)?.label) || getSource(v.source)?.label || 'Another copy', detail: getSource(v.source)?.label,
            onPress: () => playCopy(v, resumeAt),
        })),
    ], resumeAt ? `It plays from ${formatClock(resumeAt)}.` : undefined);

    const onEpisode = useEvent((ep) => {
        if (ep.id === focusEp?.id) { play(resumeAt); return; }
        const e = progress[vodKey('episode', ep.id)];
        nav.open('movie', { item: episodeItem(series, ep, e && e.pos > 30 && progressFraction(e) < WATCHED_AT ? e.pos : 0, quality || file?.resolution) });
    });
    const onEpisodeMenu = useEvent((ep) => {
        const done = progressFraction(progress[vodKey('episode', ep.id)]) >= WATCHED_AT;
        const upTo = episodes.slice(0, episodes.indexOf(sourceOf(ep)) + 1);
        nav.menu(`${ep.episode}. ${ep.title}`, [
            { title: 'Play', icon: 'play', onPress: () => onEpisode(ep) },
            { title: 'Choose its source', icon: 'layers', detail: 'Shows it at the top of the page', onPress: () => setPicked(sourceOf(ep)) },
            { title: done ? 'Mark as not watched' : 'Mark as watched', icon: 'check', onPress: () => (done ? markUnwatched([vodKey('episode', ep.id)]) : markWatched([episodeItem(series, ep)])) },
            { title: 'Mark watched up to here', icon: 'check', onPress: () => markWatched(upTo.map((x) => episodeItem(series, x))) },
        ]);
    });

    // Another title, at the top while it's highlighted in More like this, with its buttons: going up to them, it stays.
    // Once the focus is in neither, the page's own title is back.
    const [other, setOther] = useState(null);
    const highlight = useHighlighter(setOther);
    const inRow = useRef(false);
    const [onOther, setOnOther] = useState(false); // on its buttons
    const inOther = useRef(false);
    const letGo = useRef(null);
    useEffect(() => () => clearTimeout(letGo.current), []);
    // A page opened over this one (its movie playing) takes the focus too: it stays, for when that closes
    const { active } = useLayer();
    const onTop = useRef(active);
    onTop.current = active;
    // Leaving one for the other, which of the two is told first isn't known: it's looked at once both have been
    const mayLetGo = () => {
        clearTimeout(letGo.current);
        letGo.current = setTimeout(() => { if (onTop.current && !inRow.current && !inOther.current) highlight(null); }, 120);
    };
    const show = useEvent((x) => { clearTimeout(letGo.current); highlight(x); });
    const rowEnter = useEvent(() => { inRow.current = true; });
    const rowLeave = useEvent(() => { inRow.current = false; mayLetGo(); });
    const otherEnter = useEvent(() => { inOther.current = true; setOnOther(true); });
    const otherLeave = useEvent(() => { inOther.current = false; setOnOther(false); mayLetGo(); });
    const otherButtons = other && !episodes.length; // with episodes in between, the focus doesn't come up to them

    const name = displayName(info?.name || title.name);
    const shownEp = focusEp && full(focusEp);
    const epFacts = shownEp && [airDate(shownEp.aired), formatDuration(shownEp.durationSecs), shownEp.rating && `★ ${shownEp.rating}`].filter(Boolean).join('   ·   ');
    const epLabel = focusEp && `S${focusEp.season}:E${focusEp.episode}`;
    const playLabel = isSeries
        ? `${resumeAt ? 'Resume' : 'Play'} ${epLabel || ''}`.trim()
        : resumeAt ? `Resume from ${formatClock(resumeAt)}` : 'Play';
    // Its rows glide up into place as it fades in (see Root in App.js)
    const arrive = useRef(new Animated.Value(0)).current;
    useEffect(() => { Animated.timing(arrive, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [arrive]);

    // Opened from a page like this one, the TV may go for the tabs instead: while the page is still fading in, it's
    // told where to start
    const playButton = useRef(null);
    useEffect(() => {
        const t = setTimeout(() => focusNode(playButton.current), 100);
        return () => clearTimeout(t);
    }, []);
    // Back from the other title's buttons: to this one's
    useBack(() => {
        clearTimeout(letGo.current);
        inOther.current = false;
        setOnOther(false);
        highlight(null);
        setTimeout(() => focusNode(playButton.current), 100);
    }, onOther && !!otherButtons);

    const top = (
        <View style={{ minHeight: 548, paddingHorizontal: SAFE_X, paddingTop: TABS_H }}>
            <Art shown={other || { item: title, info }} />
            <View>
                <View style={{ opacity: other ? 0 : 1 }}>
                    <Name info={info} name={name} />
                    <Facts shown={{ item: title, info }} style={{ marginTop: 10 }} />
                    {!isSeries && info?.tagline ? <Txt s="small" bold numberOfLines={1} style={{ marginTop: 12, maxWidth: 1180 }}>{info.tagline}</Txt> : null}
                    {shownEp && (
                        <Txt bold numberOfLines={1} style={{ marginTop: 14 }}>
                            {epLabel} · {shownEp.title}{epFacts ? <Txt s="tiny" c={color.subtle}>{`      ${epFacts}`}</Txt> : null}
                        </Txt>
                    )}
                    <Txt s="small" c={color.muted} numberOfLines={3} style={{ marginTop: 8, maxWidth: 1180, lineHeight: 36, minHeight: 108 }}>
                        {(isSeries && shownEp?.plot) || info?.plot || (loading ? 'Loading…' : '')}
                    </Txt>
                    {!isSeries && info?.cast && !info.people?.length ? <Txt s="tiny" c={color.subtle} numberOfLines={1} style={{ marginTop: 10, maxWidth: 1180 }}>With {info.cast}</Txt> : null}
                    {/* For a series, room for these is kept, so the top stays still from one episode to the next */}
                    {(file || (isSeries && source?.fileVersions)) && <Txt s="tiny" c={color.subtle} numberOfLines={1} style={{ marginTop: 10 }}>{file ? fileLabel(file) : ' '}</Txt>}
                </View>
                {other && <Other shown={other} lines={episodes.length ? 5 : 3} />}
            </View>
            {error ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24, marginTop: 24 }}>
                    <Txt s="small" c={color.danger} style={{ flexShrink: 1 }}>Couldn&apos;t load its details: {error}</Txt>
                    <Button title="Try again" icon="back" onPress={retry} />
                </View>
            ) : null}
            {/* This page's own, out of the way while another title is shown. With episodes, its buttons don't show either */}
            <View style={{ marginTop: 18, height: 100 }}>
                <FocusGuide autoFocus focusable={!other} style={[styles.buttons, { opacity: other ? 0 : 1 }]}>
                    {/* A long press asks which source to play */}
                    <Button
                        ref={playButton} first icon="play" fillIcon title={playLabel} busy={(!ready && !error) || !!pending}
                        onPress={() => ready && !pending && play(resumeAt)}
                        onLongPress={() => !pending && (hasSources ? chooseSource() : ready && play(resumeAt))}
                    />
                    {resumeAt > 0 && <Button icon="back" title="Start over" disabled={!ready || !!pending} onPress={() => play(0)} />}
                    {hasSources && <IconButton icon="layers" title="Sources" onPress={() => !pending && chooseSource()} />}
                    <IconButton
                        icon={saved ? 'check' : 'plus'} title={saved ? 'In My list' : 'Add to My list'}
                        onPress={() => toggleMyList({ ...title, year: info?.year || title.year, rating: info?.rating || title.rating, poster: title.poster || info?.poster })}
                    />
                    {ready && <IconButton icon="check" on={false} title={watched ? 'Mark as not watched' : 'Mark as watched'} onPress={toggleWatched} />}
                </FocusGuide>
                {otherButtons && <OtherButtons shown={other} onEnter={otherEnter} onLeave={otherLeave} />}
            </View>
        </View>
    );
    const rest = (
        <>
            {isSeries && loading && <Spinner />}
            {isSeries && info && !episodes.length && <Message icon="film" text="This series has no episodes to play." style={{ padding: 60 }} />}
            {isSeries && shownSeason && (
                <PageRow first>
                    {info.seasons.length > 1 && (
                        <FocusGuide autoFocus>
                            <FlatList
                                horizontal data={info.seasons} keyExtractor={(s) => String(s.number)} showsHorizontalScrollIndicator={false} extraData={shownSeason}
                                contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingVertical: 10, gap: 16 }}
                                renderItem={({ item: s }) => (
                                    <Button title={s.name} icon={s === shownSeason ? 'check' : undefined} onPress={() => chooseSeason(s)} style={{ minHeight: 60, paddingHorizontal: 26 }} />
                                )}
                            />
                        </FocusGuide>
                    )}
                    <FlatList
                        key={shownSeason.number}
                        horizontal data={shownSeason.episodes} keyExtractor={(ep) => String(ep.id)} showsHorizontalScrollIndicator={false} extraData={[progress, full, focusEp]}
                        contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingTop: 24, paddingBottom: 36, gap: EPISODE_GAP }}
                        getItemLayout={(_, i) => ({ length: EPISODE_W + EPISODE_GAP, offset: SAFE_X + (EPISODE_W + EPISODE_GAP) * i, index: i })}
                        initialScrollIndex={Math.max(0, shownSeason.episodes.indexOf(focusEp))}
                        initialNumToRender={5} windowSize={5} removeClippedSubviews={false}
                        renderItem={({ item: ep }) => <Episode ep={full(ep)} entry={progress[vodKey('episode', ep.id)]} current={ep === focusEp} onFocus={onEpisodeFocus} onPress={onEpisode} onLongPress={onEpisodeMenu} />}
                    />
                </PageRow>
            )}
            <PageRow first={!episodes.length}><MoreLikeThis title={title} onHighlight={show} onEnter={rowEnter} onLeave={rowLeave} /></PageRow>
            {info?.people?.length > 0 && <PageRow><Cast people={info.people} /></PageRow>}
        </>
    );
    return (
        <View style={{ flex: 1, backgroundColor: color.bg }}>
            {/* The top stays put, under the tabs, showing what's highlighted in what scrolls under it */}
            {top}
            {/* Room below for the last row to come to the top */}
            <Animated.View style={{ flex: 1, transform: [{ translateY: arrive.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }] }}>
                <RowsPage contentContainerStyle={{ paddingBottom: 240 }} style={{ flex: 1 }}>
                    {rest}
                </RowsPage>
            </Animated.View>
        </View>
    );
};
