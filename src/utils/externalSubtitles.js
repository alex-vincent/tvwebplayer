/**
 * Subtitle files from Stremio addons (OpenSubtitles and the like): SRT or WebVTT, read when one
 * is picked and shown by SubtitleOverlay like the MKV engine's own subtitles. Track ids are
 * strings ("ext:…"), so they never clash with an MKV file's track numbers.
 */
import { toSafeHtml } from './mkvSubtitles';

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})/;

/** "01:02:03,450" or "02:03.450" → seconds */
const seconds = (stamp) => {
    const [clock, fraction = '0'] = stamp.split(/[,.]/);
    const parts = clock.split(':').map(Number);
    while (parts.length < 3) parts.unshift(0);
    return parts[0] * 3600 + parts[1] * 60 + parts[2] + Number(fraction.padEnd(3, '0').slice(0, 3)) / 1000;
};

/** Cues of an SRT or WebVTT file, by start time: [{ start, end, html }]. */
export const parseSubtitles = (text) => {
    const lines = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    const cues = [];
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(TIMING);
        if (!m) continue;
        const body = [];
        let j = i + 1;
        for (; j < lines.length && lines[j].trim() !== ''; j++) {
            // A cue without the blank line after it: the next cue's number and timing follow straight on
            if (TIMING.test(lines[j])) {
                if (/^\d+$/.test(body[body.length - 1] || '')) body.pop();
                j--;
                break;
            }
            body.push(lines[j]);
        }
        i = j;
        const html = toSafeHtml(body.join('\n')
            .replace(/\{\\[^}]*\}/g, '') // SSA override tags some SRT files carry ({\an8})
            .replace(/<(\/?)(?:c|v|lang|ruby|rt)(?:[.\s][^>]*)?>/gi, '') // WebVTT voice and class tags
            .trim());
        if (html) cues.push({ start: seconds(m[1]), end: seconds(m[2]), html });
    }
    return cues.sort((a, b) => a.start - b.start);
};

/** Text of a subtitle file: UTF-8, or Windows-1252 for older files that aren't. */
const decode = (buffer) => {
    const utf8 = new TextDecoder('utf-8').decode(buffer);
    const broken = (utf8.match(/�/g) || []).length;
    if (broken < 3) return utf8;
    try { return new TextDecoder('windows-1252').decode(buffer); } catch { return utf8; }
};

/** The subtitle files offered for the title playing; each is downloaded the first time it's picked. */
export class ExternalSubtitles {
    constructor() {
        this.tracks = new Map(); // id -> { url, cues: [] | null, loading: Promise | null }
        this.version = 0;
    }

    add(id, url) {
        if (!this.tracks.has(id)) this.tracks.set(id, { url, cues: null, loading: null });
    }

    /** Downloads and reads a track (once); rejects when it can't be read. */
    load(id) {
        const track = this.tracks.get(id);
        if (!track) return Promise.reject(new Error('Unknown subtitles'));
        if (track.cues) return Promise.resolve();
        track.loading ||= (async () => {
            const response = await fetch(track.url);
            if (!response.ok) throw new Error(`The subtitle server returned ${response.status}`);
            const cues = parseSubtitles(decode(await response.arrayBuffer()));
            if (!cues.length) throw new Error('The subtitle file has no subtitles in it');
            track.cues = cues;
            this.version++;
        })().catch((err) => {
            track.loading = null;
            throw err;
        });
        return track.loading;
    }

    /** What to show at time t (same shape as SubtitleStore.at). */
    at(id, t) {
        const list = this.tracks.get(id)?.cues;
        if (!list?.length) return null;
        let lo = 0;
        let hi = list.length - 1;
        let found = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (list[mid].start <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
        }
        if (found < 0) return null;
        // Overlapping cues: the latest one that's still on screen
        for (let i = found; i >= 0 && i >= found - 3; i--) {
            if (t < list[i].end) return { kind: 'text', html: list[i].html, key: `${id}:${list[i].start}` };
        }
        return null;
    }
}
