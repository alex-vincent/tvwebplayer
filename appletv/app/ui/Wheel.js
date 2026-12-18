/** What turns while something is on its way: Apple TV's own. `large`: in the middle of a page. */
import React from 'react';
import { ActivityIndicator } from 'react-native';

export const Wheel = ({ large = false, color }) => <ActivityIndicator size={large ? 'large' : undefined} color={color} />;
