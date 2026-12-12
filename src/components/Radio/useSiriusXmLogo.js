import { useEffect, useSyncExternalStore } from 'react';
import { looksLikeSiriusXm, loadSiriusXmChannels, siriusXmLogoFor, subscribeSiriusXm, siriusXmVersion } from '../../utils/siriusxm';

/**
 * SiriusXM channel artwork for a SiriusXM station, or null. Loads the channel list the first
 * time a SiriusXM station is shown, and updates when it arrives.
 */
export const useSiriusXmLogo = (station) => {
    const sxm = looksLikeSiriusXm(station);
    useSyncExternalStore(subscribeSiriusXm, siriusXmVersion);
    useEffect(() => { if (sxm) loadSiriusXmChannels(); }, [sxm]);
    return sxm ? siriusXmLogoFor(station) : null;
};
