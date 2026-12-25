const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('probe', {
  hide: () => ipcRenderer.invoke('hide'), show: () => ipcRenderer.invoke('show'),
  minimize: () => ipcRenderer.invoke('minimize'), restore: () => ipcRenderer.invoke('restore'),
  resize: (w, h) => ipcRenderer.invoke('resize', w, h), done: (r) => ipcRenderer.invoke('done', r)
})
