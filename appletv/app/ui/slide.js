/**
 * How far the Live TV categories have slid in: 0 out of sight, 1 all the way. The guide moves over for them, and so does
 * the channel playing above it, which isn't part of that page (see ChannelPlayer). It's 0 everywhere else.
 */
import { Animated, Easing } from 'react-native';
import { GUIDE_SHIFT } from './theme';

const slide = new Animated.Value(0);
export const shifted = slide.interpolate({ inputRange: [0, 1], outputRange: [0, GUIDE_SHIFT] });
export const slidIn = (width) => slide.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] });

/** For what there's no room for meanwhile. */
export const away = slide.interpolate({ inputRange: [0, 0.6], outputRange: [1, 0], extrapolate: 'clamp' });

export const slideTo = (open) => Animated.timing(slide, {
    toValue: open ? 1 : 0, duration: open ? 340 : 300, easing: open ? Easing.out(Easing.cubic) : Easing.inOut(Easing.cubic), useNativeDriver: true,
}).start();
export const slideAway = () => { slide.stopAnimation(); slide.setValue(0); };
