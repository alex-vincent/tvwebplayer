import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { switchPlaylist, playlistName, playlistDetail, KIND_LABELS } from '../../store/playlists';
import { Check, ChevronDown, Globe, Loader2, Monitor, Server, Settings2 } from 'lucide-react';

export const KIND_ICONS = { xtream: Server, m3u: Globe, stalker: Monitor };

/** The saved playlists and switching between them: shared by the top bar's menu, the sidebar and Settings. */
export const usePlaylists = () => {
    const state = useStore(useShallow((s) => ({
        playlists: s.playlists, activeId: s.activePlaylistId, switchingId: s.switchingPlaylist,
    })));
    const [error, setError] = useState(null);
    /** Resolves to whether it's now in use. */
    const pick = async (id) => {
        setError(null);
        try {
            await switchPlaylist(id);
            return true;
        } catch (err) {
            setError(err.message || "Couldn't switch playlist");
            return false;
        }
    };
    return { ...state, active: state.playlists.find((p) => p.id === state.activeId) || null, error, setError, pick };
};

const ITEM_CLASS = 'w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-tv-hover focus-visible:bg-tv-hover focus-visible:outline-none disabled:cursor-wait';

/** The playlist in use, in the top bar: opens the list to switch to another. */
const PlaylistMenu = ({ onManage }) => {
    const { playlists, activeId, switchingId, active, error, setError, pick } = usePlaylists();
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const buttonRef = useRef(null);

    useEffect(() => {
        if (!open) return undefined;
        // Straight to the one in use, for the keyboard
        ref.current?.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
        const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [open]);

    if (!active) return null;

    const onKeyDown = (e) => {
        if (!open) return;
        if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
            buttonRef.current?.focus();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            const items = [...ref.current.querySelectorAll('[role^="menuitem"]')];
            const at = items.indexOf(document.activeElement);
            items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
        }
    };

    const choose = async (id) => { if (await pick(id)) setOpen(false); };
    const ActiveIcon = KIND_ICONS[active.kind];

    return (
        <div ref={ref} onKeyDown={onKeyDown} className="relative hidden lg:block min-w-0 mr-1">
            <button
                ref={buttonRef}
                onClick={() => { setError(null); setOpen(!open); }}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={`Playlist: ${playlistName(active)}. Switch playlist`}
                title="Switch playlist"
                className={`flex items-center gap-2 w-full min-w-0 max-w-[14rem] px-2.5 py-1 rounded-lg transition text-left ${open ? 'bg-tv-hover' : 'hover:bg-tv-hover'}`}
            >
                {switchingId
                    ? <Loader2 size={15} className="animate-spin text-tv-subtle flex-shrink-0" aria-hidden="true" />
                    : <ActiveIcon size={15} className="text-tv-subtle flex-shrink-0" aria-hidden="true" />}
                <span className="min-w-0 leading-tight">
                    <span className="block text-[0.8125rem] font-medium text-tv-text truncate">{playlistName(active)}</span>
                    <span className="block text-[0.6875rem] text-tv-subtle truncate">{KIND_LABELS[active.kind]}</span>
                </span>
                <ChevronDown size={14} className={`text-tv-subtle flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {open && (
                <div role="menu" aria-label="Playlists" className="menu-in origin-top-right absolute z-30 right-0 top-full mt-1 w-72 py-1.5 rounded-xl bg-tv-surface border border-tv-border text-tv-text text-sm shadow-2xl">
                    <div role="none" className="max-h-[60vh] overflow-y-auto thin-scrollbar">
                        {playlists.map((p) => {
                            const Icon = KIND_ICONS[p.kind];
                            return (
                                <button
                                    key={p.id}
                                    role="menuitemradio"
                                    aria-checked={p.id === activeId}
                                    disabled={!!switchingId}
                                    onClick={() => choose(p.id)}
                                    className={ITEM_CLASS}
                                >
                                    <Icon size={15} className="text-tv-muted flex-shrink-0" aria-hidden="true" />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate">{playlistName(p)}</span>
                                        <span className="block text-xs text-tv-subtle truncate">{playlistDetail(p)}</span>
                                    </span>
                                    {switchingId === p.id
                                        ? <Loader2 size={15} className="animate-spin text-tv-subtle flex-shrink-0" aria-label="Switching" />
                                        : p.id === activeId && <Check size={15} className="text-tv-accent-fg flex-shrink-0" aria-hidden="true" />}
                                </button>
                            );
                        })}
                    </div>
                    {error && <p role="alert" className="px-3 py-2 text-xs text-tv-danger">{error}</p>}
                    <div role="separator" className="my-1.5 border-t border-tv-border" />
                    <button role="menuitem" onClick={() => { setOpen(false); onManage(); }} className={ITEM_CLASS}>
                        <Settings2 size={15} className="text-tv-muted flex-shrink-0" aria-hidden="true" />
                        Add or manage playlists
                    </button>
                </div>
            )}
        </div>
    );
};

export default PlaylistMenu;
