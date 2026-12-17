// The website's dark "Graphite" colors (src/index.css), sized for a TV seen from a sofa.
export const color = {
    bg: '#111111',
    surface: '#1a1a1a',
    field: '#242424',
    hover: '#2f2f2f',
    border: '#2c2c2c',
    text: '#ededed',
    muted: '#c9c9c9',
    subtle: '#9c9c9c',
    live: '#f2554a',
    danger: '#f27870',
    lift: '#383838', // behind what has the focus, inside its white outline
    focus: '#ffffff',
    onFocus: '#111111',
    progress: '#3b82f6',
};
export const size = { title: 56, heading: 38, body: 29, small: 25, tiny: 21 };
/** Apple's margins that every TV shows in full. */
export const SAFE_X = 80;
export const SAFE_Y = 56;
/** The bar of tabs, from the top of the screen. */
export const TABS_H = 128;
/** The Live TV tab. */
export const GUIDE_EDGE = 48; // its margin: less than others', to fit more of the guide
export const GUIDE_SHIFT = 384; // how far it moves over for its categories (see slide.js)
/** Where the channel being watched plays while you browse other tabs: in the corner, beside them. On Live TV, see guideSize.js. */
export const PREVIEW = { top: SAFE_Y, right: SAFE_X, width: 420, height: 236 };
export const POSTER_W = 220;
export const POSTER_H = 330;
