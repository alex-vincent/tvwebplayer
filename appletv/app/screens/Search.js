/** One search for channels, radio, movies and series. */
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useStore, selectVisibleChannels } from '../../../src/store/useStore';
import { useVodStore } from '../../../src/store/useVodStore';
import { matcher } from '../../../src/utils/searchMatch';
import { findProgrammes, getCurrentAndNextProgram } from '../shims/xmltvParser';
import { Field, Focusable, Message, outlined, Spinner, Txt } from '../ui/kit';
import { CardRow, itemKey, Picture, PosterCard, POSTER_ROW_H, titleProgress } from '../ui/poster';
import { color, SAFE_X } from '../ui/theme';
import { searchLibrary, useLibrary } from '../data/library';
import { useTrending } from '../data/rows';
import { channelMenu, playChannel } from './Live';
import { openTitle, titleMenu } from './Library';
import { STATION_H, STATION_W, StationCard } from './Radio';
import { songOn, useStations } from '../data/radio';

const MIN = 2;
const PAUSE = 500;
const CHANNEL_W = 330;

const ChannelCard = ({ channel }) => {
    const guide = useStore((s) => s.xmltvData);
    const { current } = getCurrentAndNextProgram(findProgrammes(guide, channel));
    return (
        <Focusable
            grow={1.08} label={channel.name} outerStyle={{ width: CHANNEL_W }} onPress={() => playChannel(channel)} onLongPress={() => channelMenu(channel, current)}
            style={(f) => ({ height: 210, borderRadius: 16, padding: 16, alignItems: 'center', justifyContent: 'center', ...outlined(f, color.surface) })}
        >
            {(f) => (
                <>
                    <Picture src={channel.logo} icon="tv" fit="contain" style={{ width: 180, height: 90, backgroundColor: 'transparent' }} />
                    <Txt s="small" bold numberOfLines={1} style={{ marginTop: 12 }}>{channel.name}</Txt>
                    <Txt s={19} c={f ? color.muted : color.subtle} numberOfLines={1}>{current?.title || channel.group}</Txt>
                </>
            )}
        </Focusable>
    );
};

/** Before anything is typed: this week's titles that are in the library. */
const Trending = ({ type, title }) => {
    const { index } = useLibrary(type);
    const items = useTrending(type, index);
    const progress = useVodStore((s) => s.progress);
    if (!items.length) return null;
    return (
        <CardRow
            title={title} data={items} keyOf={itemKey} height={POSTER_ROW_H}
            renderCard={(x) => <PosterCard item={x} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(x, progress)} />}
        />
    );
};

export const Search = () => {
    const [text, setText] = useState('');
    const [term, setTerm] = useState('');
    const [found, setFound] = useState({ term: '', movie: null, series: null });
    const channels = useStore(selectVisibleChannels);
    const progress = useVodStore((s) => s.progress);
    const radioOn = useVodStore((s) => s.radioEnabled);
    const { stations, details } = useStations(false);
    const vodOn = useVodStore((s) => s.vodEnabled);
    const favorites = useStore((s) => s.radioFavorites);
    const favoriteChannels = useStore((s) => s.favorites);
    const playing = useStore((s) => s.radioPlaying?.station.url);
    const paused = useStore((s) => s.radioPaused);
    useEffect(() => {
        const t = setTimeout(() => setTerm(text.trim().length >= MIN ? text.trim() : ''), PAUSE);
        return () => clearTimeout(t);
    }, [text]);
    useEffect(() => {
        if (!term) return undefined;
        let cancelled = false;
        setFound({ term, movie: null, series: null });
        ['movie', 'series'].forEach((type) => searchLibrary(type, term, () => cancelled).then(
            (items) => items && !cancelled && setFound((f) => ({ ...f, [type]: items.slice(0, 40) })),
            () => !cancelled && setFound((f) => ({ ...f, [type]: [] })),
        ));
        return () => { cancelled = true; };
    }, [term]);
    const starred = useMemo(() => {
        const names = new Set(favoriteChannels);
        return channels.filter((c) => names.has(c.name)).slice(0, 40);
    }, [channels, favoriteChannels]);
    const matched = useMemo(() => {
        if (!term) return [];
        const test = matcher(term);
        return channels.filter((c) => test(c.name, c.group)).slice(0, 40);
    }, [term, channels]);
    const radio = useMemo(() => {
        if (!term || !radioOn) return [];
        const test = matcher(term);
        return stations.filter((s) => { const song = songOn(s, details.get(s.url)); return test(s.name, s.group, song?.title, song?.artist); }).slice(0, 40);
    }, [term, radioOn, stations, details]);
    const busy = !!term && (!found.movie || !found.series);
    const nothing = !!term && !busy && !matched.length && !radio.length && !found.movie.length && !found.series.length;
    const titles = (title, items) => !!term && items?.length > 0 && (
        <CardRow
            title={title} data={items} keyOf={itemKey} height={POSTER_ROW_H}
            renderCard={(x) => <PosterCard item={x} onPress={openTitle} onLongPress={titleMenu} progress={titleProgress(x, progress)} />}
        />
    );
    const channelRow = (title, list) => (
        <CardRow title={title} data={list} keyOf={(c, i) => `${c.url}|${i}`} cardWidth={CHANNEL_W} height={280} renderCard={(c) => <ChannelCard channel={c} />} />
    );
    return (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: 10, paddingBottom: 60 }}>
            {/* From the left edge: coming down from the tabs, the TV goes to what's nearest that corner */}
            <View style={{ paddingHorizontal: SAFE_X }}>
                <Field label="Search channels, radio, movies and series" placeholder="Search channels, radio, movies and series" value={text} onChangeText={setText} />
            </View>
            {!term && starred.length > 0 && channelRow('Favorite channels', starred)}
            {!term && vodOn && <Trending type="movie" title="Trending movies" />}
            {!term && vodOn && <Trending type="series" title="Trending series" />}
            {matched.length > 0 && channelRow('Channels', matched)}
            {radio.length > 0 && (
                <CardRow
                    title="Radio" data={radio} keyOf={(s) => s.url} cardWidth={STATION_W} height={STATION_H + 60}
                    renderCard={(s) => <StationCard station={s} details={details.get(s.url)} song={songOn(s, details.get(s.url))} on={playing === s.url} paused={paused} favorite={favorites.includes(s.url)} queue={() => radio} />}
                />
            )}
            {titles('Movies', found.movie)}
            {titles('Series', found.series)}
            {busy && <Spinner />}
            {nothing && <Message icon="search" title={`Nothing found for "${term}"`} style={{ paddingTop: 120, paddingHorizontal: SAFE_X }} />}
        </ScrollView>
    );
};
