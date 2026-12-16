/**
 * The website's src/utils/urlPolicy.js for Apple TV: an app may load http:// addresses and isn't held
 * to what browsers allow between sites, like the desktop app. The shared code asks "isElectron" to
 * know that, so it's true here too.
 */
export const isElectron = true;
export const httpsOnly = false;
export const defaultScheme = 'http://';

export const withScheme = (url) => {
    const u = String(url || '').trim();
    if (!u || /^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return u;
    return `https://${u.replace(/^\/+/, '')}`;
};
export const isInsecureUrl = () => false;
export const insecureUrlMessage = (what = 'This URL') => `${what} can't be used.`;
export const linkBlocked = async () => false;
export const requireHttps = () => {};
