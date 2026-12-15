import React, { useState } from 'react';
import { useStore } from '../../store/useStore';
import { addPlaylist, updatePlaylist, reloadPlaylist, removePlaylist, playlistName, playlistDetail } from '../../store/playlists';
import { usePlaylists, KIND_ICONS } from '../Layout/PlaylistMenu';
import { defaultScheme } from '../../utils/urlPolicy';
import { Field, ErrorBox, PrimaryButton } from './formParts';
import { useXtreamAccount, AccountBadge, AccountExtras, accountFacts } from './xtreamAccount';
import { ArrowLeftRight, Check, Globe, Loader2, Lock, Monitor, Pencil, Plus, RefreshCw, Server, Tag, Trash2, User } from 'lucide-react';

const SOURCE_TABS = [
    { id: 'xtream', label: 'Xtream Codes', icon: Server },
    { id: 'm3u', label: 'M3U URL', icon: Globe },
]; // Stalker portals are rare: they get their own section at the bottom of Settings

const EMPTY = { name: '', url: '', user: '', pass: '', mac: '' };

/**
 * A playlist's fields. playlist: the one being edited (null: a new one). onSave: async; its
 * errors are shown here.
 */
const PlaylistForm = ({ kind, playlist = null, submitLabel, loadingText, onSave, onCancel }) => {
    const [form, setForm] = useState(() => ({
        ...EMPTY, ...(kind === 'stalker' ? { url: defaultScheme, mac: '00:1A:79:00:00:00' } : {}), ...playlist,
    }));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);
    const field = (key) => ({ compact: true, value: form[key], onChange: (e) => setForm((f) => ({ ...f, [key]: e.target.value })) });

    const submit = async (e) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
            await onSave({ ...form, kind });
        } catch (err) {
            setError(err.message || "Couldn't save the playlist");
            setSaving(false);
        }
    };

    return (
        <form onSubmit={submit} className="space-y-3">
            {kind === 'm3u' && (
                <Field {...field('url')} label="M3U playlist URL" icon={Globe} type="url" inputMode="url" autoComplete="off" placeholder="https://example.com/playlist.m3u" required />
            )}
            {kind === 'xtream' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Field {...field('url')} label="Server URL" icon={Server} type="url" inputMode="url" autoComplete="url" placeholder={`${defaultScheme}your-provider.com`} required />
                    <Field {...field('user')} label="Username" icon={User} autoComplete="username" placeholder="Username" required />
                    <Field {...field('pass')} label="Password" icon={Lock} type="password" autoComplete="current-password" placeholder="Password" required />
                </div>
            )}
            {kind === 'stalker' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Field {...field('url')} label="Portal URL" hint="Usually ends with /c/" icon={Globe} type="url" inputMode="url" placeholder={`${defaultScheme}portal.example.com/c/`} required />
                    <Field {...field('mac')} label="MAC address" icon={Monitor} mono placeholder="00:1A:79:00:00:00" required />
                </div>
            )}
            <Field {...field('name')} label="Name (optional)" icon={Tag} autoComplete="off" maxLength={60} placeholder="e.g. Home, Sports provider" />
            {error && <ErrorBox>{error}</ErrorBox>}
            <div className="flex flex-wrap items-center gap-2">
                <PrimaryButton compact loading={saving} loadingText={loadingText} icon={playlist ? Check : Plus}>{submitLabel}</PrimaryButton>
                {onCancel && (
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={saving}
                        className="px-4 py-2.5 rounded-lg text-tv-muted hover:text-tv-text hover:bg-tv-hover text-sm font-medium transition disabled:opacity-60"
                    >
                        Cancel
                    </button>
                )}
            </div>
        </form>
    );
};

const ADD_LABELS = {
    xtream: ['Sign in', 'Signing in…'],
    m3u: ['Load playlist', 'Loading…'],
    stalker: ['Connect', 'Connecting…'],
};

/** Adds a playlist and switches to it. onDone: when it's in use. */
export const AddPlaylistForm = ({ kind, onDone, onCancel }) => (
    <PlaylistForm
        key={kind}
        kind={kind}
        submitLabel={ADD_LABELS[kind][0]}
        loadingText={ADD_LABELS[kind][1]}
        onSave={async (fields) => { await addPlaylist(fields); onDone(); }}
        onCancel={onCancel}
    />
);

const ICON_BUTTON = 'p-2 rounded-lg text-tv-muted hover:bg-tv-hover transition disabled:opacity-50';
const OUTLINE_BUTTON = 'flex items-center gap-2 px-3.5 py-2 rounded-lg border border-tv-border bg-tv-surface hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95 disabled:opacity-60';

