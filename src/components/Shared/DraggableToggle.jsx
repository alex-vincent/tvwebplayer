import React, { useState, useRef, useEffect, useCallback } from 'react';
import { PanelLeftOpen } from 'lucide-react';

const SIZE = 48;
const MARGIN = 16;
const IDLE_DELAY = 3000; // fade out after this long without mouse/touch/keyboard activity

const clamp = (pos) => ({
    x: Math.min(window.innerWidth - SIZE - MARGIN / 2, Math.max(MARGIN / 2, pos.x)),
    y: Math.min(window.innerHeight - SIZE - MARGIN / 2, Math.max(MARGIN / 2, pos.y)),
});

/**
 * Floating button that reopens the sidebar. Drag it anywhere; click or press Enter to open.
 * Fades out when idle and reappears on any mouse, touch, scroll or keyboard activity.
 */
const DraggableToggle = ({ onToggle }) => {
    // Default: bottom-left, clear of the guide header and the player's top bar
    const [position, setPosition] = useState(() => clamp({ x: MARGIN, y: window.innerHeight - SIZE - MARGIN * 6 }));
    const [idle, setIdle] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const isDragging = useRef(false);
    const startPos = useRef({ x: 0, y: 0 });
    const idleTimer = useRef(null);

    const wake = useCallback(() => {
        setIdle(false);
        clearTimeout(idleTimer.current);
        idleTimer.current = setTimeout(() => setIdle(true), IDLE_DELAY);
    }, []);

    useEffect(() => {
        const events = ['mousemove', 'pointerdown', 'keydown', 'touchstart', 'wheel'];
        events.forEach((e) => window.addEventListener(e, wake, { passive: true }));
        window.addEventListener('scroll', wake, { passive: true, capture: true });
        wake();
        return () => {
            events.forEach((e) => window.removeEventListener(e, wake));
            window.removeEventListener('scroll', wake, { capture: true });
            clearTimeout(idleTimer.current);
        };
    }, [wake]);

    const handlePointerDown = (e) => {
        isDragging.current = false;
        startPos.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const dx = e.clientX - startPos.current.x;
        const dy = e.clientY - startPos.current.y;
        if (isDragging.current || Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            isDragging.current = true;
            setPosition((prev) => clamp({ x: prev.x + dx, y: prev.y + dy }));
            startPos.current = { x: e.clientX, y: e.clientY };
        }
    };

    const handleClick = () => {
        if (!isDragging.current) onToggle();
        isDragging.current = false;
    };

    // Stay visible while hovered or focused (keyboard/remote users)
    const hidden = idle && !hovered && !focused;

    return (
        <button
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onClick={handleClick}
            style={{ left: position.x, top: position.y, width: SIZE, height: SIZE, touchAction: 'none' }}
            className={`fixed z-[60] flex items-center justify-center bg-tv-surface border border-tv-border rounded-xl text-tv-accent-fg hover:bg-tv-hover shadow-xl cursor-grab active:cursor-grabbing transition-[opacity,background-color] duration-500 ${hidden ? 'opacity-0' : 'opacity-100'}`}
            aria-label="Show sidebar"
            title="Show sidebar (drag to move)"
        >
            <PanelLeftOpen size={22} aria-hidden="true" />
        </button>
    );
};

export default DraggableToggle;
