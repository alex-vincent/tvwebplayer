/**
 * Appearance: theme, accent color and interface size.
 * The chosen values are applied as attributes on <html> (see index.css) and mirrored
 * to localStorage so index.html can apply them before the app loads (no flash).
 */
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from './store/useStore';

export const THEMES = [
    { id: 'system', label: 'System', description: 'Follow your device' },
    { id: 'dark', label: 'Dark', description: 'Slate blue' },
    { id: 'light', label: 'Light', description: 'Bright and clean' },
    { id: 'oled', label: 'OLED Black', description: 'True black' },
];

// Preview colors for the theme picker (match index.css)
export const THEME_PREVIEW = {
    dark: { bg: '#0f172a', surface: '#1e293b', text: '#f1f5f9', muted: '#64748b' },
    light: { bg: '#f1f5f9', surface: '#ffffff', text: '#0f172a', muted: '#94a3b8' },
    oled: { bg: '#000000', surface: '#0c0c0c', text: '#f5f5f5', muted: '#525252' },
};

export const ACCENTS = [
    { id: 'blue', label: 'Blue', swatch: '#2563eb' },
    { id: 'violet', label: 'Violet', swatch: '#7c3aed' },
    { id: 'emerald', label: 'Emerald', swatch: '#059669' },
    { id: 'orange', label: 'Orange', swatch: '#ea580c' },
    { id: 'rose', label: 'Rose', swatch: '#e11d48' },
    { id: 'cyan', label: 'Cyan', swatch: '#0891b2' },
];

export const UI_SCALES = [
    { id: 'compact', label: 'Compact', size: 14 },
    { id: 'default', label: 'Default', size: 16 },
    { id: 'large', label: 'Large', size: 18 },
    { id: 'xl', label: 'Extra large', size: 20 },
];

export const DEFAULT_APPEARANCE = { theme: 'system', accent: 'blue', uiScale: 'default' };

const STORAGE_KEY = 'iptv-appearance';

export const uiScaleFactor = (uiScale) =>
    (UI_SCALES.find((s) => s.id === uiScale)?.size || 16) / 16;

const resolveTheme = (theme) => {
    if (theme !== 'system') return theme;
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
};

export const applyAppearance = ({ theme, accent, uiScale }) => {
    const root = document.documentElement;
    root.dataset.theme = resolveTheme(theme);
    root.dataset.accent = accent;
    root.style.fontSize = `${uiScaleFactor(uiScale) * 16}px`;

    const bg = getComputedStyle(root).getPropertyValue('--c-bg').trim().split(/\s+/).join(',');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', `rgb(${bg})`);

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, accent, uiScale }));
    } catch {
        // Storage unavailable (private mode): appearance still applies for this session
    }
};

/** Applies the saved appearance and follows OS light/dark changes when set to System. */
export const useAppearance = (enabled) => {
    const { theme, accent, uiScale } = useStore(useShallow((s) => ({
        theme: s.theme,
        accent: s.accent,
        uiScale: s.uiScale,
    })));

    useEffect(() => {
        if (!enabled) return;
        const appearance = { theme, accent, uiScale };
        applyAppearance(appearance);
        if (theme !== 'system') return;

        const query = window.matchMedia('(prefers-color-scheme: light)');
        const onChange = () => applyAppearance(appearance);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, [enabled, theme, accent, uiScale]);
};
