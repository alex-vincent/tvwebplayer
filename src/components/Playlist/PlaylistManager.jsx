import React, { useState, useEffect, useId, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, selectRadioStations } from '../../store/useStore';
import { fetchPlaylist } from '../../utils/m3uParser';
import { fetchXtreamChannels, loginXtream, xtreamXmltvUrl, fetchXtreamAccount } from '../../utils/xtreamClient';
import { clearVodCache } from '../../utils/xtreamVod';
import { signIn as signInJellyfin, signOut as signOutJellyfin } from '../../utils/jellyfinClient';
import { signIn as signInSilo, signOut as signOutSilo } from '../../utils/siloClient';
import { SERVER_KINDS, forgetSavedCatalogs } from '../../utils/vodSources';
import { fetchAddon, configureUrl, usedResources, addonHost, manifestUrlOf } from '../../utils/stremio';
import { allRows, defaultRowIds, mdblistSlug, mdblistEntries, mdblistTitle, regionOf, testTmdbKey, useSiteTmdb } from '../../utils/discovery';
import { useVodStore, useVodAvailable } from '../../store/useVodStore';
import { BETTER_POSTERS_DEFAULTS, RATING_SOURCES, betterPosterUrl } from '../../utils/betterPosters';
import { loginStalker, fetchStalkerChannels } from '../../utils/stalkerClient';
import { loadEPG } from '../../utils/xmltvParser';
import { flushPersistStorage, requestPersistentStorage, isStoragePersistent } from '../../utils/idbStorage';
import { httpsOnly, defaultScheme, isInsecureUrl, insecureUrlMessage, withScheme } from '../../utils/urlPolicy';
import { THEMES, THEME_PREVIEW, ACCENTS, UI_SCALES } from '../../theme';
import {
    Plus, Globe, Loader2, Server, User, Lock, ArrowLeft, Trash2, RefreshCw, Clock,
    Monitor, Check, Palette, ListVideo, CalendarClock, Database, AlertTriangle, Settings, Clapperboard, History, ShieldCheck, HardDrive, X as XIcon, LogOut,
    Eye, EyeOff, Search, GripVertical, ChevronUp, ChevronDown, ArrowUpToLine, RotateCcw, KeyRound, Sparkles, ExternalLink, Image as ImageIcon,
    Puzzle, Settings2
} from 'lucide-react';

/* ---------- Small building blocks ---------- */

