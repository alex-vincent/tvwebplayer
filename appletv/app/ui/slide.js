/**
 * How far the Live TV categories have slid in: 0 out of sight, 1 all the way. The guide moves over for them, and so does
 * the channel playing above it, which isn't part of that page (see ChannelPlayer). It's 0 everywhere else.
 */
import { Animated, Easing } from 'react-native';
import { GUIDE_SHIFT } from './theme';

const slide = new Animated.Value(0);
const over = (value) => value.interpolate({ inputRange: [0, 1], outputRange: [0, GUIDE_SHIFT] });
export const shifted = over(slide);
export const slidIn = (width) => slide.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] });

/** For what there's no room for meanwhile. */
export const away = slide.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' });

// The channel playing moves with the rest, but is there before Live TV opens and after it closes
const player = new Animated.Value(0);
export const playerShifted = over(player);

let later;

export const slideTo = (open) => {
    clearTimeout(later);
    Animated.parallel([slide, player].map((value) => Animated.timing(value, {
        toValue: open ? 1 : 0, duration: open ? 340 : 300, easing: open ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic), useNativeDriver: true,
    }))).start();
};

/**
 * Straight there once the page now opening has been drawn, or what's still showing would be seen to jump first. Then once
 * more: the player can be drawn last, with the place it had before.
 */
const putOnceDrawn = (values, to) => {
    const put = () => values.forEach((value) => { value.stopAnimation(); value.setValue(to); });
    clearTimeout(later);
    later = setTimeout(() => { put(); later = setTimeout(put, 50); }, 0);
};

/** As Live TV opens: its own parts aren't on the screen yet, so they're there from the start. */
export const slideIn = () => {
    slide.stopAnimation();
    slide.setValue(1);
    putOnceDrawn([slide, player], 1);
};
/** As it closes. */
export const slideAway = () => putOnceDrawn([slide, player], 0);
