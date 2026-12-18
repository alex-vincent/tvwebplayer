/** Radio: the playlist's stations, and the page of the one that's on, with its song and lyrics. */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import FocusGuide from '../ui/FocusGuide';
import { useStore } from '../../../src/store/useStore';
import { genreLabel } from '../../../src/utils/siriusxm';
import { fetchLyrics } from '../../../src/utils/radioTrack';
import { Chip, Focusable, Icon, IconButton, Message, outlined, Spinner, Txt, useEvent } from '../ui/kit';
import { Picture } from '../ui/poster';
import { color, SAFE_X, SAFE_Y } from '../ui/theme';
import { genresText, playStation, songOn, stepStation, useRadioStatus, useStationDetails, useStations } from '../data/radio';
import { songAt } from '../data/listen';
import { nav } from '../nav';
import ActivityIndicator from '../ui/ActivityIndicator';

const COLUMNS = 6;
const GAP = 26;
export const STATION_W = (1920 - SAFE_X * 2 - GAP * (COLUMNS - 1)) / COLUMNS;
const ART_H = 172;
export const STATION_H = ART_H + 86;
const RECENT = 8;

const stationMenu = (station, details, queue) => {
    const { radioFavorites, toggleRadioFavorite } = useStore.getState();
    const favorite = radioFavorites.includes(station.url);
    nav.menu(details.title, [
        { title: 'Play', icon: 'play', onPress: () => playStation(station, queue) },
        { title: favorite ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onPress: () => toggleRadioFavorite(station.url) },
    ]);
};

/** A press plays a station; on the one that's on, it opens its page. `queue`: the list it was picked from. */
export const StationCard = memo(({ station, details, song, on, paused, favorite, queue }) => (
    <Focusable
        grow={1.05} label={details.title} outerStyle={{ width: STATION_W }}
        onPress={() => (on && !paused ? nav.open('radio') : playStation(station, queue()))}
        onLongPress={() => stationMenu(station, details, queue())}
    >
        {(f) => (
            <>
                <View style={{ height: ART_H, borderRadius: 18, alignItems: 'center', justifyContent: 'center', ...outlined(f, color.surface, on ? color.progress : undefined) }}>
                    <Picture src={details.logo} icon="radio" fit="contain" iconSize={60} style={{ width: 190, height: 124, borderRadius: 10, backgroundColor: 'transparent' }} />
                    {favorite && <View style={{ position: 'absolute', top: 12, right: 12 }}><Icon name="star" s={22} c="#fbbf24" fill /></View>}
                </View>
                <Txt s={23} bold numberOfLines={1} style={{ marginTop: 12 }}>{details.title}</Txt>
                <Txt s={19} c={on || f ? color.text : color.muted} numberOfLines={1}>
                    {song ? [song.title, song.artist].filter(Boolean).join(' · ') : genresText(details) || station.group}
                </Txt>
                <Txt s={18} c={on ? color.progress : color.subtle} bold={on} numberOfLines={1}>{[on && (paused ? 'Paused' : 'On now'), details.number != null && `Ch ${details.number}`].filter(Boolean).join(' · ') || ' '}</Txt>
            </>
        )}
    </Focusable>
));
StationCard.displayName = 'StationCard';

const ChipRow = ({ children, gap = 12, space = 0 }) => (
    <FocusGuide autoFocus style={{ marginHorizontal: -SAFE_X }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap, paddingHorizontal: SAFE_X, paddingVertical: space }}>{children}</ScrollView>
    </FocusGuide>
);

const counted = (values) => {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts];
};

