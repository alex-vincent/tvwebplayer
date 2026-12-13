/**
 * Catch-up (also called archive, replay or timeshift): channels whose provider keeps the last few
 * days of what they showed, so an earlier programme can be played from its start.
 *
 * A channel that has it carries channel.catchup = { mode, days, source?, timeZone? }:
 *  - xc:        an Xtream Codes server: /timeshift/user/pass/{minutes}/{YYYY-MM-DD:HH-MM}/{id}.m3u8,
 *               the time in the server's time zone (timeZone)
 *  - default:   source is the whole replay URL, with placeholders ({utc}, {duration}, {Y}…)
 *  - append:    source is added to the channel's URL, with placeholders
 *  - shift:     ?utc={utc}&lutc={lutc} is added to the channel's URL
 *  - flussonic: the stream's playlist becomes index-{utc}-{duration}.m3u8
 * The placeholders are the ones Kodi's IPTV Simple Client uses, so playlists made for it work here.
 * Xtream channels have catchup set to null when the server keeps no archive for them.
 */
const DAY = 24 * 60 * 60 * 1000;

const MODES = { default: 'default', append: 'append', shift: 'shift', timeshift: 'shift', flussonic: 'flussonic', 'flussonic-hls': 'flussonic', 'flussonic-ts': 'flussonic', fs: 'flussonic', xc: 'xc' };

// An Xtream Codes live stream: http://host/live/user/pass/123.m3u8, or http://host/user/pass/123
const XC_URL = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/?#]+)\/([^/?#]+)\/(\d+)(?:\.[a-z0-9]+)?(?:[?#].*)?$/i;

const positiveDays = (value) => {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * The catchup of an M3U entry from its #EXTINF attributes (catchup, catchup-days, catchup-source,
 * or tvg-rec / timeshift for the days), with the #EXTM3U line's attributes as defaults. Null when none.
 */
export const parseCatchup = (attrs, url, defaults = {}) => {
    const get = (name) => attrs[name] ?? defaults[name];
    const days = positiveDays(get('catchup-days') ?? get('tvg-rec') ?? get('timeshift'));
    let mode = MODES[(get('catchup') || get('catchup-type') || '').toLowerCase()];
    const source = get('catchup-source') || undefined;
    // Days but no type: an Xtream Codes link (/live/user/pass/1.m3u8, or user/pass/1 from its
    // get.php playlists) can only mean its own timeshift
    if (!mode && days && XC_URL.test(url)) mode = 'xc';
    if (!mode || !days) return null;
    if (mode === 'xc' && !XC_URL.test(url)) return null;
    const templated = mode === 'default' || mode === 'append';
    if (templated && !source) mode = 'shift';
    return templated && source ? { mode, days, source } : { mode, days };
};

/** Year, month… of a time in a time zone (UTC when none, or one this browser doesn't know). */
const partsIn = (ms, timeZone) => {
    if (timeZone && timeZone !== 'UTC') {
        try {
            const parts = new Intl.DateTimeFormat('en-CA', {
                timeZone, hourCycle: 'h23',
                year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
            }).formatToParts(new Date(ms));
            const get = (type) => parts.find((p) => p.type === type).value;
            return { Y: get('year'), m: get('month'), d: get('day'), H: get('hour'), M: get('minute'), S: get('second') };
        } catch {
            // Unknown time zone name: UTC
        }
    }
    const d = new Date(ms);
    const two = (n) => String(n).padStart(2, '0');
    return {
        Y: String(d.getUTCFullYear()), m: two(d.getUTCMonth() + 1), d: two(d.getUTCDate()),
        H: two(d.getUTCHours()), M: two(d.getUTCMinutes()), S: two(d.getUTCSeconds()),
    };
};

