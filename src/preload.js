'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vantor', {
  getState: () => ipcRenderer.invoke('get-state'),
  saveState: (partial) => ipcRenderer.send('save-state', partial),
  suggestions: (engine, query) => ipcRenderer.invoke('suggestions', engine, query),
  news: () => ipcRenderer.invoke('news'),
  clipboardText: () => ipcRenderer.invoke('clipboard-text'),
  blocklistSize: () => ipcRenderer.invoke('blocklist-size'),
  downloadCancel: (id) => ipcRenderer.send('download-cancel', id),
  openPath: (p) => ipcRenderer.send('open-path', p),
  showInFolder: (p) => ipcRenderer.send('show-in-folder', p),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  clearData: (what) => ipcRenderer.invoke('clear-data', what),
  appVersion: () => ipcRenderer.invoke('app-version'),
  checkUpdates: () => ipcRenderer.send('check-updates'),
  clearPrivate: () => ipcRenderer.send('clear-private'),
  qrDataUrl: (text) => ipcRenderer.invoke('qr-dataurl', text),
  saveScreenshot: (dataUrl) => ipcRenderer.invoke('save-screenshot', dataUrl),
  vaultAvailable: () => ipcRenderer.invoke('vault-available'),
  vaultList: () => ipcRenderer.invoke('vault-list'),
  vaultAdd: (entry) => ipcRenderer.invoke('vault-add', entry),
  vaultReveal: (index) => ipcRenderer.invoke('vault-reveal', index),
  vaultDelete: (index) => ipcRenderer.invoke('vault-delete', index),
  onBlocked: (fn) => ipcRenderer.on('blocked', (e, data) => fn(data)),
  onDownload: (fn) => ipcRenderer.on('download', (e, data) => fn(data)),
  onOpenTab: (fn) => ipcRenderer.on('open-tab', (e, data) => fn(data)),
  onTabCrashed: (fn) => ipcRenderer.on('tab-crashed', (e, data) => fn(data))
});
