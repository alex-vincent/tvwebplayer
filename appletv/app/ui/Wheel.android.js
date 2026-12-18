/** Apple TV's wheel, drawn: Android's own is another shape, and too small to see from a sofa. */
import React, { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import Svg, { Line } from 'react-native-svg';

const SPOKES = 8;
const aSpokeAtATime = (t) => Math.floor(t * SPOKES) / SPOKES; // as Apple's does

export const Wheel = ({ large = false, color }) => {
    const turn = useRef(new Animated.Value(0)).current;
    useEffect(() => {
        const turning = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: aSpokeAtATime, useNativeDriver: true }));
        turning.start();
        return () => turning.stop();
    }, [turn]);
    const size = large ? 68 : 36;
    return (
        <Animated.View style={{ width: size, height: size, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
            <Svg width={size} height={size} viewBox="0 0 24 24">
                {Array.from({ length: SPOKES }, (_, i) => {
                    const angle = (i / SPOKES) * 2 * Math.PI;
                    const [x, y] = [Math.sin(angle), -Math.cos(angle)];
                    return <Line key={i} x1={12 + x * 5.6} y1={12 + y * 5.6} x2={12 + x * 10} y2={12 + y * 10} stroke={color} strokeWidth={2.7} strokeLinecap="round" opacity={0.2 + 0.8 * (i / (SPOKES - 1))} />;
                })}
            </Svg>
        </Animated.View>
    );
};