const Section = ({ icon: Icon, title, description, compact, children }) => (
    <section className={`bg-tv-surface border border-tv-border rounded-2xl shadow-sm ${compact ? 'px-5 py-4' : 'p-5 sm:p-6'}`}>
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

const Field = ({ label, hint, icon: Icon, mono, compact, ...inputProps }) => {
    const id = useId();
    // Address fields are plain text, so the browser doesn't reject "provider.com" for lacking
    // https://; the forms add it themselves (withScheme)
    if (inputProps.type === 'url') {
        inputProps = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, ...inputProps, type: 'text' };
    }
    return (
        <div className={compact ? 'min-w-0 space-y-1' : 'space-y-1.5'}>
            <label htmlFor={id} className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-tv-muted`}>{label}</label>
            <div className="relative">
                {Icon && <Icon className={`absolute ${compact ? 'left-3' : 'left-3.5'} top-1/2 -translate-y-1/2 text-tv-subtle pointer-events-none`} size={compact ? 16 : 18} aria-hidden="true" />}
                <input
                    id={id}
                    className={`w-full bg-tv-field border border-tv-border rounded-lg ${compact ? `py-2 text-sm ${Icon ? 'pl-9' : 'pl-3'} pr-3` : `py-3 ${Icon ? 'pl-11' : 'pl-4'} pr-4`} text-tv-text placeholder:text-tv-subtle focus:ring-2 focus:ring-tv-accent focus:border-transparent focus:ring-offset-0 outline-none transition ${mono ? 'font-mono' : ''}`}
                    {...inputProps}
                />
            </div>
            {hint && <p className="text-xs text-tv-subtle">{hint}</p>}
        </div>
    );
};

const ErrorBox = ({ children }) => (
    <div role="alert" className="flex gap-2 p-3.5 bg-red-500/10 border border-red-500/40 rounded-lg text-tv-danger text-sm">
        <AlertTriangle size={18} className="flex-shrink-0 mt-px" aria-hidden="true" />
        <span>{children}</span>
    </div>
);

const PrimaryButton = ({ loading, loadingText, icon: Icon = Plus, compact, children, ...props }) => (
    <button
        type="submit"
        disabled={loading}
        className={`${compact ? 'w-full sm:w-auto px-5 py-2.5 text-sm' : 'w-full py-3.5'} bg-tv-accent hover:brightness-110 disabled:opacity-60 disabled:cursor-wait text-tv-on-accent font-semibold rounded-lg flex items-center justify-center gap-2 transition active:scale-[0.99]`}
        {...props}
    >
        {loading ? <Loader2 className="animate-spin" size={compact ? 16 : 20} aria-hidden="true" /> : <Icon size={compact ? 16 : 20} aria-hidden="true" />}
        {loading ? loadingText : children}
    </button>
);

const SOURCE_TABS = [
    { id: 'xtream', label: 'Xtream Codes', icon: Server },
    { id: 'm3u', label: 'M3U URL', icon: Globe },
]; // Stalker portals are rare: they get their own section at the bottom of Settings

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

const AppearanceSettings = () => {
    const { theme, accent, uiScale, setAppearance } = useStore(useShallow((s) => ({
        theme: s.theme, accent: s.accent, uiScale: s.uiScale, setAppearance: s.setAppearance,
    })));

    return (
        <div className="space-y-6">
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
                            The browser said no for now. It usually agrees once Plexify is bookmarked, installed as an app, or used regularly. Try again later.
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

/* ---------- Account ---------- */

const STATUS_STYLES = {
    active: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
    expired: 'bg-red-500/15 text-tv-danger border-red-500/30',
    other: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
};

const formatDate = (ms) => new Date(ms).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

const relativeDays = (ms) => {
    const days = Math.round((ms - Date.now()) / 86400000);
    if (days === 0) return 'today';
    if (days > 0) return days === 1 ? 'in 1 day' : `in ${days.toLocaleString()} days`;
    return days === -1 ? '1 day ago' : `${(-days).toLocaleString()} days ago`;
};

/** The Xtream account's status, expiry and connections (credentials null: nothing to load). */
const useXtreamAccount = (credentials) => {
    const [state, setState] = useState({ account: null, loading: false, error: null, checkedAt: null });
    const { url, user, pass } = credentials || {};

    const load = React.useCallback(async () => {
        if (!url) return;
        setState((s) => ({ ...s, loading: true, error: null }));
        try {
            const account = await fetchXtreamAccount(url, user, pass);
            setState({ account, loading: false, error: null, checkedAt: Date.now() });
        } catch (err) {
            setState((s) => ({ ...s, loading: false, error: err.message || 'Network error' }));
        }
    }, [url, user, pass]);

    useEffect(() => {
        if (url) load();
        else setState({ account: null, loading: false, error: null, checkedAt: null });
    }, [url, load]);

    return { ...state, reload: load };
};

const accountStatusKey = (account) => (/^active$/i.test(account.status) ? 'active' : /expired/i.test(account.status) ? 'expired' : 'other');

/** "Active", "Expired"…, with a refresh button that checks the account again. */
const AccountBadge = ({ state }) => {
    const { account, loading, checkedAt, reload } = state;
    return (
        <span className="inline-flex items-center gap-1">
            {account && (
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[0.6875rem] font-semibold ${STATUS_STYLES[accountStatusKey(account)]}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                    {account.status}{account.isTrial ? ' · Trial' : ''}
                </span>
            )}
            <button
                onClick={reload}
                disabled={loading}
                aria-label="Check account again"
                title={checkedAt ? `Account checked at ${new Date(checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Click to check again.` : 'Check account'}
                className="p-1 rounded-md text-tv-subtle hover:text-tv-text hover:bg-tv-hover transition disabled:opacity-60"
            >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
        </span>
    );
};

/** Expiry, connections and member since, for the playlist card's second line. */
const accountFacts = (account) => {
    if (!account) return [];
    const expired = account.expiresAt && account.expiresAt < Date.now();
    const expiringSoon = account.expiresAt && !expired && account.expiresAt - Date.now() < 7 * 86400000;
    const full = account.maxConnections && account.activeConnections >= account.maxConnections;
    return [
        <span key="expiry" className={expired ? 'text-tv-danger' : expiringSoon ? 'text-amber-500' : ''}>
            {account.expiresAt
                ? `${expired ? 'Expired' : 'Expires'} ${formatDate(account.expiresAt)} (${relativeDays(account.expiresAt)})`
                : 'Never expires'}
        </span>,
        <span key="connections" className={`tabular-nums ${full ? 'text-tv-danger' : ''}`} title="Each device or tab playing a stream uses one connection">
            {account.activeConnections}/{account.maxConnections || '?'} connections
        </span>,
        account.createdAt && <span key="since">Member since {formatDate(account.createdAt)}</span>,
    ].filter(Boolean);
};

/** Provider message or load errors, under the playlist card's first lines. */
const AccountExtras = ({ state }) => {
    const { account, error, loading } = state;
    if (account) return account.message ? <p className="mt-1.5 text-xs text-tv-accent-fg">Provider: {account.message}</p> : null;
    if (!error && !loading) return null;
    return <p className={`mt-1.5 text-xs ${error ? 'text-tv-danger' : 'text-tv-subtle'}`}>{error ? `Couldn't load account details: ${error}` : 'Checking account…'}</p>;
};

/* ---------- Media servers ---------- */

const MediaServers = () => {
    const { servers, addMediaServer, removeMediaServer } = useVodStore(useShallow((s) => ({
        servers: s.mediaServers, addMediaServer: s.addMediaServer, removeMediaServer: s.removeMediaServer,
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
        if (!confirm(`Remove ${server.name}? Its movies and series disappear from Plexify (nothing changes on the server).`)) return;
        (server.kind === 'silo' && server.accessToken ? signOutSilo : signOutJellyfin)(server);
        if (server.kind === 'silo') forgetSavedCatalogs(server);
        removeMediaServer(server.id);
    };

    const host = (url) => { try { return new URL(url).host; } catch { return url; } };

    return (
        <div className="space-y-4">
            {servers.length > 0 && (
                <ul className="space-y-2">
                    {servers.map((server) => (
                        <li key={server.id} className="flex items-center gap-3 p-3 rounded-xl bg-tv-field border border-tv-border">
                            <HardDrive size={18} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-tv-text truncate">{server.name}</p>
                                <p className="text-xs text-tv-subtle truncate">
                                    {SERVER_KINDS[server.kind]} · {host(server.url)} · {server.userName}{server.profileName ? ` (${server.profileName})` : ''}
                                </p>
                            </div>
                            <button
                                onClick={() => remove(server)}
                                aria-label={`Remove ${server.name}`}
                                title="Remove"
                                className="p-2 rounded-lg text-tv-muted hover:text-tv-danger hover:bg-tv-hover transition"
                            >
                                <XIcon size={16} />
                            </button>
                        </li>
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
            if (!usedResources(addon).length) throw new Error(`${addon.name} has nothing Plexify uses: no streams or subtitles for movies or series. Catalogs come from your TMDB and MDBList rows instead.`);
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
        if (!confirm(`Remove ${addon.name}? Its streams and subtitles disappear from Plexify.`)) return;
        removeStremioAddon(addon.id);
    };

    const installed = new Set(addons.map((a) => manifestUrlOf(a.url)));
    const suggestions = SUGGESTED_ADDONS.filter((s) => !installed.has(s.url) && !addons.some((a) => a.name === s.name));
    const hasStreams = addons.some((a) => usedResources(a).includes('stream'));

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

            <div className="space-y-1.5 text-xs text-tv-subtle">
                <p>
                    {hasStreams
                        ? 'Their streams are another source for the titles you have, and titles on your rows that your library hasn’t got play from them too (details from TMDB).'
                        : 'Add an addon with streams to get more sources, and to watch titles on your rows that your library hasn’t got. Subtitle addons work with any library.'}
                </p>
                <p>
                    Only streams with a direct link play in a browser, so torrents are left out. Set addons such as Torrentio up with a debrid service to get links that play here.
                    Addon links can hold your settings for them, like a debrid key: they&apos;re kept only on this device.
                </p>
            </div>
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
    const q = filter.trim().toLowerCase();
    const hiddenCount = all.filter((g) => hidden.has(g)).length;
    const matching = all.filter((g) => (!q || g.toLowerCase().includes(q)) &&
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

const SwitchButton = ({ id, checked, onChange, disabled }) => (
    <button
        id={id}
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 flex-shrink-0 rounded-full transition disabled:opacity-50 disabled:cursor-not-allowed ${checked ? 'bg-tv-accent' : 'bg-tv-field border border-tv-border'}`}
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
        progress: s.progress, clearProgress: s.clearProgress, serverCount: s.mediaServers.length,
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

const PlaylistManager = () => {
    const {
        setChannels,
        setForceShowPlaylistManager,
        channels,
        clearCache,
        signOutPlaylist,
        setXtreamCredentials,
        xtreamCredentials,
        xmltvData,
        xmltvLastRefresh,
        setXmltvData,
        customEpgUrl,
        setCustomEpgUrl,
        setStalkerCredentials,
        stalkerCredentials
    } = useStore(useShallow((s) => ({
        setChannels: s.setChannels,
        setForceShowPlaylistManager: s.setForceShowPlaylistManager,
        channels: s.channels,
        clearCache: s.clearCache,
        signOutPlaylist: s.signOutPlaylist,
        setXtreamCredentials: s.setXtreamCredentials,
        xtreamCredentials: s.xtreamCredentials,
        xmltvData: s.xmltvData,
        xmltvLastRefresh: s.xmltvLastRefresh,
        setXmltvData: s.setXmltvData,
        customEpgUrl: s.customEpgUrl,
        setCustomEpgUrl: s.setCustomEpgUrl,
        setStalkerCredentials: s.setStalkerCredentials,
        stalkerCredentials: s.stalkerCredentials,
    })));
    const [mode, setMode] = useState(() => (xtreamCredentials ? 'xtream' : channels.length && !stalkerCredentials ? 'm3u' : 'xtream'));
    const [stalkerOpen, setStalkerOpen] = useState(false);
    const [stalkerError, setStalkerError] = useState(null);
    const [url, setUrl] = useState('');
    const [xtream, setXtream] = useState({ url: '', user: '', pass: '' });
    const [stalker, setStalker] = useState({ url: defaultScheme, mac: '00:1A:79:00:00:00' });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [refreshingEpg, setRefreshingEpg] = useState(false);
    const [epgError, setEpgError] = useState(null);
    const [changingSource, setChangingSource] = useState(false); // signed in, but showing the forms to switch playlist
    const hasChannels = channels.length > 0;
    const vodShown = useVodAvailable(); // Movies & series are on and have a source

    // What's signed in, for the Playlist section's header row
    const hostOf = (u) => { try { return new URL(u).host; } catch { return u || ''; } };
    const connected = !hasChannels ? null
        : xtreamCredentials?.url ? { kind: 'Xtream Codes', name: hostOf(xtreamCredentials.url), user: xtreamCredentials.user }
        : stalkerCredentials?.url ? { kind: 'Stalker portal', name: hostOf(stalkerCredentials.url) }
        : { kind: 'M3U playlist', name: 'Playlist link' };

    const account = useXtreamAccount(connected && xtreamCredentials?.url ? xtreamCredentials : null);

    const handleSignOut = async () => {
        if (!confirm('Sign out of this playlist? Its channels and TV guide are removed from this browser. Favorites, settings, watch history and media servers stay.')) return;
        signOutPlaylist();
        clearVodCache();
        setChangingSource(false);
        setXtream({ url: '', user: '', pass: '' });
        setStalker({ url: defaultScheme, mac: '00:1A:79:00:00:00' });
        setUrl('');
        setError(null);
        setForceShowPlaylistManager(true); // stay on Settings
        await flushPersistStorage();
    };

    // Load stored credentials
    useEffect(() => {
        if (xtreamCredentials) {
            setXtream({
                url: xtreamCredentials.url || '',
                user: xtreamCredentials.user || '',
                pass: xtreamCredentials.pass || ''
            });
        }
        if (stalkerCredentials) {
            setStalker({
                url: stalkerCredentials.url || defaultScheme,
                mac: stalkerCredentials.mac || ''
            });
        }
    }, [xtreamCredentials, stalkerCredentials]);

    const switchMode = (next) => {
        setMode(next);
        setError(null);
    };

    const handleClearCache = async () => {
        if (confirm('Clear saved channels, favorites and guide data from this browser? Your playlist login is kept.')) {
            clearCache();
            await flushPersistStorage(); // Make sure the cleared state is saved before reloading
            window.location.reload();
        }
    };

    const handleFetchM3U = async () => {
        const playlistUrl = withScheme(url);
        if (!playlistUrl) return;
        if (playlistUrl !== url) setUrl(playlistUrl);
        if (httpsOnly && isInsecureUrl(playlistUrl)) {
            setError(insecureUrlMessage('The playlist URL'));
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const fetched = await fetchPlaylist(playlistUrl);
            if (fetched.length === 0) throw new Error('The playlist has no channels.');
            setChannels(fetched);
            setChangingSource(false);
            setForceShowPlaylistManager(false);
        } catch (err) {
            // fetchPlaylist's errors are whole sentences that say what went wrong and what to do
            setError(`Couldn't load the playlist. ${err.message || 'Check the URL.'}`);
        } finally {
            setLoading(false);
        }
    };

    const handleFetchXtream = async () => {
        const credentials = { ...xtream, url: withScheme(xtream.url) };
        if (!credentials.url || !credentials.user || !credentials.pass) return;
        if (credentials.url !== xtream.url) setXtream(credentials);
        if (httpsOnly && isInsecureUrl(credentials.url)) {
            setError(insecureUrlMessage('The Xtream server URL'));
            return;
        }
        setLoading(true);
        setError(null);
        try {
            setXtreamCredentials(credentials);
            clearVodCache();
            await loginXtream(credentials.url, credentials.user, credentials.pass);
            const fetched = await fetchXtreamChannels(credentials.url, credentials.user, credentials.pass);
            setChannels(fetched);
            setChangingSource(false);
            setForceShowPlaylistManager(false);
        } catch (err) {
            setError(`Xtream sign-in failed: ${err.message || 'network error'}. Check the server URL and your login.`);
        } finally {
            setLoading(false);
        }
    };

    // Errors show under the Stalker form, or beside "Reload channels" when reloading
    const handleFetchStalker = async (report = setStalkerError) => {
        const portal = { ...stalker, url: withScheme(stalker.url) };
        if (!portal.url || !portal.mac) return;
        if (portal.url !== stalker.url) setStalker(portal);
        if (httpsOnly && isInsecureUrl(portal.url)) {
            report(insecureUrlMessage('The Stalker portal URL'));
            return;
        }
        setLoading(true);
        report(null);
        try {
            setStalkerCredentials(portal);
            const { token } = await loginStalker(portal.url, portal.mac);
            const fetched = await fetchStalkerChannels(portal.url, portal.mac, token);
            setChannels(fetched);
            setChangingSource(false);
            setForceShowPlaylistManager(false);
        } catch (err) {
            console.error(err);
            report(`Stalker connection failed: ${err.message}. The portal must allow requests from this site (CORS).`);
        } finally {
            setLoading(false);
        }
    };

    // Reload channels with the saved login
    const canReload = !!(xtreamCredentials?.url || stalkerCredentials?.url);
    const handleReload = () => (xtreamCredentials?.url ? handleFetchXtream() : handleFetchStalker(setError));

    const formatLastUpdated = (timestamp) => {
        if (!timestamp) return 'Never';
        return new Date(timestamp).toLocaleString([], {
            month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
        });
    };

    const handleRefreshEPG = async () => {
        if (!xtreamCredentials && !customEpgUrl) {
            setEpgError('No guide source set. Add a custom EPG URL or sign in with Xtream Codes.');
            return;
        }

        setRefreshingEpg(true);
        setEpgError(null);
        try {
            const epgUrl = withScheme(customEpgUrl) ||
                xtreamXmltvUrl(xtreamCredentials.url, xtreamCredentials.user, xtreamCredentials.pass);
            const parsedData = await loadEPG(epgUrl, channels);
            setXmltvData(parsedData, Date.now());
        } catch (err) {
            console.error('Failed to refresh EPG:', err);
            setEpgError(`Couldn't refresh the guide: ${err.message || 'Unknown error'}`);
        } finally {
            setRefreshingEpg(false);
        }
    };

    return (
        <div className="h-full overflow-y-auto custom-scrollbar">
            <div className="max-w-3xl mx-auto px-4 sm:px-8 py-6 sm:py-10 space-y-6">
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
                    {hasChannels && (
                        <button
                            onClick={() => setForceShowPlaylistManager(false)}
                            className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                        >
                            <ArrowLeft size={18} aria-hidden="true" />
                            Back to guide
                        </button>
                    )}
                </header>

                {/* Playlist source */}
                <Section
                    icon={ListVideo}
                    title="Playlist"
                    description={connected && !changingSource
                        ? 'Where your channels come from.'
                        : 'Load channels from Xtream Codes or an M3U link.'}
                >
                    {connected && (
                        <div className={`flex flex-wrap items-start gap-3 p-3.5 rounded-xl bg-tv-field border border-tv-border ${changingSource ? 'mb-5' : ''}`}>
                            <div className="min-w-0 flex-1 basis-64">
                                <div className="flex items-center gap-2 min-w-0">
                                    {!account.account && <span className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />}
                                    <p className="text-sm font-semibold text-tv-text truncate">
                                        {connected.user ? `${connected.user} @ ` : ''}{connected.name}
                                    </p>
                                    {xtreamCredentials?.url && <AccountBadge state={account} />}
                                </div>
                                <p className="mt-1 flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-tv-muted">
                                    {[`${connected.kind}`, `${channels.length.toLocaleString()} channels`, ...accountFacts(account.account)]
                                        .map((fact, i) => <React.Fragment key={i}>{i > 0 && <span className="text-tv-subtle" aria-hidden="true">·</span>}{fact}</React.Fragment>)}
                                </p>
                                {xtreamCredentials?.url && <AccountExtras state={account} />}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {canReload && !changingSource && (
                                    <button
                                        onClick={handleReload}
                                        disabled={loading}
                                        title="Fetch the channel list again with your saved login"
                                        className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-tv-border bg-tv-surface hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95 disabled:opacity-60"
                                    >
                                        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
                                        {loading ? 'Reloading…' : 'Reload channels'}
                                    </button>
                                )}
                                <button
                                    onClick={() => { setChangingSource(!changingSource); setError(null); }}
                                    aria-expanded={changingSource}
                                    className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-tv-border bg-tv-surface hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                                >
                                    {changingSource ? 'Cancel' : 'Change'}
                                </button>
                                <button
                                    onClick={handleSignOut}
                                    className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-tv-danger text-sm font-medium transition active:scale-95"
                                >
                                    <LogOut size={15} aria-hidden="true" />
                                    Sign out
                                </button>
                            </div>
                        </div>
                    )}
                    {connected && !changingSource && error && <div className="mt-4"><ErrorBox>{error}</ErrorBox></div>}

                    {(!connected || changingSource) && (<>
                    <div role="tablist" aria-label="Playlist type" className="inline-flex gap-0.5 mb-4 bg-tv-field p-0.5 rounded-lg">
                        {SOURCE_TABS.map(({ id, label, icon: Icon }) => (
                            <button
                                key={id}
                                role="tab"
                                aria-selected={mode === id}
                                onClick={() => switchMode(id)}
                                className={`h-8 px-3 rounded-md transition text-sm font-medium flex items-center justify-center gap-1.5 ${mode === id ? 'bg-tv-hover text-tv-text' : 'text-tv-subtle hover:text-tv-text'}`}
                            >
                                <Icon size={15} className="flex-shrink-0" aria-hidden="true" />
                                <span className="truncate">{label}</span>
                            </button>
                        ))}
                    </div>

                    <div role="tabpanel">
                        {mode === 'm3u' && (
                            <form onSubmit={(e) => { e.preventDefault(); handleFetchM3U(); }} className="space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                                <div className="flex-1 min-w-0">
                                <Field
                                    compact
                                    label="M3U playlist URL"
                                    icon={Globe}
                                    type="url"
                                    inputMode="url"
                                    autoComplete="off"
                                    value={url}
                                    onChange={(e) => setUrl(e.target.value)}
                                    placeholder="https://example.com/playlist.m3u"
                                    required
                                />
                                </div>
                                <PrimaryButton compact loading={loading} loadingText="Loading…">Load playlist</PrimaryButton>
                                </div>
                                {error && <ErrorBox>{error}</ErrorBox>}
                            </form>
                        )}

                        {mode === 'xtream' && (
                            <form onSubmit={(e) => { e.preventDefault(); handleFetchXtream(); }} className="space-y-3">
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <div className="min-w-0">
                                <Field
                                    compact
                                    label="Server URL"
                                    icon={Server}
                                    type="url"
                                    inputMode="url"
                                    autoComplete="url"
                                    value={xtream.url}
                                    onChange={(e) => setXtream({ ...xtream, url: e.target.value })}
                                    placeholder={`${defaultScheme}your-provider.com`}
                                    required
                                />
                                </div>
                                    <Field
                                        compact
                                        label="Username"
                                        icon={User}
                                        autoComplete="username"
                                        value={xtream.user}
                                        onChange={(e) => setXtream({ ...xtream, user: e.target.value })}
                                        placeholder="Username"
                                        required
                                    />
                                    <Field
                                        compact
                                        label="Password"
                                        icon={Lock}
                                        type="password"
                                        autoComplete="current-password"
                                        value={xtream.pass}
                                        onChange={(e) => setXtream({ ...xtream, pass: e.target.value })}
                                        placeholder="Password"
                                        required
                                    />
                                </div>
                                {error && <ErrorBox>{error}</ErrorBox>}
                                <div className="flex">
                                    <PrimaryButton compact loading={loading} loadingText="Signing in…">
                                        {xtreamCredentials ? 'Sign in and reload channels' : 'Sign in'}
                                    </PrimaryButton>
                                </div>
                            </form>
                        )}

                    </div>
                    </>)}
                </Section>


                {/* Live TV categories: show/hide and order */}
                {hasChannels && (
                    <div id="hidden-categories" className="scroll-mt-4">
                        <Section icon={EyeOff} title="Live TV categories" description="Choose which categories to show, and their order. Saved on this device.">
                            <LiveCategories />
                        </Section>
                    </div>
                )}

                {/* Media servers */}
                <Section icon={HardDrive} title="Media servers" description="Add your Silo Server or Jellyfin to browse its movies and series here too.">
                    <MediaServers />
                </Section>

                {/* Stremio addons */}
                <div id="stremio-addons" className="scroll-mt-4">
                    <Section icon={Puzzle} title="Stremio addons" description="Add Stremio addons by their manifest link for more streams and subtitles in Movies & Series. Saved on this device.">
                        <StremioAddons />
                    </Section>
                </div>

                {/* Movies & series home */}
                {vodShown && (
                    <div id="discover-settings" className="scroll-mt-4">
                        <Section icon={Sparkles} title="Movies & series home" description="Rows of titles from TMDB and MDBList lists, showing what's in your library. Saved on this device.">
                            <DiscoverSettings />
                        </Section>
                    </div>
                )}

                {/* Poster artwork */}
                {vodShown && (
                    <Section compact icon={ImageIcon} title="Poster artwork" description="Movie and series posters drawn by BetterPosters, with tags for what's trending, genre and rating. Titles it doesn't know keep their own poster.">
                        <PosterSettings />
                    </Section>
                )}

                {/* Tabs next to Live TV */}
                <Section compact icon={Clapperboard} title="Sports, radio, movies & series" description="Tabs next to Live TV. Turn them off to use the app for live TV only.">
                    <SectionSettings hasXtream={!!xtreamCredentials} hasChannels={hasChannels} />
                </Section>

                {/* Appearance */}
                <Section icon={Palette} title="Appearance" description="Choose a theme, accent color and text size. Saved on this device.">
                    <AppearanceSettings />
                </Section>

                {/* TV guide */}
                {hasChannels && (
                    <Section icon={CalendarClock} title="TV guide (EPG)" description="Programme information shown in the guide. Refreshes automatically every 8 hours.">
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
                                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-accent/15 hover:bg-tv-accent/25 text-tv-accent-fg text-sm font-medium transition active:scale-95 disabled:opacity-60 disabled:cursor-wait"
                                >
                                    <RefreshCw size={16} className={refreshingEpg ? 'animate-spin' : ''} aria-hidden="true" />
                                    {refreshingEpg ? 'Refreshing…' : 'Refresh guide'}
                                </button>
                            </div>

                            {epgError && <ErrorBox>{epgError}</ErrorBox>}
                        </div>
                    </Section>
                )}

                {/* Data */}
                {hasChannels && (
                    <Section icon={Database} title="Data" description="Everything is stored only in this browser.">
                        <StorageStatus />
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="text-sm text-tv-muted max-w-md">
                                Clear saved channels, favorites and guide data. Use this if the channel list looks out of date.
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
                <Section icon={Monitor} title="Stalker portal" description="For portals that sign in with a MAC address. Most providers use Xtream Codes or M3U instead.">
                    {!stalkerOpen ? (
                        <button
                            onClick={() => setStalkerOpen(true)}
                            className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-tv-border bg-tv-field hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                        >
                            {stalkerCredentials ? 'Change Stalker portal' : 'Connect a Stalker portal'}
                        </button>
                    ) : (
                        <form onSubmit={(e) => { e.preventDefault(); handleFetchStalker(); }} className="space-y-5">
                            <Field
                                label="Portal URL"
                                hint="Usually ends with /c/"
                                icon={Globe}
                                type="url"
                                inputMode="url"
                                value={stalker.url}
                                onChange={(e) => setStalker({ ...stalker, url: e.target.value })}
                                placeholder={`${defaultScheme}portal.example.com/c/`}
                                required
                            />
                            <Field
                                label="MAC address"
                                icon={Monitor}
                                mono
                                value={stalker.mac}
                                onChange={(e) => setStalker({ ...stalker, mac: e.target.value })}
                                placeholder="00:1A:79:00:00:00"
                                required
                            />
                            {stalkerError && <ErrorBox>{stalkerError}</ErrorBox>}
                            <PrimaryButton loading={loading} loadingText="Connecting…">Connect</PrimaryButton>
                        </form>
                    )}
                </Section>
            </div>
        </div>
    );
};

export default PlaylistManager;
