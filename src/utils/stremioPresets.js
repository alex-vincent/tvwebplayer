/**
 * Stremio addons that come with the app: manifest links in VITE_STREMIO_ADDONS (set when the app
 * is built, e.g. in Vercel's environment variables), separated by spaces or new lines. Each is
 * added once on this device, the first time the app loads with it; one removed in Settings stays
 * removed. Links that couldn't be read (the addon was down) are tried again on the next load.
 *
 * The links end up in the app's JavaScript, which anyone who opens the site can read: don't put
 * an addon link that holds a private key (a debrid key, say) here for a public site.
 */
import { useVodStore } from '../store/useVodStore';
import { fetchAddon, manifestUrlOf, usedResources } from './stremio';

/** The links in the variable: split at spaces and new lines (and commas before another link). */
export const presetLinks = (value = import.meta.env.VITE_STREMIO_ADDONS) => [...new Set(String(value || '')
    .split(/\s+|,(?=\s*(?:https?|stremio):\/\/)/i)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(manifestUrlOf))];

/** Adds the preset addons this device hasn't had yet, in the order listed. Call once saved state has loaded. */
export const addPresetAddons = async () => {
    const pending = presetLinks().filter((url) => !useVodStore.getState().stremioPresetsAdded.includes(url));
    if (!pending.length) return;
    const results = await Promise.allSettled(pending.map((url) => fetchAddon(url)));
    const done = [];
    results.forEach((r, i) => {
        if (r.status === 'rejected') { console.warn(`Stremio addon from VITE_STREMIO_ADDONS not added (${pending[i]}):`, r.reason?.message); return; }
        done.push(pending[i]);
        const addon = r.value;
        const { stremioAddons, addStremioAddon } = useVodStore.getState();
        if (addon.configurationRequired) { console.warn(`${addon.name} (VITE_STREMIO_ADDONS) needs setting up first: use the link its setup page gives.`); return; }
        if (!usedResources(addon).length) { console.warn(`${addon.name} (VITE_STREMIO_ADDONS) has no streams or subtitles: not added.`); return; }
        // One already added by hand (perhaps set up differently) is left as it is
        if (!stremioAddons.some((a) => a.id === addon.id)) addStremioAddon(addon);
    });
    if (done.length) useVodStore.getState().markStremioPresetsAdded(done);
};
