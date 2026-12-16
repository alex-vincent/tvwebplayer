/** Loads the TV guide when it's due, like the website's EPGGrid.jsx. */
import { create } from 'zustand';
import { useStore } from '../../../src/store/useStore';
import { loadEPG } from '../shims/xmltvParser';
import { xtreamXmltvUrl } from '../../../src/utils/xtreamClient';

const REFRESH_INTERVAL = 8 * 60 * 60 * 1000;
const RETRY_AFTER = 10 * 60 * 1000;

export const useGuideStatus = create(() => ({ loading: false, percent: null, error: null }));

export const guideUrl = (s = useStore.getState()) => {
    if (s.customEpgUrl) return s.customEpgUrl;
    const c = s.xtreamCredentials;
    return c?.url ? xtreamXmltvUrl(c.url, encodeURIComponent(c.user), encodeURIComponent(c.pass)) : null;
};

let failed = { url: null, at: 0 };

export const refreshGuide = async (force = false) => {
    const { channels, xmltvData, xmltvLastRefresh, activePlaylistId, setXmltvData } = useStore.getState();
    const url = guideUrl();
    if (!url || !channels.length || useGuideStatus.getState().loading) return;
    if (!force && xmltvData && Date.now() - (xmltvLastRefresh || 0) < REFRESH_INTERVAL) return;
    if (!force && failed.url === url && Date.now() - failed.at < RETRY_AFTER) return;
    useGuideStatus.setState({ loading: true, percent: null, error: null });
    let error = null;
    try {
        setXmltvData(await loadEPG(url, channels, ({ percent }) => useGuideStatus.setState({ percent })), Date.now(), activePlaylistId);
    } catch (err) {
        console.warn('Guide:', err);
        failed = { url, at: Date.now() };
        error = err.message || 'Unknown error';
    }
    useGuideStatus.setState({ loading: false, percent: null, error });
    // Switched playlist while it loaded: that one's guide is next
    if (useStore.getState().activePlaylistId !== activePlaylistId) refreshGuide();
};
