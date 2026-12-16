'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('azrShell', {
  onStatus: (cb) => ipcRenderer.on('status', (_e, v) => cb(v)),
  retry: () => ipcRenderer.invoke('azr:retry'),
  open: (url) => ipcRenderer.invoke('azr:open', url),
  quit: () => ipcRenderer.invoke('azr:quit'),      // 47.01：標題畫面的 Exit
});
