// Apple's spinner, drawn on Android TV: eight spokes, the brightest stepping round, as tvOS's does.
import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

const SPOKES = 8;
const SIZES = { small: 40, large: 72 }; // tvOS's medium and large
// Stepped rather than turning smoothly. React Native has no Easing.steps, so the steps are in the interpolation
const STEP = 1 / SPOKES;
const inputRange = [];
const outputRange = [];
for (let k = 0; k < SPOKES; k++) {
    inputRange.push(k * STEP, (k + 1) * STEP - 0.0001);
    outputRange.push(`${k * 45}deg`, `${k * 45}deg`);
}

export default function ActivityIndicator({ size = 'small', color = '#fff', style }) {
    const px = typeof size === 'number' ? size : SIZES[size] || SIZES.small;
    const turn = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 850, easing: Easing.linear, useNativeDriver: true }));
        loop.start();
        return () => loop.stop();
    }, [turn]);
    const c = px / 2;
    return (
        <View style={[{ width: px, height: px }, style]} accessibilityRole="progressbar">
            <Animated.View style={{ width: px, height: px, transform: [{ rotate: turn.interpolate({ inputRange, outputRange }) }] }}>
                <Svg width={px} height={px}>
                    {Array.from({ length: SPOKES }, (_, i) => {
                        // Clockwise from the top. It turns clockwise, so the spokes just before the top one (7, 6…) trail it
                        const a = (i * 2 * Math.PI) / SPOKES - Math.PI / 2;
                        const [cos, sin] = [Math.cos(a), Math.sin(a)];
                        return (
                            <Line
                                key={i}
                                x1={c + cos * px * 0.24} y1={c + sin * px * 0.24} x2={c + cos * px * 0.42} y2={c + sin * px * 0.42}
                                stroke={color} strokeWidth={px * 0.1} strokeLinecap="round" strokeOpacity={i === 0 ? 1 : 0.25 + (0.75 * i) / SPOKES}
                            />
                        );
                    })}
                </Svg>
            </Animated.View>
        </View>
    );
}
