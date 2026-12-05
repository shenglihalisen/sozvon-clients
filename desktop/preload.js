'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sozvon', {
  getLastUrl: () => ipcRenderer.invoke('app:getLastUrl'),
  saveUrl: (url) => ipcRenderer.invoke('app:saveUrl', url),
  clearUrl: () => ipcRenderer.invoke('app:clearUrl'),
  connect: (url) => ipcRenderer.invoke('app:connect', url),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url)
});