/** The saved playlists: switch, add, edit, reload and remove. onAdded: a new one was added and is in use. */
const Playlists = ({ onAdded }) => {
    const { playlists, activeId, switchingId, active, error: switchError, setError: setSwitchError, pick } = usePlaylists();
    const activeCount = useStore((s) => s.channels.length + s.radioStations.length);
    const xtreamCredentials = useStore((s) => s.xtreamCredentials);
    const account = useXtreamAccount(active?.kind === 'xtream' ? xtreamCredentials : null);
    const [adding, setAdding] = useState(false);
    const [mode, setMode] = useState('xtream');
    const [editing, setEditing] = useState(null); // playlist id
    const [busy, setBusy] = useState(null); // { id, what: 'reload' | 'remove' }
    const [error, setError] = useState(null);
    const locked = !!busy || !!switchingId;

    const run = async (id, what, action) => {
        setBusy({ id, what });
        setError(null);
        setSwitchError(null);
        try {
            await action(id);
        } catch (err) {
            setError(err.message || 'Something went wrong');
        } finally {
            setBusy(null);
        }
    };

    const remove = (p) => {
        const kept = playlists.length === 1
            ? 'Its channels and TV guide are removed from this browser. Favorites, settings, watch history and media servers stay.'
            : 'Its channels, TV guide, favorites and watch history are removed from this browser. Your other playlists stay.';
        if (confirm(`Remove ${playlistName(p)}? ${kept}`)) run(p.id, 'remove', removePlaylist);
    };

    const row = (p) => {
        const inUse = p.id === activeId;
        const Icon = KIND_ICONS[p.kind];
        const switching = switchingId === p.id;
        const reloading = busy?.id === p.id && busy.what === 'reload';
        const count = inUse ? activeCount : p.channelCount || 0;
        const facts = [playlistDetail(p), `${count.toLocaleString()} channels`, ...(inUse ? accountFacts(account.account) : [])];
        return (
            <li key={p.id} className={`p-3.5 rounded-xl bg-tv-field border ${inUse ? 'border-tv-accent/60' : 'border-tv-border'}`}>
                <div className="flex flex-wrap items-center gap-3">
                    <Icon size={18} className={`flex-shrink-0 ${inUse ? 'text-tv-accent-fg' : 'text-tv-subtle'}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                            <p className="text-sm font-semibold text-tv-text truncate">{playlistName(p)}</p>
                            {inUse && <span className="px-2 py-0.5 rounded-full bg-tv-accent/15 text-tv-accent-fg text-[0.6875rem] font-semibold">In use</span>}
                            {inUse && p.kind === 'xtream' && <AccountBadge state={account} />}
                        </div>
                        <p className="mt-1 flex flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-tv-muted">
                            {facts.map((fact, i) => (
                                <React.Fragment key={i}>{i > 0 && <span className="text-tv-subtle" aria-hidden="true">·</span>}{fact}</React.Fragment>
                            ))}
                        </p>
                        {inUse && p.kind === 'xtream' && <AccountExtras state={account} />}
                    </div>
                    <div className="flex items-center gap-1">
                        {!inUse && (
                            <button onClick={() => { setError(null); pick(p.id); }} disabled={locked} aria-label={`Switch to ${playlistName(p)}`} className={OUTLINE_BUTTON}>
                                {switching ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <ArrowLeftRight size={15} aria-hidden="true" />}
                                {switching ? 'Switching…' : 'Switch'}
                            </button>
                        )}
                        {/* M3U links weren't saved before there could be several playlists: those have none to reload from */}
                        {inUse && p.url && (
                            <button onClick={() => run(p.id, 'reload', reloadPlaylist)} disabled={locked} title="Fetch the channel list again" className={OUTLINE_BUTTON}>
                                <RefreshCw size={15} className={reloading ? 'animate-spin' : ''} aria-hidden="true" />
                                {reloading ? 'Reloading…' : 'Reload channels'}
                            </button>
                        )}
                        <button
                            onClick={() => setEditing(editing === p.id ? null : p.id)}
                            disabled={locked}
                            aria-expanded={editing === p.id}
                            aria-label={`Edit ${playlistName(p)}`}
                            title="Edit name or login"
                            className={`${ICON_BUTTON} hover:text-tv-text`}
                        >
                            <Pencil size={16} />
                        </button>
                        <button
                            onClick={() => remove(p)}
                            disabled={locked}
                            aria-label={`Remove ${playlistName(p)}`}
                            title="Remove"
                            className={`${ICON_BUTTON} hover:text-tv-danger`}
                        >
                            <Trash2 size={16} />
                        </button>
                    </div>
                </div>
                {editing === p.id && (
                    <div className="mt-4 pt-4 border-t border-tv-border">
                        <PlaylistForm
                            kind={p.kind}
                            playlist={p}
                            submitLabel="Save"
                            loadingText="Saving…"
                            onSave={async (fields) => { await updatePlaylist(p.id, fields); setEditing(null); }}
                            onCancel={() => setEditing(null)}
                        />
                    </div>
                )}
            </li>
        );
    };

    return (
        <div className="space-y-4">
            {playlists.length > 0 && <ul className="space-y-2">{playlists.map(row)}</ul>}
            {(error || switchError) && <ErrorBox>{error || switchError}</ErrorBox>}

            {playlists.length > 0 && !adding ? (
                <button
                    onClick={() => setAdding(true)}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-tv-field border border-tv-border hover:bg-tv-hover text-tv-text text-sm font-medium transition active:scale-95"
                >
                    <Plus size={16} aria-hidden="true" />
                    Add a playlist
                </button>
            ) : (
                <div className={playlists.length ? 'p-4 rounded-xl border border-tv-border' : ''}>
                    <div role="tablist" aria-label="Playlist type" className="inline-flex gap-0.5 mb-4 bg-tv-field p-0.5 rounded-lg">
                        {SOURCE_TABS.map(({ id, label, icon: Icon }) => (
                            <button
                                key={id}
                                role="tab"
                                aria-selected={mode === id}
                                onClick={() => setMode(id)}
                                className={`h-8 px-3 rounded-md transition text-sm font-medium flex items-center justify-center gap-1.5 ${mode === id ? 'bg-tv-hover text-tv-text' : 'text-tv-subtle hover:text-tv-text'}`}
                            >
                                <Icon size={15} className="flex-shrink-0" aria-hidden="true" />
                                <span className="truncate">{label}</span>
                            </button>
                        ))}
                    </div>
                    <div role="tabpanel">
                        <AddPlaylistForm
                            kind={mode}
                            onDone={() => { setAdding(false); onAdded(); }}
                            onCancel={playlists.length ? () => setAdding(false) : null}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};

export default Playlists;
