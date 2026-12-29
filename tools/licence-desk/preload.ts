/**
 * The Licence Desk's bridge (docs/04_TRD.md §12.9): window.desk, the only way
 * its sandboxed page reaches the main process. It passes each call to the
 * channel of the same name in contract.ts and exposes nothing else: no
 * ipcRenderer, no Node.
 */
import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, type DeskBridge } from './contract'

const bridge: DeskBridge = {
  status: () => ipcRenderer.invoke(CHANNELS.status),
  licences: () => ipcRenderer.invoke(CHANNELS.licences),
  run: (request) => ipcRenderer.invoke(CHANNELS.run, request),
  chooseFolder: () => ipcRenderer.invoke(CHANNELS.chooseFolder),
  saveTrustFile: () => ipcRenderer.invoke(CHANNELS.saveTrustFile),
  copy: (text) => ipcRenderer.invoke(CHANNELS.copy, text),
  openFolder: () => ipcRenderer.invoke(CHANNELS.openFolder)
}

contextBridge.exposeInMainWorld('desk', bridge)
