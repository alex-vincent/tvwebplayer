import { requireNativeModule } from 'expo';

const Native = requireNativeModule('PlexifyTV');

export const locale = Native.locale || 'en-US';
export const appVersion = [Native.version, Native.build && `(${Native.build})`].filter(Boolean).join(' ');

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

export const keepAwake = (on) => { Native.keepAwake(on).catch(() => {}); };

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