export const Radio = () => {
    const { stations, details, plays } = useStations();
    const favorites = useStore((s) => s.radioFavorites);
    const recent = useStore((s) => s.radioRecent);
    const playing = useStore((s) => s.radioPlaying?.station.url);
    const track = useStore((s) => s.radioTrack);
    const paused = useStore((s) => s.radioPaused);
    const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
    const [onlyFavorites, setOnlyFavorites] = useState(() => stations.some((s) => favoriteSet.has(s.url)));
    const [group, setGroup] = useState(null);
    const [genre, setGenre] = useState(null);
    const groups = useMemo(() => counted(stations.map((s) => s.group)), [stations]);
    const genres = useMemo(() => counted(stations.flatMap((s) => details.get(s.url).genres)).sort((a, b) => b[1] - a[1]), [stations, details]);
    const favoriteCount = stations.filter((s) => favoriteSet.has(s.url)).length;

    const shown = useMemo(() => stations
        .filter((s) => (!onlyFavorites || !favoriteCount || favoriteSet.has(s.url)) && (!group || s.group === group) && (!genre || details.get(s.url).genres.includes(genre)))
        // Numbered SiriusXM channels first, the rest in the playlist's order
        .sort((a, b) => (details.get(a.url).number ?? Infinity) - (details.get(b.url).number ?? Infinity) || 0),
    [stations, details, onlyFavorites, favoriteSet, favoriteCount, group, genre]);
    const queue = useEvent(() => shown);
    const everything = !(onlyFavorites && favoriteCount) && !group && !genre;
    const recents = useMemo(() => {
        const byUrl = new Map(stations.map((s) => [s.url, s]));
        return recent.map((url) => byUrl.get(url)).filter(Boolean).slice(0, RECENT);
    }, [stations, recent]);

    const pickGenre = () => nav.menu('Genre', [
        { title: 'All genres', selected: !genre, onPress: () => setGenre(null) },
        ...genres.map(([g, n]) => ({ title: genreLabel(g), value: String(n), selected: genre === g, onPress: () => setGenre(g) })),
    ]);

    const cardFor = (s) => (
        <StationCard key={s.url} station={s} details={details.get(s.url)} song={songOn(s, details.get(s.url))} on={playing === s.url} paused={paused} favorite={favoriteSet.has(s.url)} queue={queue} />
    );
    if (!stations.length) return <Message icon="radio" title="No radio stations" text="This playlist has none." />;
    return (
        <FlatList
            data={shown}
            extraData={[plays, playing, paused, track, favoriteSet]}
            numColumns={COLUMNS}
            keyExtractor={(s) => s.url}
            renderItem={({ item }) => cardFor(item)}
            columnWrapperStyle={{ gap: GAP, marginBottom: 30 }}
            contentContainerStyle={{ paddingHorizontal: SAFE_X, paddingBottom: 70 }}
            ListHeaderComponent={(
                <View style={{ gap: 16, marginBottom: 22 }}>
                    <ChipRow>
                        <Chip title={`All ${stations.length}`} on={everything} onPress={() => { setOnlyFavorites(false); setGroup(null); setGenre(null); }} />
                        {favoriteCount > 0 && <Chip icon="star" title={`Favorites ${favoriteCount}`} on={onlyFavorites} onPress={() => setOnlyFavorites((v) => !v)} />}
                        {groups.length > 1 && groups.map(([g, n]) => <Chip key={g} title={`${g} ${n}`} on={group === g} onPress={() => setGroup(group === g ? null : g)} />)}
                        {genres.length > 0 && <Chip more on={!!genre} title={genre ? genreLabel(genre) : 'All genres'} onPress={pickGenre} />}
                    </ChipRow>
                    {everything && recents.length > 0 && (
                        <>
                            <Txt bold style={{ marginTop: 6 }}>Jump back in</Txt>
                            <ChipRow gap={GAP} space={8}>{recents.map((s) => cardFor(s))}</ChipRow>
                            <Txt bold style={{ marginTop: 6 }}>All stations</Txt>
                        </>
                    )}
                </View>
            )}
            ListEmptyComponent={<Message icon="radio" title="No stations here" style={{ paddingVertical: 80 }} />}
            showsVerticalScrollIndicator={false}
            initialNumToRender={8}
            windowSize={5}
            removeClippedSubviews={false}
        />
    );
};

