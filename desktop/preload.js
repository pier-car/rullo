'use strict';
// Espone alla pagina un piccolo oggetto: la sua presenza indica che l'app gira come programma per computer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rulloDesktop', {
  platform: process.platform,
  // tiene acceso lo schermo durante un allenamento (true) e lo rilascia alla fine (false)
  keepAwake: on => ipcRenderer.send('rullo:keep-awake', !!on)
});
