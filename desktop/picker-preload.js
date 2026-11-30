'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pickerApi', {
  onDevices: cb => ipcRenderer.on('picker:devices', (_e, list) => cb(list)),
  ready: () => ipcRenderer.send('picker:ready'),
  select: id => ipcRenderer.send('picker:select', String(id)),
  cancel: () => ipcRenderer.send('picker:cancel')
});
