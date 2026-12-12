import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import { findProgrammes, getCurrentAndNextProgram } from '../../utils/xmltvParser';

const APP_NAME = 'Plexify';

/** What a movie or episode is called in the title: "Show S1:E2 · Episode" or the movie's name. */
const vodTitle = (item) => (item.series
    ? [`${item.series.name} ${item.subtitle}`.trim(), item.title].filter(Boolean).join(' · ')
    : item.title);

/**
 * Names what's playing in the browser tab (and the desktop app's window), the way YouTube shows
 * the video's title: "What's on · Channel - Plexify". Just "Plexify" with nothing playing.
 *
 * liveChannel: the Live TV channel on screen, if any. vodItem: the movie or episode on screen.
 * The video on screen wins; otherwise the radio, which keeps playing on every tab.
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
        const { current } = getCurrentAndNextProgram(findProgrammes(xmltvData, liveChannel), now);
        playing = [current?.title, liveChannel.name].filter(Boolean).join(' · ');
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
