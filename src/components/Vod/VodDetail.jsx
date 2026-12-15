import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVodStore, progressFraction, WATCHED_AT } from '../../store/useVodStore';
import { formatDuration, formatClock, vodKey } from '../../utils/xtreamVod';
import { getSource, useVodSources, useAddonItem, findAddonSubtitles, STREMIO } from '../../utils/vodSources';
import { displayName, qualityTags, tagName, tidyList, versionLabel } from '../../utils/vodTitles';
import { recommendedEntries, useTmdbReady } from '../../utils/discovery';
import { useLibraryIndex, matchEntries, tmdbIdOf } from '../../utils/libraryIndex';
import { Poster, RatingBadge, posterThumb, PosterCard, titleProgress } from './PosterGrid';
import { PosterRow } from './vodShared';
import { discoverCard } from './VodHome';
import { ArrowLeft, Play, RotateCcw, Plus, Check, Youtube, Loader2, AlertTriangle, CheckCircle2, Circle, Download, Subtitles, ChevronDown, Layers, VolumeX } from 'lucide-react';
import { formatBytes, formatBitrate, resolutionLabel } from '../../utils/mediaInfo';
import { languageLabel } from '../../utils/mkvSubtitles';
import { checkPlayability } from '../../utils/playability';
import { defaultFile, episodeFile, fileLabel, fileCheck, fileSoundless } from '../../utils/vodFiles';
import ExternalPlayerButtons from '../Shared/ExternalPlayerButtons';
import { closeToPoster } from '../../utils/viewTransition';

/*
 * One page per title: switching to another copy of it (another source, or the provider's 4K)
 * keeps the page, its scroll and its look. The copy's details and files are read before the
 * switch (see prefetchCopy) and handed over in `detail.prefetched`, so nothing blinks out and
 * back while they load. Hooks below key their state by copy, so a copy never shows another's.
 */
const infoKey = (source, type, id) => `${source || 'xtream'}|${type}|${id}`;

/** Loads movie or series details for the open copy (or takes the ones read before switching to it). */
const useInfo = (detail) => {
    const key = infoKey(detail.source, detail.type, detail.id);
    const pre = detail.prefetched?.key === key ? detail.prefetched.info : null;
    const [state, setState] = useState({ key: null, info: null, loading: true, error: null });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (pre && attempt === 0) { setState({ key, info: pre, loading: false, error: null }); return undefined; }
        let cancelled = false;
        setState({ key, info: null, loading: true, error: null });
        const source = getSource(detail.source);
        const load = !source
            ? Promise.reject(new Error('This title\'s source has been removed, or is turned off in Settings'))
            : detail.type === 'movie' ? source.movieInfo(detail.id) : source.seriesInfo(detail.id);
        load.then(
            (info) => { if (!cancelled) setState({ key, info, loading: false, error: null }); },
            (err) => { if (!cancelled) setState({ key, info: null, loading: false, error: err.message || 'Network error' }); },
        );
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, attempt]);
    const retry = () => setAttempt((n) => n + 1);
    if (state.key !== key) return { info: pre, loading: !pre, error: null, retry };
    return { ...state, retry };
};

// What the page looks like (artwork, story, credits): kept from the copy it opened on
const LOOK = ['name', 'poster', 'backdrop', 'plot', 'genre', 'director', 'cast', 'year', 'rating', 'trailer'];

/** The open copy's details, wearing the look of the copy the page opened on (each source has its own artwork). */
const useStableLook = (info) => {
    const first = useRef(null);
    if (info && !first.current) first.current = info;
    return useMemo(() => {
        const base = first.current;
        if (!base) return info;
        const keep = Object.fromEntries(LOOK.filter((k) => base[k]).map((k) => [k, base[k]]));
        return { ...(info || {}), ...keep };
    }, [info]);
};

/**
 * State that belongs to the copy open now: back to `initial` whenever a copy opens (each switch
 * makes a new `detail`, so coming back to a copy starts afresh, on what was picked for it).
 */
const usePerCopy = (detail, initial) => {
    const [state, setState] = useState(() => ({ detail, value: initial }));
    const value = state.detail === detail ? state.value : initial;
    return [value, (v) => setState({ detail, value: v })];
};

const PREFETCH_WAIT = 5000;

/**
 * Reads another copy's details and files (for a series, those of `episode`) before switching
 * to it: { key, info, filesKey?, files? }, or null if that fails or takes over PREFETCH_WAIT
 * (the page then loads them itself, as it would have).
 */
const prefetchCopy = (type, copy, episode) => {
    const source = getSource(copy.source);
    if (!source) return Promise.resolve(null);
    const work = (async () => {
        const info = await (type === 'movie' ? source.movieInfo(copy.id) : source.seriesInfo(copy.id));
        const out = { key: infoKey(copy.source, type, copy.id), info };
        if (!source.fileVersions) return out;
        let fileType = 'movie';
        let fileId = copy.id;
        if (type !== 'movie') {
            const ep = episode && info?.seasons?.flatMap((s) => s.episodes)
                .find((e) => String(e.season) === String(episode.season) && String(e.episode) === String(episode.episode));
            if (!ep) return out;
            fileType = 'episode';
            fileId = ep.id;
        }
        try {
            const files = await source.fileVersions(fileType, fileId);
            return { ...out, filesKey: infoKey(copy.source, fileType, fileId), files: files || [] };
        } catch {
            return out;
        }
    })();
    return Promise.race([work.catch(() => null), new Promise((resolve) => { setTimeout(() => resolve(null), PREFETCH_WAIT); })]);
};

