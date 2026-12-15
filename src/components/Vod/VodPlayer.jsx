import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVodStore, WATCHED_AT } from '../../store/useVodStore';
import { usePublishPlayback, usePublishControls } from '../../store/usePlaybackStore';
import { formatClock } from '../../utils/xtreamVod';
import { getSource, findAddonSubtitles, STREMIO } from '../../utils/vodSources';
import { reachableLink } from '../../utils/vodRelay';
import { defaultFile, fileLabel, filePlays, fileSoundless, fileCheck } from '../../utils/vodFiles';
import { audioNeedsConversion, checkPlayability } from '../../utils/playability';
import { markSoundBlocked } from '../../utils/soundCheck';
import { ExternalSubtitles } from '../../utils/externalSubtitles';
import { episodeItem } from './VodDetail';
import { posterThumb } from './PosterGrid';
import { readMkvHeader, planMkvPlayback, MkvMsePlayer } from '../../utils/mkvMsePlayer';
import { subtitleLabel, languageLabel, PGS_SUBTITLES } from '../../utils/mkvSubtitles';
import SubtitleOverlay from './SubtitleOverlay';
import { needsHls, canUseHls, startHlsPlayback, NotAStreamError } from '../../utils/hlsVodPlayer';
import { siloClientDescription, nativeHls, isSafari } from '../../utils/siloPlayback';
import { audioCodecName } from '../../utils/mediaInfo';
import { useHdrLift, transferOfLabel, transferOfCode, drawLifted } from '../../utils/hdrPicture';
import {
    Play, Pause, Volume2, VolumeX, Maximize, Minimize, ArrowLeft, PictureInPicture, Loader2,
    AlertTriangle, RotateCcw, RotateCw, SkipForward, Check, X, Subtitles, Layers, ListVideo,
} from 'lucide-react';
import ExternalPlayerButtons from '../Shared/ExternalPlayerButtons';
import { CastButton, CastingOverlay, castStatus } from '../Shared/Cast';
import { useCasting, castControls, useCast } from '../../utils/cast';
import { useSeekDrag } from '../../utils/useSeekDrag';

const CONTROLS_HIDE_DELAY = 1500;
const TOUCH_HIDE_DELAY = 3500; // longer after a tap: a finger has to travel to the button
const DOUBLE_TAP_MS = 300;
const TAP_SIDE = 0.35; // the share of the picture, on each side, where a double tap skips
const SAVE_EVERY_SECS = 10;
const SKIP_SECS = 10;
const NEXT_COUNTDOWN = 10;
// Not ready to play after this long: move on to the title's next copy. With no other copy
// left, wait longer before saying so (and keep trying: a slow server may get there).
const START_TIMEOUT_SECS = 10;
const START_TIMEOUT_LAST_SECS = 25;
const LOOKUP_TIMEOUT_MS = 10000;
const SWITCH_NOTE_MS = 6000;
const MAX_STREAM_TRIES = 4; // Stremio addon streams tried in turn when one doesn't start

const copyKey = (source, id) => `${source || 'xtream'}|${id}`;
// Sources that didn't start a title this visit. Usually it's the whole source (an Xtream
// provider streaming from an http:// server, which an https page can't play), so titles with
// a copy elsewhere start there straight away. Cleared for a source once it plays something.
const failingSources = new Set();
const withTimeout = (promise, ms) => Promise.race([
    promise,
    new Promise((_, reject) => { setTimeout(() => reject(new Error('timed out')), ms); }),
]);
let sessionVolume = 1; // remembered between titles for this visit
const SUBTITLE_KEY = 'iptv-subtitle-lang'; // language of the last subtitles chosen, or 'off'

const savedSubtitleLanguage = () => {
    try { return localStorage.getItem(SUBTITLE_KEY); } catch { return null; }
};

/**
 * Subtitles to start with: the choice made on the title's page ({ language, label, forced,
 * hearingImpaired }), matched to this file's tracks by language. Off when nothing was chosen.
 */
const matchSubtitle = (tracks, choice) => {
    if (!choice) return null;
    const want = languageLabel(choice.language) || choice.label;
    const sameLanguage = tracks.filter((t) => (languageLabel(t.language) || t.label) === want);
    const pick = sameLanguage.find((t) => t.forced === !!choice.forced && /sdh/i.test(t.label) === !!choice.hearingImpaired)
        || sameLanguage.find((t) => t.forced === !!choice.forced)
        || sameLanguage[0];
    return pick ? pick.number : null;
};

/** Subtitle tracks for the files Stremio addons found: "English · OpenSubtitles v3", numbered when there are several. */
const addonSubtitleTracks = (list) => {
    const counts = new Map();
    list.forEach((s) => counts.set(s.lang, (counts.get(s.lang) || 0) + 1));
    const seen = new Map();
    const saved = savedSubtitleLanguage();
    const tracks = list.map((s) => {
        const n = (seen.get(s.lang) || 0) + 1;
        seen.set(s.lang, n);
        const language = languageLabel(s.lang) || s.lang;
        return {
            number: `ext:${s.id}`, url: s.url, language: s.lang, forced: false, image: false,
            label: `${language}${counts.get(s.lang) > 1 ? ` ${n}` : ''} · ${s.addon}`,
        };
    });
    // Your usual language first, then the browser's, then the rest by name
    const browser = (navigator.language || 'en').split('-')[0];
    const rank = (t) => (saved && languageLabel(t.language) === languageLabel(saved) ? 0 : languageLabel(t.language) === languageLabel(browser) ? 1 : 2);
    return tracks.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.t.label.localeCompare(b.t.label) || a.i - b.i).map(({ t }) => t);
};

const IconButton = ({ label, onClick, children, className = '' }) => (
    <button
        onClick={(e) => { e.stopPropagation(); onClick(); }}
        aria-label={label}
        title={label}
        className={`p-2 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition ${className}`}
    >
        {children}
    </button>
);

/**
 * Plays a movie or episode (progressive MP4/MKV files; MPEG-TS files and HLS links through
 * hls.js) with resume and next-episode support.
 * mini: playing in the bar at the bottom while another tab is open: just the picture (the bar
 * has the controls), and no keyboard shortcuts.
 */
