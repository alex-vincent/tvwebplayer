/**
 * Small IndexedDB key/value store.
 *
 * localStorage is capped at ~5 MB, which large playlists exceed. IndexedDB has a
 * much larger quota and stores objects directly (no JSON.stringify on every save).
 */

const DB_NAME = 'iptv-pro';
const STORE = 'kv';

let dbPromise;
const openDb = () => {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }
    return dbPromise;
};

const run = async (mode, fn) => {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
};

export const idbGet = (key) => run('readonly', (s) => s.get(key));
export const idbSet = (key, value) => run('readwrite', (s) => s.put(value, key));
export const idbDel = (key) => run('readwrite', (s) => s.delete(key));

/**
 * zustand PersistStorage backed by IndexedDB.
 * Writes are debounced so rapid state changes don't each copy the whole channel list.
 * Migrates a value previously saved in localStorage on first read.
 */
const pending = new Map();
let flushTimer = null;

export const flushPersistStorage = async () => {
    clearTimeout(flushTimer);
    flushTimer = null;
    const entries = [...pending.entries()];
    pending.clear();
    await Promise.all(entries.map(([name, value]) =>
        idbSet(name, value).catch((err) => console.warn('Failed to save state:', err))
    ));
};

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { flushPersistStorage(); });
}

export const idbPersistStorage = {
    getItem: async (name) => {
        try {
            const value = await idbGet(name);
            if (value != null) return value;

            const legacy = localStorage.getItem(name);
            if (legacy) {
                const parsed = JSON.parse(legacy);
                await idbSet(name, parsed);
                localStorage.removeItem(name);
                return parsed;
            }
        } catch (err) {
            console.warn('Failed to load saved state:', err);
        }
        return null;
    },
    setItem: (name, value) => {
        pending.set(name, value);
        clearTimeout(flushTimer);
        flushTimer = setTimeout(flushPersistStorage, 400);
    },
    removeItem: async (name) => {
        pending.delete(name);
        try {
            await idbDel(name);
        } catch (err) {
            console.warn('Failed to remove saved state:', err);
        }
    },
};

/**
 * Asks the browser to keep this site's storage (channels, favorites, history) instead of
 * clearing it automatically when space runs low. Chrome/Edge usually grant this silently;
 * Firefox may ask once. Resolves to true when storage is persistent.
 */
export const requestPersistentStorage = async () => {
    try {
        if (!navigator.storage?.persist) return false;
        if (await navigator.storage.persisted()) return true;
        return await navigator.storage.persist();
    } catch {
        return false;
    }
};

/** Whether storage is currently persistent (null if the browser can't say). */
export const isStoragePersistent = async () => {
    try {
        return navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    } catch {
        return null;
    }
};
