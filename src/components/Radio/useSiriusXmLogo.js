import { useEffect, useSyncExternalStore } from 'react';
import { looksLikeSiriusXm, loadSiriusXmChannels, siriusXmChannelFor, subscribeSiriusXm, siriusXmVersion } from '../../utils/siriusxm';

/**
 * The SiriusXM channel a station plays ({ name, number, imageUrl, deeplink, genres }), or null.
 * Loads the channel list the first time a SiriusXM station is shown, and updates when it arrives.
 */
export const useSiriusXmChannel = (station) => {
    const sxm = looksLikeSiriusXm(station);
    useSyncExternalStore(subscribeSiriusXm, siriusXmVersion);
    useEffect(() => { if (sxm) loadSiriusXmChannels(); }, [sxm]);
    return sxm ? siriusXmChannelFor(station) : null;
};

/** SiriusXM channel artwork for a SiriusXM station, or null. */
export const useSiriusXmLogo = (station) => useSiriusXmChannel(station)?.imageUrl || null;
