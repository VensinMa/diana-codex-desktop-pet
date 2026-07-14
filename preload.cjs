const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('dianaPet', {
  getState: () => ipcRenderer.invoke('pet:get-state'),
  setManualState: state => ipcRenderer.invoke('pet:set-manual-state', state),
  getSettings: () => ipcRenderer.invoke('pet:get-settings'),
  updateSettings: patch => ipcRenderer.invoke('pet:update-settings', patch),
  primaryAction: () => ipcRenderer.invoke('pet:primary-action'),
  openCodex: () => ipcRenderer.invoke('pet:open-codex'),
  openSettings: () => ipcRenderer.invoke('pet:open-settings'),
  moveBy: (deltaX, deltaY) => ipcRenderer.send('pet:move-by', deltaX, deltaY),
  hide: () => ipcRenderer.invoke('pet:hide'),
  showContextMenu: () => ipcRenderer.send('pet:show-context-menu'),
  setPassthrough: ignore => ipcRenderer.send('pet:set-passthrough', ignore),
  onState: callback => subscribe('pet-state', callback),
  onCursor: callback => subscribe('global-cursor', callback),
  onSettings: callback => subscribe('pet-settings', callback),
  onRandomAction: callback => subscribe('pet-random-action', callback),
  onPlayAction: callback => subscribe('pet-play-action', callback),
});
