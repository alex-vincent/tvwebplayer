import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { X } from 'lucide-react';
import { overlayRoot } from './AnchoredPanel';

const SHOWN_MS = 6000;

/** The message at the bottom of the screen: { id, text, undo } or null. A new one takes its place. */
const useToast = create(() => ({ toast: null }));
let nextId = 0;

/** Says what was just removed or hidden, with a button that puts it back. */
export const showUndo = (text, undo) => useToast.setState({ toast: { id: ++nextId, text, undo } });

const dismiss = () => useToast.setState({ toast: null });

/** Draws the message (once, in App). It stays while the pointer is over it or its button has the focus. */
export const ToastHost = () => {
    const toast = useToast((s) => s.toast);
    const [held, setHeld] = useState(false);
    useEffect(() => setHeld(false), [toast?.id]);
    useEffect(() => {
        if (!toast || held) return undefined;
        const timer = setTimeout(dismiss, SHOWN_MS);
        return () => clearTimeout(timer);
    }, [toast, held]);
    if (!toast) return null;
    return createPortal(
        <div
            key={toast.id}
            role="status"
            onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHeld(true); }}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
            // Above the tab bar and whatever's playing at the bottom
            className="toast-in fixed z-[75] left-1/2 bottom-[calc(9rem+env(safe-area-inset-bottom))] sm:bottom-28 w-max max-w-[calc(100vw-1.5rem)] flex items-center gap-1 pl-4 pr-1.5 py-1.5 rounded-xl bg-tv-text text-tv-bg text-sm shadow-2xl"
        >
            <span className="truncate mr-2">{toast.text}</span>
            <button
                onClick={() => { toast.undo(); dismiss(); }}
                className="px-3 py-1.5 rounded-lg font-semibold underline underline-offset-2 hover:bg-tv-bg/10 flex-shrink-0"
            >
                Undo
            </button>
            <button onClick={dismiss} aria-label="Dismiss" className="p-2 rounded-lg opacity-70 hover:opacity-100 hover:bg-tv-bg/10 flex-shrink-0">
                <X size={14} aria-hidden="true" />
            </button>
        </div>,
        overlayRoot(),
    );
};
