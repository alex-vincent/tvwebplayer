import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text as RNText, TextInput, View } from 'react-native';
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';
import { color, size } from './theme';
import { useLayer } from './layers';
import { useRemote } from './remote';
import { showKeyboard } from '../native';
import ActivityIndicator from './ActivityIndicator';

/* ---------- Text ---------- */

export const Txt = ({ s = 'body', c = color.text, bold, style, ...props }) => (
    <RNText style={[{ fontSize: size[s] || s, color: c, fontWeight: bold ? '600' : '400' }, style]} {...props} />
);

const ANDROID = Platform.OS === 'android';

/* ---------- Focus ---------- */

/**
 * Anything the remote can land on. `children` and `style` may be functions of whether it has the focus.
 * `grow`: how much bigger it gets with the focus. `first`: takes the focus when its page opens.
 */
export const Focusable = forwardRef(({
    onPress, onLongPress, onFocus, onBlur, style, grow = 1, first = false, disabled = false, label, children, outerStyle, ...props
}, ref) => {
    const layer = useLayer();
    const node = useRef(null);
    const [focused, setFocused] = useState(false);
    const scale = useRef(new Animated.Value(1)).current;
    useImperativeHandle(ref, () => node.current, []);
    useEffect(() => {
        if (grow === 1) return;
        Animated.spring(scale, { toValue: focused ? grow : 1, useNativeDriver: true, speed: 30, bounciness: 4 }).start();
    }, [focused, grow, scale]);
    useEffect(() => { if (!layer.active) setFocused(false); }, [layer.active]);
    useEffect(() => {
        const mine = node.current;
        return () => layer.forget(mine);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const enabled = layer.active && !disabled;
    // Asked for once, as it appears. If it followed `enabled`, it would pull the focus here each time a menu
    // over the page closes, instead of back to where it was (see Layer).
    const [preferred] = useState(first && enabled);
    return (
        <Animated.View style={[outerStyle, grow !== 1 && { transform: [{ scale }], zIndex: focused ? 2 : 0 }]}>
            <Pressable
                ref={node}
                focusable={enabled}
                disabled={!enabled}
                hasTVPreferredFocus={preferred}
                accessibilityRole="button"
                accessibilityLabel={label}
                testID={label}
                onPress={onPress}
                onLongPress={onLongPress}
                onFocus={(e) => { setFocused(true); layer.remember(node.current); onFocus?.(e); }}
                onBlur={(e) => { setFocused(false); onBlur?.(e); }}
                style={typeof style === 'function' ? style(focused) : style}
                {...props}
            >
                {typeof children === 'function' ? children(focused) : children}
            </Pressable>
        </Animated.View>
    );
});
Focusable.displayName = 'Focusable';

/* ---------- Icons (Lucide shapes, as on the website) ---------- */

const ICONS = {
    play: [<Polygon key="a" points="6 3 20 12 6 21 6 3" />],
    pause: [<Rect key="a" x="5" y="3" width="4" height="18" rx="1" />, <Rect key="b" x="15" y="3" width="4" height="18" rx="1" />],
    star: [<Polygon key="a" points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />],
    check: [<Polyline key="a" points="20 6 9 17 4 12" />],
    plus: [<Line key="a" x1="12" y1="5" x2="12" y2="19" />, <Line key="b" x1="5" y1="12" x2="19" y2="12" />],
    back: [<Polyline key="a" points="1 4 1 10 7 10" />, <Path key="b" d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />],
    next: [<Polygon key="a" points="5 4 15 12 5 20 5 4" />, <Line key="b" x1="19" y1="5" x2="19" y2="19" />],
    captions: [<Rect key="a" x="3" y="5" width="18" height="14" rx="3" />, <Path key="b" d="M7 15h4M15 15h2M7 11h2M13 11h4" />],
    audio: [<Polygon key="a" points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />, <Path key="b" d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />],
    layers: [<Polygon key="a" points="12 2 2 7 12 12 22 7 12 2" />, <Polyline key="b" points="2 17 12 22 22 17" />, <Polyline key="c" points="2 12 12 17 22 12" />],
    swap: [<Path key="a" d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4" />],
    tv: [<Rect key="a" x="2" y="3" width="20" height="14" rx="2" />, <Path key="b" d="M8 21h8M12 17v4" />],
    film: [<Rect key="a" x="3" y="3" width="18" height="18" rx="2" />, <Path key="b" d="M7 3v18M17 3v18M3 12h18M3 7.5h4M3 16.5h4M17 7.5h4M17 16.5h4" />],
    search: [<Circle key="a" cx="11" cy="11" r="8" />, <Line key="b" x1="21" y1="21" x2="16.65" y2="16.65" />],
    settings: [<Path key="a" d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />, <Circle key="b" cx="12" cy="12" r="3" />],
    phone: [<Rect key="a" x="5" y="2" width="14" height="20" rx="2" />, <Path key="b" d="M12 18h.01" />],
    server: [<Rect key="a" x="2" y="3" width="20" height="7" rx="2" />, <Rect key="b" x="2" y="14" width="20" height="7" rx="2" />, <Path key="c" d="M6 6.5h.01M6 17.5h.01" />],
    warning: [<Path key="a" d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />, <Path key="b" d="M12 9v4M12 17h.01" />],
    trash: [<Path key="a" d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />],
    trophy: [<Path key="a" d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16" />, <Path key="b" d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z" />],
    radio: [<Circle key="a" cx="12" cy="12" r="2" />, <Path key="b" d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9C23 8.8 23 15.1 19.1 19" />],
    hide: [<Path key="a" d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20" />],
    previous: [<Polygon key="a" points="19 20 9 12 19 4 19 20" />, <Line key="b" x1="5" y1="19" x2="5" y2="5" />],
    stop: [<Rect key="a" x="5" y="5" width="14" height="14" rx="2" />],
    left: [<Polyline key="a" points="15 18 9 12 15 6" />],
    down: [<Polyline key="a" points="6 9 12 15 18 9" />],
    list: [<Path key="a" d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />],
    clock: [<Circle key="a" cx="12" cy="12" r="10" />, <Polyline key="b" points="12 6 12 12 16 14" />],
};
export const Icon = ({ name, s = 30, c = color.text, fill = false }) => (
    <Svg width={s} height={s} viewBox="0 0 24 24" fill={fill ? c : 'none'} stroke={c} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">{ICONS[name]}</Svg>
);

/* ---------- Controls ---------- */

export const Button = forwardRef(({ icon, title, onPress, first, disabled, busy, fillIcon, style, note, ...props }, ref) => (
    <Focusable
        ref={ref} onPress={onPress} first={first} disabled={disabled} grow={1.05} label={title}
        style={(f) => [styles.button, f && styles.focused, disabled && { opacity: 0.4 }, style]} {...props}
    >
        {(f) => {
            const c = f ? color.onFocus : color.text;
            return (
                <>
                    {busy ? <ActivityIndicator color={c} /> : icon && <Icon name={icon} c={c} fill={fillIcon} />}
                    {title ? <Txt c={c} bold numberOfLines={1} style={{ flexShrink: 1 }}>{title}</Txt> : null}
                    {note ? <Txt s="small" c={f ? '#555' : color.subtle} numberOfLines={1} style={{ flexShrink: 1 }}>{note}</Txt> : null}
                </>
            );
        }}
    </Focusable>
));
Button.displayName = 'Button';

/** A round button with just an icon; its name shows under it while it has the focus. */
export const IconButton = forwardRef(({ icon, title, on = false, ...props }, ref) => (
    <Focusable ref={ref} grow={1.12} label={title} outerStyle={{ alignItems: 'center' }} style={(f) => [styles.iconButton, f && styles.focused]} {...props}>
        {(f) => (
            <>
                <Icon name={icon} s={34} c={f ? color.onFocus : color.text} fill={on} />
                {f && <Txt s="tiny" numberOfLines={1} style={styles.iconLabel}>{title}</Txt>}
            </>
        )}
    </Focusable>
));
IconButton.displayName = 'IconButton';

/** A small choice in a row of them: a filter, a day. `more`: it opens a menu. */
export const Chip = ({ title, on, icon, tint, more, ...props }) => (
    <Focusable label={title} style={(f) => [styles.chip, on && styles.chipOn, f && styles.focused]} {...props}>
        {(f) => (
            <>
                {icon && <Icon name={icon} s={22} c={f ? color.onFocus : tint || color.text} fill={icon === 'star'} />}
                <Txt s="small" bold c={f ? color.onFocus : tint || (on ? color.text : color.subtle)} numberOfLines={1}>{title}</Txt>
                {more && <Icon name="down" s={22} c={f ? color.onFocus : on ? color.text : color.subtle} />}
            </>
        )}
    </Focusable>
);

/**
 * The look of cards, rows and programmes with the focus: lifted, in a white outline, so logos and pictures keep the
 * dark behind them. Buttons, tabs and chips turn white instead.
 */
export const outlined = (f, background = 'transparent', edge = 'transparent') => ({
    borderWidth: 3, borderColor: f ? color.focus : edge, backgroundColor: f ? color.lift : background,
});

/** A row in a list of settings or choices. */
export const ListRow = ({ title, detail, value, icon, selected, danger, children, ...props }) => (
    <Focusable label={title} style={(f) => [styles.listRow, outlined(f)]} {...props}>
        {(f) => {
            const c = danger ? color.danger : color.text;
            return (
                <>
                    {icon && <Icon name={icon} c={c} />}
                    <View style={{ flex: 1 }}>
                        <Txt c={c} numberOfLines={1}>{title}</Txt>
                        {detail ? <Txt s="tiny" c={f ? color.muted : color.subtle} numberOfLines={2}>{detail}</Txt> : null}
                    </View>
                    {value ? <Txt s="small" c={f ? color.muted : color.subtle} numberOfLines={1}>{value}</Txt> : null}
                    {selected && <Icon name="check" c={c} />}
                    {children}
                </>
            );
        }}
    </Focusable>
);

/** A text box. Opening it brings up the TV's keyboard (and, on a nearby iPhone, the phone's). */
export const Field = ({ title, label = title, value, onChangeText, secure, placeholder, first, keyboardType, onSubmit }) => {
    const layer = useLayer();
    const input = useRef(null);
    const [preferred] = useState(!!first && layer.active);
    // Back closes the TV's keyboard as a cancel: the box goes back to what it had, without saying so. Given nothing
    // and then the words again, it shows them.
    const [emptied, setEmptied] = useState(false);
    useEffect(() => { if (emptied) setEmptied(false); }, [emptied]);
    // tvOS turns the box white as the remote lands on it. Android TV draws nothing, so the app does the same there
    const [focused, setFocused] = useState(false);
    const lit = ANDROID && focused;
    // And as on tvOS, the keyboard opens when OK is pressed on the box, not as the remote lands on it. Android TV's text
    // boxes don't take hasTVPreferredFocus either: the first one is given the focus as it appears
    useEffect(() => {
        if (!ANDROID || !preferred) return undefined;
        const t = setTimeout(() => input.current?.focus(), 80);
        return () => clearTimeout(t);
    }, [preferred]);
    useRemote((button) => { if (button === 'select') showKeyboard(); }, ANDROID && focused);
    return (
        <View style={{ marginBottom: 22 }}>
            {title ? <Txt s="small" c={color.muted} style={{ marginBottom: 8 }}>{title}</Txt> : null}
            <TextInput
                ref={input}
                value={emptied ? '' : value}
                onChangeText={onChangeText}
                onEndEditing={(e) => { if (e.nativeEvent.text !== value) setEmptied(true); }}
                onSubmitEditing={onSubmit}
                secureTextEntry={secure}
                placeholder={placeholder}
                placeholderTextColor={lit ? '#6b6b6b' : '#808080'} // read on the dark box, and on the white it turns
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={keyboardType}
                keyboardAppearance="dark"
                hasTVPreferredFocus={preferred}
                focusable={layer.active}
                accessibilityLabel={label}
                testID={label}
                // Called as typing starts, not as the remote lands on it: the TV draws that itself, and its keyboard
                // shows the words in this color on black
                onFocus={() => { setFocused(true); layer.remember(input.current); }}
                onBlur={() => setFocused(false)}
                showSoftInputOnFocus={!ANDROID}
                cursorColor={color.onFocus}
                underlineColorAndroid="transparent"
                style={[styles.field, ANDROID && styles.androidField, lit && styles.androidFocused]}
            />
        </View>
    );
};

export const Spinner = ({ text, style }) => (
    <View style={[{ alignItems: 'center', justifyContent: 'center', gap: 20, padding: 40 }, style]}>
        <ActivityIndicator size="large" color={color.text} />
        {text ? <Txt c={color.subtle}>{text}</Txt> : null}
    </View>
);

export const Message = ({ icon = 'warning', title, text, children, style }) => (
    <View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 200 }, style]}>
        <Icon name={icon} s={60} c={color.subtle} />
        {title ? <Txt s="heading" bold style={{ textAlign: 'center' }}>{title}</Txt> : null}
        {text ? <Txt c={color.subtle} style={{ textAlign: 'center' }}>{text}</Txt> : null}
        {children ? <View style={{ flexDirection: 'row', gap: 24, marginTop: 16 }}>{children}</View> : null}
    </View>
);

export const Bar = ({ value, style, tint = color.progress }) => (
    <View style={[{ height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden' }, style]}>
        <View style={{ height: '100%', width: `${Math.max(0, Math.min(1, value || 0)) * 100}%`, backgroundColor: tint }} />
    </View>
);

/** The time, kept current every `ms`. */
export const useNow = (ms = 30000) => {
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(t);
    }, [ms]);
    return now;
};

/** A callback that stays the same while always running the latest version. */
export const useEvent = (fn) => {
    const latest = useRef(fn);
    latest.current = fn;
    return useCallback((...args) => latest.current?.(...args), []);
};

const styles = StyleSheet.create({
    focused: { backgroundColor: color.focus, borderColor: color.focus },
    button: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, minHeight: 72, paddingHorizontal: 34,
        borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.13)', maxWidth: 760,
    },
    iconButton: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.13)' },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 58, paddingHorizontal: 26, borderRadius: 29, backgroundColor: 'rgba(255,255,255,0.06)' },
    chipOn: { backgroundColor: 'rgba(255,255,255,0.22)' },
    iconLabel: { position: 'absolute', top: 80, width: 320, textAlign: 'center' },
    listRow: { flexDirection: 'row', alignItems: 'center', gap: 20, minHeight: 80, paddingVertical: 9, paddingHorizontal: 25, borderRadius: 16, marginBottom: 6 },
    // The TV draws a pill over it: another shape would show behind its corners
    field: { height: 76, borderRadius: 38, fontSize: size.body, color: color.text, backgroundColor: color.hover },
    // tvOS sets the words in from the edge itself
    androidField: { paddingHorizontal: 34, paddingVertical: 0, textAlignVertical: 'center' },
    androidFocused: { backgroundColor: color.focus, color: color.onFocus, transform: [{ scale: 1.04 }] },
});
