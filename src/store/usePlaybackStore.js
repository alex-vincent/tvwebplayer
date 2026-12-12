import { useEffect, useRef } from 'react';
import { create } from 'zustand';

/**
 * What the playing video (a Live TV channel, movie or episode) shares with the bar it shrinks
 * into while you browse other tabs. Not saved.
 *
 * status: { playing, buffering, error, muted, volume, current?, duration? } from the player
 * controls: { togglePlay, toggleMute, setVolume, retry, togglePip, seekTo } that work on the player
 * liveSlot: the watch page's props for the Live TV player while that page is on screen
 */
export const usePlayback = create(() => ({
    status: null,
    controls: null,
    liveSlot: null,
}));

const CONTROL_NAMES = ['togglePlay', 'toggleMute', 'setVolume', 'retry', 'togglePip', 'seekTo'];

/** Called by a video player: hands its controls and state to the bar. */
export const usePublishPlayback = (status, controls) => {
    const latest = useRef(controls);
    latest.current = controls;
    useEffect(() => {
        const proxy = Object.fromEntries(CONTROL_NAMES.map((name) => [name, (...args) => latest.current[name]?.(...args)]));
        usePlayback.setState({ controls: proxy });
        return () => {
            if (usePlayback.getState().controls === proxy) usePlayback.setState({ controls: null, status: null });
        };
    }, []);
    const key = JSON.stringify(status);
    useEffect(() => {
        usePlayback.setState({ status: JSON.parse(key) });
    }, [key]);
};
