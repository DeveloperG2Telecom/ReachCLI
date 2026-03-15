const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('splashAPI', {
  onStep: (cb) => ipcRenderer.on('splash:step', (_, step) => cb(step)),
  onError: (cb) => ipcRenderer.on('splash:error', (_, msg) => cb(msg)),
});
