import { useEffect, useRef } from 'react';
import { TVEventHandler } from 'react-native';
import { useLayer } from './layers';

// A swipe on the remote's touch surface counts as a press that way. Android TV remotes have Channel Up and Down,
// which work as Page Up and Down do on the website
const NAMES = {
    swipeUp: 'up', swipeDown: 'down', swipeLeft: 'left', swipeRight: 'right',
    channelUp: 'pageUp', channelDown: 'pageDown', longChannelUp: 'pageUp', longChannelDown: 'pageDown',
};

/** Whether `button` should play or pause something that is `paused`: Android TV remotes have Play and Pause apart. */
export const togglesPlay = (button, paused) => button === 'playPause' || (button === 'play' && paused) || (button === 'pause' && !paused);

/** Calls `handler(name)` for the remote's buttons ('up', 'left', 'playPause', 'longRight'…) while this layer is on top. */
export const useRemote = (handler, on = true) => {
    const { active } = useLayer();
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        if (!on || !active) return undefined;
        const sub = TVEventHandler.addListener((event) => {
            // Back comes here too, but it's useBack's: taken as a press, it showed the controls it had just hidden
            if (event.eventType === 'menu') return;
            // Long presses come twice, as they start (0) and end (1)
            const long = event.eventType?.startsWith('long');
            latest.current(NAMES[event.eventType] || event.eventType, long ? { ended: event.eventKeyAction === 1 } : {});
        });
        return () => sub?.remove();
    }, [on, active]);
};
