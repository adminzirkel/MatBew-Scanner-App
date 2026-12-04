/**
 * Brücke zwischen Oberfläche und Programm: nur diese Funktionen sind für die Oberfläche
 * sichtbar (window.matbew). Kein direkter Zugriff auf Dateien, Netzwerk oder System.
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('matbew', {
  platform: process.platform,
  state: () => invoke('mb:state'),
  api: (method, path, body, token) => invoke('mb:api', method, path, body, token),
  chooseFolder: (title, defaultPath) => invoke('mb:choose-folder', title, defaultPath),
  saveFile: (opts) => invoke('mb:save-file', opts),
  openBackupFile: () => invoke('mb:open-backup-file'),
  openDocument: (opts) => invoke('mb:open-document', opts),
  printers: () => invoke('mb:printers'),
  print: (opts) => invoke('mb:print', opts),
  printToPdf: (opts) => invoke('mb:print-pdf', opts),
  openDataFolder: () => invoke('mb:open-data-folder'),
  getAutostart: () => invoke('mb:get-autostart'),
  setAutostart: (on) => invoke('mb:set-autostart', on),
  onSerialPorts: (callback) => {
    const listener = (_event, ports) => callback(ports);
    ipcRenderer.on('mb:serial-ports', listener);
    return () => ipcRenderer.removeListener('mb:serial-ports', listener);
  },
  selectSerialPort: (portId) => invoke('mb:serial-select', portId),
  serialConfig: () => invoke('mb:serial-config'),
  forgetSerialPort: () => invoke('mb:serial-forget'),
});
