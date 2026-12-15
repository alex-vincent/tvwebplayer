import { useEffect } from 'react';
import { useStore } from './useStore';
import { catchupDays } from '../utils/catchup';
import { loadEPG } from '../utils/xmltvParser';
import { xtreamXmltvUrl, fetchXtreamCatchup } from '../utils/xtreamClient';

// Providers turn catch-up on and off per channel: ask again once the last answer is this old
const RECHECK_MS = 6 * 60 * 60 * 1000;
const CHECKED_KEY = 'xtreamCatchupChecked'; // { url, at }

const asked = new Set(); // playlist ids: each Xtream server is asked at most once per session

/** The guide's address: a custom EPG URL wins over the Xtream server's. */
const guideUrl = ({ customEpgUrl, xtreamCredentials: creds }) => customEpgUrl
    || (creds?.url ? xtreamXmltvUrl(creds.url, creds.user, creds.pass) : null);

const lastChecked = (url) => {
    try {
        const saved = JSON.parse(localStorage.getItem(CHECKED_KEY) || 'null');
        return saved?.url === url ? Number(saved.at) || 0 : 0;
    } catch {
        return 0;
    }
};

const sameCatchup = (a, b) => (a ?? null) === (b ?? null)
    || (!!a && !!b && a.mode === b.mode && a.days === b.days && a.timeZone === b.timeZone);

/**
 * Which Xtream channels keep a catch-up archive. The channel list only reads it when the playlist
 * is loaded, so channels saved before catch-up was read don't say, and ones whose provider has
 * since turned it on or off say the wrong thing: ask the server (when the channels don't say, or
 * every RECHECK_MS), then reload the guide if channels gained catch-up, so their past programmes
 * are kept (see loadEPG). Runs for the whole app, so the guide and Sports both get it.
 * ready: saved state has loaded.
 */
export const useXtreamCatchup = (ready) => {
    const creds = useStore((s) => s.xtreamCredentials);
    const playlistId = useStore((s) => s.activePlaylistId);
    const xtream = useStore((s) => !!s.xtreamCredentials?.url && !!s.channels[0]?.url?.startsWith(s.xtreamCredentials.url));
    const unknown = useStore((s) => xtream && s.channels[0].catchup === undefined);
    useEffect(() => {
        if (!ready || !xtream || asked.has(playlistId)) return;
        const { url, user, pass } = creds;
        if (!unknown && Date.now() - lastChecked(url) < RECHECK_MS) return;
        asked.add(playlistId);
        fetchXtreamCatchup(url, user, pass).then(async (byId) => {
            const state = useStore.getState();
            if (state.activePlaylistId !== playlistId) return asked.delete(playlistId); // switched meanwhile: ask when back
            try { localStorage.setItem(CHECKED_KEY, JSON.stringify({ url, at: Date.now() })); } catch { /* full or blocked */ }
            let changed = false;
            let gained = false;
            const channels = state.channels.map((c) => {
                const key = String(c.id);
                if (!byId.has(key)) return c;
                const next = byId.get(key);
                if (c.catchup !== undefined && sameCatchup(c.catchup, next)) return c;
                changed = true;
                if (catchupDays({ catchup: next }) > catchupDays(c)) gained = true;
                return { ...c, catchup: next };
            });
            if (!changed) return;
            useStore.setState({ channels });
            const epgUrl = guideUrl(useStore.getState());
            if (!epgUrl || !state.xmltvData || !gained) return;
            useStore.getState().setXmltvData(await loadEPG(epgUrl, channels), Date.now(), playlistId);
        }).catch((err) => console.warn('Could not check catch-up:', err));
    }, [ready, xtream, unknown, playlistId]); // eslint-disable-line react-hooks/exhaustive-deps
};
