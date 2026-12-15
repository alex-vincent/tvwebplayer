import plugin from 'tailwindcss/plugin';

/** @type {import('tailwindcss').Config} */

// Theme colors come from CSS variables (see src/index.css) so the app can switch
// between dark, light and OLED themes and different accent colors at runtime.
const token = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            screens: {
                // Rather than 640px, so a closed iPhone Duo on its side (594px wide, 368px tall) gets the tabs
                // at the top: it has no height to spare for the phones' tab bar
                sm: '590px',
            },
            fontFamily: {
                sans: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
            },
            colors: {
                'tv-bg': token('bg'),            // App background
                'tv-surface': token('surface'),  // Panels, cards, sidebar
                'tv-field': token('field'),      // Inputs and inset areas
                'tv-hover': token('hover'),      // Hover/selected backgrounds
                'tv-border': token('border'),    // Borders and dividers
                'tv-text': token('text'),        // Primary text
                'tv-muted': token('muted'),      // Secondary text
                'tv-subtle': token('subtle'),    // Tertiary text, placeholders
                'tv-accent': token('accent'),    // Accent fills (buttons, selection)
                'tv-accent-fg': token('accent-fg'), // Accent-colored text on the background
                'tv-on-accent': token('on-accent'), // Text on accent fills
                'tv-accent-media': token('accent-media'), // Accent over video and posters
                'tv-danger': token('danger'),    // Error text
                'tv-live': token('live'),        // Live badges and the guide's "now" line
            },
        },
    },
    plugins: [
        // no-hover: touch screens, where nothing can wait for the mouse to point at it
        plugin(({ addVariant }) => addVariant('no-hover', '@media (hover: none)')),
        // standard: the Standard style picked in Appearance, in place of the floating glass (see LOOKS in theme.js)
        plugin(({ addVariant }) => addVariant('standard', ':root[data-look="standard"] &')),
    ],
}
