import { useEffect, useRef } from 'react';
import { TVEventHandler } from 'react-native';
import { android } from '../device';
import { useLayer } from './layers';

const NAMES = {
    // A swipe on the Apple TV remote's touch surface counts as a press that way
    swipeUp: 'up', swipeDown: 'down', swipeLeft: 'left', swipeRight: 'right',
    // Buttons other remotes have
    play: 'playPause', pause: 'playPause', channelUp: 'pageUp', channelDown: 'pageDown',
};
const ARROWS = new Set(['up', 'down', 'left', 'right']);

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
            // On Android every press does. The arrows count as they go down, which is when the focus moves; the others as
            // they come up, as while held they keep going down
            if (android && !long && event.eventKeyAction !== (ARROWS.has(event.eventType) ? 0 : 1)) return;
            latest.current(NAMES[event.eventType] || event.eventType, long ? { ended: event.eventKeyAction === 1 } : {});
        });
        return () => sub?.remove();
    }, [on, active]);
};
