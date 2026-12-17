/** Radio stations as the website's RadioView.jsx has them: names, SiriusXM channels and the songs on now. */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { useStore, selectRadioStations } from '../../../src/store/useStore';
import { genreLabel, loadSiriusXmChannels, looksLikeSiriusXm, siriusXmChannelFor, siriusXmVersion, stationLogos, subscribeSiriusXm } from '../../../src/utils/siriusxm';
import { startSxmNowPlaying, subscribeSxmNowPlaying, sxmNowPlayingFor, sxmNowPlayingVersion } from '../../../src/utils/sxmNowPlaying';

/**
 * How the station that's on is doing. state: 'loading' | 'playing' | 'error' (see RadioPlayer). listening: how finding its
 * song is going: null | 'listening' | 'found' | 'nomatch' | 'error' | 'unsupported' (see listen.js).
 */
export const useRadioStatus = create(() => ({ state: 'loading', listening: null }));

/** A station's name without the label providers put in front: "Radio: The Pulse" -> "The Pulse". */
export const stationTitle = (name) => {
    let s = String(name || '').trim();
    for (let i = 0; i < 2; i++) s = s.replace(/^(?:radio|music)\s*[:|\-–]\s*/i, '');
    return s || String(name || '');
};

const detailsOf = (station) => {
    const channel = siriusXmChannelFor(station);
    const number = channel?.number ? Number(channel.number) : NaN;
    return {
        title: stationTitle(station.name),
        number: Number.isFinite(number) ? number : null,
        genres: channel?.genres || [],
        deeplink: channel?.deeplink || null,
        logo: stationLogos(station, channel?.imageUrl)[0] || null,
    };
};

/** Every station, with its details and the song it's playing. `songs`: keep those up to date while this shows. */
export const useStations = (songs = true) => {
    const stations = useStore(selectRadioStations);
    const version = useSyncExternalStore(subscribeSiriusXm, siriusXmVersion);
    const plays = useSyncExternalStore(subscribeSxmNowPlaying, sxmNowPlayingVersion);
    const hasSxm = useMemo(() => stations.some(looksLikeSiriusXm), [stations]);
    useEffect(() => { if (hasSxm) loadSiriusXmChannels(); }, [hasSxm]);
    useEffect(() => (hasSxm && songs ? startSxmNowPlaying() : undefined), [hasSxm, songs]);
    const details = useMemo(() => new Map(stations.map((s) => [s.url, detailsOf(s)])), [stations, version]); // eslint-disable-line react-hooks/exhaustive-deps
    return { stations, details, plays };
};

export const useStationDetails = (station) => {
    useSyncExternalStore(subscribeSiriusXm, siriusXmVersion);
    const sxm = looksLikeSiriusXm(station);
    useEffect(() => { if (sxm) loadSiriusXmChannels(); }, [sxm]);
    return station ? detailsOf(station) : null;
};

/** The song on a station: the player's own for the one that's on, otherwise what xmplaylist says. */
export const songOn = (station, details) => {
    const { radioPlaying, radioTrack } = useStore.getState();
    if (radioPlaying?.station.url === station.url && radioTrack?.title) return radioTrack;
    return sxmNowPlayingFor(details?.deeplink);
};

export const genresText = (details) => details.genres.map(genreLabel).join(', ');

/** Plays a station; pressed again, the caller opens its page. `queue`: what next and previous go through. */
export const playStation = (station, queue) => useStore.getState().playRadio(station, queue);

/** The station after (1) or before (-1) this one in the list it was picked from. */
export const stepStation = (step) => {
    const { radioPlaying, playRadio } = useStore.getState();
    const queue = radioPlaying?.queue || [];
    if (queue.length < 2) return;
    const at = queue.findIndex((s) => s.url === radioPlaying.station.url);
    playRadio(queue[(Math.max(0, at) + step + queue.length) % queue.length]);
};
