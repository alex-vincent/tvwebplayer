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

export const isInsecureUrl = (url) => /^\s*http:\/\//i.test(String(url || ''));

export const insecureUrlMessage = (what = 'This URL') =>
    `${what} uses http://. The web version only supports https:// sources. Use the desktop app for http:// providers.`;

/** Throws if the URL is http:// and this build only supports https://. */
export const requireHttps = (url, what) => {
    if (httpsOnly && isInsecureUrl(url)) {
        throw new Error(insecureUrlMessage(what));
    }
};