const VodPlayer = ({ item, mini = false }) => {
    const { stopVod, playVod, saveProgress } = useVodStore.getState();
    const sourceId = item.source || item.series?.source;
    const source = useMemo(() => getSource(sourceId), [sourceId]);
    const [url, setUrl] = useState('');
    // The file picked for a title started without one (Continue watching), from sources with
    // several per title: { fileId, ext }
    const chosenFile = useRef(null);
    // Some sources (Silo) hand out short-lived links: resolve one now, and again if it expires
    const resolveUrl = useCallback(
        () => Promise.resolve(source ? source.streamUrl(item.type === 'movie' ? 'movie' : 'episode', item.id,
            chosenFile.current?.ext ?? item.ext, chosenFile.current?.fileId ?? item.fileId) : ''),
        [source, item.type, item.id, item.ext, item.fileId],
    );
    const renewable = !!source?.streamUrlRenewable;
    const resumeAt = useRef(null); // position to restore after renewing an expired link

    // A stream the server prepared for this device (Silo: see siloClient.startPlayback). Its
    // stream can begin partway through the title: `offset` seconds of the title come before the
    // stream's 0, so the title's position is the video's plus the offset.
    const serverPlay = useRef(null);
    const serverSeek = useRef(null); // (seconds into the title) => goes there, asking the server when needed
    const playheadOf = (video) => (video?.currentTime || 0) + (serverPlay.current?.offset || 0);
    const lengthOf = (video) => serverPlay.current?.duration || video?.duration;

    /* ---------- Other copies of the title ---------- */

    // The title's copies on other sources (or other files on the same one), from its page: when
    // this one won't play, the next is started straight away, without asking. `item.tried`
    // lists the ones that already failed this time.
    const currentCopy = copyKey(sourceId, item.series ? item.series.id : item.id);
    const otherCopies = useCallback(() => {
        const tried = new Set([...(item.tried || []), currentCopy]);
        const left = (item.copies || item.series?.copies || []).filter((c) => !tried.has(copyKey(c.source, c.id)));
        return [...left.filter((c) => !failingSources.has(c.source || 'xtream')), ...left.filter((c) => failingSources.has(c.source || 'xtream'))];
    }, [item, currentCopy]);

    /** A play item for `copy` of this title (for a series, the same episode in it); null when it hasn't got it. */
    const copyItem = useCallback(async (copy) => {
        const other = getSource(copy.source);
        if (!other) return null;
        if (item.type === 'movie') {
            // Xtream links need the file type; the list usually has it, else its info does
            const ext = copy.ext || (await withTimeout(other.movieInfo(copy.id), LOOKUP_TIMEOUT_MS))?.ext;
            if (!ext && other.kind === 'xtream') return null;
            // Same key: its progress stays with the title you opened
            return { ...item, source: copy.source, id: copy.id, ext: ext || null, fileId: null };
        }
        // The same episode in that copy of the series
        const info = await withTimeout(other.seriesInfo(copy.id), LOOKUP_TIMEOUT_MS);
        const ep = info.seasons.flatMap((x) => x.episodes)
            .find((e) => Number(e.season) === Number(item.season) && Number(e.episode) === Number(item.episode));
        if (!ep) return null;
        return episodeItem(
            { ...item.series, id: copy.id, source: copy.source, backdrop: info.backdrop, poster: item.series.poster || info.poster },
            ep, 0, item.subtitleChoice, item.quality,
        );
    }, [item]);

    /**
     * Stremio addons find many streams for a title, and some links are dead: the next ones that
     * should play are tried before the title's other copies (a few at most).
     */
    const switchToOtherStream = useCallback(async (startAt) => {
        if (source?.kind !== 'stremio' || (item.triedFiles?.length || 0) >= MAX_STREAM_TRIES - 1) return false;
        const playingFile = item.fileId || chosenFile.current?.fileId;
        const tried = new Set([...(item.triedFiles || []), playingFile].filter(Boolean));
        const files = await source.fileVersions(item.type === 'movie' ? 'movie' : 'episode', item.id).catch(() => []);
        const nextFile = files.find((f) => !tried.has(f.fileId) && filePlays(f));
        if (!nextFile || useVodStore.getState().playing?.key !== item.key) return false;
        resumeAt.current = null;
        const vodState = useVodStore.getState();
        vodState.playVod({
            ...item, fileId: nextFile.fileId, ext: nextFile.ext, quality: nextFile.resolution || item.quality,
            startAt, triedFiles: [...tried], switchedFrom: source.label,
        }, vodState.vodMinimized);
        return true;
    }, [item, source]);

    /**
     * The file playing has no sound here (Dolby/DTS audio its server won't let the page convert,
     * or audio the browser doesn't decode): another file of this copy that should have sound, in
     * the same resolution if there's one, played from `startAt`. False when there's none.
     */
    const switchToFileWithSound = useCallback(async (startAt) => {
        if (!source?.fileVersions) return false;
        const playingFile = item.fileId || chosenFile.current?.fileId;
        const tried = new Set([...(item.triedFiles || []), playingFile].filter(Boolean));
        const files = await source.fileVersions(item.type === 'movie' ? 'movie' : 'episode', item.id).catch(() => []);
        const playing = files.find((f) => f.fileId === playingFile);
        const withSound = files.filter((f) => !tried.has(f.fileId) && filePlays(f) && !fileSoundless(f));
        const nextFile = withSound.find((f) => playing?.resolution && f.resolution === playing.resolution) || defaultFile(withSound);
        if (!nextFile || useVodStore.getState().playing?.key !== item.key) return false;
        resumeAt.current = null;
        const vodState = useVodStore.getState();
        vodState.playVod({
            ...item, fileId: nextFile.fileId, ext: nextFile.ext, quality: nextFile.resolution || item.quality,
            startAt, triedFiles: [...tried], switchedFrom: source.label, switchReason: 'sound',
        }, vodState.vodMinimized);
        return true;
    }, [item, source]);

    /**
     * Plays the next copy that can be found, from `startAt`; false when there's none. `reason`
     * 'sound': this one plays without sound (another stream of the same addons isn't tried then).
     */
    const switchToOtherCopy = useCallback(async (startAt, reason = null) => {
        if (reason !== 'sound' && await switchToOtherStream(startAt)) return true;
        const tried = [...(item.tried || []), currentCopy];
        for (const copy of otherCopies()) {
            tried.push(copyKey(copy.source, copy.id));
            let replacement;
            try {
                replacement = await copyItem(copy);
            } catch (err) {
                console.warn(`Could not open the ${getSource(copy.source)?.label || 'other'} copy:`, err);
                continue;
            }
            if (!replacement) continue;
            // Something else was started meanwhile
            if (useVodStore.getState().playing?.key !== item.key) return true;
            resumeAt.current = null;
            const vodState = useVodStore.getState();
            vodState.playVod({
                ...replacement, startAt, tried: [...tried], triedFiles: [], switchedFrom: source?.label || 'IPTV provider', switchReason: reason,
            }, vodState.vodMinimized);
            return true;
        }
        return false;
    }, [item, currentCopy, otherCopies, copyItem, source, switchToOtherStream]);

    const videoRef = useRef(null);
    const containerRef = useRef(null);
    const controlsTimeout = useRef(null);
    const lastSaved = useRef(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isBuffering, setIsBuffering] = useState(true);
    const [time, setTime] = useState({ current: item.startAt || 0, duration: item.durationSecs || 0, buffered: 0 });
    const [volume, setVolume] = useState(sessionVolume);
    const [isMuted, setIsMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(!!document.fullscreenElement);
    const [showControls, setShowControls] = useState(true);
    const [error, setError] = useState(null);
    const [notice, setNotice] = useState(null); // 'audio' | 'video'
    const [convertBlocked, setConvertBlocked] = useState(false); // the server wouldn't let us read the MKV to convert its audio
    const [next, setNext] = useState(null);
    const [countdown, setCountdown] = useState(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [converter, setConverter] = useState(null); // { name, state: 'loading'|'active' } when audio is converted in the browser
    const [engine, setEngine] = useState(null); // MkvMsePlayer when this title plays through it
    const [subTracks, setSubTracks] = useState([]); // [{ number, label, language, forced, image }]
    const [subtitle, setSubtitle] = useState(null); // selected subtitle track: a number (the MKV file's), or "ext:…" (an addon's)
    const [addonTracks, setAddonTracks] = useState([]); // subtitles from Stremio addons, see addonSubtitleTracks
    const addonSubs = useMemo(() => new ExternalSubtitles(), [item.key]); // eslint-disable-line react-hooks/exhaustive-deps
    const [playbackReady, setPlaybackReady] = useState(false); // playing (or ready to): the file's own subtitles are known by then
    // HDR on a screen that isn't: what the file says it is ('pq' | 'hlg'), and the curve that
    // brightens the browser's conversion to match Silo's own player (see hdrPicture.js)
    const [hdrHint, setHdrHint] = useState(null);
    const hdrLift = useHdrLift(videoRef, hdrHint, playbackReady);
    // Drawn on a canvas over the video, colours kept; a picture the page can't read gets the
    // curve as a filter on the video instead
    const liftCanvasRef = useRef(null);
    const [liftByFilter, setLiftByFilter] = useState(false);
    useLayoutEffect(() => { // before the (black) canvas is first shown
        setLiftByFilter(false);
        if (!hdrLift) return undefined;
        const canvas = liftCanvasRef.current;
        const video = videoRef.current;
        const drawing = canvas && video ? drawLifted(video, canvas, hdrLift, () => setLiftByFilter(true)) : null;
        if (!drawing) { setLiftByFilter(true); return undefined; }
        return drawing.stop;
    }, [hdrLift]);
    const [subMenuOpen, setSubMenuOpen] = useState(false);
    const [switchNote, setSwitchNote] = useState(null); // "playing from Silo" after a copy didn't play

    const title = item.series ? item.series.name : item.title;
    const heading2 = item.series ? `${item.subtitle} · ${item.title}` : item.subtitle;
    const externalTitle = item.series ? `${item.series.name} ${item.subtitle}` : item.title;
    const stopForExternal = () => videoRef.current?.pause();

    /* ---------- Chromecast: the TV plays the file, this player becomes its remote ---------- */

    const castImage = posterThumb(item.poster || item.series?.poster || item.backdrop, 'w500') || undefined;
    const cast = useCasting(url ? {
        key: item.key, url, ext: item.ext, title, subtitle: heading2, image: castImage,
        startAt: playheadOf(videoRef.current) || time.current || item.startAt || 0,
    } : null, videoRef, {
        // Back from the TV: carry on here from where it got to
        onEnd: (pos) => {
            const video = videoRef.current;
            if (!video) return;
            // Never loaded here (it started on the TV): load it now, from that spot
            if (!video.getAttribute('src')) { resumeAt.current = pos; setReloadKey((k) => k + 1); return; }
            if (serverPlay.current) serverSeek.current?.(pos);
            else if (pos > 0 && Number.isFinite(video.duration)) video.currentTime = Math.min(pos, video.duration - 1);
            video.play().catch(() => {});
        },
    });
    const castingRef = cast.castingRef;

    /* ---------- Progress ---------- */

    const save = useCallback(() => {
        const video = videoRef.current;
        const length = lengthOf(video);
        if (castingRef.current || !video || !Number.isFinite(length) || length <= 0) return;
        const { startAt, tried, triedFiles, switchedFrom, ...info } = item;
        saveProgress(item.key, { ...info, pos: Math.floor(playheadOf(video)), dur: Math.floor(length) });
        lastSaved.current = playheadOf(video);
    }, [item, saveProgress]);

    // While it plays on the TV: remember how far it got there
    const castTick = Math.floor(cast.remote.current / SAVE_EVERY_SECS);
    useEffect(() => {
        const { current, duration } = useCast.getState().remote;
        if (!cast.casting || current <= 0 || !duration) return;
        const { startAt, tried, triedFiles, switchedFrom, ...info } = item;
        saveProgress(item.key, { ...info, pos: Math.floor(current), dur: Math.floor(duration) });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cast.casting, castTick]);

    // Save when leaving the title or closing the tab
    useEffect(() => {
        window.addEventListener('pagehide', save);
        return () => {
            window.removeEventListener('pagehide', save);
            save();
        };
    }, [save]);

    /* ---------- Next episode ---------- */

    useEffect(() => {
        setNext(null);
        if (item.type !== 'episode' || !item.series) return;
        let cancelled = false;
        if (!source) return undefined;
        source.seriesInfo(item.series.id).then((info) => {
            if (cancelled) return;
            const episodes = info.seasons.flatMap((s) => s.episodes);
            const index = episodes.findIndex((ep) => String(ep.id) === String(item.id));
            const following = index >= 0 ? episodes[index + 1] : null;
            if (following) {
                setNext(episodeItem({ ...item.series, source: source.id, backdrop: info.backdrop, poster: item.series.poster || info.poster }, following, 0, null, item.quality));
            }
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [source, item]);

    const playNext = useCallback(() => {
        if (!next) return;
        save();
        setCountdown(null);
        // Keep the subtitles you're watching with for the next episode
        const track = [...subTracks, ...addonTracks].find((t) => t.number === subtitle);
        // Started from the bar, it stays in the bar
        playVod({ ...next, subtitleChoice: track ? { language: track.language, label: track.label, forced: track.forced, hearingImpaired: /sdh/i.test(track.label) } : null }, useVodStore.getState().vodMinimized);
    }, [next, playVod, save, subTracks, addonTracks, subtitle]);

    // Count down to the next episode once this one ends
    useEffect(() => {
        if (countdown == null) return;
        if (countdown <= 0) { playNext(); return; }
        const t = setTimeout(() => setCountdown((n) => n - 1), 1000);
        return () => clearTimeout(t);
    }, [countdown, playNext]);

    // Say so for a few seconds when the copy you picked didn't play and another one is on
    useEffect(() => {
        if (!item.switchedFrom) { setSwitchNote(null); return undefined; }
        const to = source?.label || 'another source';
        if (item.switchReason === 'sound') {
            setSwitchNote(item.switchedFrom === to
                ? `That version would have no sound here, so this is another one from ${to}.`
                : `It would have no sound from ${item.switchedFrom}, so it's playing from ${to}.`);
        } else {
            setSwitchNote(item.switchedFrom === to
                ? `The first copy didn't play, so this is another one from ${to}.`
                : `It didn't play from ${item.switchedFrom}, so it's playing from ${to}.`);
        }
        const t = setTimeout(() => setSwitchNote(null), SWITCH_NOTE_MS);
        return () => clearTimeout(t);
    }, [item.switchedFrom, item.id, source]);

    /* ---------- Sources menu: "1 of 4", like Live TV's channels showing a game ---------- */

    // The current copy's files, for sources that keep several (Silo, Jellyfin versions)
    const [files, setFiles] = useState([]);
    useEffect(() => {
        setFiles([]);
        if (mini || !source?.fileVersions) return undefined;
        let cancelled = false;
        source.fileVersions(item.type === 'movie' ? 'movie' : 'episode', item.id).then(
            (list) => { if (!cancelled) setFiles(list || []); },
            () => {},
        );
        return () => { cancelled = true; };
    }, [mini, source, item.type, item.id]);

    // The Stremio addons' streams when another copy is playing, asked for now so the menu lists them
    const addonCopy = useMemo(
        () => (item.copies || item.series?.copies || []).find((c) => c.source === STREMIO && copyKey(c.source, c.id) !== currentCopy) || null,
        [item.copies, item.series?.copies, currentCopy],
    );
    const addonCopyId = !addonCopy ? null : item.type === 'movie' ? addonCopy.id : `${addonCopy.id}:${item.season}:${item.episode}`;
    const [addonFiles, setAddonFiles] = useState([]);
    useEffect(() => {
        setAddonFiles([]);
        if (mini || !addonCopyId) return undefined;
        let cancelled = false;
        Promise.resolve(getSource(STREMIO)?.fileVersions(item.type === 'movie' ? 'movie' : 'episode', addonCopyId)).then(
            (list) => { if (!cancelled) setAddonFiles(list || []); },
            () => {},
        );
        return () => { cancelled = true; };
    }, [mini, addonCopyId, item.type]);

    // Every copy of the title, and for the one playing each of its files when it has several
    const sourceOptions = useMemo(() => {
        // Not those of a media server removed or turned off since: they can't play
        const listed = (item.copies || item.series?.copies || []).filter((c) => getSource(c.source));
        const here = { source: sourceId || 'xtream', id: item.series ? item.series.id : item.id };
        const copies = listed.some((c) => copyKey(c.source, c.id) === currentCopy) ? listed : [here, ...listed];
        const playingFile = item.fileId || chosenFile.current?.fileId || files[0]?.fileId;
        // Named by version ("4K DV"); by source too when they're on more than one
        const manySources = new Set(copies.map((c) => c.source || 'xtream')).size > 1;
        const option = (key, copy, file, version, current) => {
            const name = getSource(copy.source)?.label || 'Other source';
            const logo = getSource(copy.source)?.logo || null;
            // The logo stands in for the source's name; an addon's stream names its addon in its label already
            return {
                key, copy, file, name, logo, label: version || name, detail: !logo && manySources && version && !(file && copy.source === STREMIO) ? name : '', current,
                silent: !!file && fileSoundless(file),
            };
        };
        const list = copies.flatMap((c) => {
            const isCurrent = copyKey(c.source, c.id) === currentCopy;
            if (isCurrent && files.length > 1) {
                return files.map((f) => option(`${currentCopy}|${f.fileId}`, c, f, fileLabel(f), f.fileId === playingFile));
            }
            if (c === addonCopy && addonFiles.length) {
                return addonFiles.map((f) => option(`${copyKey(c.source, c.id)}|${f.fileId}`, c, f, fileLabel(f), false));
            }
            return [option(copyKey(c.source, c.id), c, null, c.label, isCurrent)];
        });
        // Files that would play without sound can't be picked while another choice may have it
        if (list.some((o) => !o.silent)) {
            list.forEach((o) => { if (o.silent && !o.current) o.disabled = `${fileCheck(o.file)?.reason || 'Its audio won\'t play in this browser'}.`; });
        }
        return list;
    }, [item, sourceId, currentCopy, files, addonCopy, addonFiles]);
    const sourceIndex = Math.max(0, sourceOptions.findIndex((o) => o.current));
    const [sourcesOpen, setSourcesOpen] = useState(false);
    const [opening, setOpening] = useState(null); // key of the option being looked up
    useEffect(() => {
        if (!sourcesOpen) return undefined;
        const close = () => setSourcesOpen(false);
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
    }, [sourcesOpen]);

    /** Carries on from the same spot with another copy, or another file of this one. */
    const pickSource = useCallback(async (option) => {
        setSourcesOpen(false);
        if (option.current || opening) return;
        const at = Math.floor((castingRef.current ? useCast.getState().remote.current : playheadOf(videoRef.current)) || 0);
        const { vodMinimized } = useVodStore.getState();
        save();
        // Another file of the copy playing; a stream of another copy is opened below, then picked
        if (option.file && copyKey(option.copy.source, option.copy.id) === currentCopy) {
            const f = option.file;
            resumeAt.current = null;
            playVod({
                ...item, fileId: f.fileId, ext: f.ext, quality: f.resolution || item.quality,
                startAt: at, tried: [], triedFiles: [], switchedFrom: null,
            }, vodMinimized);
            return;
        }
        setOpening(option.key);
        let replacement = null;
        try {
            replacement = await copyItem(option.copy);
        } catch (err) {
            console.warn(`Could not open the ${option.name} copy:`, err);
        }
        setOpening(null);
        // Something else was started meanwhile
        if (useVodStore.getState().playing?.key !== item.key) return;
        if (!replacement) {
            setSwitchNote(item.type === 'movie' ? `Couldn't open it from ${option.name}.` : `${option.name} hasn't got this episode.`);
            setTimeout(() => setSwitchNote(null), SWITCH_NOTE_MS);
            return;
        }
        resumeAt.current = null;
        const picked = option.file ? { fileId: option.file.fileId, ext: option.file.ext, quality: option.file.resolution || replacement.quality } : {};
        playVod({ ...replacement, ...picked, startAt: at, tried: [], triedFiles: [], switchedFrom: null }, vodMinimized);
    }, [opening, castingRef, save, item, playVod, copyItem, currentCopy]);

    /* ---------- Video element ---------- */

    useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        setError(null);
        setNotice(null);
        setCountdown(null);
        setIsBuffering(true);
        setConverter(null);
        setConvertBlocked(false);
        setEngine(null);
        setSubTracks([]);
        setSubtitle(null);
        setPlaybackReady(false);
        setHdrHint(null);
        video.volume = sessionVolume;

        // MKV files with DTS/Dolby audio: convert the audio in the browser (see mkvMsePlayer.js).
        // MPEG-TS files and HLS links: through hls.js (see hlsVodPlayer.js). Files the browser
        // can't play at all (any MKV on an iPhone), from a server that converts: in a form the
        // server prepares for this device. Everything else plays directly, and goes to hls.js if
        // the browser can't open it (a server answering with HLS).
        let engine = null;
        let hlsPlayer = null;
        let triedHls = false;
        let cancelled = false;
        serverPlay.current = null;
        serverSeek.current = null;
        let serverStart = null; // where in the server's stream to begin once it has loaded
        let serverRefusal = null; // why the server couldn't prepare the file, when it couldn't
        let serverRecoveries = 0;
        let serverRequest = 0; // the latest seek or recovery asked of the server; older answers are dropped
        const kindName = item.type === 'movie' ? 'movie' : 'episode';

        // Something that won't play: the next copy of the title if there is one, else the error
        let started = false; // ready to play (canplay)
        let switching = false; // on the way to another copy
        let stallShown = false; // "didn't start" is showing, and goes if it starts after all
        let converting = false; // the audio converter is downloading (first time only): not a stall
        let watchdog = null;
        const hasOtherCopy = otherCopies().length > 0;
        const position = () => (started ? playheadOf(video) : (resumeAt.current ?? (item.startAt || 0)));
        const tryOtherCopy = async () => {
            if (switching) return true;
            switching = true;
            clearTimeout(watchdog);
            const switched = await switchToOtherCopy(position());
            if (!switched) switching = false;
            return switched;
        };
        // No sound from this file: another file of this copy with sound, else another copy
        const tryForSound = async () => {
            if (switching) return true;
            switching = true;
            clearTimeout(watchdog);
            const switched = await switchToFileWithSound(position()) || await switchToOtherCopy(position(), 'sound');
            if (!switched) switching = false;
            return switched;
        };
        const fail = async (message, { stalled = false } = {}) => {
            if (cancelled || switching) return;
            // One dead addon link isn't the whole source failing: their other streams are tried next
            if (!started && source?.kind !== 'stremio') failingSources.add(sourceId || 'xtream');
            setIsBuffering(true);
            if (await tryOtherCopy() || cancelled) return;
            setIsBuffering(false);
            setError(message);
            stallShown = stalled;
        };
        const armWatchdog = () => {
            clearTimeout(watchdog);
            watchdog = setTimeout(() => {
                if (cancelled || started || castingRef.current) return;
                if (converting) { armWatchdog(); return; }
                fail(`This ${kindName} didn't start. The server may be busy or the title unavailable.`, { stalled: true });
            }, (hasOtherCopy ? START_TIMEOUT_SECS : START_TIMEOUT_LAST_SECS) * 1000);
        };
        armWatchdog();
        // This source failed to start a title earlier in this visit: go to a copy elsewhere now
        const skipFailing = failingSources.has(sourceId || 'xtream') && !castingRef.current
            && otherCopies().some((c) => !failingSources.has(c.source || 'xtream'));
        const markStarted = () => {
            started = true;
            setPlaybackReady(true);
            failingSources.delete(sourceId || 'xtream');
            clearTimeout(watchdog);
            if (stallShown) { stallShown = false; setError(null); }
        };
        // true: playing through hls.js; false: the link isn't HLS or MPEG-TS
        const playWithHls = async (url, startAt = resumeAt.current ?? (item.startAt || 0)) => {
            triedHls = true;
            try {
                const player = await startHlsPlayback(video, url, {
                    startAt,
                    durationHint: item.durationSecs,
                    onError: (message) => { if (!cancelled) fail(message); },
                });
                if (cancelled) { player.destroy(); return true; }
                resumeAt.current = null;
                hlsPlayer = player;
                return true;
            } catch (err) {
                if (cancelled) return true;
                if (err instanceof NotAStreamError) return false;
                console.warn('Could not play through hls.js:', err);
                fail(`This ${kindName} could not be played in the browser: ${err.message}.`);
                return true;
            }
        };
        /* ----- A stream the server prepares for this device (Silo) ----- */

        const fileType = item.type === 'movie' ? 'movie' : 'episode';
        // Whether to ask the server: the browser can't play the file as it is (an MKV in Safari,
        // which doesn't open MKV, or anywhere without Media Source Extensions, which the MKV engine
        // needs: every iPhone browser), or can't play its picture or sound (which the server
        // converts, if its owner allows that)
        const serverNeeded = (file, ext) => {
            if (!source?.startPlayback || castingRef.current) return false;
            if (String(ext || '').toLowerCase() === 'mkv' && (!window.MediaSource || isSafari())) return true;
            return !!file && !!checkPlayability(file.info, ext || file.ext);
        };
        const describe = () => siloClientDescription({ hlsWithoutNative: canUseHls() });
        const showServerAudio = (play) => {
            const from = play.sourceAudioCodec;
            const to = play.audioCodec;
            setConverter(from && to && String(from).toLowerCase() !== String(to).toLowerCase()
                ? { name: audioCodecName(from), state: 'active', by: source?.label || 'the server' } : null);
        };
        /** Plays a plan from the server, ending the session it replaces. */
        const loadServerPlay = async (play) => {
            const previous = serverPlay.current;
            serverPlay.current = play;
            if (previous && previous.sessionId !== play.sessionId) source.stopPlayback(previous);
            setUrl(play.url);
            showServerAudio(play);
            hlsPlayer?.destroy();
            hlsPlayer = null;
            // Safari (every iPhone browser) plays HLS itself; elsewhere hls.js does
            if (play.hls && !nativeHls() && canUseHls()) {
                serverStart = null;
                await playWithHls(play.url, play.startAt);
                return;
            }
            serverStart = play.startAt;
            video.src = play.url;
        };
        /** Asks the server for a new plan from `at` (seconds into the title); a new session if that fails. */
        const replanServer = async (at, operation, failure) => {
            const current = serverPlay.current;
            if (!current) return;
            const request = ++serverRequest;
            setIsBuffering(true);
            let next;
            try {
                next = await source.replanPlayback(current, at, operation, failure);
            } catch (err) {
                console.warn('Silo couldn\'t replan the stream, starting it again:', err);
                try {
                    next = await source.startPlayback(fileType, item.id, chosenFile.current?.fileId ?? item.fileId, describe(), at);
                } catch (err2) {
                    if (!cancelled && request === serverRequest) fail(`The ${kindName} stopped: ${err2.message}`);
                    return;
                }
            }
            if (cancelled || request !== serverRequest) {
                if (next.sessionId !== serverPlay.current?.sessionId) source.stopPlayback(next);
                return;
            }
            await loadServerPlay(next);
        };
        serverSeek.current = (at) => {
            const play = serverPlay.current;
            if (!play) return;
            const local = at - play.offset;
            const ranges = video.seekable;
            const prepared = ranges.length > 0 && local >= ranges.start(0) - 1 && local <= ranges.end(ranges.length - 1) + 1;
            if (local >= 0 && (play.canSeekAnywhere || prepared)) {
                video.currentTime = Math.max(0, local);
                return;
            }
            // Outside what the server has prepared so far: it starts the stream again from there
            replanServer(at, 'seek_reanchor');
        };
        /** true: the server is streaming the file; false: it couldn't (`serverRefusal` says why). */
        const playThroughServer = async (startAt) => {
            let play;
            try {
                play = await source.startPlayback(fileType, item.id, chosenFile.current?.fileId ?? item.fileId, describe(), startAt);
            } catch (err) {
                if (cancelled) return true;
                console.warn(`${source.label} couldn't stream this file in a form this device plays:`, err);
                serverRefusal = err.message;
                return false;
            }
            if (cancelled) { source.stopPlayback(play); return true; }
            resumeAt.current = null;
            await loadServerPlay(play);
            return true;
        };

        const begin = async () => {
            if (skipFailing) {
                if (await tryOtherCopy() || cancelled) return;
                armWatchdog(); // none of them could be opened: play this one after all
            }
            // No file named (Continue watching): the one the title's page would pick, which may
            // not be the server's first (e.g. a version with AAC audio over a Dolby-only MKV)
            let ext = item.ext;
            chosenFile.current = null;
            let playingFile = null; // its details, when the source lists the title's files
            if (source?.fileVersions) {
                try {
                    const files = await source.fileVersions(item.type === 'movie' ? 'movie' : 'episode', item.id);
                    if (cancelled) return;
                    playingFile = item.fileId ? files.find((f) => f.fileId === item.fileId) || null : defaultFile(files);
                    if (playingFile && !item.fileId) {
                        chosenFile.current = { fileId: playingFile.fileId, ext: playingFile.ext || item.ext };
                        ext = chosenFile.current.ext;
                    }
                } catch { /* the server's default file */ }
            }
            // Known to have no sound here (e.g. its server won't let the page convert its Dolby
            // audio): a file or copy that has sound instead, when there is one
            if (playingFile && fileSoundless(playingFile) && !castingRef.current) {
                if (await tryForSound() || cancelled) return;
            }
            if (serverNeeded(playingFile, ext)) {
                if (await playThroughServer(resumeAt.current ?? (item.startAt || 0)) || cancelled) return;
            }
            // The file as it is: HDR if its details say so (a stream the server prepared may have
            // been converted to SDR, so that one goes only by what the picture itself says)
            setHdrHint(transferOfLabel(playingFile?.info?.video?.hdr));
            let url;
            try {
                url = await resolveUrl();
                if (!url) throw new Error('This title\'s source has been removed.');
            } catch (err) {
                if (!cancelled) fail(`The video could not be loaded: ${err.message}`);
                return;
            }
            if (cancelled) return;
            setUrl(url);
            // On the TV (the next episode follows it there): don't download it here too
            if (castingRef.current) { clearTimeout(watchdog); setIsBuffering(false); return; }
            // Provider links often redirect to an http:// server, which this page can't load:
            // the browser refuses it at once. The relay passes those on (see vodRelay.js); without
            // it, go to the next copy (or say so) now instead of waiting for the start timeout.
            // Copying the link for VLC and casting keep the provider's own link (setUrl above).
            if (source?.kind === 'xtream') {
                const link = await reachableLink(url);
                if (cancelled) return;
                if (link.blocked) {
                    fail(`This ${kindName} is on a server the web version can't reach (http://). ${link.reason ? `${link.reason} ` : ''}Copy its link for VLC, or use the desktop app.`);
                    return;
                }
                url = link.url;
            }
            // What the provider says about the file (its audio codec…): when it would have no
            // sound here, another copy now, else say so now rather than after it has played a while
            if (source?.kind === 'xtream' && source.fileInfo && !castingRef.current) {
                source.fileInfo(item.type === 'movie' ? 'movie' : 'episode', item.id, ext).then((info) => {
                    if (cancelled || checkPlayability(info, ext)?.level !== 'silent') return;
                    tryForSound().then((switched) => { if (!switched && !cancelled) setNotice('audio'); });
                }, () => {});
            }
            if (String(ext).toLowerCase() === 'mkv' && window.MediaSource) {
                try {
                    const header = await readMkvHeader(url);
                    if (cancelled) return;
                    const pictureTransfer = transferOfCode(header.tracks.find((t) => t.type === 1)?.transfer);
                    if (pictureTransfer) setHdrHint(pictureTransfer);
                    const plan = planMkvPlayback(header);
                    if (plan) {
                        if (plan.audioName) setConverter({ name: plan.audioName, state: 'active' });
                        const tracks = plan.subtitles.map((t) => ({
                            number: t.number, label: subtitleLabel(t), language: t.language, forced: !!t.forced, image: t.codec === PGS_SUBTITLES,
                        }));
                        setSubTracks(tracks);
                        setSubtitle(matchSubtitle(tracks, item.subtitleChoice));
                        engine = new MkvMsePlayer(video, header, plan, { renewUrl: renewable ? resolveUrl : null }, (status, detail) => {
                            if (cancelled) return;
                            if (status === 'loading') { converting = true; setConverter((c) => c && { ...c, state: 'loading' }); }
                            else if (status === 'ready') { converting = false; setConverter((c) => c && { ...c, state: 'active' }); }
                            else if (status === 'error') {
                                converting = false;
                                fail(`Playback stopped: ${detail || 'the audio could not be converted'}.`);
                            }
                        });
                        setEngine(engine);
                        await engine.start(item.startAt || 0);
                        return;
                    }
                } catch (err) {
                    console.warn('Could not prepare in-browser audio conversion, playing directly:', err);
                    engine?.destroy();
                    engine = null;
                    setEngine(null);
                    setSubTracks([]);
                    setConverter(null);
                    if (err instanceof TypeError && !cancelled) {
                        setConvertBlocked(true); // fetch refused (CORS)
                        const fileId = chosenFile.current?.fileId ?? item.fileId;
                        markSoundBlocked(source?.id, item.type === 'movie' ? 'movie' : 'episode', item.id, fileId);
                        // Its Dolby/DTS audio can't be converted, so it would play without sound
                        if (playingFile && audioNeedsConversion(playingFile.info) && (await tryForSound() || cancelled)) return;
                    }
                }
            }
            if (needsHls(ext) && canUseHls() && await playWithHls(url)) return;
            if (!cancelled) video.src = url;
        };
        begin();

        let checkedCodecs = false;
        const onLoaded = () => {
            if (serverPlay.current) {
                // Where the server's plan says to begin, in its stream
                if (serverStart > 0) video.currentTime = serverStart;
                serverStart = null;
            } else {
                const start = resumeAt.current ?? (item.startAt || 0);
                resumeAt.current = null;
                if (start > 0 && start < video.duration - 15) video.currentTime = start;
            }
            video.play().catch(() => { setIsPlaying(false); setIsBuffering(false); });
        };
        const onTime = () => {
            const now = playheadOf(video);
            setTime((t) => ({ ...t, current: now, duration: lengthOf(video) || t.duration }));
            if (Math.abs(now - lastSaved.current) >= SAVE_EVERY_SECS) save();
            // Chrome exposes decoded byte counts: if one stays at 0 the browser can't decode that track
            // (Not for a server's stream: made for this device, and Safari's own HLS may not count)
            if (!checkedCodecs && !serverPlay.current && now - (item.startAt || 0) > 4 && 'webkitAudioDecodedByteCount' in video) {
                checkedCodecs = true;
                let problem = null;
                if (video.webkitVideoDecodedByteCount === 0 || video.videoWidth === 0) problem = 'video';
                else if (video.webkitAudioDecodedByteCount === 0) problem = 'audio';
                // No picture or no sound: another copy may have both
                if (problem) (problem === 'audio' ? tryForSound() : tryOtherCopy()).then((switched) => { if (!switched && !cancelled) setNotice(problem); });
            }
        };
        const onProgress = () => {
            const b = video.buffered;
            let end = 0;
            for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 1) end = Math.max(end, b.end(i));
            setTime((t) => ({ ...t, buffered: end > 0 ? end + (serverPlay.current?.offset || 0) : 0 }));
        };
        const onPlay = () => setIsPlaying(true);
        const onPause = () => { setIsPlaying(false); save(); };
        const onWaiting = () => setIsBuffering(true);
        const onPlaying = () => { markStarted(); setIsBuffering(false); setIsPlaying(true); };
        const onCanPlay = () => { markStarted(); setIsBuffering(false); };
        const onVolume = () => { setVolume(video.volume); setIsMuted(video.muted); sessionVolume = video.volume; };
        const onEnded = () => {
            setIsPlaying(false);
            save();
            setCountdown((c) => c ?? NEXT_COUNTDOWN);
        };
        let renewals = 0;
        const onError = () => {
            if (hlsPlayer) return; // hls.js reports its own errors
            // The server's stream failed: ask it for a new plan from the same spot, twice at most
            if (serverPlay.current) {
                if (serverRecoveries < 2) {
                    serverRecoveries++;
                    replanServer(playheadOf(video), 'failure_recovery', video.error?.code === 4 ? 'media_unsupported' : 'media_error');
                } else {
                    fail(`The ${kindName} stopped and ${source?.label || 'the server'} couldn't restart it.`);
                }
                return;
            }
            // An expired short-lived link: get a new one and carry on from the same spot
            if (renewable && !engine && renewals < 3 && video.src && !video.src.startsWith('blob:')) {
                renewals++;
                resumeAt.current = video.currentTime || resumeAt.current || item.startAt || 0;
                resolveUrl().then((fresh) => {
                    if (cancelled || !fresh) return;
                    setUrl(fresh);
                    video.src = fresh;
                }).catch(() => {});
                return;
            }
            const code = video.error?.code;
            const formatError = `This ${kindName} is in a format the browser can't play (${String(chosenFile.current?.ext ?? item.ext ?? '').toUpperCase() || 'unknown'}).`;
            // The browser can't open it: it may be an HLS playlist or MPEG-TS, whatever its name says
            const directUrl = video.getAttribute('src');
            if (code === 4 && !engine && !triedHls && canUseHls() && directUrl && !directUrl.startsWith('blob:')) {
                video.removeAttribute('src');
                playWithHls(directUrl).then((handled) => {
                    if (!handled && !cancelled) fail(formatError);
                });
                return;
            }
            if (code === 4 && serverRefusal) {
                fail(`This ${kindName} can't play in this browser as it is, and ${source?.label || 'its server'} couldn't convert it: ${serverRefusal}`);
                return;
            }
            fail(code === 4 ? formatError : 'The video could not be loaded. The server may be busy or the title unavailable.');
        };

        const events = {
            loadedmetadata: onLoaded, timeupdate: onTime, progress: onProgress, play: onPlay, pause: onPause,
            waiting: onWaiting, playing: onPlaying, canplay: onCanPlay, volumechange: onVolume, ended: onEnded, error: onError,
        };
        Object.entries(events).forEach(([e, fn]) => video.addEventListener(e, fn));
        return () => {
            cancelled = true;
            clearTimeout(watchdog);
            engine?.destroy();
            hlsPlayer?.destroy();
            if (serverPlay.current) {
                source.stopPlayback(serverPlay.current, playheadOf(video));
                serverPlay.current = null;
            }
            serverSeek.current = null;
            Object.entries(events).forEach(([e, fn]) => video.removeEventListener(e, fn));
            video.removeAttribute('src');
            video.load();
        };
        // item.key covers a new title; reloadKey is "Try again"
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [resolveUrl, item.key, reloadKey]);

    // Only offer "Up next" when this episode finished, not when the next one is found mid-play
    useEffect(() => {
        if (countdown != null && !next) setCountdown(null);
    }, [countdown, next]);

    useEffect(() => {
        const onChange = () => setIsFullscreen(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    /* ---------- Controls ---------- */

    // The last press on the player: a finger or the mouse, and whether the controls were showing then
    const press = useRef({ touch: false, controls: true });
    const revealControls = useCallback(() => {
        setShowControls(true);
        clearTimeout(controlsTimeout.current);
        controlsTimeout.current = setTimeout(() => setShowControls(false), press.current.touch ? TOUCH_HIDE_DELAY : CONTROLS_HIDE_DELAY);
    }, []);
    useEffect(() => {
        revealControls();
        return () => clearTimeout(controlsTimeout.current);
    }, [revealControls]);

    const togglePlay = useCallback(() => {
        if (castingRef.current) { castControls.togglePlay(); return; }
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) video.play().catch(() => {});
        else video.pause();
    }, []);

    const seekBy = useCallback((secs) => {
        if (castingRef.current) { castControls.seekBy(secs); return; }
        const video = videoRef.current;
        const length = lengthOf(video);
        if (!video || !Number.isFinite(length)) return;
        const target = Math.min(length - 1, Math.max(0, playheadOf(video) + secs));
        if (serverPlay.current) {
            serverSeek.current?.(target);
            setTime((t) => ({ ...t, current: target }));
        } else video.currentTime = target;
    }, []);

    const seekTo = useCallback((secs) => {
        if (castingRef.current) { castControls.seekTo(secs); return; }
        const video = videoRef.current;
        if (video && Number.isFinite(secs)) {
            if (serverPlay.current) serverSeek.current?.(secs);
            else video.currentTime = secs;
        }
        setTime((t) => ({ ...t, current: secs }));
    }, []);

    /* ---------- Touch: a tap shows or hides the controls, a double tap on a side skips ---------- */

    const lastTap = useRef(null); // { side, at }
    const [skip, setSkip] = useState(null); // { side, secs, id }: the flash that says so
    const onTap = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const side = x < TAP_SIDE ? -1 : x > 1 - TAP_SIDE ? 1 : 0;
        const before = lastTap.current;
        const again = side !== 0 && before?.side === side && e.timeStamp - before.at < DOUBLE_TAP_MS;
        lastTap.current = { side, at: e.timeStamp };
        if (again) {
            seekBy(side * SKIP_SECS);
            // More taps keep skipping, and add up
            setSkip((s) => ({ side, id: e.timeStamp, secs: (s?.side === side && before.skipped ? s.secs : 0) + SKIP_SECS }));
            lastTap.current.skipped = true;
            return;
        }
        if (press.current.controls) {
            clearTimeout(controlsTimeout.current);
            setShowControls(false);
        } else revealControls();
    };

    const toggleMute = useCallback(() => {
        if (castingRef.current) { castControls.toggleMute(); return; }
        const video = videoRef.current;
        if (video) video.muted = !video.muted;
    }, []);

    const changeVolume = useCallback((delta) => {
        if (castingRef.current) { castControls.setVolume(useCast.getState().remote.volume + delta); return; }
        const video = videoRef.current;
        if (!video) return;
        video.volume = Math.min(1, Math.max(0, video.volume + delta));
        if (video.volume > 0) video.muted = false;
    }, []);

    const toggleFullscreen = useCallback(() => {
        if (document.fullscreenElement) {
            screen.orientation?.unlock?.();
            document.exitFullscreen();
            return;
        }
        const target = containerRef.current;
        if (target?.requestFullscreen) {
            target.requestFullscreen().then(() => {
                // Phones: turn sideways for a full-screen picture (where the browser allows it)
                if (window.matchMedia('(pointer: coarse)').matches) screen.orientation?.lock?.('landscape').catch(() => {});
            }).catch(() => {});
        } else {
            videoRef.current?.webkitEnterFullscreen?.(); // iPhone Safari: only the video itself can go fullscreen
        }
    }, []);

    const togglePip = useCallback(async () => {
        try {
            if (document.pictureInPictureElement) await document.exitPictureInPicture();
            else await videoRef.current?.requestPictureInPicture();
        } catch { /* not available */ }
    }, []);

    /* ---------- Subtitles from Stremio addons ---------- */

    // What the subtitle addons have for this title (and the stream's own, for addon streams)
    useEffect(() => {
        setAddonTracks([]);
        if (mini) return undefined;
        let cancelled = false;
        findAddonSubtitles(item).then((list) => {
            if (cancelled) return;
            const tracks = addonSubtitleTracks(list);
            tracks.forEach((t) => addonSubs.add(t.number, t.url));
            setAddonTracks(tracks);
        }, () => {});
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mini, item.key, item.fileId, addonSubs]);

    // Every subtitle track: the file's own first, then the addons'
    const allTracks = useMemo(() => [...subTracks, ...addonTracks], [subTracks, addonTracks]);
    // What SubtitleOverlay reads cues from: the MKV engine's tracks and the addons' files
    const subtitleCues = useMemo(() => ({
        subtitles: {
            get version() { return (engine?.subtitles?.version || 0) + addonSubs.version; },
            at: (track, t) => (typeof track === 'string' ? addonSubs.at(track, t) : engine?.subtitles?.at(track, t) ?? null),
        },
    }), [engine, addonSubs]);

    /** Shows a track; an addon's is downloaded first (and switched off again if it can't be). */
    const showTrack = useCallback((number) => {
        setSubtitle(number);
        if (typeof number !== 'string') return;
        addonSubs.load(number).catch((err) => {
            console.warn('Could not load subtitles:', err);
            setSubtitle((current) => (current === number ? null : current));
            setSwitchNote(`Those subtitles couldn't be loaded: ${err.message}.`);
            setTimeout(() => setSwitchNote(null), SWITCH_NOTE_MS);
        });
    }, [addonSubs]);

    // Subtitles chosen on the title's page that the file hasn't got: the addons' in that language
    const autoPicked = useRef(null);
    useEffect(() => {
        if (!playbackReady || !addonTracks.length || !item.subtitleChoice || autoPicked.current === item.key) return;
        autoPicked.current = item.key;
        if (subtitle != null || matchSubtitle(subTracks, item.subtitleChoice) != null) return;
        const pick = matchSubtitle(addonTracks, item.subtitleChoice);
        if (pick != null) showTrack(pick);
    }, [playbackReady, addonTracks, subTracks, subtitle, item.key, item.subtitleChoice, showTrack]);

    const chooseSubtitle = useCallback((number) => {
        showTrack(number);
        setSubMenuOpen(false);
        const track = allTracks.find((t) => t.number === number);
        try { localStorage.setItem(SUBTITLE_KEY, track ? (track.language || 'und') : 'off'); } catch { /* private mode */ }
    }, [allTracks, showTrack]);

    // C: subtitles on/off (on = your usual language, else English, else the first track)
    const toggleSubtitles = useCallback(() => {
        if (!allTracks.length) return;
        if (subtitle != null) { chooseSubtitle(null); return; }
        const saved = savedSubtitleLanguage();
        const same = (t, code) => languageLabel(t.language) === languageLabel(code);
        const pick = allTracks.find((t) => !t.forced && saved && saved !== 'off' && (t.language === saved || same(t, saved)))
            || allTracks.find((t) => !t.forced && /^(eng|en)$/.test(t.language || ''))
            || allTracks.find((t) => !t.forced) || allTracks[0];
        chooseSubtitle(pick.number);
    }, [allTracks, subtitle, chooseSubtitle]);

    const leave = useCallback(() => {
        save();
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        stopVod();
    }, [save, stopVod]);

    useEffect(() => {
        if (mini) return undefined;
        const onKey = (e) => {
            if (e.target.closest?.('input:not([type="range"]), textarea, select')) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            const actions = {
                ' ': togglePlay, k: togglePlay, K: togglePlay,
                ArrowLeft: () => seekBy(-SKIP_SECS), j: () => seekBy(-SKIP_SECS), J: () => seekBy(-SKIP_SECS),
                ArrowRight: () => seekBy(SKIP_SECS), l: () => seekBy(SKIP_SECS), L: () => seekBy(SKIP_SECS),
                ArrowUp: () => changeVolume(0.1), ArrowDown: () => changeVolume(-0.1),
                m: toggleMute, M: toggleMute, f: toggleFullscreen, F: toggleFullscreen,
                n: playNext, N: playNext,
                c: toggleSubtitles, C: toggleSubtitles,
                Backspace: leave,
                Escape: () => { if (!document.fullscreenElement) leave(); },
            };
            const action = actions[e.key];
            if (!action) return;
            e.preventDefault();
            action();
            revealControls();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [togglePlay, seekBy, changeVolume, toggleMute, toggleFullscreen, playNext, toggleSubtitles, leave, revealControls, mini]);

    const setVolumeTo = useCallback((v) => {
        if (castingRef.current) { castControls.setVolume(v); return; }
        const video = videoRef.current;
        if (!video) return;
        video.volume = v;
        video.muted = v === 0;
    }, []);

    // Shown in the controls: the TV's playback while casting
    const casting = cast.casting;
    const playingNow = casting ? !cast.remote.paused : isPlaying;
    const position = casting ? cast.remote.current : time.current;
    const duration = (casting && cast.remote.duration) || time.duration || 0;
    const volumeNow = casting ? cast.remote.volume : volume;
    const mutedNow = casting ? cast.remote.muted : isMuted;
    const seekDrag = useSeekDrag({ position, duration, seekTo });

    // For the bar at the bottom
    usePublishPlayback(
        {
            ...(casting ? castStatus(cast) : { playing: isPlaying, buffering: isBuffering && !error, error, muted: isMuted, volume }),
            current: Math.floor(position), duration: Math.floor(duration),
        },
        { togglePlay, toggleMute, setVolume: setVolumeTo, retry: () => setReloadKey((k) => k + 1), togglePip, seekTo },
    );

    const pipSupported = typeof document !== 'undefined' && document.pictureInPictureEnabled;
    const controlsVisible = showControls || !playingNow || !!error || countdown != null || subMenuOpen || sourcesOpen || casting;
    usePublishControls(controlsVisible, mini);
    const playedPct = duration ? (Math.min(position, duration) / duration) * 100 : 0;
    const bufferedPct = duration && !casting ? (time.buffered / duration) * 100 : 0;
    const nearEnd = duration && position / duration >= WATCHED_AT;

    return (
        <div
            ref={containerRef}
            className={`relative w-full h-full bg-black select-none touch-manipulation overflow-hidden ${controlsVisible ? '' : 'cursor-none'}`}
            onPointerDownCapture={(e) => { press.current = { touch: e.pointerType !== 'mouse', controls: controlsVisible }; }}
            onPointerMove={(e) => { if (e.pointerType === 'mouse') { press.current.touch = false; revealControls(); } }}
            onClick={revealControls}
            onDoubleClick={() => { if (!press.current.touch) toggleFullscreen(); }}
        >
            <video
                ref={videoRef}
                className="w-full h-full object-contain"
                style={hdrLift && liftByFilter ? { filter: 'url(#vod-hdr-lift)' } : undefined}
                playsInline
                disableRemotePlayback // no Chrome cast button on the picture: the controls have one
                poster={posterThumb(item.backdrop, 'w1280') || undefined}
                // A finger's tap brings up (or puts away) the controls; it doesn't pause
                onClick={(e) => {
                    if (!press.current.touch) { togglePlay(); return; }
                    e.stopPropagation();
                    onTap(e);
                }}
            />

            {skip && !mini && (
                <div
                    key={skip.id}
                    onAnimationEnd={() => setSkip(null)}
                    className={`skip-flash absolute inset-y-0 w-[35%] z-20 flex flex-col items-center justify-center gap-1.5 text-white text-sm font-semibold pointer-events-none bg-white/10 ${skip.side < 0 ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]'}`}
                    role="status"
                >
                    {skip.side < 0 ? <RotateCcw size={26} aria-hidden="true" /> : <RotateCw size={26} aria-hidden="true" />}
                    {skip.secs} seconds
                </div>
            )}

            {hdrLift && !liftByFilter && (
                <canvas ref={liftCanvasRef} className="absolute inset-0 w-full h-full object-contain pointer-events-none" aria-hidden="true" />
            )}

            {hdrLift && liftByFilter && (
                <svg width="0" height="0" className="absolute" aria-hidden="true">
                    <filter id="vod-hdr-lift" colorInterpolationFilters="sRGB">
                        <feComponentTransfer>
                            <feFuncR type="table" tableValues={hdrLift.join(' ')} />
                            <feFuncG type="table" tableValues={hdrLift.join(' ')} />
                            <feFuncB type="table" tableValues={hdrLift.join(' ')} />
                        </feComponentTransfer>
                    </filter>
                </svg>
            )}

            {!mini && !casting && <SubtitleOverlay engine={subtitleCues} videoRef={videoRef} track={subtitle} lifted={controlsVisible} />}

            <CastingOverlay cast={cast} mini={mini} image={posterThumb(item.backdrop, 'w1280') || castImage} />

            {/* In the bar: just a small spinner (the bar says what's wrong) */}
            {mini && isBuffering && !error && !casting && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <Loader2 className="animate-spin text-white/80" size={20} aria-hidden="true" />
                </div>
            )}

            {/* Buffering / error */}
            {!mini && !casting && (error || isBuffering) && (
                <div className="absolute inset-0 flex items-center justify-center p-6 z-10 pointer-events-none">
                    {error ? (
                        <div role="alert" className="pointer-events-auto max-w-md p-5 bg-black/75 border border-white/15 rounded-xl text-white text-sm text-center backdrop-blur space-y-3">
                            <AlertTriangle className="mx-auto text-amber-400" size={28} aria-hidden="true" />
                            <p>{error}</p>
                            <button
                                onClick={(e) => { e.stopPropagation(); setReloadKey((k) => k + 1); }}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-black font-medium hover:bg-white/90"
                            >
                                <RotateCcw size={16} aria-hidden="true" /> Try again
                            </button>
                            <p className="text-white/60 text-xs">Or play it in VLC:</p>
                            <ExternalPlayerButtons url={url} kind="file" title={externalTitle} onBeforeOpen={stopForExternal} />
                        </div>
                    ) : (
                        <Loader2 className="animate-spin text-white/80" size={48} aria-label="Loading video" />
                    )}
                </div>
            )}

            {/* First-time audio converter download */}
            {converter?.state === 'loading' && !error && !mini && (
                <div role="status" className="absolute top-[calc(5.5rem+var(--top-h,0px))] left-1/2 -translate-x-1/2 z-20 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-black/75 border border-white/15 text-white text-sm backdrop-blur">
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    Loading the {converter.name} audio converter (first time only)…
                </div>
            )}

            {/* Switched to another copy */}
            {switchNote && !error && !mini && !casting && (
                <div role="status" className="absolute top-[calc(5.5rem+var(--top-h,0px))] left-1/2 -translate-x-1/2 z-20 w-max max-w-[calc(100%-2rem)] flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-black/75 border border-white/15 text-white text-sm backdrop-blur">
                    <Layers size={16} className="flex-shrink-0" aria-hidden="true" />
                    {switchNote}
                </div>
            )}

            {/* No sound / no picture */}
            {notice && !error && !mini && !casting && (
                <div role="status" className="absolute top-[calc(5.5rem+var(--top-h,0px))] left-1/2 -translate-x-1/2 z-20 w-[min(38rem,calc(100%-2rem))] flex items-start gap-3 p-3.5 rounded-xl bg-black/80 border border-white/15 text-white text-sm backdrop-blur">
                    {notice === 'audio'
                        ? <VolumeX size={20} className="text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
                        : <AlertTriangle size={20} className="text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />}
                    <div className="flex-1 space-y-2">
                        <p>
                            <span className="font-semibold">{notice === 'audio' ? 'No sound in this browser.' : 'No picture in this browser.'}</span>{' '}
                            {notice === 'audio' && convertBlocked
                                ? 'Its Dolby or DTS audio needs converting, and this copy\'s server doesn\'t let the browser do that. Pick another version on the title\'s page, or use VLC.'
                                : notice === 'audio'
                                    ? 'The audio is likely Dolby (AC-3/E-AC-3) or DTS, which Chrome can\'t play. Microsoft Edge on Windows or VLC usually can.'
                                    : 'The video is likely HEVC/H.265 or 4K HDR, which this browser can\'t decode. Microsoft Edge on Windows or VLC usually can.'}
                        </p>
                        <ExternalPlayerButtons url={url} kind="file" title={externalTitle} onBeforeOpen={stopForExternal} className="!items-start" />
                    </div>
                    <button onClick={(e) => { e.stopPropagation(); setNotice(null); }} aria-label="Dismiss" className="p-1 rounded text-white/70 hover:text-white hover:bg-white/10">
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Up next */}
            {countdown != null && next && !mini && (
                <div className="absolute right-4 sm:right-8 bottom-28 sm:bottom-32 z-30 w-[min(22rem,calc(100%-2rem))] p-4 rounded-2xl glass-media glass-menu text-white" onClick={(e) => e.stopPropagation()}>
                    <p className="text-xs font-medium text-white/70">Up next in {countdown}s</p>
                    <p className="mt-1 font-semibold truncate">{next.subtitle} · {next.title}</p>
                    <div className="flex gap-2 mt-3">
                        <button onClick={playNext} className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white text-black text-sm font-semibold hover:bg-white/90">
                            <Play size={16} fill="currentColor" aria-hidden="true" /> Play now
                        </button>
                        <button onClick={() => setCountdown(null)} className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-sm font-medium">Cancel</button>
                    </div>
                </div>
            )}

            {/* Controls. Shaded only behind the top bar and the bottom controls, so the picture
                itself isn't dimmed while they show (e.g. paused) */}
            <div className={`absolute inset-0 pointer-events-none transition-opacity duration-300 ${controlsVisible ? 'opacity-100' : 'opacity-0'} ${mini ? 'hidden' : ''}`}>
                <div className="absolute top-0 inset-x-0 h-[calc(7.5rem+var(--top-h,0px))] bg-gradient-to-b from-black/70 to-transparent" aria-hidden="true" />
                <div className="absolute bottom-0 inset-x-0 h-40 sm:h-48 bg-gradient-to-t from-black/85 via-black/50 to-transparent" aria-hidden="true" />
                <div className={`absolute top-0 left-0 right-0 p-4 sm:px-6 sm:pt-[calc(0.5rem+var(--top-h,0px))] standard:sm:pt-6 flex items-center gap-3 ${controlsVisible ? 'pointer-events-auto' : ''}`}>
                    <button
                        onClick={(e) => { e.stopPropagation(); leave(); }}
                        className="glass glass-media relative flex items-center gap-2 px-3.5 h-10 rounded-full text-white/85 hover:text-white transition active:scale-95 flex-shrink-0"
                    >
                        <ArrowLeft size={20} aria-hidden="true" />
                        <span className="font-medium hidden md:inline">Back</span>
                    </button>
                    <div className="min-w-0 [text-shadow:0_1px_10px_rgb(0_0_0/0.7)]">
                        <h2 className="text-lg sm:text-xl font-bold text-white truncate">{title}</h2>
                        {(heading2 || converter) && (
                            <p className="text-xs sm:text-sm text-white/60 truncate">
                                {heading2}
                                {converter && (
                                    <span
                                        className="ml-2 px-1.5 py-0.5 rounded border border-white/25 text-[0.625rem] font-semibold tracking-wide text-white/80 align-middle uppercase"
                                        title={converter.by
                                            ? `This title's ${converter.name} audio is converted by ${converter.by} so it can play here`
                                            : `This title's ${converter.name} audio is converted in the browser so it can play here`}
                                    >
                                        {converter.name} audio · converted
                                    </span>
                                )}
                            </p>
                        )}
                    </div>
                    <div className="ml-auto flex-shrink-0">
                        <CastButton cast={cast} />
                    </div>
                </div>

                <div className={`absolute bottom-0 left-0 right-0 p-4 sm:px-8 sm:pb-6 space-y-3 ${controlsVisible ? 'pointer-events-auto' : ''}`}>
                    {/* Seek bar */}
                    <div className="flex items-center gap-3 text-xs sm:text-sm text-white/80 tabular-nums">
                        <span className="w-14 text-right">{formatClock(position)}</span>
                        <div className="relative flex-1 h-5 flex items-center group/seek cursor-pointer touch-none" onClick={(e) => e.stopPropagation()} {...seekDrag}>
                            <div className="absolute left-0 right-0 h-1 group-hover/seek:h-1.5 rounded-full bg-white/20 overflow-hidden transition-all">
                                <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: `${bufferedPct}%` }} />
                                <div className="absolute inset-y-0 left-0 bg-tv-accent-media" style={{ width: `${playedPct}%` }} />
                            </div>
                            <div className="absolute w-3.5 h-3.5 rounded-full bg-white shadow -translate-x-1/2 scale-0 group-hover/seek:scale-100 transition-transform" style={{ left: `${playedPct}%` }} aria-hidden="true" />
                            <input
                                type="range"
                                min={0}
                                max={duration || 0}
                                step={1}
                                value={Math.min(position, duration || 0)}
                                onChange={(e) => seekTo(parseFloat(e.target.value))}
                                aria-label="Seek"
                                aria-valuetext={`${formatClock(position)} of ${formatClock(duration)}`}
                                className="absolute inset-0 w-full opacity-0 pointer-events-none"
                            />
                        </div>
                        <span className="w-14">{formatClock(duration)}</span>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                        <div className="glass glass-media relative flex items-center gap-0.5 sm:gap-2 p-1.5 sm:pr-4 rounded-full">
                            <button
                                onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                                aria-label={playingNow ? 'Pause' : 'Play'}
                                title={playingNow ? 'Pause (Space)' : 'Play (Space)'}
                                className="p-3 bg-white text-black rounded-full hover:scale-105 transition"
                            >
                                {playingNow ? <Pause fill="currentColor" size={22} /> : <Play fill="currentColor" size={22} />}
                            </button>
                            <IconButton label={`Back ${SKIP_SECS} seconds (←)`} onClick={() => seekBy(-SKIP_SECS)}><RotateCcw size={22} /></IconButton>
                            <IconButton label={`Forward ${SKIP_SECS} seconds (→)`} onClick={() => seekBy(SKIP_SECS)}><RotateCw size={22} /></IconButton>
                            <div className="flex items-center gap-2">
                                <IconButton label={mutedNow ? 'Unmute (M)' : 'Mute (M)'} onClick={toggleMute}>
                                    {mutedNow || volumeNow === 0 ? <VolumeX size={22} /> : <Volume2 size={22} />}
                                </IconButton>
                                <input
                                    type="range" min="0" max="1" step="0.05"
                                    value={mutedNow ? 0 : volumeNow}
                                    aria-label="Volume"
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => setVolumeTo(parseFloat(e.target.value))}
                                    className="w-20 sm:w-28 h-1 cursor-pointer accent-white hidden sm:block"
                                />
                            </div>
                        </div>

                        <div className="glass glass-media relative flex items-center gap-0.5 sm:gap-1.5 p-1.5 rounded-full">
                            {next && (
                                <button
                                    onClick={(e) => { e.stopPropagation(); playNext(); }}
                                    title="Next episode (N)"
                                    className={`flex items-center gap-2 px-3 py-2 rounded-full text-sm font-medium transition ${nearEnd ? 'bg-white text-black hover:bg-white/90' : 'text-white/80 hover:text-white hover:bg-white/10'}`}
                                >
                                    <SkipForward size={18} aria-hidden="true" />
                                    <span className="hidden sm:inline">Next episode</span>
                                </button>
                            )}
                            {sourceOptions.length > 1 && (
                                <div className="relative">
                                    <button
                                        onClick={(e) => { e.stopPropagation(); setSourcesOpen((open) => !open); setSubMenuOpen(false); }}
                                        aria-label={`Sources for ${title}`}
                                        aria-haspopup="menu"
                                        aria-expanded={sourcesOpen}
                                        title={`Sources for ${title}`}
                                        className="flex items-center gap-1.5 p-2 sm:px-3 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition"
                                    >
                                        {opening ? <Loader2 size={22} className="animate-spin" aria-hidden="true" /> : <ListVideo size={22} aria-hidden="true" />}
                                        <span className="hidden sm:inline text-sm font-medium tabular-nums">{sourceIndex + 1} of {sourceOptions.length}</span>
                                    </button>
                                    {sourcesOpen && (
                                        <div
                                            onClick={(e) => e.stopPropagation()}
                                            className="menu-in origin-bottom-right absolute right-0 bottom-full mb-2 w-[min(22rem,85vw)] py-1.5 rounded-2xl glass-media glass-menu text-white text-sm"
                                        >
                                            <p className="px-3 pt-1 pb-1.5 text-xs text-white/60 truncate">Sources for {title}</p>
                                            <ul role="menu" aria-label={`Sources for ${title}`} className="max-h-[min(50vh,20rem)] overflow-y-auto thin-scrollbar">
                                                {sourceOptions.map((o) => (
                                                    <li key={o.key} role="none">
                                                        <button
                                                            role="menuitemradio"
                                                            aria-checked={o.current}
                                                            onClick={() => pickSource(o)}
                                                            disabled={!!o.disabled}
                                                            title={o.disabled || undefined}
                                                            className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-white/10 disabled:opacity-50 disabled:hover:bg-transparent disabled:cursor-not-allowed"
                                                        >
                                                            {opening === o.key
                                                                ? <Loader2 size={16} className="flex-shrink-0 animate-spin" aria-hidden="true" />
                                                                : <Check size={16} className={`flex-shrink-0 ${o.current ? 'opacity-100' : 'opacity-0'}`} aria-hidden="true" />}
                                                            {o.logo && <img src={o.logo} alt={o.name} title={o.name} width={20} height={20} className="flex-shrink-0 rounded-full" />}
                                                            <span className="flex-1 min-w-0">
                                                                <span className="block truncate">{o.label}</span>
                                                                {o.detail && <span className="block truncate text-xs text-white/60">{o.detail}</span>}
                                                            </span>
                                                            {o.silent && (
                                                                <span className="flex-shrink-0 inline-flex items-center gap-1 text-xs text-white/60">
                                                                    <VolumeX size={13} aria-hidden="true" />No sound
                                                                </span>
                                                            )}
                                                        </button>
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            )}
                            {allTracks.length > 0 && (
                                <div className="relative">
                                    <IconButton
                                        label="Subtitles (C)"
                                        onClick={() => { setSubMenuOpen((open) => !open); setSourcesOpen(false); }}
                                        className={subtitle != null ? 'text-white bg-white/15' : ''}
                                    >
                                        <Subtitles size={22} />
                                    </IconButton>
                                    {subMenuOpen && (
                                        <ul
                                            role="menu"
                                            aria-label="Subtitles"
                                            onClick={(e) => e.stopPropagation()}
                                            className="menu-in origin-bottom-right absolute bottom-full right-0 mb-2 min-w-[16rem] max-w-[80vw] max-h-[50vh] overflow-y-auto py-1.5 rounded-2xl glass-media glass-menu text-white text-sm custom-scrollbar"
                                        >
                                            {[{ number: null, label: 'Off' }, ...allTracks].map((t) => (
                                                <li key={t.number ?? 'off'} role="none">
                                                    <button
                                                        role="menuitemradio"
                                                        aria-checked={subtitle === t.number}
                                                        onClick={() => chooseSubtitle(t.number)}
                                                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/10"
                                                    >
                                                        <Check size={16} className={subtitle === t.number ? 'opacity-100' : 'opacity-0'} aria-hidden="true" />
                                                        <span className="flex-1 truncate">{t.label}</span>
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            )}
                            {pipSupported && !casting && (
                                <IconButton label="Picture in picture" onClick={togglePip}><PictureInPicture size={22} /></IconButton>
                            )}
                            <IconButton label={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'} onClick={toggleFullscreen}>
                                {isFullscreen ? <Minimize size={22} /> : <Maximize size={22} />}
                            </IconButton>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default VodPlayer;
