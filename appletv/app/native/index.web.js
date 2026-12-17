// Stand-ins for trying the app in a desktop browser while developing. Not part of the Apple TV app.
const key = (k) => `appletv|${k}`;
const store = window.localStorage;

export const locale = navigator.language || 'en-US';
export const appVersion = 'browser preview';
export const languageName = null;
export const deviceName = 'Apple TV';
export const playerCredits = 'Plays video with AetherEngine (LGPL 3.0) and FFmpeg (LGPL 2.1).';
export const appName = 'TVWebplayer for Apple TV';
export const local = {
    get: (k) => store.getItem(key(k)),
    set: (k, v) => (v == null ? store.removeItem(key(k)) : store.setItem(key(k), v)),
};
export const secret = { get: (k) => local.get(`secret|${k}`), set: (k, v) => { local.set(`secret|${k}`, v); return true; } };

const memory = new Map();
export const files = {
    read: async (k) => memory.get(k) ?? null,
    write: async (k, text) => { memory.set(k, text); },
    remove: async (k) => { memory.delete(k); },
};

export const loadGuide = async (request, onProgress) => {
    onProgress?.({ percent: 10 });
    const xml = await (await fetch(request.url)).text();
    const data = {};
    const time = (v) => Date.parse(v.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d).*$/, '$1-$2-$3T$4:$5:$6Z'));
    for (const p of new DOMParser().parseFromString(xml, 'text/xml').querySelectorAll('programme')) {
        const channel = p.getAttribute('channel');
        if (!request.keys.includes(channel)) continue;
        (data[channel] ||= []).push({
            title: p.querySelector('title')?.textContent || '', description: p.querySelector('desc')?.textContent || '',
            startMs: time(p.getAttribute('start')), endMs: time(p.getAttribute('stop')),
        });
    }
    return { data, bytes: xml.length };
};
export const findSong = async () => { throw new Error('Not in the browser preview'); };
export const songSignature = async () => { throw new Error('Not in the browser preview'); };
export const keepAwake = () => {};
export const showKeyboard = () => {};
export const phoneSetup = {
    start: async () => ({ url: 'http://192.168.1.20:50123/', code: '123456', stop: () => {} }),
    answer: () => {},
};
