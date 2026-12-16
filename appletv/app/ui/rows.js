/**
 * Rows in a page that scrolls up and down. The TV scrolls what has the focus to the middle, which can hide a row's
 * heading, and leaves the page a little way down at its first row, where it then won't let the focus go up and out.
 * So once it has the focus, a row is brought to the top of the page.
 */
import React, { createContext, useContext, useMemo, useRef } from 'react';
import { ScrollView, View } from 'react-native';
import { useEvent } from './kit';

const Rows = createContext(null);

export const RowsPage = ({ children, ...props }) => {
    const view = useRef(null);
    const timer = useRef(null);
    const page = useMemo(() => ({
        show: (y) => {
            clearTimeout(timer.current);
            const go = () => view.current?.scrollTo({ y: Math.max(0, y), animated: true });
            go();
            timer.current = setTimeout(go, 120); // after the TV's own, which starts with the focus
        },
    }), []);
    return <Rows.Provider value={page}><ScrollView ref={view} showsVerticalScrollIndicator={false} {...props}>{children}</ScrollView></Rows.Provider>;
};

/** `first`: brought to the very top of the page, whatever is above it. */
export const PageRow = ({ first = false, children }) => {
    const page = useContext(Rows);
    const y = useRef(0);
    const show = useEvent(() => page?.show(first ? 0 : y.current));
    return <View collapsable={false} onLayout={(e) => { y.current = e.nativeEvent.layout.y; }} onFocusCapture={show}>{children}</View>;
};
