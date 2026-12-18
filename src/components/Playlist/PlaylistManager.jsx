import React, { useState, useEffect, useId, useMemo, useCallback, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { xtreamXmltvUrl } from '../../utils/xtreamClient';
import Playlists, { AddPlaylistForm } from './Playlists';
import { Field, ErrorBox, PrimaryButton, StatusBadge, CheckAgainButton } from './formParts';
import { signIn as signInJellyfin, signOut as signOutJellyfin } from '../../utils/jellyfinClient';
import { signIn as signInSilo, signOut as signOutSilo } from '../../utils/siloClient';
import { SERVER_KINDS, forgetSavedCatalogs, checkServer } from '../../utils/vodSources';
import { fetchAddon, configureUrl, usedResources, addonHost, manifestUrlOf } from '../../utils/stremio';
import { allRows, defaultRowIds, mdblistSlug, mdblistEntries, mdblistTitle, regionOf, testTmdbKey, useSiteTmdb } from '../../utils/discovery';
import { useVodStore, useVodAvailable, serversOn } from '../../store/useVodStore';
import { BETTER_POSTERS_DEFAULTS, RATING_SOURCES, betterPosterUrl } from '../../utils/betterPosters';
import { loadEPG, formatEpgProgress } from '../../utils/xmltvParser';
import { matcher } from '../../utils/searchMatch';
import EpgSweep from '../Shared/EpgSweep';
import ScrollRow from '../Shared/ScrollRow';
import { useSections } from '../Layout/sections';
import { flushPersistStorage, requestPersistentStorage, isStoragePersistent } from '../../utils/idbStorage';
import { httpsOnly, defaultScheme, isInsecureUrl, insecureUrlMessage, withScheme } from '../../utils/urlPolicy';
import { LOOKS, THEMES, THEME_PREVIEW, ACCENTS, UI_SCALES } from '../../theme';
import {
    Plus, Globe, Loader2, Server, User, Lock, ArrowLeft, Trash2, RefreshCw, Clock, Monitor, Check, Palette, ListVideo,
    CalendarClock, Database, Settings, Clapperboard, History, ShieldCheck, HardDrive, X as XIcon, Eye, EyeOff, Search, GripVertical,
    ChevronUp, ChevronDown, ArrowUpToLine, RotateCcw, KeyRound, Sparkles, ExternalLink, Image as ImageIcon, Puzzle, Settings2
} from 'lucide-react';

/* ---------- Small building blocks ---------- */

const Section = ({ id, icon: Icon, title, description, compact, children }) => (
    <section id={id} className={`scroll-mt-[calc(4.25rem+var(--top-h))] bg-tv-surface border border-tv-border rounded-2xl shadow-sm ${compact ? 'px-5 py-4' : 'p-5 sm:p-6'}`}>
        <div className={`flex items-start gap-3 ${compact ? 'mb-2' : 'mb-5'}`}>
            <div className={`${compact ? 'p-1.5' : 'p-2'} rounded-lg bg-tv-accent/15 text-tv-accent-fg flex-shrink-0`}>
                <Icon size={compact ? 18 : 20} aria-hidden="true" />
            </div>
            <div className="min-w-0">
                <h2 className={`${compact ? 'text-base' : 'text-lg'} font-semibold text-tv-text`}>{title}</h2>
                {description && <p className={`${compact ? 'text-xs' : 'text-sm'} text-tv-muted mt-0.5`}>{description}</p>}
            </div>
        </div>
        {children}
    </section>
);

/* ---------- Appearance ---------- */

const ThemePreview = ({ id }) => {
    if (id === 'system') {
        const d = THEME_PREVIEW.dark, l = THEME_PREVIEW.light;
        return (
            <div className="relative h-14 rounded-md overflow-hidden border border-tv-border">
                <div className="absolute inset-0" style={{ background: l.bg }} />
                <div className="absolute inset-0" style={{ background: d.bg, clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }} />
                <div className="absolute left-2 top-2 w-6 h-1.5 rounded-full" style={{ background: l.text }} />
                <div className="absolute right-2 bottom-2 w-6 h-1.5 rounded-full" style={{ background: d.text }} />
            </div>
        );
    }
    const c = THEME_PREVIEW[id];
    return (
        <div className="h-14 rounded-md overflow-hidden border border-tv-border flex" style={{ background: c.bg }}>
            <div className="w-1/3 h-full p-1.5 space-y-1" style={{ background: c.surface }}>
                <div className="h-1.5 rounded-full bg-tv-accent" />
                <div className="h-1 rounded-full" style={{ background: c.muted }} />
                <div className="h-1 rounded-full" style={{ background: c.muted }} />
            </div>
            <div className="flex-1 p-1.5 space-y-1">
                <div className="h-1.5 w-3/4 rounded-full" style={{ background: c.text }} />
                <div className="h-1 w-1/2 rounded-full" style={{ background: c.muted }} />
            </div>
        </div>
    );
};

/** A little window in each style: bars attached to its edges, or floating over a colourful page. */
const LookPreview = ({ id }) => {
    const glass = id === 'apple';
    const bar = glass ? 'bg-white/30 ring-1 ring-white/50 rounded-full backdrop-blur-sm' : 'bg-tv-hover';
    return (
        <div className="relative h-20 rounded-md overflow-hidden border border-tv-border bg-tv-bg" aria-hidden="true">
            <div className={`absolute grid grid-cols-4 gap-1.5 ${glass ? 'inset-0 p-1.5' : 'top-5 bottom-4 right-0 left-[24%] p-1.5'}`}>
                {['bg-sky-600', 'bg-fuchsia-700', 'bg-amber-600', 'bg-emerald-700'].map((c) => <span key={c} className={`rounded ${c} ${glass ? '' : 'opacity-80'}`} />)}
            </div>
            <span className={`absolute ${bar} ${glass ? 'top-1.5 left-1/4 right-1/4 h-3' : 'top-0 inset-x-0 h-4'}`} />
            <span className={`absolute ${glass ? 'bg-white/30 ring-1 ring-white/50 rounded-lg backdrop-blur-sm left-1.5 top-6 bottom-6 w-[19%]' : 'bg-tv-field left-0 top-4 bottom-3 w-[22%]'}`} />
            <span className={`absolute ${bar} ${glass ? 'bottom-1.5 inset-x-1.5 h-3' : 'bottom-0 inset-x-0 h-3'}`} />
        </div>
    );
};

const AppearanceSettings = () => {
    const { look, theme, accent, uiScale, setAppearance } = useStore(useShallow((s) => ({
        look: s.look, theme: s.theme, accent: s.accent, uiScale: s.uiScale, setAppearance: s.setAppearance,
    })));

    return (
        <div className="space-y-6">
            <div>
                <h3 id="look-label" className="text-sm font-medium text-tv-muted mb-2">Style</h3>
                <div role="radiogroup" aria-labelledby="look-label" className="grid grid-cols-2 gap-3 max-w-md">
                    {LOOKS.map((l) => {
                        const selected = look === l.id;
                        return (
                            <button
                                key={l.id}
                                role="radio"
                                aria-checked={selected}
                                aria-label={`${l.label} style: ${l.description}`}
                                onClick={() => setAppearance({ look: l.id })}
                                className={`text-left p-2.5 rounded-xl border-2 transition ${selected ? 'border-tv-accent bg-tv-accent/10' : 'border-tv-border hover:border-tv-subtle'}`}
                            >
                                <LookPreview id={l.id} />
                                <div className="flex items-center justify-between mt-2">
                                    <span className="text-sm font-medium text-tv-text">{l.label}</span>
                                    {selected && <Check size={16} className="text-tv-accent-fg" aria-hidden="true" />}
                                </div>
                                <span className="text-xs text-tv-subtle">{l.description}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div>
                <h3 id="theme-label" className="text-sm font-medium text-tv-muted mb-2">Theme</h3>
                <div role="radiogroup" aria-labelledby="theme-label" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                    {THEMES.map((t) => {
                        const selected = theme === t.id;
                        return (
                            <button
                                key={t.id}
                                role="radio"
                                aria-checked={selected}
                                aria-label={`${t.label} theme: ${t.description}`}
                                onClick={() => setAppearance({ theme: t.id })}
                                className={`text-left p-2.5 rounded-xl border-2 transition ${selected ? 'border-tv-accent bg-tv-accent/10' : 'border-tv-border hover:border-tv-subtle'}`}
                            >
                                <ThemePreview id={t.id} />
                                <div className="flex items-center justify-between mt-2">
                                    <span className="text-sm font-medium text-tv-text">{t.label}</span>
                                    {selected && <Check size={16} className="text-tv-accent-fg" aria-hidden="true" />}
                                </div>
                                <span className="text-xs text-tv-subtle">{t.description}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            <div>
                <h3 id="accent-label" className="text-sm font-medium text-tv-muted mb-2">Accent color</h3>
                <div role="radiogroup" aria-labelledby="accent-label" className="flex flex-wrap gap-3">
                    {ACCENTS.map((a) => {
                        const selected = accent === a.id;
                        return (
                            <button
                                key={a.id}
                                role="radio"
                                aria-checked={selected}
                                aria-label={a.label}
                                title={a.label}
                                onClick={() => setAppearance({ accent: a.id })}
                                className={`w-10 h-10 rounded-full flex items-center justify-center transition ring-offset-2 ring-offset-tv-surface ${selected ? 'ring-2 ring-tv-text' : 'hover:scale-110'}`}
                                style={{ background: a.swatch }}
                            >
                                {selected && <Check size={18} className={a.id === 'neutral' ? 'text-white mix-blend-difference' : 'text-white'} aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div>
                <h3 id="size-label" className="text-sm font-medium text-tv-muted mb-2">Interface size</h3>
                <div role="radiogroup" aria-labelledby="size-label" className="grid grid-cols-2 sm:grid-cols-5 gap-1 bg-tv-field border border-tv-border p-1 rounded-lg">
                    {UI_SCALES.map((s) => {
                        const selected = uiScale === s.id;
                        return (
                            <button
                                key={s.id}
                                role="radio"
                                aria-checked={selected}
                                onClick={() => setAppearance({ uiScale: s.id })}
                                className={`py-2 px-3 rounded-md text-sm font-medium transition ${selected ? 'bg-tv-accent text-tv-on-accent shadow-sm' : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                            >
                                {s.label}
                            </button>
                        );
                    })}
                </div>
                <p className="text-xs text-tv-subtle mt-1.5">Larger sizes are easier to read from a distance, e.g. on a TV.</p>
            </div>
        </div>
    );
};

/* ---------- Storage ---------- */

/** Whether the browser has agreed to keep this site's data, with a button to ask again. */
const StorageStatus = () => {
    const [persistent, setPersistent] = useState(null);
    const [declined, setDeclined] = useState(false);
    useEffect(() => { isStoragePersistent().then(setPersistent); }, []);
    const ask = () => requestPersistentStorage().then((granted) => {
        setPersistent(granted);
        setDeclined(!granted);
    });
    if (persistent === null) return null;
    return (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-tv-border">
            <p className="text-sm text-tv-muted flex items-start gap-2 max-w-md">
                <ShieldCheck size={16} className={`flex-shrink-0 mt-0.5 ${persistent ? 'text-emerald-500' : 'text-tv-subtle'}`} aria-hidden="true" />
                <span>
                    {persistent
                        ? 'Saved permanently: the browser won\'t clear your channels, favorites and history on its own.'
                        : 'The browser may clear saved data if the device runs low on space.'}
                    {declined && (
                        <span className="block text-xs text-tv-subtle mt-1">
                            The browser said no for now. It usually agrees once TVWebplayer is bookmarked, installed as an app, or used regularly. Try again later.
                        </span>
                    )}
                </span>
            </p>
            {!persistent && (
                <button
                    onClick={ask}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                >
                    <ShieldCheck size={16} aria-hidden="true" />
                    Keep my data
                </button>
            )}
        </div>
    );
};

/* ---------- Media servers ---------- */

/** Whether a media server works, checked when Settings opens and when it's turned on: { result, loading, checkedAt, reload }. */
const useServerStatus = (id, on) => {
    const [state, setState] = useState({ result: null, loading: on, checkedAt: null });
    const latest = useRef(0); // only the last check asked for counts
    const reload = useCallback(async () => {
        const check = ++latest.current;
        setState((s) => ({ ...s, loading: true }));
        // As saved now: Silo's sign-in tokens change while the page is open
        const server = useVodStore.getState().mediaServers.find((x) => x.id === id);
        const result = server ? await checkServer(server) : null;
        if (check === latest.current) setState({ result, loading: false, checkedAt: Date.now() });
    }, [id]);
    useEffect(() => {
        if (on) reload();
        else setState({ result: null, loading: false, checkedAt: null });
        return () => { latest.current += 1; };
    }, [on, reload]);
    return { ...state, reload };
};

const SERVER_STATUS = { ok: ['good', 'Working'], signin: ['warn', 'Sign-in needed'], down: ['bad', 'Not responding'] };

const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };

/** One media server: its status light, the switch that turns it on or off, and remove. */
const ServerRow = ({ server, onToggle, onRemove }) => {
    const on = !server.off;
    const { result, loading, checkedAt, reload } = useServerStatus(server.id, on);
    const [tone, statusName] = !on ? ['off', 'Off'] : SERVER_STATUS[result?.status] || ['off', 'Checking…'];
    return (
        <li className="flex items-center gap-3 p-3 rounded-xl bg-tv-field border border-tv-border">
            <HardDrive size={18} className={`flex-shrink-0 ${on ? 'text-tv-accent-fg' : 'text-tv-subtle'}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <p className={`text-sm font-medium truncate ${on ? 'text-tv-text' : 'text-tv-muted'}`}>{server.name}</p>
                    <span className="inline-flex items-center gap-1">
                        <span role="status"><StatusBadge tone={tone}>{statusName}</StatusBadge></span>
                        {on && <CheckAgainButton label={`Check ${server.name} again`} what="Server" checkedAt={checkedAt} loading={loading} onClick={reload} />}
                    </span>
                </div>
                <p className="mt-0.5 text-xs text-tv-subtle truncate">
                    {SERVER_KINDS[server.kind]} · {hostOf(server.url)} · {server.userName}{server.profileName ? ` (${server.profileName})` : ''}
                </p>
                {on && result?.message && <p className={`mt-1 text-xs ${tone === 'warn' ? 'text-amber-500' : 'text-tv-danger'}`}>{result.message}</p>}
            </div>
            <SwitchButton
                checked={on}
                onChange={onToggle}
                label={`Use ${server.name}`}
                title={on ? 'Turn off: hides its movies and series, keeps the sign-in' : 'Turn on'}
            />
            <button
                onClick={onRemove}
                aria-label={`Remove ${server.name}`}
                title="Remove"
                className="p-2 rounded-lg text-tv-muted hover:text-tv-danger hover:bg-tv-hover transition"
            >
                <XIcon size={16} />
            </button>
        </li>
    );
};

const MediaServers = () => {
    const { servers, addMediaServer, removeMediaServer, setMediaServerOn } = useVodStore(useShallow((s) => ({
        servers: s.mediaServers, addMediaServer: s.addMediaServer, removeMediaServer: s.removeMediaServer, setMediaServerOn: s.setMediaServerOn,
    })));
    const [kind, setKind] = useState('silo');
    const [form, setForm] = useState({ url: '', user: '', pass: '', pin: '' });
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState(null);
    const [open, setOpen] = useState(false);
    const [pinFor, setPinFor] = useState(null); // the Silo profile that asked for a PIN

    // A different server or account may pick a different profile, so ask for its PIN afresh
    const edit = (patch) => {
        if ('url' in patch || 'user' in patch) {
            setPinFor(null);
            patch = { ...patch, pin: '' };
        }
        setForm((f) => ({ ...f, ...patch }));
    };
    const close = () => {
        setOpen(false);
        setError(null);
        setPinFor(null);
        setForm((f) => ({ ...f, pin: '' }));
    };

    const add = async () => {
        const serverUrl = withScheme(form.url);
        if (!serverUrl || !form.user) return;
        if (serverUrl !== form.url) setForm((f) => ({ ...f, url: serverUrl }));
        if (httpsOnly && isInsecureUrl(serverUrl)) {
            setError(insecureUrlMessage('The server address'));
            return;
        }
        setAdding(true);
        setError(null);
        try {
            const result = kind === 'silo'
                ? await signInSilo(serverUrl, form.user, form.pass, pinFor ? form.pin : undefined)
                : await signInJellyfin(serverUrl, form.user, form.pass);
            const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
            addMediaServer({ id, kind, ...result });
            setForm({ url: '', user: '', pass: '', pin: '' });
            setPinFor(null);
            setOpen(false);
        } catch (err) {
            if (err.code === 'pin_required') {
                // Not a failure: show the PIN field and let them carry on
                setPinFor(err.profileName);
                setError(null);
            } else {
                if (err.code === 'pin_wrong' || err.code === 'pin_locked') setForm((f) => ({ ...f, pin: '' }));
                setError(err.message || 'Sign-in failed');
            }
        } finally {
            setAdding(false);
        }
    };

    const remove = (server) => {
        if (!confirm(`Remove ${server.name}? Its movies and series disappear from TVWebplayer (nothing changes on the server).`)) return;
        (server.kind === 'silo' && server.accessToken ? signOutSilo : signOutJellyfin)(server);
        if (server.kind === 'silo') forgetSavedCatalogs(server);
        removeMediaServer(server.id);
    };

    return (
        <div className="space-y-4">
            {servers.length > 0 && (
                <ul className="space-y-2">
                    {servers.map((server) => (
                        <ServerRow
                            key={server.id}
                            server={server}
                            onToggle={(on) => setMediaServerOn(server.id, on)}
                            onRemove={() => remove(server)}
                        />
                    ))}
                </ul>
            )}

            {!open ? (
                <button
                    onClick={() => setOpen(true)}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                >
                    <Plus size={16} aria-hidden="true" />
                    Add a media server
                </button>
            ) : (
                <form onSubmit={(e) => { e.preventDefault(); add(); }} className="space-y-4 p-4 rounded-xl border border-tv-border">
                    <div role="radiogroup" aria-label="Server type" className="grid grid-cols-2 gap-1 bg-tv-field border border-tv-border p-1 rounded-lg">
                        {Object.entries(SERVER_KINDS).map(([id, label]) => (
                            <button
                                key={id}
                                type="button"
                                role="radio"
                                aria-checked={kind === id}
                                onClick={() => { setKind(id); setPinFor(null); }}
                                className={`py-2 rounded-md text-sm font-medium transition ${kind === id ? 'bg-tv-accent text-tv-on-accent shadow-sm' : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <Field
                        label="Server address"
                        hint={kind === 'silo'
                            ? 'The address you open Silo at in a browser, e.g. https://silo.example.com.'
                            : 'The address you open Jellyfin at, e.g. https://media.example.com or https://192.168.1.20:8920.'}
                        icon={Server}
                        type="url"
                        inputMode="url"
                        autoComplete="url"
                        value={form.url}
                        onChange={(e) => edit({ url: e.target.value })}
                        placeholder={kind === 'silo' ? `${defaultScheme}silo.example.com` : `${defaultScheme}jellyfin.example.com`}
                        required
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field
                            label="Username"
                            hint={kind === 'jellyfin' ? 'Uses the Main profile when your server needs one. For another, add it after #, e.g. alex#Kids.' : undefined}
                            icon={User}
                            autoComplete="username"
                            value={form.user}
                            onChange={(e) => edit({ user: e.target.value })}
                            placeholder="Username"
                            required
                        />
                        <Field label="Password" icon={Lock} type="password" autoComplete="current-password" value={form.pass} onChange={(e) => edit({ pass: e.target.value })} placeholder="Password" />
                    </div>
                    {kind === 'silo' && pinFor && (
                        <Field
                            label={`PIN for the "${pinFor}" profile`}
                            hint="This profile is locked with a PIN. Silo locks it for five minutes after five wrong tries. To use another profile, add it after #, e.g. alex#Kids."
                            icon={KeyRound}
                            type="password"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={72}
                            value={form.pin}
                            onChange={(e) => edit({ pin: e.target.value })}
                            placeholder="PIN"
                            autoFocus
                            required
                        />
                    )}
                    {error && <ErrorBox>{error}</ErrorBox>}
                    <div className="flex gap-2">
                        <PrimaryButton loading={adding} loadingText={pinFor ? 'Checking PIN…' : 'Signing in…'} icon={Plus}>Add server</PrimaryButton>
                        <button
                            type="button"
                            onClick={close}
                            className="px-4 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium"
                        >
                            Cancel
                        </button>
                    </div>
                    <p className="text-xs text-tv-subtle">Only a sign-in token is saved in this browser, not your password{kind === 'silo' ? ' or PIN' : ''}.</p>
                </form>
            )}
        </div>
    );
};

/* ---------- Stremio addons ---------- */

const OPENSUBTITLES_URL = 'https://opensubtitles-v3.strem.io/manifest.json';
const RESOURCE_NAMES = { stream: 'Streams', subtitles: 'Subtitles' };

/** Stremio's own addons, offered with one click until added. */
const SUGGESTED_ADDONS = [
    { url: OPENSUBTITLES_URL, name: 'OpenSubtitles v3', what: 'subtitles' },
];

/**
 * Stremio addons, added by their manifest link: their streams are sources on movie and episode
 * pages, their subtitles are in the player (see utils/stremio.js). Asked in the order listed.
 */
const StremioAddons = () => {
    const { addons, addStremioAddon, removeStremioAddon, moveStremioAddon } = useVodStore(useShallow((s) => ({
        addons: s.stremioAddons, addStremioAddon: s.addStremioAddon, removeStremioAddon: s.removeStremioAddon,
        moveStremioAddon: s.moveStremioAddon,
    })));
    const [text, setText] = useState('');
    const [state, setState] = useState({ adding: null, error: null, configure: null });
    const [refreshing, setRefreshing] = useState(null);
    const iconButton = 'p-1.5 rounded-md text-tv-subtle hover:text-tv-text hover:bg-tv-hover disabled:opacity-30 disabled:hover:bg-transparent';

    const install = async (link) => {
        if (!String(link || '').trim()) return;
        setState({ adding: link, error: null, configure: null });
        try {
            const addon = await fetchAddon(link);
            if (addon.configurationRequired) {
                setState({ adding: null, error: `${addon.name} needs setting up first. Open its setup page, then paste the link it gives you here.`, configure: configureUrl(addon) });
                return;
            }
            if (!usedResources(addon).length) throw new Error(`${addon.name} has nothing TVWebplayer uses: no streams or subtitles for movies or series. Catalogs come from your TMDB and MDBList rows instead.`);
            const existing = addons.find((a) => a.id === addon.id);
            if (existing?.url === addon.url) throw new Error(`${addon.name} is already added.`);
            if (existing && !confirm(`${addon.name} is already added. Replace it with this one? Its settings may be different.`)) {
                setState({ adding: null, error: null, configure: null });
                return;
            }
            addStremioAddon(addon);
            if (link === text) setText('');
            setState({ adding: null, error: null, configure: null });
        } catch (err) {
            setState({ adding: null, error: err.message || 'Couldn’t add that addon', configure: null });
        }
    };

    // Reads the manifest again: an addon's catalogs or settings may have changed
    const refresh = async (addon) => {
        setRefreshing(addon.id);
        setState({ adding: null, error: null, configure: null });
        try {
            const fresh = await fetchAddon(addon.url);
            addStremioAddon(fresh);
        } catch (err) {
            setState({ adding: null, error: `${addon.name}: ${err.message}`, configure: null });
        } finally {
            setRefreshing(null);
        }
    };

    const remove = (addon) => {
        if (!confirm(`Remove ${addon.name}? Its streams and subtitles disappear from TVWebplayer.`)) return;
        removeStremioAddon(addon.id);
    };

    const installed = new Set(addons.map((a) => manifestUrlOf(a.url)));
    const suggestions = SUGGESTED_ADDONS.filter((s) => !installed.has(s.url) && !addons.some((a) => a.name === s.name));

    return (
        <div className="space-y-4">
            {addons.length > 0 && (
                <ul className="space-y-2">
                    {addons.map((addon, i) => {
                        const used = usedResources(addon);
                        return (
                            <li key={addon.id} className="flex items-start gap-3 p-3 rounded-xl bg-tv-field border border-tv-border">
                                {addon.logo
                                    ? <img src={addon.logo} alt="" loading="lazy" className="w-9 h-9 rounded-lg object-contain flex-shrink-0" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                                    : <div className="w-9 h-9 rounded-lg bg-tv-accent/15 text-tv-accent-fg flex items-center justify-center flex-shrink-0"><Puzzle size={18} aria-hidden="true" /></div>}
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium text-tv-text truncate">
                                        {addon.name}
                                        {addon.version && <span className="font-normal text-tv-subtle"> · v{addon.version}</span>}
                                    </p>
                                    <p className="text-xs text-tv-subtle truncate">{addonHost(addon)}</p>
                                    {addon.description && <p className="mt-1 text-xs text-tv-muted line-clamp-2">{addon.description}</p>}
                                    <div className="mt-1.5 flex flex-wrap gap-1">
                                        {used.map((r) => (
                                            <span key={r} className="px-1.5 py-0.5 rounded bg-tv-accent/15 text-tv-accent-fg text-[0.6875rem] font-semibold">
                                                {RESOURCE_NAMES[r]}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                                <div className="flex items-center flex-shrink-0 -mr-1">
                                    <button onClick={() => moveStremioAddon(i, i - 1)} disabled={i === 0} aria-label={`Move ${addon.name} up`} title="Move up" className={iconButton}><ChevronUp size={15} /></button>
                                    <button onClick={() => moveStremioAddon(i, i + 1)} disabled={i === addons.length - 1} aria-label={`Move ${addon.name} down`} title="Move down" className={iconButton}><ChevronDown size={15} /></button>
                                    {addon.configurable && (
                                        <a href={configureUrl(addon)} target="_blank" rel="noreferrer" aria-label={`Set up ${addon.name} (opens its page)`} title="Set up (opens the addon's page)" className={iconButton}>
                                            <Settings2 size={15} />
                                        </a>
                                    )}
                                    <button onClick={() => refresh(addon)} disabled={!!refreshing} aria-label={`Update ${addon.name}`} title="Update (read its manifest again)" className={iconButton}>
                                        <RefreshCw size={15} className={refreshing === addon.id ? 'animate-spin' : ''} />
                                    </button>
                                    <button onClick={() => remove(addon)} aria-label={`Remove ${addon.name}`} title="Remove" className="p-1.5 rounded-md text-tv-subtle hover:text-tv-danger hover:bg-tv-hover">
                                        <XIcon size={15} />
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            <form onSubmit={(e) => { e.preventDefault(); install(text); }}>
                <label htmlFor="stremio-addon-url" className="text-sm font-medium text-tv-text">Add an addon</label>
                <p className="text-xs text-tv-subtle mt-0.5 mb-2">
                    Paste its manifest link (ending in manifest.json). Stremio&apos;s &ldquo;Copy link&rdquo; or stremio:// install links work too. For addons you set up on their own page, paste the link that page gives you.
                </p>
                <div className="flex gap-2">
                    <input
                        id="stremio-addon-url"
                        value={text}
                        onChange={(e) => { setText(e.target.value); setState({ adding: null, error: null, configure: null }); }}
                        placeholder="https://addon.example.com/manifest.json"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className="flex-1 min-w-0 bg-tv-field border border-tv-border rounded-lg py-2 px-3 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent outline-none placeholder:text-tv-subtle"
                    />
                    <button type="submit" disabled={!!state.adding || !text.trim()} className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-tv-accent text-tv-on-accent text-sm font-semibold disabled:opacity-50">
                        {state.adding === text && text ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} Add
                    </button>
                </div>
                {state.error && (
                    <p role="alert" className="mt-2 text-xs text-tv-danger">
                        {state.error}
                        {state.configure && (
                            <>
                                {' '}
                                <a href={state.configure} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold underline underline-offset-2">
                                    Open its setup page <ExternalLink size={11} aria-hidden="true" />
                                </a>
                            </>
                        )}
                    </p>
                )}
            </form>

            {suggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-tv-subtle">Stremio&apos;s own:</span>
                    {suggestions.map((s) => (
                        <button
                            key={s.url}
                            onClick={() => install(s.url)}
                            disabled={!!state.adding}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-tv-field border border-tv-border text-xs font-medium text-tv-text hover:bg-tv-hover disabled:opacity-60"
                        >
                            {state.adding === s.url ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
                            {s.name} <span className="text-tv-subtle">· {s.what}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

/* ---------- Movies & series ---------- */

/** Live TV categories: hide the ones you never watch (their channels leave the guide, search and Sports). */
const moveItem = (list, from, to) => {
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
};

/** Live TV categories: show or hide each one, and (in the All view) put them in your own order. */
const LiveCategories = () => {
    const { groups, channels, hiddenGroups, setGroupsHidden, groupOrder, setGroupOrder } = useStore(useShallow((s) => ({
        groups: s.groups, channels: s.channels, hiddenGroups: s.hiddenGroups, setGroupsHidden: s.setGroupsHidden,
        groupOrder: s.groupOrder, setGroupOrder: s.setGroupOrder,
    })));
    const [filter, setFilter] = useState('');
    const [view, setView] = useState('all'); // 'all' | 'shown' | 'hidden'
    const [drag, setDrag] = useState(null); // { from, over } while dragging a row
    const counts = useMemo(() => {
        const map = new Map();
        for (const c of channels) map.set(c.group, (map.get(c.group) || 0) + 1);
        return map;
    }, [channels]);
    const hidden = useMemo(() => new Set(hiddenGroups), [hiddenGroups]);
    const all = groups.filter((g) => g !== 'All');
    const q = filter.trim();
    const matches = matcher(q);
    const hiddenCount = all.filter((g) => hidden.has(g)).length;
    const matching = all.filter((g) => matches(g) &&
        (view === 'all' || (view === 'hidden') === hidden.has(g)));
    const bulk = q || view !== 'all' ? `${matching.length} listed` : 'all';
    const canReorder = view === 'all' && !q;
    const views = [
        { id: 'all', label: 'All', count: all.length },
        { id: 'shown', label: 'Shown', count: all.length - hiddenCount },
        { id: 'hidden', label: 'Hidden', count: hiddenCount },
    ];
    const emptyText = view === 'hidden' ? (q ? `No hidden categories match “${filter}”.` : 'No hidden categories.')
        : view === 'shown' ? (q ? `No shown categories match “${filter}”.` : 'Every category is hidden.')
        : `No categories match “${filter}”.`;

    const move = (from, to) => {
        if (to < 0 || to >= all.length || from === to) return;
        setGroupOrder(moveItem(all, from, to));
    };

    const onDrop = (e, index) => {
        e.preventDefault();
        if (drag) move(drag.from, index);
        setDrag(null);
    };

    const iconButton = 'p-1.5 rounded-md text-tv-subtle hover:text-tv-text hover:bg-tv-field transition disabled:opacity-30 disabled:pointer-events-none';

    return (
        <div className="space-y-3">
            <p className="text-sm text-tv-muted">
                {hiddenCount ? `${hiddenCount} of ${all.length} hidden.` : `All ${all.length} shown.`}{' '}
                Hidden categories leave the sidebar, guide, search and Sports. Favorites always stay.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[12rem]">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-tv-subtle pointer-events-none" aria-hidden="true" />
                    <input
                        type="search"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        placeholder="Filter categories, e.g. “UK” or “Spanish”"
                        aria-label="Filter categories"
                        className="w-full pl-9 pr-3 py-2 rounded-lg bg-tv-field border border-tv-border text-sm text-tv-text placeholder:text-tv-subtle focus:outline-none focus:border-tv-accent"
                    />
                </div>
                <button
                    onClick={() => setGroupsHidden(matching, true)}
                    disabled={!matching.length}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-tv-field border border-tv-border text-xs font-semibold text-tv-text hover:bg-tv-hover disabled:opacity-50"
                >
                    <EyeOff size={14} aria-hidden="true" /> Hide {bulk}
                </button>
                <button
                    onClick={() => setGroupsHidden(matching, false)}
                    disabled={!matching.length}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-tv-field border border-tv-border text-xs font-semibold text-tv-text hover:bg-tv-hover disabled:opacity-50"
                >
                    <Eye size={14} aria-hidden="true" /> Show {bulk}
                </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div role="radiogroup" aria-label="Show in the list" className="inline-flex gap-1 p-1 rounded-lg bg-tv-field border border-tv-border">
                    {views.map(({ id, label, count }) => (
                        <button
                            key={id}
                            role="radio"
                            aria-checked={view === id}
                            onClick={() => setView(id)}
                            className={`px-3 py-1 rounded-md text-xs font-semibold transition ${view === id ? 'bg-tv-accent text-tv-on-accent shadow-sm' : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                        >
                            {label} <span className="tabular-nums opacity-70">{count.toLocaleString()}</span>
                        </button>
                    ))}
                </div>
                <p className="text-xs text-tv-subtle flex-1 min-w-[10rem]">
                    {canReorder ? 'Drag a category, or use its arrows, to change the order.' : 'Reorder in the All view, with the filter empty.'}
                </p>
                {groupOrder?.length > 0 && (
                    <button
                        onClick={() => setGroupOrder([])}
                        title="Go back to your provider's order"
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-tv-muted hover:text-tv-text hover:bg-tv-hover"
                    >
                        <RotateCcw size={13} aria-hidden="true" /> Reset order
                    </button>
                )}
            </div>
            <ul className="max-h-80 overflow-y-auto thin-scrollbar rounded-lg border border-tv-border divide-y divide-tv-border/60">
                {matching.map((g) => {
                    const isHidden = hidden.has(g);
                    const index = canReorder ? all.indexOf(g) : -1;
                    const dropBefore = drag && drag.over === index && drag.from > index;
                    const dropAfter = drag && drag.over === index && drag.from < index;
                    return (
                        <li
                            key={g}
                            className={`group/row flex items-center transition ${drag?.from === index ? 'opacity-40' : ''} ${dropBefore ? 'shadow-[inset_0_2px_0_rgb(var(--c-accent))]' : ''} ${dropAfter ? 'shadow-[inset_0_-2px_0_rgb(var(--c-accent))]' : ''}`}
                            onDragOver={canReorder ? (e) => { e.preventDefault(); if (drag && drag.over !== index) setDrag({ ...drag, over: index }); } : undefined}
                            onDrop={canReorder ? (e) => onDrop(e, index) : undefined}
                        >
                            {canReorder && (
                                <span
                                    draggable
                                    onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', g); setDrag({ from: index, over: index }); }}
                                    onDragEnd={() => setDrag(null)}
                                    title="Drag to reorder"
                                    aria-hidden="true"
                                    className="pl-2 py-2 cursor-grab active:cursor-grabbing text-tv-subtle hover:text-tv-text"
                                >
                                    <GripVertical size={15} />
                                </span>
                            )}
                            <button
                                role="switch"
                                aria-checked={!isHidden}
                                onClick={() => setGroupsHidden([g], !isHidden)}
                                className={`flex-1 min-w-0 flex items-center gap-3 ${canReorder ? 'pl-2' : 'pl-3'} pr-3 py-2 text-left hover:bg-tv-hover transition`}
                            >
                                {isHidden
                                    ? <EyeOff size={15} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                                    : <Eye size={15} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />}
                                <span className={`flex-1 min-w-0 truncate text-sm ${isHidden ? 'text-tv-subtle line-through' : 'text-tv-text'}`}>{g}</span>
                                <span className="text-xs tabular-nums text-tv-subtle flex-shrink-0">{(counts.get(g) || 0).toLocaleString()}</span>
                            </button>
                            {canReorder && (
                                <span className="flex items-center pr-1.5 opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity">
                                    <button onClick={() => move(index, 0)} disabled={index === 0} aria-label={`Move ${g} to the top`} title="Move to top" className={iconButton}>
                                        <ArrowUpToLine size={14} />
                                    </button>
                                    <button onClick={() => move(index, index - 1)} disabled={index === 0} aria-label={`Move ${g} up`} title="Move up" className={iconButton}>
                                        <ChevronUp size={14} />
                                    </button>
                                    <button onClick={() => move(index, index + 1)} disabled={index === all.length - 1} aria-label={`Move ${g} down`} title="Move down" className={iconButton}>
                                        <ChevronDown size={14} />
                                    </button>
                                </span>
                            )}
                        </li>
                    );
                })}
                {!matching.length && <li className="px-3 py-6 text-center text-sm text-tv-subtle">{emptyText}</li>}
            </ul>
        </div>
    );
};

const Switch = ({ checked, onChange, label, description, disabled }) => {
    const id = useId();
    return (
        <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
                <label htmlFor={id} className={`text-sm font-medium ${disabled ? 'text-tv-subtle' : 'text-tv-text'}`}>{label}</label>
                {description && <p className="text-xs text-tv-subtle mt-0.5">{description}</p>}
            </div>
            <SwitchButton id={id} checked={checked} onChange={onChange} disabled={disabled} />
        </div>
    );
};

// label: its name, when no <label> points at it
const SwitchButton = ({ id, checked, onChange, disabled, label, title }) => (
    <button
        id={id}
        role="switch"
        aria-label={label}
        title={title}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 flex-shrink-0 rounded-full transition disabled:opacity-50 disabled:cursor-not-allowed ${checked ? 'bg-tv-accent' : 'bg-tv-hover border border-tv-border'}`}
    >
        <span className={`absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full shadow transition-all ${checked ? 'left-6 bg-tv-on-accent' : 'left-1 bg-white'}`} />
    </button>
);

/** One compact line: name, a short note after it, and the switch on the right. */
const ToggleRow = ({ label, note, checked, onChange, disabled }) => {
    const id = useId();
    return (
        <div className="flex items-center justify-between gap-4 py-2">
            <label htmlFor={id} className="min-w-0 text-sm">
                <span className={`font-medium ${disabled ? 'text-tv-subtle' : 'text-tv-text'}`}>{label}</span>
                {note && <span className="text-xs text-tv-subtle"> · {note}</span>}
            </label>
            <SwitchButton id={id} checked={checked} onChange={onChange} disabled={disabled} />
        </div>
    );
};

/** Which tabs show next to Live TV: Sports, Radio, and Movies & series (plus their watch history). */
const SectionSettings = ({ hasXtream: hasXtreamLogin, hasChannels }) => {
    const {
        vodEnabled, setVodEnabled, sportsEnabled, setSportsEnabled, radioEnabled, setRadioEnabled, progress, clearProgress, serverCount,
    } = useVodStore(useShallow((s) => ({
        vodEnabled: s.vodEnabled, setVodEnabled: s.setVodEnabled, sportsEnabled: s.sportsEnabled, setSportsEnabled: s.setSportsEnabled,
        radioEnabled: s.radioEnabled, setRadioEnabled: s.setRadioEnabled,
        progress: s.progress, clearProgress: s.clearProgress, serverCount: serversOn(s.mediaServers).length,
    })));
    const hasVodSource = hasXtreamLogin || serverCount > 0; // any source of movies & series
    const hasRadio = useStore((s) => selectRadioStations(s).length > 0);
    const historyCount = Object.keys(progress).length;

    return (
        <div className="divide-y divide-tv-border">
            <ToggleRow
                label="Sports"
                note={hasChannels ? 'Games and events from your channels' : 'Needs a TV playlist'}
                checked={sportsEnabled && hasChannels}
                disabled={!hasChannels}
                onChange={setSportsEnabled}
            />
            <ToggleRow
                label="Radio"
                note={hasRadio ? 'Radio and music stations from your playlist' : 'Needs a playlist with radio stations'}
                checked={radioEnabled && hasRadio}
                disabled={!hasRadio}
                onChange={setRadioEnabled}
            />
            <ToggleRow
                label="Movies & series"
                note={hasVodSource ? 'From your Xtream provider and media servers' : 'Needs an Xtream login or a media server'}
                checked={vodEnabled && hasVodSource}
                disabled={!hasVodSource}
                onChange={setVodEnabled}
            />
            {hasVodSource && vodEnabled && (
                <div className="flex items-center justify-between gap-4 py-2 text-sm">
                    <p className="min-w-0 text-tv-muted">
                        Watch history <span className="text-xs text-tv-subtle">· {historyCount} {historyCount === 1 ? 'title' : 'titles'}, for Continue watching</span>
                    </p>
                    <button
                        onClick={() => { if (confirm('Clear your movie and series watch history?')) clearProgress(); }}
                        disabled={historyCount === 0}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 -mr-1 rounded-md text-xs font-medium text-tv-muted hover:text-tv-text hover:bg-tv-hover transition disabled:opacity-50 disabled:hover:bg-transparent"
                    >
                        <History size={14} aria-hidden="true" />
                        Clear
                    </button>
                </div>
            )}
        </div>
    );
};

/** Movies & series home: TMDB key, country, which rows show (and their order), and the user's own MDBList lists. */
const DiscoverSettings = () => {
    const { settings, setDiscover, addonList } = useVodStore(useShallow((s) => ({ settings: s.discover, setDiscover: s.setDiscover, addonList: s.stremioAddons })));
    const addonStreams = addonList.some((a) => usedResources(a).includes('stream'));
    const siteKey = useSiteTmdb(settings); // the app's own TMDB key (true), none (false), or still checking (null)
    const [keyText, setKeyText] = useState(settings.tmdbKey);
    const [keyState, setKeyState] = useState({ checking: false, error: null, ok: false });
    const [view, setView] = useState('movie');
    const [listText, setListText] = useState('');
    const [listState, setListState] = useState({ adding: false, error: null });
    const iconButton = 'p-1.5 rounded-md text-tv-subtle hover:text-tv-text hover:bg-tv-hover disabled:opacity-30 disabled:hover:bg-transparent';
    const field = 'flex-1 min-w-0 bg-tv-field border border-tv-border rounded-lg py-2 px-3 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent focus:border-transparent outline-none placeholder:text-tv-subtle';
    const button = 'flex items-center gap-1.5 px-3 py-2 rounded-lg bg-tv-accent text-tv-on-accent text-sm font-semibold disabled:opacity-50';

    const saveKey = async () => {
        const key = keyText.trim();
        if (!key) { setDiscover({ tmdbKey: '' }); setKeyState({ checking: false, error: null, ok: false }); return; }
        setKeyState({ checking: true, error: null, ok: false });
        try {
            await testTmdbKey(key);
            setDiscover({ tmdbKey: key });
            setKeyState({ checking: false, error: null, ok: true });
        } catch (err) {
            setKeyState({ checking: false, error: err.message || 'Couldn’t reach TMDB', ok: false });
        }
    };

    const offered = allRows(view, settings);
    const byId = new Map(offered.map((r) => [r.id, r]));
    const chosen = (settings.rows?.[view] || [...defaultRowIds(view), ...offered.filter((r) => r.custom).map((r) => r.id)]).filter((id) => byId.has(id));
    const chosenSet = new Set(chosen);
    const others = offered.filter((r) => !chosenSet.has(r.id));
    const setChosen = (ids) => setDiscover({ rows: { ...settings.rows, [view]: ids } });
    const move = (from, to) => {
        if (to < 0 || to >= chosen.length) return;
        const ids = [...chosen];
        const [id] = ids.splice(from, 1);
        ids.splice(to, 0, id);
        setChosen(ids);
    };

    const addList = async () => {
        const slug = mdblistSlug(listText);
        if (!slug) { setListState({ adding: false, error: 'Paste a list link like https://mdblist.com/lists/user/list-name' }); return; }
        if ((settings.customLists || []).some((l) => l.slug === slug)) { setListState({ adding: false, error: 'That list is already added.' }); return; }
        setListState({ adding: true, error: null });
        try {
            const entries = await mdblistEntries(slug);
            if (!entries.length) throw new Error('That list is empty.');
            const id = `mdb:${slug}`;
            // Shown on the tab(s) it has titles for, at the top
            const rows = { ...settings.rows };
            for (const type of ['movie', 'series']) {
                if (rows[type] && entries.some((e) => e.type === type)) rows[type] = [id, ...rows[type]];
            }
            setDiscover({ customLists: [...(settings.customLists || []), { slug, title: mdblistTitle(slug) }], rows });
            setListText('');
            setListState({ adding: false, error: null });
        } catch (err) {
            setListState({ adding: false, error: err.message || 'Couldn’t load that list' });
        }
    };
    const removeList = (slug) => {
        const id = `mdb:${slug}`;
        const rows = Object.fromEntries(Object.entries(settings.rows || {}).map(([t, ids]) => [t, ids ? ids.filter((x) => x !== id) : ids]));
        setDiscover({ customLists: settings.customLists.filter((l) => l.slug !== slug), rows });
    };

    const rowLabel = (row) => (
        <span className="flex-1 min-w-0">
            <span className="block truncate text-sm text-tv-text">{row.title}</span>
            <span className="block truncate text-xs text-tv-subtle">
                {row.group} · {row.source === 'tmdb' ? (settings.tmdbKey || siteKey !== false ? 'TMDB' : 'TMDB · needs an API key') : 'MDBList'}
            </span>
        </span>
    );

    return (
        <div className="space-y-6">
            {/* TMDB key */}
            <div>
                <label htmlFor="tmdb-key" className="text-sm font-medium text-tv-text">{siteKey ? 'Your own TMDB API key (optional)' : 'TMDB API key'}</label>
                <p className="text-xs text-tv-subtle mt-0.5 mb-2">
                    {siteKey
                        ? 'Trending, Popular, genre and streaming-service rows already work: the app has its own key. Add yours only if you’d rather use it.'
                        : 'For Trending, Popular, genre and streaming-service rows. It’s free: make an account at TMDB, then copy the API key (or read access token) from its API settings.'}{' '}
                    <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-tv-accent-fg hover:underline">
                        Get a key <ExternalLink size={11} aria-hidden="true" />
                    </a>
                </p>
                <div className="flex gap-2">
                    <input
                        id="tmdb-key"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={keyText}
                        onChange={(e) => { setKeyText(e.target.value); setKeyState({ checking: false, error: null, ok: false }); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') saveKey(); }}
                        placeholder="Paste your key"
                        className={field}
                    />
                    <button onClick={saveKey} disabled={keyState.checking || keyText.trim() === settings.tmdbKey} className={button}>
                        {keyState.checking ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                        {keyText.trim() || !settings.tmdbKey ? 'Save' : 'Remove'}
                    </button>
                </div>
                {keyState.error && <p className="mt-2 text-xs text-tv-danger">{keyState.error}</p>}
                {keyState.ok && <p className="mt-2 text-xs text-emerald-500">Key works. TMDB rows are on.</p>}
                {!keyState.error && !keyState.ok && settings.tmdbKey && keyText.trim() === settings.tmdbKey && <p className="mt-2 text-xs text-tv-subtle">Saved on this device.</p>}
            </div>

            {/* Country and missing titles */}
            <div className="divide-y divide-tv-border border-y border-tv-border">
                <div className="flex items-center justify-between gap-4 py-2">
                    <label htmlFor="discover-region" className="min-w-0 text-sm">
                        <span className="font-medium text-tv-text">Country</span>
                        <span className="text-xs text-tv-subtle"> · for what&apos;s on each streaming service</span>
                    </label>
                    <input
                        id="discover-region"
                        value={settings.region}
                        onChange={(e) => setDiscover({ region: e.target.value.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase() })}
                        placeholder={regionOf({})}
                        maxLength={2}
                        aria-describedby="discover-region-note"
                        className="w-16 bg-tv-field border border-tv-border rounded-lg py-1.5 px-2 text-sm text-center uppercase text-tv-text focus:ring-2 focus:ring-tv-accent outline-none placeholder:text-tv-subtle"
                    />
                    <span id="discover-region-note" className="sr-only">Two-letter country code, like US or GB</span>
                </div>
                <ToggleRow
                    label="Show titles you don't have"
                    note="Greyed out, so rows show the whole list"
                    checked={settings.showMissing}
                    onChange={(showMissing) => setDiscover({ showMissing })}
                />
                <ToggleRow
                    label="Show Recently added"
                    note="A row of the newest titles in your library"
                    checked={!!settings.showRecent}
                    onChange={(showRecent) => setDiscover({ showRecent })}
                />
            </div>

            {/* Rows */}
            <div>
                <div className="flex flex-wrap items-center gap-3 mb-3">
                    <div role="radiogroup" aria-label="Rows for" className="inline-flex p-0.5 rounded-lg bg-tv-field border border-tv-border">
                        {[['movie', 'Movies'], ['series', 'Series']].map(([id, label]) => (
                            <button
                                key={id}
                                role="radio"
                                aria-checked={view === id}
                                onClick={() => setView(id)}
                                className={`px-3 py-1 rounded-md text-xs font-semibold transition ${view === id ? 'bg-tv-accent text-tv-on-accent shadow-sm' : 'text-tv-muted hover:text-tv-text hover:bg-tv-hover'}`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                    <p className="text-xs text-tv-subtle flex-1 min-w-[10rem]">
                        {addonStreams
                            ? 'Rows show titles in your library and ones your Stremio addons can stream.'
                            : 'Rows show only titles in your library. Rows with none are skipped.'}
                    </p>
                    {settings.rows?.[view] && (
                        <button
                            onClick={() => setChosen(null)}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-tv-muted hover:text-tv-text hover:bg-tv-hover"
                        >
                            <RotateCcw size={13} aria-hidden="true" /> Reset
                        </button>
                    )}
                </div>
                <h3 className="text-xs font-medium text-tv-subtle mb-1.5">On the home page, in order</h3>
                <ul className="max-h-80 overflow-y-auto thin-scrollbar rounded-lg border border-tv-border divide-y divide-tv-border/60 mb-4">
                    {chosen.map((id, i) => {
                        const row = byId.get(id);
                        return (
                            <li key={id} className="group/row flex items-center gap-2 pl-3 pr-1.5 py-1.5">
                                <Eye size={15} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                                {rowLabel(row)}
                                <span className="flex items-center flex-shrink-0">
                                    <button onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${row.title} up`} title="Move up" className={iconButton}><ChevronUp size={14} /></button>
                                    <button onClick={() => move(i, i + 1)} disabled={i === chosen.length - 1} aria-label={`Move ${row.title} down`} title="Move down" className={iconButton}><ChevronDown size={14} /></button>
                                    <button onClick={() => setChosen(chosen.filter((x) => x !== id))} aria-label={`Hide ${row.title}`} title="Hide" className={iconButton}><EyeOff size={14} /></button>
                                </span>
                            </li>
                        );
                    })}
                    {!chosen.length && <li className="px-3 py-6 text-center text-sm text-tv-subtle">No rows chosen. Add some from below.</li>}
                </ul>
                {others.length > 0 && (
                    <>
                        <h3 className="text-xs font-medium text-tv-subtle mb-1.5">More rows</h3>
                        <ul className="max-h-64 overflow-y-auto thin-scrollbar rounded-lg border border-tv-border divide-y divide-tv-border/60">
                            {others.map((row) => (
                                <li key={row.id}>
                                    <button onClick={() => setChosen([...chosen, row.id])} className="w-full flex items-center gap-2 pl-3 pr-3 py-1.5 text-left hover:bg-tv-hover transition" title="Add to the home page">
                                        <Plus size={15} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />
                                        {rowLabel(row)}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>

            {/* Own lists */}
            <div>
                <label htmlFor="mdblist-url" className="text-sm font-medium text-tv-text">Your own lists</label>
                <p className="text-xs text-tv-subtle mt-0.5 mb-2">
                    Paste the link of any public list on MDBList. MDBList also brings in lists from IMDb, Letterboxd and Trakt.{' '}
                    <a href="https://mdblist.com/toplists/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-tv-accent-fg hover:underline">
                        Browse lists <ExternalLink size={11} aria-hidden="true" />
                    </a>
                </p>
                <div className="flex gap-2">
                    <input
                        id="mdblist-url"
                        value={listText}
                        onChange={(e) => { setListText(e.target.value); setListState({ adding: false, error: null }); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') addList(); }}
                        placeholder="https://mdblist.com/lists/user/list-name"
                        className={field}
                    />
                    <button onClick={addList} disabled={listState.adding || !listText.trim()} className={button}>
                        {listState.adding ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} Add
                    </button>
                </div>
                {listState.error && <p className="mt-2 text-xs text-tv-danger">{listState.error}</p>}
                {settings.customLists?.length > 0 && (
                    <ul className="mt-3 space-y-2">
                        {settings.customLists.map((l) => (
                            <li key={l.slug} className="flex items-center gap-3 px-3 py-2 rounded-xl bg-tv-field border border-tv-border">
                                <Sparkles size={16} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium text-tv-text truncate">{l.title}</p>
                                    <p className="text-xs text-tv-subtle truncate">mdblist.com/lists/{l.slug}</p>
                                </div>
                                <button onClick={() => removeList(l.slug)} aria-label={`Remove ${l.title}`} title="Remove" className="p-2 rounded-lg text-tv-muted hover:text-tv-danger hover:bg-tv-hover transition">
                                    <XIcon size={16} />
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <p className="text-xs text-tv-subtle">
                Lists from MDBList. Movie and series data from TMDB: this product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
        </div>
    );
};

/** BetterPosters artwork for movies and series: on or off, and which tags it draws. */
const PosterSettings = () => {
    const { saved, setBetterPosters } = useVodStore(useShallow((s) => ({ saved: s.betterPosters, setBetterPosters: s.setBetterPosters })));
    const o = { ...BETTER_POSTERS_DEFAULTS, ...saved };
    const sourceId = useId();
    const select = 'bg-tv-field border border-tv-border rounded-lg py-1.5 px-2 text-sm text-tv-text focus:ring-2 focus:ring-tv-accent outline-none';
    return (
        <div className="flex gap-5 items-start">
            <div className="min-w-0 flex-1 divide-y divide-tv-border">
                <ToggleRow label="BetterPosters" note="Posters with tags, from btttr.cc" checked={o.on} onChange={(on) => setBetterPosters({ on })} />
                {o.on && (
                    <>
                        <ToggleRow label="Trend tags" note="Trending, award winners, new seasons" checked={o.trend} onChange={(trend) => setBetterPosters({ trend })} />
                        <ToggleRow label="Genre" checked={o.genre} onChange={(genre) => setBetterPosters({ genre })} />
                        <ToggleRow label="Rating" checked={o.rating} onChange={(rating) => setBetterPosters({ rating })} />
                        {o.rating && (
                            <div className="flex items-center justify-between gap-4 py-2">
                                <label htmlFor={sourceId} className="text-sm font-medium text-tv-text">Rating from</label>
                                <select id={sourceId} value={o.ratingSource} onChange={(e) => setBetterPosters({ ratingSource: e.target.value })} className={select}>
                                    {RATING_SOURCES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                                </select>
                            </div>
                        )}
                        <ToggleRow label="Age rating" note="PG-13, TV-MA, R" checked={o.age} onChange={(age) => setBetterPosters({ age })} />
                    </>
                )}
            </div>
            {o.on && (
                <img
                    src={betterPosterUrl('tt1375666', o)}
                    alt="Example poster with these tags"
                    className="hidden sm:block w-28 aspect-[2/3] rounded-lg object-cover ring-1 ring-tv-border bg-tv-field flex-shrink-0"
                />
            )}
        </div>
    );
};

/* ---------- Settings page ---------- */

/** Links to each section, along the top as the page scrolls; the one being read is lit. */
const SettingsNav = ({ scrollRef, links }) => {
    const ids = links.map(([id]) => id).join();
    const [active, setActive] = useState(links[0][0]);
    const navRef = useRef(null);
    const going = useRef(0); // until when a click's own scroll is on its way: the link stays lit meanwhile

    useEffect(() => {
        const page = scrollRef.current;
        const onScroll = () => {
            if (Date.now() < going.current) return;
            const line = page.getBoundingClientRect().top + 160;
            const all = ids.split(',');
            const atEnd = page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
            const read = atEnd ? all[all.length - 1] : all.findLast((id) => document.getElementById(id)?.getBoundingClientRect().top <= line);
            setActive(read || all[0]);
        };
        onScroll();
        page.addEventListener('scroll', onScroll, { passive: true });
        return () => page.removeEventListener('scroll', onScroll);
    }, [scrollRef, ids]);

    // Keep the lit link in view in the row
    useEffect(() => {
        const link = navRef.current?.querySelector('[aria-current]');
        const row = link?.parentElement;
        if (row) row.scrollTo({ left: link.offsetLeft - (row.clientWidth - link.offsetWidth) / 2, behavior: 'smooth' });
    }, [active]);

    const go = (id) => {
        setActive(id);
        going.current = Date.now() + 800;
        document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };

    return (
        <div ref={navRef} className="glass sticky top-2 sm:top-[var(--top-h)] z-20 px-1.5 py-1.5 rounded-full standard:top-0 standard:rounded-none standard:-mx-4 standard:px-4 standard:sm:-mx-8 standard:sm:px-8 standard:py-2 standard:bg-tv-bg/95">
            <ScrollRow as="nav" aria-label="Settings sections" className="flex gap-1">
                {links.map(([id, label]) => (
                    <button
                        key={id}
                        onClick={() => go(id)}
                        aria-current={active === id ? 'true' : undefined}
                        className={`flex-shrink-0 px-3 py-1.5 rounded-full text-[0.8125rem] font-medium transition-colors ${active === id
                            ? 'bg-tv-text/15 text-tv-text'
                            : 'text-tv-muted hover:text-tv-text hover:bg-tv-text/10'}`}
                    >
                        {label}
                    </button>
                ))}
            </ScrollRow>
        </div>
    );
};

const PlaylistManager = () => {
    const {
        setForceShowPlaylistManager,
        channels,
        clearCache,
        activePlaylistId,
        xtreamCredentials,
        xmltvData,
        xmltvLastRefresh,
        setXmltvData,
        customEpgUrl,
        setCustomEpgUrl,
    } = useStore(useShallow((s) => ({
        setForceShowPlaylistManager: s.setForceShowPlaylistManager,
        channels: s.channels,
        clearCache: s.clearCache,
        activePlaylistId: s.activePlaylistId,
        xtreamCredentials: s.xtreamCredentials,
        xmltvData: s.xmltvData,
        xmltvLastRefresh: s.xmltvLastRefresh,
        setXmltvData: s.setXmltvData,
        customEpgUrl: s.customEpgUrl,
        setCustomEpgUrl: s.setCustomEpgUrl,
    })));
    const severalPlaylists = useStore((s) => s.playlists.length > 1);
    const [stalkerOpen, setStalkerOpen] = useState(false);
    const [epgRefresh, setEpgRefresh] = useState({ playlistId: null }); // { playlistId, loading, progress, error }
    const hasChannels = channels.length > 0;
    const vodShown = useVodAvailable(); // Movies & series are on and have a source
    const scrollRef = useRef(null);
    // Where the Back button goes: the tab you came from
    const { sections } = useSections();
    const section = useVodStore((s) => s.section);
    const backTo = (sections.find((s) => s.id === section) || sections[0])?.label;
    const links = [
        ['playlists', 'Playlists'],
        hasChannels && ['hidden-categories', 'Categories'],
        ['media-servers', 'Media servers'],
        ['stremio-addons', 'Stremio'],
        vodShown && ['discover-settings', 'Movie rows'],
        vodShown && ['poster-artwork', 'Posters'],
        ['tabs-settings', 'Tabs'],
        ['appearance', 'Appearance'],
        hasChannels && ['guide-settings', 'TV guide'],
        hasChannels && ['saved-data', 'Data'],
        ['stalker', 'Stalker'],
    ].filter(Boolean);
    // A guide refresh belongs to the playlist it was started on
    const { loading: refreshingEpg = false, progress: epgProgress = null, error: epgError = null } =
        epgRefresh.playlistId === activePlaylistId ? epgRefresh : {};

    const handleClearCache = async () => {
        if (confirm('Clear this playlist\'s saved channels, favorites and guide data from this browser? Its login is kept.')) {
            clearCache();
            await flushPersistStorage(); // Make sure the cleared state is saved before reloading
            window.location.reload();
        }
    };

    const formatLastUpdated = (timestamp) => {
        if (!timestamp) return 'Never';
        return new Date(timestamp).toLocaleString([], {
            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
        });
    };

    const handleRefreshEPG = async () => {
        const playlistId = activePlaylistId;
        if (!xtreamCredentials && !customEpgUrl) {
            setEpgRefresh({ playlistId, error: 'No guide source set. Add a custom EPG URL or sign in with Xtream Codes.' });
            return;
        }

        // Only while it's the refresh being shown: one for another playlist may have started since
        const report = (patch) => setEpgRefresh((r) => (r.playlistId === playlistId ? { ...r, ...patch } : r));
        setEpgRefresh({ playlistId, loading: true });
        try {
            const epgUrl = withScheme(customEpgUrl) ||
                xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass);
            const parsedData = await loadEPG(epgUrl, channels, (progress) => report({ progress }));
            setXmltvData(parsedData, Date.now(), playlistId);
            report({ loading: false, progress: null });
        } catch (err) {
            console.error('Failed to refresh EPG:', err);
            report({ loading: false, progress: null, error: `Couldn't refresh the guide: ${err.message || 'Unknown error'}` });
        }
    };

    return (
        // relative: holds its hidden (sr-only) labels, which otherwise stretch the page behind it
        <div ref={scrollRef} className="dock-room relative h-full overflow-y-auto custom-scrollbar">
            <div className="max-w-3xl mx-auto px-4 sm:px-8 pt-6 sm:pt-[calc(1.5rem+var(--top-h))] pb-6 sm:pb-10 space-y-6">
                {/* Header */}
                <header className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-tv-accent/15 rounded-xl text-tv-accent-fg">
                            <Settings size={26} aria-hidden="true" />
                        </div>
                        <div>
                            <h1 className="text-2xl font-bold text-tv-text">Settings</h1>
                            <p className="text-sm text-tv-muted">
                                {hasChannels ? `${channels.length.toLocaleString()} channels loaded` : 'Add a playlist to get started'}
                            </p>
                        </div>
                    </div>
                    {sections.length > 0 && (
                        <button
                            onClick={() => setForceShowPlaylistManager(false)}
                            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                        >
                            <ArrowLeft size={18} aria-hidden="true" />
                            Back to {backTo}
                        </button>
                    )}
                </header>

                {hasChannels && <SettingsNav scrollRef={scrollRef} links={links} />}

                {/* Playlists */}
                <Section
                    id="playlists"
                    icon={ListVideo}
                    title="Playlists"
                    description={activePlaylistId
                        ? 'Where your channels come from. Each playlist keeps its own favorites, categories, guide and watch history.'
                        : 'Load channels from Xtream Codes or an M3U link. You can add several and switch between them.'}
                >
                    <Playlists onAdded={() => setForceShowPlaylistManager(false)} />
                </Section>

                {/* Live TV categories: show/hide and order */}
                {hasChannels && (
                    <div id="hidden-categories" className="scroll-mt-[calc(4.25rem+var(--top-h))]">
                        <Section icon={EyeOff} title="Live TV categories" description="Choose which categories to show, and their order. Saved on this device.">
                            <LiveCategories />
                        </Section>
                    </div>
                )}

                {/* Media servers */}
                <Section id="media-servers" icon={HardDrive} title="Media servers" description="Add your Silo Server or Jellyfin to browse its movies and series here too. Turn one off to hide its titles without removing it.">
                    <MediaServers />
                </Section>

                {/* Stremio addons */}
                <div id="stremio-addons" className="scroll-mt-[calc(4.25rem+var(--top-h))]">
                    <Section icon={Puzzle} title="Stremio addons" description="Add Stremio addons by their manifest link for more streams and subtitles in Movies & Series. Saved on this device.">
                        <StremioAddons />
                    </Section>
                </div>

                {/* Movies & series home */}
                {vodShown && (
                    <div id="discover-settings" className="scroll-mt-[calc(4.25rem+var(--top-h))]">
                        <Section icon={Sparkles} title="Movies & series home" description="Rows of titles from TMDB and MDBList lists, showing what's in your library. Saved on this device.">
                            <DiscoverSettings />
                        </Section>
                    </div>
                )}

                {/* Poster artwork */}
                {vodShown && (
                    <Section id="poster-artwork" compact icon={ImageIcon} title="Poster artwork" description="Movie and series posters drawn by BetterPosters, with tags for what's trending, genre and rating. Titles it doesn't know keep their own poster.">
                        <PosterSettings />
                    </Section>
                )}

                {/* Tabs next to Live TV */}
                <Section id="tabs-settings" compact icon={Clapperboard} title="Sports, radio, movies & series" description="Tabs next to Live TV. Turn them off to use the app for live TV only.">
                    <SectionSettings hasXtream={!!xtreamCredentials} hasChannels={hasChannels} />
                </Section>

                {/* Appearance */}
                <Section id="appearance" icon={Palette} title="Appearance" description="Choose a style, theme, accent color and text size. Saved on this device.">
                    <AppearanceSettings />
                </Section>

                {/* TV guide */}
                {hasChannels && (
                    <Section id="guide-settings" icon={CalendarClock} title="TV guide (EPG)" description="Programme information shown in the guide. Refreshes automatically every 8 hours.">
                        <div className="space-y-4">
                            <Field
                                label="Custom guide URL (XMLTV)"
                                hint={xtreamCredentials
                                    ? 'Optional. Replaces your Xtream provider\'s guide. Supports .xml and .xml.gz.'
                                    : 'Needed for M3U and Stalker playlists. Supports .xml and .xml.gz.'}
                                icon={Globe}
                                type="url"
                                inputMode="url"
                                value={customEpgUrl}
                                onChange={(e) => setCustomEpgUrl(e.target.value)}
                                onBlur={(e) => { const v = withScheme(e.target.value); if (v !== e.target.value) setCustomEpgUrl(v); }}
                                placeholder="https://example.com/epg.xml"
                            />

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-tv-border">
                                <div className="text-sm text-tv-muted space-y-0.5">
                                    <div className="flex items-center gap-2">
                                        <Clock size={16} aria-hidden="true" />
                                        <span>Last updated: <span className="text-tv-text font-medium">{formatLastUpdated(xmltvLastRefresh)}</span></span>
                                    </div>
                                    {xmltvData && (
                                        <p className="text-xs text-tv-subtle pl-6">
                                            Guide data for {Object.keys(xmltvData).length.toLocaleString()} channels
                                        </p>
                                    )}
                                </div>
                                <button
                                    onClick={handleRefreshEPG}
                                    disabled={refreshingEpg}
                                    aria-busy={refreshingEpg}
                                    // Not dimmed while refreshing: the sweep shows how far it's got
                                    className="relative isolate overflow-hidden flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-accent/15 enabled:hover:bg-tv-accent/25 text-tv-accent-fg text-sm font-medium tabular-nums transition enabled:active:scale-95 disabled:cursor-default"
                                >
                                    {refreshingEpg && <EpgSweep width={formatEpgProgress(epgProgress) || '0%'} />}
                                    <RefreshCw size={16} className={refreshingEpg ? 'animate-spin' : ''} aria-hidden="true" />
                                    {refreshingEpg ? (epgProgress ? `Refreshing ${formatEpgProgress(epgProgress)}` : 'Refreshing…') : 'Refresh guide'}
                                </button>
                            </div>

                            {epgError && <ErrorBox>{epgError}</ErrorBox>}
                        </div>
                    </Section>
                )}

                {/* Data */}
                {hasChannels && (
                    <Section id="saved-data" icon={Database} title="Data" description="Everything is stored only in this browser.">
                        <StorageStatus />
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="text-sm text-tv-muted max-w-md">
                                Clear {severalPlaylists ? 'the saved channels, favorites and guide data of the playlist in use' : 'saved channels, favorites and guide data'}. Use this if the channel list looks out of date.
                            </p>
                            <button
                                onClick={handleClearCache}
                                className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-tv-danger text-sm font-medium transition active:scale-95"
                            >
                                <Trash2 size={16} aria-hidden="true" />
                                Clear saved data
                            </button>
                        </div>
                    </Section>
                )}

                {/* Stalker portal: rarely used, so tucked away at the very bottom */}
                <Section id="stalker" icon={Monitor} title="Stalker portal" description="For portals that sign in with a MAC address. Most providers use Xtream Codes or M3U instead.">
                    {!stalkerOpen ? (
                        <button
                            onClick={() => setStalkerOpen(true)}
                            className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-tv-border bg-tv-field hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                        >
                            Connect a Stalker portal
                        </button>
                    ) : (
                        <AddPlaylistForm
                            kind="stalker"
                            onDone={() => setForceShowPlaylistManager(false)}
                            onCancel={() => setStalkerOpen(false)}
                        />
                    )}
                </Section>
            </div>
        </div>
    );
};

export default PlaylistManager;
