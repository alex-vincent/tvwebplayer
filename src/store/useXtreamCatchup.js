import { useEffect } from 'react';
import { useStore } from './useStore';
import { catchupDays } from '../utils/catchup';
import { loadEPG } from '../utils/xmltvParser';
import { xtreamXmltvUrl, fetchXtreamCatchup } from '../utils/xtreamClient';

let lookup = null; // the Xtream server is asked once per session

/** The guide's address: a custom EPG URL wins over the Xtream server's. */
const guideUrl = ({ customEpgUrl, xtreamCredentials: creds }) => customEpgUrl
    || (creds?.url ? xtreamXmltvUrl(creds.url, creds.user, creds.pass) : null);

/**
 * Xtream channels saved before catch-up was read don't say whether they have it: ask the server
 * once, then reload the guide so the past programmes of those that do are kept (see loadEPG).
 * Runs for the whole app, so the guide and Sports both get it. ready: saved state has loaded.
 */
export const useXtreamCatchup = (ready) => {
    const creds = useStore((s) => s.xtreamCredentials);
    const unknown = useStore((s) => {
        const first = s.channels[0];
        return !!s.xtreamCredentials?.url && !!first?.url?.startsWith(s.xtreamCredentials.url) && first.catchup === undefined;
    });
    useEffect(() => {
        if (!ready || !unknown || lookup) return;
        const { url, user, pass } = creds;
        lookup = fetchXtreamCatchup(url, user, pass).then(async (byId) => {
            const state = useStore.getState();
            if (state.xtreamCredentials?.url !== url) return;
            const channels = state.channels.map((c) => (byId.has(String(c.id)) ? { ...c, catchup: byId.get(String(c.id)) } : c));
            useStore.setState({ channels });
            const epgUrl = guideUrl(useStore.getState());
            if (!epgUrl || !state.xmltvData || !channels.some((c) => catchupDays(c) > 0)) return;
            useStore.getState().setXmltvData(await loadEPG(epgUrl, channels), Date.now());
        }).catch((err) => console.warn('Could not check catch-up:', err));
    }, [ready, unknown]); // eslint-disable-line react-hooks/exhaustive-deps
};