const ActionButton = ({ primary, icon: Icon, children, ...props }) => (
    <button
        className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:active:scale-100 ${primary
            ? 'bg-white text-black hover:bg-white/90'
            : 'bg-white/10 text-white hover:bg-white/20 backdrop-blur'}`}
        {...props}
    >
        <Icon size={18} aria-hidden="true" fill={primary && Icon === Play ? 'currentColor' : 'none'} />
        {children}
    </button>
);

/**
 * Icon-only button for the page's lesser actions (My list, watched, trailer), so they sit
 * beside Play on one row. `label` is its name and tooltip.
 */
const IconAction = ({ icon: Icon, label, iconClassName = '', ...props }) => (
    <button
        aria-label={label}
        title={label}
        className="w-11 h-11 inline-flex items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 backdrop-blur transition active:scale-[0.96]"
        {...props}
    >
        <Icon size={18} className={iconClassName} aria-hidden="true" />
    </button>
);

/**
 * Backdrop, poster, title and facts shared by movie and series pages. `facts`: year, runtime,
 * rating (kept on one line); `badges`: quality badges, which wrap as a group.
 */
const Hero = ({ detail, info, facts = [], badges = [], actions, notice, extra }) => {
    const closeDetail = useVodStore((s) => s.closeDetail);
    const backdrop = info?.backdrop || '';
    const poster = info?.poster || detail.poster;
    const shownFacts = facts.filter(Boolean);

    return (
        <div className="relative isolate">
            {/* A dark backdrop on every theme (the text on it is white), fading into the page below the text */}
            <div className="absolute inset-0 -z-10 overflow-hidden bg-neutral-950">
                {backdrop
                    ? <img src={posterThumb(backdrop, 'w1280')} alt="" className="w-full h-full object-cover object-top opacity-60" />
                    : <img src={posterThumb(poster, 'w342')} alt="" className="w-full h-full object-cover blur-2xl scale-110 opacity-40" />}
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/40 to-black/30" />
                <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/30 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-tv-bg to-transparent" />
            </div>

            <div className="px-4 sm:px-8 pt-4 sm:pt-6 pb-20">
                <div className="flex items-center gap-1 mb-6">
                    <button onClick={() => closeToPoster(closeDetail)} className="flex items-center gap-2 px-3 py-2 -ml-1 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition">
                        <ArrowLeft size={20} aria-hidden="true" />
                        <span className="font-medium">Back</span>
                    </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-6 sm:gap-8 items-start">
                    <div data-title-poster className="w-28 sm:w-52 aspect-[2/3] rounded-xl overflow-hidden shadow-2xl ring-1 ring-white/10 flex-shrink-0">
                        <Poster src={posterThumb(poster, 'w342')} item={detail} alt="" className="w-full h-full" />
                    </div>
                    <div className="min-w-0 flex-1 text-white">
                        <h1 className="text-2xl sm:text-4xl font-bold leading-tight">{displayName(info?.name || detail.name)}</h1>
                        {(shownFacts.length > 0 || badges.length > 0) && (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mt-3 text-sm text-white/75">
                                {shownFacts.length > 0 && (
                                    <span className="flex items-center gap-2 whitespace-nowrap">
                                        {shownFacts.map((m, i) => <React.Fragment key={i}>{i > 0 && <span className="text-white/35" aria-hidden="true">•</span>}{m}</React.Fragment>)}
                                    </span>
                                )}
                                {badges.length > 0 && <span className="flex flex-wrap items-center gap-1.5">{badges}</span>}
                            </div>
                        )}
                        {info?.genre && <p className="mt-2 text-sm text-white/65">{tidyList(info.genre)}</p>}
                        <div className="flex flex-wrap items-center gap-3 mt-6">{actions}</div>
                        {notice}
                        {info?.plot && <p className="mt-6 max-w-3xl text-[0.9375rem] leading-relaxed text-white/85">{info.plot}</p>}
                        <dl className="mt-4 max-w-3xl space-y-1 text-sm">
                            {info?.director && <div className="flex gap-2"><dt className="text-white/60 flex-shrink-0">Director</dt><dd className="text-white/85">{info.director}</dd></div>}
                            {info?.cast && <div className="flex gap-2"><dt className="text-white/60 flex-shrink-0">Cast</dt><dd className="text-white/85 line-clamp-2">{info.cast}</dd></div>}
                        </dl>
                        {extra}
                    </div>
                </div>
            </div>
        </div>
    );
};

const ListButton = ({ item }) => {
    const { inList, toggleMyList } = useVodStore(useShallow((s) => ({
        inList: s.myList.some((x) => vodKey(x.type, x.id) === vodKey(item.type, item.id)),
        toggleMyList: s.toggleMyList,
    })));
    return (
        <IconAction icon={inList ? Check : Plus} label={inList ? 'In My list: remove' : 'Add to My list'} onClick={() => toggleMyList(item)} aria-pressed={inList} />
    );
};

const TrailerButton = ({ id }) => id ? (
    <IconAction icon={Youtube} label="Watch the trailer on YouTube" onClick={() => window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, '_blank', 'noopener')} />
) : null;

/** My list, watched and trailer, kept together so they wrap as one. */
const IconActions = ({ children }) => <div className="flex items-center gap-2">{children}</div>;

const LoadState = ({ loading, error, retry }) => (
    <div className="px-4 sm:px-8 pb-10">
        {loading && <p className="flex items-center gap-2 text-sm text-tv-muted"><Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading details…</p>}
        {error && (
            <div role="alert" className="flex flex-wrap items-center gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-tv-danger">
                <AlertTriangle size={18} aria-hidden="true" /> Couldn&apos;t load details: {error}
                <button onClick={retry} className="underline underline-offset-2 font-medium">Try again</button>
            </div>
        )}
    </div>
);

/* ---------- File details & download ---------- */

/** Loads the file's details (size, tracks…) once the page is open. `fileId`: one of the title's files. */
const useFileInfo = (detail, type, id, ext, fileId) => {
    const key = `${infoKey(detail.source, type, id)}|${ext || ''}|${fileId || ''}`;
    const [state, setState] = useState({ key: null, info: null, loading: true });
    useEffect(() => {
        let cancelled = false;
        const source = getSource(detail.source);
        if (!source?.fileInfo || !id) { setState({ key, info: null, loading: false }); return undefined; }
        setState({ key, info: null, loading: true });
        source.fileInfo(type, id, ext, fileId).then(
            (info) => { if (!cancelled) setState({ key, info, loading: false }); },
            () => { if (!cancelled) setState({ key, info: null, loading: false }); },
        );
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    if (state.key !== key) return { info: null, loading: !!(getSource(detail.source)?.fileInfo && id) };
    return state;
};

/**
 * Every file of a title, for sources that keep several (Silo: often a 4K and a 1080p copy):
 * { files: [{ fileId, ext, resolution, info }], loading, supported }.
 */
const useFiles = (detail, type, id) => {
    const supported = !!getSource(detail.source)?.fileVersions;
    const key = infoKey(detail.source, type, id);
    const pre = detail.prefetched?.filesKey === key ? detail.prefetched.files : null;
    const [state, setState] = useState({ key: null, files: [], loading: supported });
    useEffect(() => {
        const source = getSource(detail.source);
        if (!source?.fileVersions || !id) { setState({ key, files: [], loading: false }); return undefined; }
        if (pre) { setState({ key, files: pre, loading: false }); return undefined; }
        let cancelled = false;
        setState({ key, files: [], loading: true });
        source.fileVersions(type, id).then(
            (files) => { if (!cancelled) setState({ key, files, loading: false }); },
            () => { if (!cancelled) setState({ key, files: [], loading: false }); },
        );
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    if (state.key !== key) return { files: pre || [], loading: !pre && supported && !!id, supported };
    return { files: state.files, loading: state.loading, supported };
};

/** Opens the original file so the browser downloads it (links may be short-lived: fetched on click). */
const startDownload = async (detail, type, id, ext, fileId) => {
    const source = getSource(detail.source);
    const url = await source?.downloadUrl?.(type, id, ext, fileId);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
};

/**
/**
 * Whether Play should be offered for a file judged by `check` (see checkPlayability): not
 * when it won't play here, or only without sound, unless "Play anyway" was pressed for it
 * (the check can be wrong). `key` names the file: a new one is judged afresh.
 */
const usePlayAllowed = (check, key) => {
    const [anyway, setAnyway] = useState(null);
    return { allowed: !check || anyway === key, playAnyway: check && !check.blocked ? () => setAnyway(key) : null };
};

/**
 * The way to watch it in VLC, for the File line (see FileFacts), or null until it can work:
 * Xtream links need the file type, which may only arrive with the title's info.
 */
const externalFor = (detail, type, id, ext, fileId, title) => {
    const source = getSource(detail.source);
    if (!source || (!ext && source.kind === 'xtream')) return null;
    return { getUrl: () => source.streamUrl(type, id, ext, fileId), title };
};

/**
 * Under Play, once the file's details say this browser can't play it (or only without sound):
 * a warning with the way to watch it in VLC. Play is turned off meanwhile (see
 * usePlayAllowed); otherwise copying the link for VLC sits on the File line.
 */
const PlayNotice = ({ check, playAnyway, detail, type, id, ext, fileId, title }) => {
    const source = getSource(detail.source);
    const getUrl = () => source?.streamUrl(type, id, ext, fileId);
    if (!check) return null;
    return (
        <div role="status" className="mt-4 max-w-2xl flex items-start gap-3 p-3.5 rounded-xl bg-black/55 border border-amber-400/30 backdrop-blur-sm">
            <AlertTriangle size={18} className="text-amber-400 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-2.5">
                <p className="text-sm text-white/90">
                    <span className="font-semibold">{check.level === 'none' ? 'This won\'t play in this browser.' : 'This would play without sound here.'}</span>{' '}
                    {check.reason}. Copy its link and open it in VLC instead{check.blocked ? '' : ' (Microsoft Edge or Safari may also manage)'}.
                </p>
                <ExternalPlayerButtons kind="file" getUrl={getUrl} title={title} light className="!items-start" />
                {playAnyway && (
                    <button onClick={playAnyway} className="text-xs text-white/60 underline underline-offset-2 hover:text-white">
                        Play here anyway
                    </button>
                )}
            </div>
        </div>
    );
};

/**
 * Small picture-quality badges for the title area: 4K, Dolby Vision… (the sound is on the
 * Audio line below, in full).
 */
const qualityBadges = (info, name) => {
    const badge = (text) => <span key={text} className="px-1.5 py-px rounded border border-white/30 text-[0.6875rem] font-semibold tracking-wide text-white/85">{text}</span>;
    const res = info?.video && resolutionLabel(info.video.width, info.video.height);
    const hdr = info?.video?.hdr;
    // Until the file says otherwise, what the provider's name says ("4K DV: …"), in the same words
    const named = qualityTags(name).map(tagName)
        .filter((t) => t !== res && t !== hdr && !(res && /^(4K|8K|HD|SD)$/.test(t)) && !(hdr && t === 'HDR'));
    return [...new Set([res, hdr, ...named].filter(Boolean))].map(badge);
};

const MoreList = ({ items, shown = 3 }) => {
    const [all, setAll] = useState(false);
    const visible = all ? items : items.slice(0, shown);
    return (
        <span>
            {visible.join(', ')}
            {items.length > shown && (
                <button onClick={() => setAll(!all)} className="ml-1.5 text-white font-medium underline-offset-2 hover:underline">
                    {all ? 'less' : `+${items.length - shown} more`}
                </button>
            )}
        </span>
    );
};

/** A grey bar standing in for a line of file details while they're read. */
const FactPlaceholder = ({ width }) => <span className={`block h-3.5 my-[3px] rounded bg-white/15 animate-pulse ${width}`} aria-hidden="true" />;

/**
 * What the file is, in the title column (no card): video, audio, and the file with Download and
 * (`external`, see externalFor) the way to watch it in VLC. While the details are
 * read, grey bars hold their place so the page doesn't jump when they arrive.
 */
const FileFacts = ({ detail, type, id, ext, fileId, fileInfo, external }) => {
    const { info, loading } = fileInfo;
    const [busy, setBusy] = useState(false);
    const v = info?.video;
    const videoLine = v && [resolutionLabel(v.width, v.height), v.width && v.height ? `${v.width}×${v.height}` : '', v.codec, v.hdr || (v.width ? 'SDR' : '')]
        .filter(Boolean).join(' · ');
    const fileLine = info && [info.container, formatBytes(info.size), formatBitrate(info.bitrateKbps)].filter(Boolean).join(' · ');
    const audio = info?.audio.map((a) => [a.label, languageLabel(a.language)].filter(Boolean).join(' · ')) || [];
    const row = (label, value) => (
        <div className="flex gap-2"><dt className="text-white/60 flex-shrink-0">{label}</dt><dd className="text-white/85 min-w-0 flex-1">{value}</dd></div>
    );

    return (
        <div className="mt-4 max-w-3xl text-sm" aria-busy={loading || undefined}>
            {loading && <span className="sr-only" role="status">Reading file details…</span>}
            <dl className="space-y-1">
                {loading ? row('Video', <FactPlaceholder width="w-56" />) : videoLine && row('Video', videoLine)}
                {loading ? row('Audio', <FactPlaceholder width="w-72" />) : audio.length > 0 && row('Audio', <MoreList items={audio} />)}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <dt className="text-white/60">File</dt>
                    {loading ? <dd><FactPlaceholder width="w-40" /></dd> : fileLine && <dd className="text-white/85">{fileLine}</dd>}
                    <dd className="flex flex-wrap items-center gap-2 ml-1">
                        <button
                            onClick={async () => { setBusy(true); try { await startDownload(detail, type, id, ext, fileId); } finally { setBusy(false); } }}
                            disabled={busy}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-white bg-white/15 hover:bg-white/25 text-xs font-medium transition disabled:opacity-60"
                        >
                            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                            Download
                        </button>
                        {external && <ExternalPlayerButtons kind="file" getUrl={external.getUrl} title={external.title} className="!items-start" />}
                    </dd>
                </div>
            </dl>
        </div>
    );
};

/**
 * A source's logo (Silo, Jellyfin, PenguPlay) in a choice, standing in for the source's name
 * (`name`: its alt text and tooltip). Choices without one start where the logo would be.
 * `srcLight`: the logo to show instead on the Light theme, for logos on a themed surface.
 */
const ChoiceLogo = ({ src, srcLight, name, size = 18 }) => {
    const img = (s, className = '') => (
        <img src={s} alt={name || ''} title={name} width={size} height={size} className={`flex-shrink-0 rounded-full ${className}`} />
    );
    if (!srcLight) return img(src);
    return <>{img(src, 'light-theme-hide')}{img(srcLight, 'light-theme-only')}</>;
};

/**
 * A pill button with a menu of choices (each may carry a source `logo` and its `logoName`),
 * closed by any click outside. `busy`: a choice is being opened (spinner, no menu).
 */
const MenuButton = ({ icon: Icon, label, logo, logoName, options, isSelected, onPick, busy = false }) => {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open) return undefined;
        const close = () => setOpen(false);
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
    }, [open]);
    return (
        <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
                onClick={() => setOpen(!open)}
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-busy={busy || undefined}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-white/10 text-white hover:bg-white/20 backdrop-blur transition active:scale-[0.98] disabled:cursor-wait"
            >
                {logo ? <ChoiceLogo src={logo} name={logoName} /> : <Icon size={18} aria-hidden="true" />}
                {label && <span className="max-w-[18rem] truncate">{label}</span>}
                {busy
                    ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    : <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />}
            </button>
            {open && !busy && (
                <ul role="menu" className="menu-in origin-top-left absolute z-30 left-0 top-full mt-2 w-max min-w-[18rem] max-w-[min(26rem,90vw)] max-h-80 overflow-y-auto py-1.5 rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl thin-scrollbar">
                    {options.map((o, i) => {
                        const selected = isSelected(o.value);
                        return (
                            <li key={i} role="none">
                                <button
                                    role="menuitemradio"
                                    aria-checked={selected}
                                    onClick={() => { onPick(o.value); setOpen(false); }}
                                    disabled={o.disabled}
                                    title={o.title}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-tv-hover disabled:opacity-50 disabled:hover:bg-transparent disabled:cursor-not-allowed"
                                >
                                    <Check size={15} className={`flex-shrink-0 ${selected ? 'opacity-100 text-tv-accent-fg' : 'opacity-0'}`} aria-hidden="true" />
                                    {o.logo && <ChoiceLogo src={o.logo} srcLight={o.logoLight} name={o.logoName} />}
                                    {o.label && <span className="truncate">{o.label}</span>}
                                    {o.note && (
                                        <span className="ml-auto pl-2 flex-shrink-0 inline-flex items-center gap-1 text-xs text-tv-subtle">
                                            <VolumeX size={13} aria-hidden="true" />{o.note}
                                        </span>
                                    )}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

/**
 * "4K · HDR10 · HEVC · 81.8 GB ▾": the title's copies (see mergeVersions) and, for the open copy,
 * each of its files when its source keeps several (Silo). Hidden when there's only one.
 */
/**
 * The Stremio addons' streams for a title whose page shows another copy (the library's), asked
 * for as the page opens so the picker lists them straight away: { copy, files, loading } or null.
 * `episode` ({ season, episode }) for a series: that episode's streams.
 */
const useAddonCopyFiles = (detail, episode) => {
    const copy = (detail.versions || []).find((v) => v.source === STREMIO && !(detail.source === STREMIO && String(v.id) === String(detail.id)));
    const type = detail.type === 'movie' ? 'movie' : 'episode';
    const id = !copy ? null : type === 'movie' ? copy.id : episode ? `${copy.id}:${episode.season}:${episode.episode}` : null;
    const [state, setState] = useState({ id: null, files: [], loading: false });
    useEffect(() => {
        if (!id) return undefined;
        let cancelled = false;
        setState({ id, files: [], loading: true });
        Promise.resolve(getSource(STREMIO)?.fileVersions(type, id)).then(
            (files) => !cancelled && setState({ id, files: files || [], loading: false }),
            () => !cancelled && setState({ id, files: [], loading: false }),
        );
        return () => { cancelled = true; };
    }, [type, id]);
    if (!copy) return null;
    return { copy, files: id && state.id === id ? state.files : [], loading: !id || state.id !== id || state.loading };
};

/** A copy's key in useLibraryCopyFiles' answer; `episode` ({ season, episode }) for a series. */
const libraryCopyKey = (v, episode) => `${v.source}|${v.id}${episode ? `|${episode.season}:${episode.episode}` : ''}`;

/** The files of one copy of a movie, or of one episode of a copy of a series (found by season and number: copies don't share episode ids). */
const copyFiles = async (source, type, id, episode) => {
    if (type === 'movie') return source.fileVersions('movie', id);
    const info = await source.seriesInfo(id);
    const ep = info?.seasons.flatMap((s) => s.episodes)
        .find((e) => String(e.season) === String(episode.season) && String(e.episode) === String(episode.episode));
    return ep ? source.fileVersions('episode', ep.id) : [];
};

/**
 * The files of the title's other copies whose source lists them (Silo, Jellyfin), so their
 * choices name the file ("4K · Dolby Vision · HEVC · 10.0 GB") rather than only the source's
 * logo: { libraryCopyKey: files }. `episode` ({ season, episode }) for a series: that episode's.
 */
const useLibraryCopyFiles = (detail, episode) => {
    const type = detail.type === 'movie' ? 'movie' : 'series';
    const ep = type === 'series' ? episode : null;
    const copies = type === 'series' && !ep ? [] : (detail.versions || []).filter((v) => v.source && v.source !== STREMIO
        && !(v.source === detail.source && String(v.id) === String(detail.id)) && getSource(v.source)?.fileVersions);
    const keys = copies.map((v) => libraryCopyKey(v, ep)).join(',');
    const [byCopy, setByCopy] = useState({});
    useEffect(() => {
        if (!keys) return undefined;
        let cancelled = false;
        copies.forEach((v) => {
            copyFiles(getSource(v.source), type, v.id, ep).then(
                (files) => !cancelled && setByCopy((m) => ({ ...m, [libraryCopyKey(v, ep)]: files || [] })),
                () => {},
            );
        });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [keys]);
    return byCopy;
};

/**
 * `currentInfo`: the open file's details when its source doesn't list files (an Xtream copy,
 * read from the file), so its choice names them like the others do.
 */
const VersionPicker = ({ detail, files = [], file, onPickFile, carry, currentInfo }) => {
    const switchVersion = useVodStore((s) => s.switchVersion);
    const [switching, setSwitching] = useState(null); // the choice being opened
    // Another copy opens on the file picked in it (an addon's stream), else its default. Its
    // details are read first, so the page swaps them in at once (see prefetchCopy).
    const open = async (value) => {
        const { copy, file: f } = value;
        setSwitching(value);
        const prefetched = await prefetchCopy(detail.type, { ...copy, source: copy.source || 'xtream' }, carry?.focusEp);
        setSwitching(null);
        // Unless the page was left meanwhile
        if (useVodStore.getState().detail !== detail) return;
        switchVersion({ ...copy, ...carry, pickedFileId: f?.fileId || null, prefetched });
    };
    const addon = useAddonCopyFiles(detail, carry?.focusEp);
    const libraryFiles = useLibraryCopyFiles(detail, carry?.focusEp);
    const copies = detail.versions?.length ? detail.versions : [detail];
    const manySources = new Set(copies.map((v) => v.source || 'xtream')).size > 1;
    const isCurrent = (v) => (v.source || 'xtream') === (detail.source || 'xtream') && String(v.id) === String(detail.id);
    const options = copies.flatMap((v) => {
        const sourceLabel = getSource(v.source)?.label;
        const logo = getSource(v.source)?.logo || null;
        const logoLight = getSource(v.source)?.logoLight || null;
        // The logo stands in for the source's name; a stream's label names its addon already
        const named = logo ? null : sourceLabel;
        const withSource = (f) => [fileLabel(f), manySources && v.source !== STREMIO && named].filter(Boolean).join(' · ');
        const pic = { logo, logoLight, logoName: sourceLabel };
        // A copy whose files are known lists each, named by its details (even when there's one)
        const own = isCurrent(v) ? files : libraryFiles[libraryCopyKey(v, detail.type === 'movie' ? null : carry?.focusEp)];
        if (own?.length) {
            return own.map((f) => ({ value: { copy: v, file: f }, label: withSource(f), ...pic }));
        }
        // The addons' streams, listed before you switch to them
        if (addon && v === addon.copy) {
            if (addon.files.length) return addon.files.map((f) => ({ value: { copy: v, file: f }, label: withSource(f), ...pic }));
            return [{ value: { copy: v }, label: `${sourceLabel} · ${addon.loading ? 'finding streams…' : 'nothing that plays here'}`, ...pic }];
        }
        // The open copy, once its file is read, by the same details as the others
        if (isCurrent(v) && currentInfo?.video) {
            return [{ value: { copy: v }, label: withSource({ info: currentInfo }), ...pic }];
        }
        // A copy with no details of its own is named by its source, even beside the logo
        return [{ value: { copy: v }, label: versionLabel(v, named, logo ? sourceLabel : undefined), ...pic }];
    });
    if (options.length < 2) return null;
    // Files that would play without sound here can't be picked while another choice may have it
    // (a copy whose files aren't known counts); with none, they stay, and the page warns.
    const silent = (o) => !!o.value.file && fileSoundless(o.value.file);
    if (options.some((o) => !silent(o))) {
        options.forEach((o) => {
            if (!silent(o)) return;
            o.disabled = true;
            o.note = 'No sound';
            o.title = `${fileCheck(o.value.file)?.reason || 'Its audio won\'t play in this browser'}.`;
        });
    }
    const isSelected = ({ copy, file: f }) => isCurrent(copy) && (!f || f.fileId === file?.fileId);
    const selected = (switching && options.find((o) => o.value.copy === switching.copy && o.value.file === switching.file))
        || options.find((o) => isSelected(o.value)) || options[0];
    return (
        <MenuButton
            icon={Layers}
            label={selected.label}
            logo={selected.logo}
            logoName={selected.logoName}
            options={options}
            isSelected={isSelected}
            busy={!!switching}
            onPick={(value) => {
                if (!isCurrent(value.copy)) open(value);
                else if (value.file) onPickFile?.(value.file.fileId);
            }}
        />
    );
};

/** "Mark watched", or "Watched" once it is: named, unlike its icon-only neighbours, as its circle alone doesn't say what it does. */
const WatchedButton = ({ watched, onToggle }) => (
    <button
        onClick={onToggle}
        aria-pressed={watched}
        title={watched ? 'Watched: mark as not watched' : 'Mark as watched'}
        className="h-11 px-4 inline-flex items-center gap-2 rounded-full text-sm font-semibold bg-white/10 text-white hover:bg-white/20 backdrop-blur transition active:scale-[0.96]"
    >
        {watched
            ? <CheckCircle2 size={18} className="text-emerald-400" aria-hidden="true" />
            : <Circle size={18} aria-hidden="true" />}
        {watched ? 'Watched' : 'Mark watched'}
    </button>
);

/**
 * "More like this": TMDB's recommendations for the title, narrowed to what the library has
 * (see discovery.js). Hidden when the title has no TMDB id or nothing recommended is here.
 */
const MoreLikeThis = ({ detail }) => {
    const { openDetail, progress, settings } = useVodStore(useShallow((s) => ({ openDetail: s.openDetail, progress: s.progress, settings: s.discover })));
    const sources = useVodSources();
    const addonItem = useAddonItem();
    const { index } = useLibraryIndex(sources, detail.type);
    const tmdbReady = useTmdbReady(settings);
    const tmdbId = tmdbIdOf(index, detail);
    const [entries, setEntries] = useState(null);

    useEffect(() => {
        setEntries(null);
        if (!tmdbId || !tmdbReady) return undefined;
        let cancelled = false;
        recommendedEntries(detail.type, tmdbId, settings).then(
            (list) => !cancelled && setEntries(list),
            () => !cancelled && setEntries([]),
        );
        return () => { cancelled = true; };
    }, [detail.type, tmdbId, tmdbReady, settings]);

    const items = useMemo(() => {
        if (!entries || !index) return [];
        const mine = new Set([detail, ...(detail.versions || [])].map((v) => `${v.source || 'xtream'}|${v.id}`));
        return matchEntries(index, entries, addonItem)
            .filter((m) => m.item && ![m.item, ...(m.item.versions || [])].some((v) => mine.has(`${v.source || 'xtream'}|${v.id}`)))
            .map(discoverCard)
            .slice(0, 20);
    }, [entries, index, detail, addonItem]);

    if (!items.length) return null;
    return (
        <div className="px-4 sm:px-8 pb-10">
            <PosterRow title="More like this">
                {items.map((item) => (
                    <div key={`${item.source}|${vodKey(item.type, item.id)}`} className="w-36 sm:w-40 flex-shrink-0">
                        <PosterCard item={item} onOpen={openDetail} progress={titleProgress(item, progress)} />
                    </div>
                ))}
            </PosterRow>
        </div>
    );
};

/**
 * "Subs: Off ▾" next to Play: pick a language before playing (off by default). `pending`:
 * the file's details are still being read, so its place is held (greyed) rather than the
 * button popping in after.
 */
const SubtitlePicker = ({ subtitles, value, onChange, pending = false }) => {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open) return undefined;
        const close = () => setOpen(false);
        window.addEventListener('click', close);
        return () => window.removeEventListener('click', close);
    }, [open]);
    if (!subtitles?.length) {
        if (!pending) return null;
        return (
            <span className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-white/10 text-white/50 backdrop-blur" aria-hidden="true">
                <Subtitles size={18} /> Subs <Loader2 size={16} className="animate-spin" />
            </span>
        );
    }
    const current = value && subtitles.includes(value) ? value : null;
    return (
        <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
                onClick={() => setOpen(!open)}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Subtitles: ${current ? current.label : 'Off'}`}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold bg-white/10 text-white hover:bg-white/20 backdrop-blur transition active:scale-[0.98]"
            >
                <Subtitles size={18} aria-hidden="true" />
                <span className="max-w-[12rem] truncate">{current ? current.label : 'Subs: Off'}</span>
                <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <ul role="menu" className="menu-in origin-top-left absolute z-30 left-0 top-full mt-2 w-72 max-h-80 overflow-y-auto py-1.5 rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl thin-scrollbar">
                    {[null, ...subtitles].map((s, i) => {
                        const selected = s ? current === s : !current;
                        return (
                            <li key={i} role="none">
                                <button
                                    role="menuitemradio"
                                    aria-checked={selected}
                                    onClick={() => { onChange(s); setOpen(false); }}
                                    className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-tv-hover"
                                >
                                    <Check size={15} className={selected ? 'opacity-100 text-tv-accent-fg' : 'opacity-0'} aria-hidden="true" />
                                    <span className="truncate">{s ? s.label : 'Off'}</span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

/* ---------- Stremio addons ---------- */

/**
 * For a title played from Stremio addons: says so while they're asked for streams, and why
 * there's nothing to play when none of their streams plays in a browser (torrents, mostly).
 */
const AddonStreamsNotice = ({ detail, type, id, files }) => {
    const [report, setReport] = useState(null);
    const isAddon = detail.source === STREMIO;
    const empty = isAddon && !files.loading && !files.files.length;
    useEffect(() => {
        setReport(null);
        if (!empty || !id) return undefined;
        let cancelled = false;
        Promise.resolve(getSource(STREMIO)?.streamReport(type, id)).then(
            (r) => !cancelled && setReport(r || { asked: 0, hidden: {}, errors: [] }),
            (err) => !cancelled && setReport({ asked: 1, hidden: {}, errors: [err.message || 'Network error'] }),
        );
        return () => { cancelled = true; };
    }, [empty, type, id]);
    if (!isAddon) return null;
    if (files.loading) {
        return <p className="mt-4 flex items-center gap-2 text-sm text-white/70"><Loader2 size={15} className="animate-spin" aria-hidden="true" /> Asking your Stremio addons for streams…</p>;
    }
    if (!empty || !report) return null;
    const torrents = report.hidden?.torrent || 0;
    const message = !report.asked
        ? 'None of your Stremio addons offers streams for this title.'
        : report.errors?.length
            ? `Couldn't get streams: ${report.errors.join('; ')}.`
            : torrents
                ? `Your addons found ${torrents} torrent${torrents === 1 ? '' : 's'}, which can't play in a browser. Set the addon up with a debrid service (such as Real-Debrid) to get links that play here.`
                : (report.hidden?.http ? 'Your addons only found http:// links, which the web version can\'t play. Use the desktop app for them.'
                    : 'Your Stremio addons found no streams for this title.');
    return (
        <div role="status" className="mt-4 max-w-2xl flex items-start gap-3 p-3.5 rounded-xl bg-black/55 border border-amber-400/30 backdrop-blur-sm">
            <AlertTriangle size={18} className="text-amber-400 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <p className="text-sm text-white/90">{message}</p>
        </div>
    );
};

/**
 * The file's own subtitles plus the languages the Stremio subtitle addons have for what would
 * play (`item`, a play item): the player matches the choice by language.
 */
const useSubtitleChoices = (item, embedded) => {
    const [found, setFound] = useState([]);
    const latest = useRef(item);
    latest.current = item;
    const key = item ? `${item.key}|${item.fileId || ''}|${item.source || ''}` : '';
    useEffect(() => {
        setFound([]);
        if (!latest.current) return undefined;
        let cancelled = false;
        findAddonSubtitles(latest.current).then((list) => !cancelled && setFound(list), () => {});
        return () => { cancelled = true; };
    }, [key]);
    return useMemo(() => {
        const out = [...(embedded || [])];
        const have = new Set(out.map((s) => languageLabel(s.language) || s.label));
        for (const s of found) {
            const language = languageLabel(s.lang) || s.lang;
            if (have.has(language)) continue;
            have.add(language);
            out.push({ language: s.lang, label: `${language} (${s.addon})`, forced: false, hearingImpaired: false });
        }
        return out;
    }, [embedded, found]);
};

/* ---------- Movie ---------- */

/**
 * The title's copies (see mergeVersions) for the player to fall back on when the one played
 * doesn't start, and for its Sources menu: [{ source, id, ext, label }] (label: "4K HDR").
 * Null when there's only one.
 */
const copiesOf = (detail) => (detail.versions?.length > 1
    ? detail.versions.map((v) => ({ source: v.source || 'xtream', id: v.id, ext: v.ext || null, label: versionLabel(v, null, '') }))
    : null);

const MovieDetail = ({ detail }) => {
    const { info, loading, error, retry } = useInfo(detail);
    const look = useStableLook(info);
    const { entry, playVod, markWatched, markUnwatched } = useVodStore(useShallow((s) => ({
        entry: s.progress[vodKey('movie', detail.id)], playVod: s.playVod, markWatched: s.markWatched, markUnwatched: s.markUnwatched,
    })));
    const fraction = progressFraction(entry);
    const canResume = entry && entry.pos > 30 && fraction < WATCHED_AT;
    const watched = fraction >= WATCHED_AT;

    // Sources with several files per title (Silo): the one picked, else the default this browser plays
    const files = useFiles(detail, 'movie', detail.id);
    // Picked here, or in the version menu before switching to this copy
    const [fileId, setFileId] = usePerCopy(detail, detail.pickedFileId || null);
    const file = files.files.find((f) => f.fileId === fileId) || defaultFile(files.files);
    const ext = file?.ext || info?.ext || detail.ext;

    const playItem = (startAt) => ({
        key: vodKey('movie', detail.id),
        type: 'movie',
        id: detail.id,
        source: detail.source,
        // For Stremio subtitle addons, which know titles by IMDb id
        imdb: info?.imdb || detail.imdb || null,
        tmdb: info?.tmdb || detail.tmdb || null,
        ext,
        fileId: file?.fileId || null,
        copies: copiesOf(detail),
        title: displayName(look?.name || detail.name),
        subtitle: look?.year ? String(look.year) : '',
        poster: look?.poster || detail.poster,
        backdrop: look?.backdrop || '',
        durationSecs: info?.durationSecs || null,
        startAt,
        subtitleChoice: subtitle, // subtitles picked on this page (null = off)
    });
    const play = (startAt) => playVod(playItem(startAt));
    const toggleWatched = () => (watched ? markUnwatched([playItem(0).key]) : markWatched([playItem(0)]));

    // A source that lists its files describes them already; others are asked (or the file read)
    const remoteInfo = useFileInfo(detail, 'movie', files.supported ? null : detail.id, ext);
    const fileInfo = files.supported ? { info: file?.info || null, loading: files.loading } : remoteInfo;
    const playCheck = useMemo(() => (files.supported && file ? fileCheck({ ...file, ext }) : checkPlayability(fileInfo.info, ext)),
        [files.supported, file, fileInfo.info, ext]);
    const { allowed: canPlay, playAnyway } = usePlayAllowed(playCheck, `${detail.source}|${detail.id}|${file?.fileId || ''}`);
    const [subtitle, setSubtitle] = useState(null); // chosen before playing; off by default
    const subtitleChoices = useSubtitleChoices(info || !loading ? playItem(0) : null, fileInfo.info?.subtitles);
    const noStreams = detail.source === STREMIO && !files.loading && !files.files.length;
    const item = { type: 'movie', id: detail.id, source: detail.source, ext, name: info?.name || detail.name, poster: info?.poster || detail.poster, year: info?.year, rating: info?.rating, tmdb: detail.tmdb, imdb: detail.imdb || info?.imdb || null };

    const title = displayName(look?.name || detail.name);
    return (
        <div className="h-full overflow-y-auto custom-scrollbar">
            <Hero
                detail={detail}
                info={look}
                facts={[look?.year, formatDuration(info?.durationSecs || fileInfo.info?.durationSecs), look?.rating && <RatingBadge rating={look.rating} />]}
                badges={qualityBadges(fileInfo.info, detail.name)}
                actions={(
                    <>
                        <ActionButton primary icon={Play} onClick={() => play(canResume ? entry.pos : 0)} disabled={(loading && !detail.ext) || files.loading || noStreams || !canPlay}>
                            {canResume ? `Resume from ${formatClock(entry.pos)}` : 'Play'}
                        </ActionButton>
                        {canResume && <ActionButton icon={RotateCcw} onClick={() => play(0)} disabled={!canPlay}>Start over</ActionButton>}
                        <VersionPicker detail={detail} files={files.files} file={file} onPickFile={setFileId} currentInfo={files.supported ? null : fileInfo.info} />
                        <SubtitlePicker subtitles={subtitleChoices} value={subtitle} onChange={setSubtitle} pending={fileInfo.loading && !noStreams} />
                        <IconActions>
                            <ListButton item={item} />
                            <WatchedButton watched={watched} onToggle={toggleWatched} />
                            <TrailerButton id={look?.trailer} />
                        </IconActions>
                    </>
                )}
                notice={!error && (
                    <>
                        <AddonStreamsNotice detail={detail} type="movie" id={detail.id} files={files} />
                        {!noStreams && (
                            <PlayNotice
                                check={canPlay ? null : playCheck}
                                playAnyway={playAnyway}
                                detail={detail}
                                type="movie"
                                id={detail.id}
                                ext={ext}
                                fileId={file?.fileId}
                                title={title}
                            />
                        )}
                    </>
                )}
                extra={!error && !noStreams && (
                    <FileFacts
                        detail={detail} type="movie" id={detail.id} ext={ext} fileId={file?.fileId} fileInfo={fileInfo}
                        external={canPlay && externalFor(detail, 'movie', detail.id, ext, file?.fileId, title)}
                    />
                )}
            />
            {canResume && (
                <div className="px-4 sm:px-8 -mt-4 mb-6 max-w-md">
                    <div className="h-1 rounded-full bg-tv-field overflow-hidden"><div className="h-full bg-tv-accent" style={{ width: `${fraction * 100}%` }} /></div>
                    <p className="text-xs text-tv-subtle mt-1">{formatClock(Math.max(0, entry.dur - entry.pos))} left</p>
                </div>
            )}
            <LoadState loading={loading} error={error} retry={retry} />
            <MoreLikeThis detail={detail} />
        </div>
    );
};

/* ---------- Series ---------- */

/**
 * A play item for an episode. `quality` ('2160p', '1080p'…) picks which of its files to play
 * when the source keeps several (Silo); the next episode keeps the same quality. `chosen`: one
 * of the episode's files picked on its page (see fileVersions), played instead.
 */
export const episodeItem = (series, ep, startAt = 0, subtitle = null, quality = null, chosen = null) => {
    const file = chosen || episodeFile(ep, quality);
    return {
        key: vodKey('episode', ep.id),
        type: 'episode',
        id: ep.id,
        ext: file?.ext || ep.ext,
        fileId: file?.fileId || null,
        quality: chosen?.resolution || quality || file?.resolution || null,
        title: ep.title,
        subtitle: `S${ep.season}:E${ep.episode}`,
        poster: series.poster,
        backdrop: ep.image || series.backdrop || '',
        durationSecs: ep.durationSecs,
        source: series.source,
        series: {
            id: series.id, name: series.name, poster: series.poster, source: series.source, copies: series.copies || null,
            imdb: series.imdb || null, tmdb: series.tmdb || null, // for Stremio subtitle addons
        },
        season: ep.season,
        episode: ep.episode,
        startAt,
        subtitleChoice: subtitle,
    };
};

const SeriesDetail = ({ detail }) => {
    const { info, loading, error, retry } = useInfo(detail);
    const look = useStableLook(info);
    const { progress, playVod, markWatched, markUnwatched } = useVodStore(useShallow((s) => ({
        progress: s.progress, playVod: s.playVod, markWatched: s.markWatched, markUnwatched: s.markUnwatched,
    })));
    const [season, setSeason] = useState(null);

    const episodes = useMemo(() => info?.seasons.flatMap((s) => s.episodes) || [], [info]);
    const series = {
        id: detail.id, source: detail.source, name: displayName(look?.name || detail.name), poster: look?.poster || detail.poster, backdrop: look?.backdrop,
        copies: copiesOf(detail), imdb: info?.imdb || detail.imdb || null, tmdb: info?.tmdb || detail.tmdb || null,
    };

    // Where to pick up: the last episode touched, or the one after it if it was finished
    const upNext = useMemo(() => {
        let latest = null;
        for (const [, e] of Object.entries(progress)) {
            if (e.series?.id === detail.id && (!latest || e.updated > latest.updated)) latest = e;
        }
        if (!latest) return episodes[0] ? { ep: episodes[0], startAt: 0, resume: false } : null;
        const index = episodes.findIndex((ep) => String(ep.id) === String(latest.id));
        if (index < 0) return episodes[0] ? { ep: episodes[0], startAt: 0, resume: false } : null;
        if (progressFraction(latest) >= WATCHED_AT) {
            return episodes[index + 1] ? { ep: episodes[index + 1], startAt: 0, resume: true } : null;
        }
        return { ep: episodes[index], startAt: latest.pos, resume: true };
    }, [progress, episodes, detail.id]);

    // The episode the page is about: the one picked in the list (kept by season and episode
    // number, so it survives switching to another copy of the series), else where to pick up
    const [picked, setPicked] = useState(detail.focusEp || null);
    const focus = useMemo(() => {
        const ep = picked && episodes.find((e) => String(e.season) === String(picked.season) && String(e.episode) === String(picked.episode));
        if (!ep) return upNext;
        const entry = progress[vodKey('episode', ep.id)];
        const startAt = entry && entry.pos > 30 && progressFraction(entry) < WATCHED_AT ? entry.pos : 0;
        return { ep, startAt, resume: startAt > 0, picked: true };
    }, [picked, episodes, progress, upNext]);
    const focusEp = focus?.ep;

    // Open on the season of that episode
    useEffect(() => {
        if (!info || season != null) return;
        setSeason(focusEp?.season ?? info.seasons[0]?.number ?? null);
    }, [info, focusEp, season]);

    const current = info?.seasons.find((s) => s.number === season) || info?.seasons[0];
    // Which file of the episode to play, when there are several (Silo, PenguPlay): one picked for
    // it here, else the resolution picked earlier on this page, else the one this browser plays
    // best (judged from the episode's full file details: its audio decides as much as its video).
    // The resolution carries over to other episodes played from here.
    const [pickedQuality, setQuality] = useState(null);
    // { season, episode, fileId }: picked here, or in the version menu before switching here (for
    // the episode shown then; by number, as each copy has its own episode ids)
    const [pickedFile, setPickedFile] = usePerCopy(detail, detail.pickedFileId && detail.focusEp
        ? { season: detail.focusEp.season, episode: detail.focusEp.episode, fileId: detail.pickedFileId }
        : null);
    const epFiles = useFiles(detail, 'episode', focusEp?.id);
    const pickedHere = pickedFile && focusEp && String(pickedFile.season) === String(focusEp.season) && String(pickedFile.episode) === String(focusEp.episode);
    const chosenFile = (pickedHere && epFiles.files.find((f) => f.fileId === pickedFile.fileId))
        || (pickedQuality && defaultFile(epFiles.files.filter((f) => f.resolution === pickedQuality)))
        || defaultFile(epFiles.files);
    const quality = pickedQuality || chosenFile?.resolution || episodeFile(focusEp, null)?.resolution || null;
    const focusFile = chosenFile || episodeFile(focusEp, quality);
    const focusExt = focusFile?.ext || focusEp?.ext;
    const pickFile = (fileId) => {
        const f = epFiles.files.find((x) => x.fileId === fileId);
        setPickedFile({ season: focusEp?.season, episode: focusEp?.episode, fileId });
        if (f?.resolution) setQuality(f.resolution);
    };
    // Subtitle languages from that episode; the choice applies to any episode played from here
    const remoteEpInfo = useFileInfo(detail, 'episode', epFiles.supported ? null : focusEp?.id, focusExt);
    const epFileInfo = epFiles.supported
        ? { info: focusFile?.info || null, loading: epFiles.loading }
        : remoteEpInfo;
    const playCheck = useMemo(() => (epFiles.supported && focusFile ? fileCheck({ ...focusFile, ext: focusExt }) : checkPlayability(epFileInfo.info, focusExt)),
        [epFiles.supported, focusFile, epFileInfo.info, focusExt]);
    const { allowed: canPlay, playAnyway } = usePlayAllowed(playCheck, `${detail.source}|${focusEp?.id}|${focusFile?.fileId || ''}`);
    const [subtitle, setSubtitle] = useState(null);
    const subtitleChoices = useSubtitleChoices(focusEp ? episodeItem(series, focusEp, 0, null, quality, chosenFile) : null, epFileInfo.info?.subtitles);
    const noStreams = detail.source === STREMIO && !!focusEp && !epFiles.loading && !epFiles.files.length;
    const item = { type: 'series', id: detail.id, source: detail.source, name: series.name, poster: series.poster, year: info?.year, rating: info?.rating, tmdb: detail.tmdb, imdb: detail.imdb || info?.imdb || null };
    const playFocus = (startAt) => playVod(episodeItem(series, focusEp, startAt, subtitle, quality, chosenFile));

    // Picking an episode in the list shows it at the top, with its files and subtitles
    const scroller = useRef(null);
    const selectEpisode = (ep) => {
        setPicked({ season: ep.season, episode: ep.episode });
        scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });
    };
    const epLabel = focusEp && `S${focusEp.season}:E${focusEp.episode}`;

    return (
        <div ref={scroller} className="h-full overflow-y-auto custom-scrollbar">
            <Hero
                detail={detail}
                info={look}
                facts={[look?.year, info && `${info.seasons.length} ${info.seasons.length === 1 ? 'season' : 'seasons'}`, look?.rating && <RatingBadge rating={look.rating} />]}
                badges={qualityBadges(null, detail.name)}
                actions={(
                    <>
                        {focus && (
                            <ActionButton primary icon={Play} onClick={() => playFocus(focus.startAt)} disabled={epFiles.loading || noStreams || !canPlay}>
                                {focus.resume ? (focus.picked ? `Resume ${epLabel} from ${formatClock(focus.startAt)}` : `Continue ${epLabel}`) : `Play ${epLabel}`}
                            </ActionButton>
                        )}
                        {focus?.picked && focus.resume && <ActionButton icon={RotateCcw} onClick={() => playFocus(0)} disabled={!canPlay}>Start over</ActionButton>}
                        <VersionPicker
                            detail={detail}
                            files={epFiles.files}
                            file={focusFile}
                            onPickFile={pickFile}
                            carry={focusEp ? { focusEp: { season: focusEp.season, episode: focusEp.episode } } : null}
                            currentInfo={epFiles.supported ? null : epFileInfo.info}
                        />
                        <SubtitlePicker subtitles={subtitleChoices} value={subtitle} onChange={setSubtitle} pending={!!focusEp && epFileInfo.loading && !noStreams} />
                        <IconActions>
                            <ListButton item={item} />
                            <TrailerButton id={look?.trailer} />
                        </IconActions>
                    </>
                )}
                notice={focus && (
                    <>
                        <AddonStreamsNotice detail={detail} type="episode" id={focusEp.id} files={epFiles} />
                        {!noStreams && (
                            <PlayNotice
                                check={canPlay ? null : playCheck}
                                playAnyway={playAnyway}
                                detail={detail}
                                type="episode"
                                id={focusEp.id}
                                ext={focusExt}
                                fileId={focusFile?.fileId}
                                title={`${series.name} ${epLabel}`}
                            />
                        )}
                    </>
                )}
                extra={focus && !error && (
                    <div className="mt-6 max-w-3xl pt-5 border-t border-white/10">
                        <p className="text-xs font-semibold uppercase tracking-wider text-white/60">
                            {focus.picked ? 'Selected episode' : focus.resume ? 'Up next' : 'First episode'}
                        </p>
                        <p className="mt-1 text-base font-semibold text-white">{epLabel} · {focusEp.title}</p>
                        {formatDuration(focusEp.durationSecs || epFileInfo.info?.durationSecs) && (
                            <p className="mt-0.5 text-sm text-white/65">{formatDuration(focusEp.durationSecs || epFileInfo.info?.durationSecs)}</p>
                        )}
                        {focusEp.plot && <p className="mt-2 text-sm leading-relaxed text-white/85 line-clamp-3">{focusEp.plot}</p>}
                        {!noStreams && (
                            <FileFacts
                                detail={detail} type="episode" id={focusEp.id} ext={focusExt} fileId={focusFile?.fileId} fileInfo={epFileInfo}
                                external={canPlay && externalFor(detail, 'episode', focusEp.id, focusExt, focusFile?.fileId, `${series.name} ${epLabel}`)}
                            />
                        )}
                    </div>
                )}
            />

            {info && info.seasons.length === 0 && <p className="px-4 sm:px-8 pb-10 text-sm text-tv-muted">No episodes available yet.</p>}

            {current && (
                <section className="px-4 sm:px-8 pb-12" aria-label="Episodes">
                    <div className="flex items-center gap-3 mb-4">
                    {/* Season picker */}
                    <div role="tablist" aria-label="Season" className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar min-w-0 flex-1">
                        {info.seasons.map((s) => (
                            <button
                                key={s.number}
                                role="tab"
                                aria-selected={s.number === current.number}
                                onClick={() => setSeason(s.number)}
                                className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition ${s.number === current.number
                                    ? 'bg-tv-accent text-tv-on-accent'
                                    : 'bg-tv-surface border border-tv-border text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                            >
                                {s.name}
                            </button>
                        ))}
                    </div>
                    {(() => {
                        const seasonWatched = current.episodes.length > 0
                            && current.episodes.every((ep) => progressFraction(progress[vodKey('episode', ep.id)]) >= WATCHED_AT);
                        return (
                            <button
                                onClick={() => (seasonWatched
                                    ? markUnwatched(current.episodes.map((ep) => vodKey('episode', ep.id)))
                                    : markWatched(current.episodes.map((ep) => episodeItem(series, ep, 0, null, quality))))}
                                className="flex-shrink-0 mb-2 inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-medium text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                            >
                                {seasonWatched ? <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" /> : <Circle size={15} aria-hidden="true" />}
                                <span className="hidden sm:inline">{seasonWatched ? 'Season watched' : 'Mark season watched'}</span>
                            </button>
                        );
                    })()}
                    </div>

                    <ol className="space-y-2">
                        {current.episodes.map((ep) => {
                            const entry = progress[vodKey('episode', ep.id)];
                            const fraction = progressFraction(entry);
                            const resumeAt = entry && fraction < WATCHED_AT ? entry.pos : 0;
                            const isFocus = focusEp?.id === ep.id;
                            return (
                                <li key={ep.id} className="relative">
                                    <button
                                        onClick={() => selectEpisode(ep)}
                                        aria-current={isFocus ? 'true' : undefined}
                                        aria-label={`S${ep.season}:E${ep.episode} ${ep.title}: show details`}
                                        className={`group w-full flex gap-4 p-3 pr-12 rounded-xl text-left transition ${isFocus ? 'bg-tv-accent/10 ring-1 ring-tv-accent/40' : 'hover:bg-tv-surface'}`}
                                    >
                                        <div className="relative w-32 sm:w-44 aspect-video flex-shrink-0 rounded-lg overflow-hidden ring-1 ring-tv-border">
                                            <Poster src={posterThumb(ep.image || series.backdrop || series.poster, 'w300')} className="absolute inset-0" iconSize={20} />
                                            {fraction > 0 && (
                                                <div className="absolute left-0 right-0 bottom-0 h-1 bg-black/50"><div className="h-full bg-tv-accent-media" style={{ width: `${fraction * 100}%` }} /></div>
                                            )}
                                        </div>
                                        <div className="min-w-0 flex-1 py-0.5">
                                            <div className="flex items-baseline gap-3">
                                                <p className="text-sm sm:text-[0.9375rem] font-semibold text-tv-text truncate group-hover:text-tv-accent-fg">
                                                    {ep.episode}. {ep.title}
                                                </p>
                                                <span className="ml-auto text-xs text-tv-subtle flex-shrink-0 tabular-nums">
                                                    {fraction >= WATCHED_AT
                                                        ? <span className="inline-flex items-center gap-1 text-emerald-500"><CheckCircle2 size={13} aria-hidden="true" />Watched</span>
                                                        : resumeAt ? `${formatClock(Math.max(0, entry.dur - entry.pos))} left` : formatDuration(ep.durationSecs)}
                                                </span>
                                            </div>
                                            {ep.plot && <p className="mt-1 text-xs sm:text-sm text-tv-muted line-clamp-2">{ep.plot}</p>}
                                        </div>
                                    </button>
                                    <button
                                        onClick={() => (fraction >= WATCHED_AT
                                            ? markUnwatched([vodKey('episode', ep.id)])
                                            : markWatched([episodeItem(series, ep, 0, null, quality)]))}
                                        aria-label={fraction >= WATCHED_AT ? `Mark episode ${ep.episode} as not watched` : `Mark episode ${ep.episode} as watched`}
                                        aria-pressed={fraction >= WATCHED_AT}
                                        title={fraction >= WATCHED_AT ? 'Mark as not watched' : 'Mark as watched'}
                                        className={`absolute right-2 bottom-12 w-9 h-9 flex items-center justify-center rounded-full hover:bg-tv-hover transition ${fraction >= WATCHED_AT ? 'text-emerald-500' : 'text-tv-muted hover:text-tv-text'}`}
                                    >
                                        {fraction >= WATCHED_AT ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                                    </button>
                                    <button
                                        onClick={() => { const f = episodeFile(ep, quality); startDownload(detail, 'episode', ep.id, f?.ext || ep.ext, f?.fileId); }}
                                        aria-label={`Download episode ${ep.episode}`}
                                        title="Download this episode"
                                        className="absolute right-2 bottom-3 w-9 h-9 flex items-center justify-center rounded-full text-tv-muted hover:text-tv-text hover:bg-tv-hover transition"
                                    >
                                        <Download size={16} />
                                    </button>
                                </li>
                            );
                        })}
                    </ol>
                </section>
            )}
            <LoadState loading={loading} error={error} retry={retry} />
            <MoreLikeThis detail={detail} />
        </div>
    );
};

/** One page per title, kept as you switch between its copies (switchVersion keeps `versions`). */
const titlePageKey = (detail) => {
    const first = detail.versions?.[0] || detail;
    return `${detail.type}:${first.source || 'xtream'}:${first.id}`;
};

const VodDetail = ({ detail }) => (detail.type === 'movie'
    ? <MovieDetail key={titlePageKey(detail)} detail={detail} />
    : <SeriesDetail key={titlePageKey(detail)} detail={detail} />);

export default VodDetail;