/** Fills in a catch-up template's placeholders: {utc}, ${start}, {utcend}, {lutc}, {duration:60}, {utc:Y-m-d}, {Y}… */
export const fillTemplate = (template, { startMs, endMs, nowMs = Date.now(), timeZone }) => {
    const s = Math.floor(startMs / 1000);
    const e = Math.floor(endMs / 1000);
    const n = Math.floor(nowMs / 1000);
    const times = { utc: s, start: s, utcend: e, end: e, lutc: n, now: n, timestamp: n };
    const format = (sec, pattern) => {
        const p = partsIn(sec * 1000, timeZone);
        return pattern.replace(/[YmdHMS]/g, (c) => p[c]);
    };
    const per = (seconds, divisor) => String(Math.floor(seconds / (Number(divisor) || 1)));
    return template
        .replace(/\$?\{(utc|start|utcend|end|lutc|now|timestamp)(?::([^}]+))?\}/g, (_, key, pattern) => (pattern ? format(times[key], pattern) : String(times[key])))
        .replace(/\$?\{duration(?::(\d+))?\}/g, (_, divisor) => per(e - s, divisor))
        .replace(/\$?\{offset(?::(\d+))?\}/g, (_, divisor) => per(n - s, divisor))
        .replace(/\{([YmdHMS])\}/g, (_, c) => partsIn(startMs, timeZone)[c]);
};

/** How many days back the channel's catch-up goes (0: none). */
export const catchupDays = (channel) => (channel?.catchup?.mode ? positiveDays(channel.catchup.days) : 0);

/** Whether something that started at startMs can still be played from the channel's catch-up. */
export const canReplay = (channel, startMs, nowMs = Date.now()) => {
    const days = catchupDays(channel);
    return days > 0 && startMs < nowMs && startMs >= nowMs - days * DAY;
};

/** The URL that plays the channel from startMs to endMs, or null if it can't be made. */
export const replayUrl = (channel, startMs, endMs, nowMs = Date.now()) => {
    const { mode, source, timeZone } = channel.catchup || {};
    const url = channel.url || '';
    const times = { startMs, endMs, nowMs, timeZone };
    switch (mode) {
        case 'xc': {
            const m = url.match(XC_URL);
            if (!m) return null;
            const [, host, user, pass, id] = m;
            const p = partsIn(startMs, timeZone);
            const minutes = Math.max(1, Math.ceil((endMs - startMs) / 60000));
            // HLS, which the player can play, whatever the live stream's own format
            return `${host}/timeshift/${user}/${pass}/${minutes}/${p.Y}-${p.m}-${p.d}:${p.H}-${p.M}/${id}.m3u8`;
        }
        case 'default':
            return fillTemplate(source, times);
        case 'append':
            return url + fillTemplate(source, times);
        case 'shift':
            return `${url}${url.includes('?') ? '&' : '?'}${fillTemplate('utc={utc}&lutc={lutc}', times)}`;
        case 'flussonic': {
            const [path, query = ''] = url.split(/(?=[?#])/);
            const archive = fillTemplate('{utc}-{duration}', times);
            const replaced = /\/[^/]+\.m3u8$/i.test(path)
                ? path.replace(/\/([^/]+)\.m3u8$/i, (_, stem) => `/${stem}-${archive}.m3u8`)
                : path.replace(/\/(mpegts|[^/]+\.ts)$/i, `/index-${archive}.m3u8`);
            return replaced === path ? null : replaced + query;
        }
        default:
            return null;
    }
};

/**
 * The channel as a replay of startMs–endMs: same name and logo, the catch-up URL, and
 * replay: { startMs, endMs, of (the live channel's URL), title }. Null if it can't be replayed.
 */
export const replayChannel = (channel, startMs, endMs, title, nowMs = Date.now()) => {
    const end = Math.min(endMs, nowMs);
    const url = end > startMs && canReplay(channel, startMs, nowMs) ? replayUrl(channel, startMs, end, nowMs) : null;
    return url ? { ...channel, url, replay: { startMs, endMs: end, of: channel.url, title } } : null;
};

/** "Sat, 12 Dec, 3:00 PM": when a replay was on. */
export const formatReplayTime = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