/** In the bar of tabs while the radio is on: what it's playing. Opens its page. */
export const RadioChip = () => {
    const station = useStore((s) => s.radioPlaying?.station);
    if (!station) return null;
    return <OnNow station={station} />;
};
const OnNow = ({ station }) => {
    const details = useStationDetails(station);
    const track = useStore((s) => s.radioTrack);
    const paused = useStore((s) => s.radioPaused);
    const state = useRadioStatus((s) => s.state);
    return (
        <Focusable label={`Radio: ${details.title}`} onPress={() => nav.open('radio')} style={(f) => ({ flexDirection: 'row', alignItems: 'center', gap: 16, width: 400, height: 62, paddingLeft: 8, paddingRight: 22, borderRadius: 32, backgroundColor: f ? color.focus : 'rgba(255,255,255,0.1)' })}>
            {(f) => (
                <>
                    <Picture src={track?.art || details.logo} icon="radio" fit={track?.art ? 'cover' : 'contain'} iconSize={24} style={{ width: 48, height: 48, borderRadius: 24 }} />
                    <View style={{ flex: 1 }}>
                        <Txt s={20} bold c={f ? color.onFocus : color.text} numberOfLines={1}>{track?.title || details.title}</Txt>
                        <Txt s={17} c={f ? '#555' : color.subtle} numberOfLines={1}>{state === 'error' ? 'Not playing' : track?.title ? [track.artist, details.title].filter(Boolean).join(' · ') : details.number != null ? `Ch ${details.number}` : station.group}</Txt>
                    </View>
                    {state === 'loading' && !paused ? <ActivityIndicator color={f ? color.onFocus : color.text} /> : <Icon name={paused ? 'play' : 'radio'} s={24} c={f ? color.onFocus : color.text} />}
                </>
            )}
        </Focusable>
    );
};

const EARLY = 0.2; // seconds a line lights up before it's sung

