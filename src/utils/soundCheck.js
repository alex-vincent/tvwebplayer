/**
 * Whether a file will have sound here, found out before Play. An MKV whose audio is all Dolby or
 * DTS only has sound through the MKV engine's in-browser conversion (see mkvMsePlayer.js), and
 * that needs the page to read the file itself. Some servers don't allow it: PenguPlay's remote
 * MKV copies redirect to hosts that send no CORS headers, so the picture plays and the sound
 * doesn't. Reading one byte of such a file tells: the browser refuses it the same way.
 * In the desktop app the page skips CORS checks, so nothing is refused there.
 *
 * Files are annotated with `soundBlocked: true` when the read was refused (see vodFiles.js).
 */
import { audioNeedsConversion } from './playability';

const PROBE_TIMEOUT_MS = 5000;

// `${source}|${type}|${id}|${fileId}` → Promise<boolean> (true: the page can't read the file). For this visit.
const results = new Map();
const keyOf = (sourceId, type, id, fileId) => `${sourceId}|${type}|${id}|${fileId}`;

/** Whether the file's sound depends on the page converting its audio (an MKV with only Dolby/DTS tracks). */
const needsConversion = (f) => {
    const container = String(f.ext || f.info?.container || '').toUpperCase().replace(/^MATROSKA$/, 'MKV');
    return container === 'MKV' && audioNeedsConversion(f.info);
};

/**
 * Whether the page may read the file at `url`. A refused fetch (CORS, or no answer at all) is a
 * TypeError; anything else (an error status, a slow server) isn't taken as refused.
 */
const readable = async (url) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
    try {
        const response = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: abort.signal });
        response.body?.cancel().catch(() => {});
        return true;
    } catch (err) {
        return !(err instanceof TypeError);
    } finally {
        clearTimeout(timer);
    }
};

const blocked = (source, type, id, f) => {
    const key = keyOf(source.id, type, id, f.fileId);
    if (!results.has(key)) {
        results.set(key, (async () => {
            const url = f.url || await source.streamUrl(type, id, f.ext, f.fileId);
            return url ? !(await readable(url)) : false;
        })().catch(() => false));
    }
    return results.get(key);
};

/**
 * The files with `soundBlocked: true` on those whose server won't let the page convert their
 * audio. Only Dolby/DTS-only MKVs are checked (one small read each, remembered for this visit).
 */
export const checkSound = async (source, type, id, files) => {
    if (!files?.length || !window.MediaSource) return files;
    const checks = await Promise.all(files.map((f) => (f.fileId && needsConversion(f) ? blocked(source, type, id, f) : false)));
    return checks.some(Boolean) ? files.map((f, i) => (checks[i] ? { ...f, soundBlocked: true } : f)) : files;
};

/** The player found the page can't read this file (its conversion was refused): remember it. */
export const markSoundBlocked = (sourceId, type, id, fileId) => {
    if (fileId) results.set(keyOf(sourceId, type, id, fileId), Promise.resolve(true));
};
