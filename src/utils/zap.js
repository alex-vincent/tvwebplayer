/**
 * Changing channel without the guide: the one above or below in the list you're browsing, and
 * back to the one you were watching before.
 */
import { useStore, selectVisibleChannels, filterGuideChannels } from '../store/useStore';

const MIN_GAP_MS = 250; // a held key doesn't start a stream for every repeat

/** A channel's identity: a catch-up replay is its channel's. */
const idOf = (c) => c.replay?.of ?? c.url ?? c.name;

let previous = null; // the channel watched before this one
useStore.subscribe((s, prev) => {
    const was = prev.selectedChannel;
    if (was && was !== s.selectedChannel && (!s.selectedChannel || idOf(was) !== idOf(s.selectedChannel))) previous = was;
    if (s.activePlaylistId !== prev.activePlaylistId) previous = null;
});

/** The list being browsed in the guide, or the channel's own category when it isn't in that list. */
const listFor = (channel) => {
    const s = useStore.getState();
    const all = selectVisibleChannels(s);
    const has = (list) => list.some((c) => idOf(c) === idOf(channel));
    const browsing = filterGuideChannels(all, s.currentGroup, new Set(s.favorites), s.searchQuery);
    if (has(browsing)) return browsing;
    const group = all.filter((c) => c.group === channel.group);
    return has(group) ? group : all;
};

let lastZap = 0;

/** Plays the next channel (1) or the one before (-1), going round at the ends. */
export const zapBy = (step) => {
    const { selectedChannel, setSelectedChannel } = useStore.getState();
    if (!selectedChannel || Date.now() - lastZap < MIN_GAP_MS) return;
    const list = listFor(selectedChannel);
    const at = list.findIndex((c) => idOf(c) === idOf(selectedChannel));
    if (at < 0 || list.length < 2) return;
    lastZap = Date.now();
    setSelectedChannel(list[(at + step + list.length) % list.length]);
};

/** Back to the channel watched before this one; again returns here. */
export const zapBack = () => {
    const { setSelectedChannel } = useStore.getState();
    if (previous) setSelectedChannel(previous);
};

/** Whether there's a channel to go back to. */
export const canZapBack = () => !!previous;
