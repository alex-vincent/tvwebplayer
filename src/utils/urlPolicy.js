/**
 * URL policy for provider, playlist, EPG and stream URLs.
 *
 * The web build (e.g. hosted on Vercel over HTTPS) only supports https://
 * sources: browsers block http:// requests from an https:// page (mixed content).
 * The Electron desktop app runs with webSecurity disabled, so it keeps http:// support.
 */

export const isElectron =
    typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent);

export const httpsOnly = !isElectron;

export const defaultScheme = httpsOnly ? 'https://' : 'http://';

/** Adds https:// to an address typed without a scheme: "provider.com" -> "https://provider.com". */
export const withScheme = (url) => {
    const u = String(url || '').trim();
    if (!u || /^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
    return `https://${u.replace(/^\/+/, '')}`;
};

// http://localhost is treated as secure by browsers, so it's allowed (handy for local testing)
export const isInsecureUrl = (url) =>
    /^\s*http:\/\//i.test(String(url || '')) &&
    !/^\s*http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));

export const insecureUrlMessage = (what = 'This URL') =>
    `${what} uses http://. The web version only supports https:// sources. Use the desktop app for http:// providers.`;

/** Throws if the URL is http:// and this build only supports https://. */
export const requireHttps = (url, what) => {
    if (httpsOnly && isInsecureUrl(url)) {
        throw new Error(insecureUrlMessage(what));
    }
};
