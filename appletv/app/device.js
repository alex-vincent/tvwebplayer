/** What the two TVs' apps say differently. */
import { Platform } from 'react-native';

export const android = Platform.OS === 'android';
/** "…go from this Apple TV." */
export const THIS_TV = android ? 'TV' : 'Apple TV';
export const APP_NAME = android ? 'TVWebplayer for Android TV' : 'TVWebplayer for Apple TV';
export const PLAYER_CREDITS = android
    ? 'Plays video with AndroidX Media3 (Apache 2.0) and VLC (LGPL 2.1).'
    : 'Plays video with AetherEngine (LGPL 3.0) and FFmpeg (LGPL 2.1).';
