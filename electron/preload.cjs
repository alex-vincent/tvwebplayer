// The page runs without Node (contextIsolation on, nodeIntegration off), so a script injected
// through a playlist, EPG or provider answer can't reach the computer. The few things the page
// needs from the main process are exposed here, one function each, and nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('plexifyDesktop', {
    /** Downloads a Google Drive or Dropbox playlist: resolves with { text } or { error }. */
    downloadCloudPlaylist: (url) => ipcRenderer.invoke('cloud-playlist:download', String(url ?? '')),
});
