'use strict';
const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('vero', {
  isElectron: true,
  platform: process.platform,
  loadState: () => ipcRenderer.invoke('vero:load-state'),
  saveState: state => ipcRenderer.invoke('vero:save-state', state),
  sendConfig: cfg => ipcRenderer.send('vero:config', cfg),
  shieldsStatus: () => ipcRenderer.invoke('vero:shields-status'),
  windowAction: action => ipcRenderer.send('vero:window', action),
  newWindow: privateMode => ipcRenderer.send('vero:new-window', !!privateMode),
  downloadAction: (id, action, path) => ipcRenderer.send('vero:download-action', {id, action, path}),
  pickDownloadDir: () => ipcRenderer.invoke('vero:pick-download-dir'),
  openExternal: url => ipcRenderer.send('vero:open-external', url),
  onBlocked: cb => { const h = (e, items) => cb(items); ipcRenderer.on('vero:blocked', h);
    return () => ipcRenderer.removeListener('vero:blocked', h); },
  onDownload: cb => { const h = (e, d) => cb(d); ipcRenderer.on('vero:download', h);
    return () => ipcRenderer.removeListener('vero:download', h); },
  onOpenTab: cb => { const h = (e, d) => cb(d.url); ipcRenderer.on('vero:open-tab', h);
    return () => ipcRenderer.removeListener('vero:open-tab', h); },
  onWindowState: cb => { const h = (e, d) => cb(d); ipcRenderer.on('vero:window-state', h);
    return () => ipcRenderer.removeListener('vero:window-state', h); },
  onShieldsStatus: cb => { const h = (e, d) => cb(d); ipcRenderer.on('vero:shields-status', h);
    return () => ipcRenderer.removeListener('vero:shields-status', h); },
});
