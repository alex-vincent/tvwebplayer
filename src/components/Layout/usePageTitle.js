import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import { findProgrammes, getCurrentAndNextProgram } from '../../utils/xmltvParser';

const APP_NAME = 'TVWebplayer';

/** What a movie or episode is called in the title: "Show S1:E2 · Episode" or the movie's name. */
const vodTitle = (item) => (item.series
    ? [`${item.series.name} ${item.subtitle}`.trim(), item.title].filter(Boolean).join(' · ')
    : item.title);

/**
 * Names what's playing in the browser tab (and the desktop app's window), the way YouTube shows
 * the video's title: "What's on · Channel - TVWebplayer". Just "TVWebplayer" with nothing playing.
 *
 * liveChannel: the Live TV channel playing, if any. vodItem: the movie or episode playing.
 * Both keep playing on every tab (in the bar at the bottom), as does the radio.
 */
export const usePageTitle = ({ liveChannel, vodItem }) => {
    const xmltvData = useStore((s) => s.xmltvData);
    const station = useStore((s) => s.radioPlaying?.station);
    const track = useStore((s) => s.radioTrack);

    // The programme changes on the hour or half hour: check again every 30 seconds
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!liveChannel) return undefined;
        const timer = setInterval(() => setNow(Date.now()), 30 * 1000);
        return () => clearInterval(timer);
    }, [liveChannel]);

    let playing = '';
    if (vodItem) {
        playing = vodTitle(vodItem);
    } else if (liveChannel) {
        // A replay from catch-up: what's replayed, not what's on now
        const { current } = liveChannel.replay ? {} : getCurrentAndNextProgram(findProgrammes(xmltvData, liveChannel), now);
        playing = [liveChannel.replay ? liveChannel.replay.title : current?.title, liveChannel.name].filter(Boolean).join(' · ');
    } else if (station) {
        playing = track?.title
            ? [track.title, track.artist].filter(Boolean).join(' – ')
            : station.name;
    }

    const title = playing ? `${playing} - ${APP_NAME}` : APP_NAME;
    useEffect(() => {
        document.title = title;
    }, [title]);
};
