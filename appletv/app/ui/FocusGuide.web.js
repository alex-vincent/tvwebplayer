// Stand-in for a desktop browser: just says when the focus comes and goes.
import React, { useRef } from 'react';
import { View } from 'react-native';

export default function FocusGuide({ onFocusEnter, onFocusLeave, autoFocus, ...props }) {
    const inside = useRef(false);
    return (
        <View
            {...props}
            onFocus={() => { if (!inside.current) { inside.current = true; onFocusEnter?.(); } }}
            onBlur={(e) => { if (!e.currentTarget.contains?.(e.relatedTarget ?? e.nativeEvent?.relatedTarget)) { inside.current = false; onFocusLeave?.(); } }}
        />
    );
}
