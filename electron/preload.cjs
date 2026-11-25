const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('voxwild', {
  desktop: true,
  loadSettings: () => ipcRenderer.invoke('settings:load'),
  saveSettings: (s) => ipcRenderer.invoke('settings:save', s),
  listItems: () => ipcRenderer.invoke('store:list'),
  saveItem: (item) => ipcRenderer.invoke('store:save', item),
  deleteItem: (id) => ipcRenderer.invoke('store:delete', id),
  listModels: (args) => ipcRenderer.invoke('mistral:models', args),
  transcribe: (args) => ipcRenderer.invoke('mistral:transcribe', args),
  chat: (args) => ipcRenderer.invoke('mistral:chat', args),
  saveFile: (args) => ipcRenderer.invoke('file:save', args),
  savePdf: (args) => ipcRenderer.invoke('file:pdf', args),
  info: () => ipcRenderer.invoke('app:info'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
});
