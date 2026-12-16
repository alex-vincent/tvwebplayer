import { useEffect, useRef } from 'react';
import { TVEventHandler } from 'react-native';
import { useLayer } from './layers';

// A swipe on the remote's touch surface counts as a press that way
const NAMES = { swipeUp: 'up', swipeDown: 'down', swipeLeft: 'left', swipeRight: 'right' };

/** Calls `handler(name)` for the remote's buttons ('up', 'left', 'playPause', 'longRight'…) while this layer is on top. */
export const useRemote = (handler, on = true) => {
    const { active } = useLayer();
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        if (!on || !active) return undefined;
        const sub = TVEventHandler.addListener((event) => {
            // Long presses come twice, as they start (0) and end (1)
            const long = event.eventType?.startsWith('long');
            latest.current(NAMES[event.eventType] || event.eventType, long ? { ended: event.eventKeyAction === 1 } : {});
        });
        return () => sub?.remove();
    }, [on, active]);
};
