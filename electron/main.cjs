const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const startUrl = process.env.ELECTRON_START_URL || pathToFileURL(path.join(__dirname, '../dist/index.html')).href;

/** True for an address inside the app itself (its own files, or the dev server in `npm run electron:dev`). */
const isAppUrl = (raw) => {
    try {
        const url = new URL(raw);
        const start = new URL(startUrl);
        if (start.protocol === 'file:') return url.protocol === 'file:' && url.pathname === start.pathname;
        return url.origin === start.origin;
    } catch {
        return false;
    }
};

/** Opens web links (trailers, "open in new tab") in the computer's browser; anything else is ignored. */
const openOutside = (raw) => {
    try {
        const { protocol } = new URL(raw);
        if (protocol === 'https:' || protocol === 'http:') shell.openExternal(raw);
    } catch { /* not a URL */ }
};

// Google Drive refuses downloads requested by the page (even here, where the page skips CORS checks),
// so Google Drive and Dropbox playlists are downloaded here. See src/utils/cloudPlaylist.js.
// Only those hosts' file links are accepted, so the page can't use this to fetch anything else.
let cloudPlaylist;
ipcMain.handle('cloud-playlist:download', async (event, url) => {
    // Only the app's own page may ask
    if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) return { error: 'Not allowed' };
    try {
        cloudPlaylist ??= import(pathToFileURL(path.join(__dirname, '../src/utils/cloudPlaylist.js')).href);
        const { downloadCloudPlaylistText } = await cloudPlaylist;
        return { text: await downloadCloudPlaylistText(url) };
    } catch (err) {
        return { error: err?.name === 'CloudPlaylistError' ? err.message : "The playlist couldn't be downloaded. Try again later." };
    }
});

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (require('electron-squirrel-startup')) {
    app.quit();
}

// Every window: no other site is ever loaded inside the app. Links that would open a window or
// leave the app's page go to the computer's browser instead.
app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
        openOutside(url);
        return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
        if (isAppUrl(url)) return;
        event.preventDefault();
        openOutside(url);
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
});

function createWindow() {
    const mainWindow = new BrowserWindow({
        width: 1280,
        height: 720,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            // The page shows playlists, guides and artwork from third-party providers, so it gets no
            // Node.js access: what it needs from this process is exposed in preload.cjs.
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            // Needed for IPTV providers: most Xtream / Stalker servers are http:// only and send no
            // CORS headers, which a normal web page can't use. Safe only because the page has no
            // Node access and no other site can be loaded in the app (see above).
            webSecurity: false,
            allowRunningInsecureContent: true,
        },
        autoHideMenuBar: true, // Clean look
    });

    mainWindow.loadURL(startUrl);
    // Open DevTools in dev mode
    if (process.env.ELECTRON_START_URL) mainWindow.webContents.openDevTools();
}

// Electron grants every permission a page asks for unless told otherwise. The app needs only fullscreen
// and copying a stream link, so camera, microphone, location, notifications and the rest are refused.
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write']);

app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
        callback(ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details?.requestingUrl));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
        ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details?.requestingUrl || contents?.getURL()));
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
