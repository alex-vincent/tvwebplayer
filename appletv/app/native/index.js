import { requireNativeModule } from 'expo';
import { Platform } from 'react-native';

const Native = requireNativeModule('PlexifyTV');

export const locale = Native.locale || 'en-US';
/** What the app calls the device in what it says: "this Apple TV", "this TV". */
export const deviceName = Platform.OS === 'android' ? 'TV' : 'Apple TV';
/** The players it uses, for the credits in Settings. */
export const playerCredits = Platform.OS === 'android'
    ? 'Plays video with Media3 (Apache 2.0) and VLC (LGPL 2.1).'
    : 'Plays video with AetherEngine (LGPL 3.0) and FFmpeg (LGPL 2.1).';
export const appName = Platform.OS === 'android' ? 'TVWebplayer for Android TV' : 'TVWebplayer for Apple TV';
export const appVersion = [Native.version, Native.build && `(${Native.build})`].filter(Boolean).join(' ');

/** "English" for "en", from the system, where Intl.DisplayNames is missing (Android). */
export const languageName = Native.languageName ? (code) => Native.languageName(code) : null;

/** Small values, kept for good (Apple allows 500 KB in all). */
export const local = {
    get: (key) => Native.localGet(key),
    set: (key, value) => Native.localSet(key, value),
};

/** Logins, in the keychain. */
export const secret = {
    get: (key) => Native.secretGet(key),
    set: (key, value) => Native.secretSet(key, value),
};

/** Big things, as files that tvOS may clear when it needs the room. */
export const files = {
    read: (key) => Native.fileRead(key),
    write: (key, text) => Native.fileWrite(key, text),
    remove: (key) => Native.fileDelete(key),
};

/** Downloads and reads an XMLTV guide off the main thread: { data, bytes }. */
export const loadGuide = async (request, onProgress) => {
    const sub = Native.addListener('onGuideProgress', (e) => onProgress?.(e));
    try {
        const { json, bytes } = await Native.loadGuide(request);
        return { data: JSON.parse(json), bytes };
    } finally {
        sub.remove();
    }
};

/**
 * The song in some sound, from ShazamKit: { title, artist, art, apple, offset (how far into the song it is), start (how far
 * into the sound that's for) }, or null. Rejects when Apple refuses. `kind`: aac or mp3.
 */
export const findSong = (bytes, kind) => Native.findSong(bytes, kind);

/** What Shazam knows a song by, from some of its sound: { uri, samplems, start (how far into it, in seconds) }. `kind`: aac or mp3. */
export const songSignature = (bytes, kind) => Native.songSignature(bytes, kind);

export const keepAwake = (on) => { Native.keepAwake(on).catch(() => {}); };

/** Android TV: opens the keyboard for the text box with the focus (tvOS opens its own when OK is pressed). */
export const showKeyboard = () => { Native.showKeyboard?.().catch(() => {}); };

/** The sign-in page for phones: start(html) gives { url, code }; what the phone sends arrives at `onMessage(id, body)`. */
export const phoneSetup = {
    start: async (page, onMessage) => {
        const sub = Native.addListener('onSetupMessage', (e) => onMessage(e.id, JSON.parse(e.body)));
        try {
            return { ...await Native.startSetup(page), stop: () => { sub.remove(); Native.stopSetup(); } };
        } catch (err) {
            sub.remove();
            throw err;
        }
    },
    answer: (id, result) => Native.answerSetup(id, JSON.stringify(result)),
};
