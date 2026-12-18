/**
 * Pages stack up (the tabs, a title's page, the player, a menu). Only the top one can be focused,
 * and when it closes the focus goes back to where it was on the one below.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { BackHandler, Platform, StyleSheet, TVEventControl, View } from 'react-native';
import { create } from 'zustand';
import { android } from '../device';
import { focusField } from '../native';

const LayerContext = createContext({ active: true, remember: () => {}, forget: () => {} });
export const useLayer = () => useContext(LayerContext);

export const focusNode = (node) => {
    if (!node) return;
    if (node.requestTVFocus) node.requestTVFocus();
    else if (android) focusField(node);
    else node.focus?.();
};

const PLACES = 30;

export const Layer = ({ active, hidden = false, style, children }) => {
    const places = useRef([]); // what has had the focus and is still there, the latest first
    const was = useRef(active);
    const value = useMemo(() => ({
        active,
        remember: (node) => { places.current = [node, ...places.current.filter((x) => x !== node)].slice(0, PLACES); },
        forget: (node) => { places.current = places.current.filter((x) => x !== node); },
    }), [active]);
    useEffect(() => {
        const back = active && !was.current;
        was.current = active;
        if (!back) return undefined;
        // Noted now: with the page above gone, tvOS puts the focus on something of its own choosing, which
        // would be taken for the last place
        const before = places.current;
        // What was chosen above can have removed it (a title hidden from its row): then the place before that
        const t = setTimeout(() => focusNode(before.find((x) => places.current.includes(x))), 60);
        return () => clearTimeout(t);
    }, [active]);
    return (
        <LayerContext.Provider value={value}>
            {/* Always a view of its own: without collapsable, React drops and adds it as these props change, which
                takes a playing video out of the screen and back */}
            <View collapsable={false} style={[StyleSheet.absoluteFill, style, hidden && { opacity: 0 }]} pointerEvents={active ? 'auto' : 'none'}>{children}</View>
        </LayerContext.Provider>
    );
};

/* ---------- The remote's Back (Menu) button ---------- */

// With no handler, the button leaves the app, as Apple asks.
const handlers = [];
const useBackCount = create(() => ({ count: 0 }));
const setCount = () => {
    useBackCount.setState({ count: handlers.length });
    if (Platform.OS !== 'ios') return; // Android leaves the app when no handler takes it
    if (handlers.length) TVEventControl.enableTVMenuKey();
    else TVEventControl.disableTVMenuKey();
};

/**
 * Runs `handler` on Back while `on` and this layer is the top one. `level`: a page's own handler (1) is
 * asked before the one that closes the page (0).
 */
export const useBack = (handler, on = true, level = 1) => {
    const { active } = useLayer();
    const latest = useRef(handler);
    latest.current = handler;
    const enabled = on && active;
    useEffect(() => {
        if (!enabled) return undefined;
        const entry = { run: () => latest.current(), level };
        handlers.push(entry);
        setCount();
        return () => {
            handlers.splice(handlers.indexOf(entry), 1);
            setCount();
        };
    }, [enabled, level]);
};

export const goBack = () => {
    if (!handlers.length) return false;
    handlers.reduce((top, entry) => (entry.level >= top.level ? entry : top)).run();
    return true;
};

export const useBackButton = () => {
    useEffect(() => {
        if (Platform.OS === 'web') {
            const onKey = (e) => { if (e.key === 'Escape') goBack(); };
            window.addEventListener('keydown', onKey);
            return () => window.removeEventListener('keydown', onKey);
        }
        const sub = BackHandler.addEventListener('hardwareBackPress', goBack);
        return () => sub.remove();
    }, []);
};
