/**
 * The Licence Desk window's one door to its main process: window.desk. Each
 * call is one named request (api.ts); nothing else of Electron or Node is
 * reachable from the window.
 */
import { contextBridge, ipcRenderer } from 'electron'
import type { DeskApi } from './api'

const call = (channel: string) => (arg?: unknown) => ipcRenderer.invoke(channel, arg)

const desk: DeskApi = {
  status: call('desk:status'),
  chooseFolder: call('desk:choose-folder'),
  setUp: call('desk:set-up'),
  unlock: call('desk:unlock'),
  lock: call('desk:lock'),
  issue: call('desk:issue'),
  renew: call('desk:renew'),
  replace: call('desk:replace'),
  withdraw: call('desk:withdraw'),
  clockReset: call('desk:clock-reset'),
  show: call('desk:show'),
  check: call('desk:check'),
  firms: call('desk:firms'),
  due: call('desk:due'),
  trustFile: call('desk:trust-file'),
  saveTrustFile: call('desk:save-trust-file'),
  copy: call('desk:copy'),
  email: call('desk:email'),
  onLocked(callback) {
    const listener = (): void => callback()
    ipcRenderer.on('desk:locked', listener)
    return () => ipcRenderer.removeListener('desk:locked', listener)
  }
} satisfies DeskApi

contextBridge.exposeInMainWorld('desk', desk)