/** The words as they're sung, the line that's on in the middle. They move by themselves, so the focus doesn't come here. */
const SungLyrics = ({ lines, track }) => {
    const [at, setAt] = useState(-1); // the line that's on
    const view = useRef(null);
    const height = useRef(0);
    const places = useRef([]);
    useEffect(() => {
        const look = () => {
            const now = songAt(track);
            if (now == null) return; // paused, or tuning in again: they stay where they are
            let on = -1;
            while (on + 1 < lines.length && lines[on + 1].t <= now + EARLY) on += 1;
            setAt(on);
        };
        look();
        const t = setInterval(look, 150);
        return () => clearInterval(t);
    }, [lines, track.mediaStart]); // eslint-disable-line react-hooks/exhaustive-deps
    const centre = (animated) => {
        const place = places.current[Math.max(0, at)];
        if (place) view.current?.scrollTo({ y: Math.max(0, place.y + place.height / 2 - height.current / 2), animated });
    };
    useEffect(() => { centre(true); }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
    return (
        <ScrollView
            ref={view} scrollEnabled={false} showsVerticalScrollIndicator={false} onLayout={(e) => { height.current = e.nativeEvent.layout.height; }}
            onContentSizeChange={() => centre(false)} contentContainerStyle={{ paddingVertical: 460, gap: 26 }}
        >
            {lines.map((line, i) => (
                <View key={i} onLayout={(e) => { places.current[i] = e.nativeEvent.layout; if (i === Math.max(0, at)) centre(false); }}>
                    <Txt s={40} bold c={i === at ? color.text : i < at ? '#5c5c5c' : '#8a8a8a'} style={{ lineHeight: 52 }}>{line.text || '♪'}</Txt>
                </View>
            ))}
            <Txt s="tiny" c={color.subtle}>Lyrics from LRCLIB</Txt>
        </ScrollView>
    );
};

/** The words: as they're sung when it's known how far into the song we are, else in verses the focus can move down through. */
const Lyrics = ({ track }) => {
    const key = `${track.artist}\n${track.title}`;
    const [found, setFound] = useState({ key: null });
    useEffect(() => {
        let cancelled = false;
        let retry;
        const load = () => fetchLyrics(track).then(
            (lyrics) => !cancelled && setFound({ key, lyrics }),
            (err) => {
                if (cancelled) return;
                setFound({ key, error: err.message });
                if (err.retryAt) retry = setTimeout(load, Math.max(1000, err.retryAt - Date.now()));
            },
        );
        load();
        return () => { cancelled = true; clearTimeout(retry); };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    if (found.key !== key) return <Spinner style={{ flex: 1 }} />;
    const { lyrics, error } = found;
    if (lyrics?.synced?.length && track.mediaStart != null) return <SungLyrics key={key} lines={lyrics.synced} track={track} />;
    const text = lyrics?.plain || lyrics?.synced?.map((l) => l.text).join('\n');
    if (!text) return <Message icon="radio" text={error || (lyrics?.instrumental ? 'An instrumental: no words.' : 'No lyrics found for this song.')} style={{ paddingHorizontal: 40 }} />;
    const verses = text.split(/\n\s*\n/).flatMap((v) => { const lines = v.split('\n'); return lines.length <= 8 ? [v] : Array.from({ length: Math.ceil(lines.length / 6) }, (_, i) => lines.slice(i * 6, i * 6 + 6).join('\n')); }).filter((v) => v.trim());
    return (
        <FocusGuide autoFocus style={{ flex: 1 }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 20 }}>
                {verses.map((v, i) => (
                    <Focusable key={i} label={`Verse ${i + 1}`} style={{ paddingVertical: 16, paddingHorizontal: 24 }}>
                        {(f) => <Txt s={32} bold c={f ? color.text : '#8a8a8a'} style={{ lineHeight: 48 }}>{v.trim()}</Txt>}
                    </Focusable>
                ))}
                <Txt s="tiny" c={color.subtle} style={{ padding: 24 }}>Lyrics from LRCLIB</Txt>
            </ScrollView>
        </FocusGuide>
    );
};

export const RadioPage = () => {
    const station = useStore((s) => s.radioPlaying?.station);
    useEffect(() => { if (!station) nav.close(); }, [station]);
    return station ? <NowPlaying station={station} /> : null;
};

/** While there's no song to show. */
const LISTENING = {
    listening: 'Finding out what\'s playing…',
    nomatch: 'Couldn\'t recognize what\'s playing. It may be talk or an ad. Checking again in a minute.',
    error: 'Couldn\'t reach Shazam. Trying again in a couple of minutes.',
};

const NowPlaying = ({ station }) => {
    const details = useStationDetails(station);
    const track = useStore((s) => s.radioTrack);
    const paused = useStore((s) => s.radioPaused);
    const several = useStore((s) => s.radioPlaying.queue.length > 1);
    const favorite = useStore((s) => s.radioFavorites.includes(station.url));
    const state = useRadioStatus((s) => s.state);
    const listening = useRadioStatus((s) => s.listening);
    const { setRadioPaused, stopRadio, toggleRadioFavorite } = useStore.getState();
    const line = state === 'error' ? 'This station isn\'t playing. Press play to try again.' : paused ? 'Paused' : state === 'loading' ? 'Tuning in…' : track?.by ? `Recognized by ${track.by}` : (!track && LISTENING[listening]) || '';
    return (
        <View style={{ flex: 1, flexDirection: 'row', gap: 90, backgroundColor: color.bg, paddingHorizontal: SAFE_X + 40, paddingVertical: SAFE_Y }}>
            <View style={{ width: track ? 720 : '100%', justifyContent: 'center', alignItems: track ? 'flex-start' : 'center' }}>
                <Picture src={track?.art || details.logo} icon="radio" fit={track?.art ? 'cover' : 'contain'} iconSize={120} style={{ width: 440, height: 440, borderRadius: 28 }} />
                <Txt s="small" c={color.subtle} numberOfLines={1} style={{ marginTop: 34 }}>{[details.title, details.number != null && `Ch ${details.number}`].filter(Boolean).join('  ·  ')}</Txt>
                <Txt s={44} bold numberOfLines={2}>{track?.title || details.title}</Txt>
                <Txt c={color.muted} numberOfLines={1}>{track ? [track.artist, track.album].filter(Boolean).join(' · ') : genresText(details) || station.group}</Txt>
                <Txt s="small" c={state === 'error' ? color.danger : color.subtle} style={{ marginTop: 6, minHeight: 34 }}>{line}</Txt>
                <FocusGuide autoFocus style={{ flexDirection: 'row', gap: 26, height: 120, marginTop: 20 }}>
                    {several && <IconButton icon="previous" title="Previous station" onPress={() => stepStation(-1)} />}
                    <IconButton first icon={paused ? 'play' : 'pause'} on title={paused ? 'Play' : 'Pause'} onPress={() => setRadioPaused(!paused)} />
                    {several && <IconButton icon="next" title="Next station" onPress={() => stepStation(1)} />}
                    <IconButton icon="star" on={favorite} title={favorite ? 'Remove from favorites' : 'Add to favorites'} onPress={() => toggleRadioFavorite(station.url)} />
                    <IconButton icon="stop" title="Stop" onPress={stopRadio} />
                </FocusGuide>
            </View>
            {track && <View style={{ flex: 1 }}><Lyrics track={track} /></View>}
        </View>
    );
};
