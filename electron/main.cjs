const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

// Google Drive refuses downloads requested by the page (even here, where the page skips CORS checks),
// so Google Drive and Dropbox playlists are downloaded here. See src/utils/cloudPlaylist.js.
// Only those hosts' file links are accepted, so the page can't use this to fetch anything else.
let cloudPlaylist;
ipcMain.handle('cloud-playlist:download', async (_event, url) => {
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

function createWindow() {
    const mainWindow = new BrowserWindow({
        width: 1280,
        height: 720,
        webPreferences: {
            // Updated to use .cjs extension for preload script
            preload: path.join(__dirname, 'preload.cjs'),
            nodeIntegration: true,
            contextIsolation: false, // Often needed for simple IPC/local access, but use with caution in prod.
            // CRITICAL: specific user request to allow HTTP (mixed content) for Xtream codes
            webSecurity: false,
            allowRunningInsecureContent: true
        },
        autoHideMenuBar: true, // Clean look
    });

    const startUrl = process.env.ELECTRON_START_URL || `file://${path.join(__dirname, '../dist/index.html')}`;

    // In dev, we pass the URL; in prod, we load the file
    if (process.env.ELECTRON_START_URL) {
        mainWindow.loadURL(startUrl);
        // Open DevTools in dev mode
        mainWindow.webContents.openDevTools();
    } else {
        mainWindow.loadURL(startUrl);
    }
}

app.whenReady().then(() => {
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
