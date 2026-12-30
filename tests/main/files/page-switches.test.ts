/**
 * P11.8ba: the main window is made with one argument for its page's process,
 * naming the Phase 11 switches that are on, and with the page as locked down
 * as it was (src/main/app/window.ts, mainWindowWebPreferences()). The preload
 * reads the argument back (switchesFromArguments()) into `info.switches`.
 */
import { describe, expect, it } from 'vitest'
import { mainWindowWebPreferences } from '@main/app/window'
import { CLIENT_FOLDERS_OVERRIDE, switchesFor } from '@main/files/switch'
import { FILES_AND_MESSAGES, switchesFromArguments, type FilesAndMessagesSwitches } from '@shared/files-and-messages'

const PRELOAD = '/opt/AETERNA CRM/resources/app.asar/out/preload/index.js'
const window = (switches: FilesAndMessagesSwitches, isPackaged = true): Electron.WebPreferences => mainWindowWebPreferences({ preloadPath: PRELOAD, isPackaged, switches })

describe('the main window’s page settings', () => {
  it('keep the page locked down, exactly as before the switches were told', () => {
    const { additionalArguments, ...rest } = window(FILES_AND_MESSAGES)
    expect(rest).toEqual({
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
      devTools: false
    })
    expect(additionalArguments).toHaveLength(1)
  })

  it('allow developer tools only in a copy run from source', () => {
    expect(window(FILES_AND_MESSAGES, true).devTools).toBe(false)
    expect(window(FILES_AND_MESSAGES, false).devTools).toBe(true)
  })

  it('tell the page that client folders are off, as built', () => {
    const told = window(FILES_AND_MESSAGES).additionalArguments ?? []
    expect(told).toEqual(['--aeterna-switches='])
    expect(switchesFromArguments(['aeterna-crm', '--type=renderer', ...told])).toEqual(FILES_AND_MESSAGES)
  })

  it('tell the page a switch a copy run from source turned on for itself', () => {
    const { switches } = switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1' }, false)
    const told = window(switches, false).additionalArguments ?? []
    expect(told).toEqual(['--aeterna-switches=clientFolders'])
    expect(switchesFromArguments(['electron', '--type=renderer', ...told])).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
  })

  it('tell an installed copy’s page nothing the variable asked for', () => {
    const { switches } = switchesFor({ [CLIENT_FOLDERS_OVERRIDE]: '1' }, true)
    expect(window(switches).additionalArguments).toEqual(['--aeterna-switches='])
  })

  it('add nothing else to the page’s process', () => {
    for (const clientFolders of [false, true]) {
      const told = window({ ...FILES_AND_MESSAGES, clientFolders }).additionalArguments ?? []
      expect(told.every((argument) => argument.startsWith('--aeterna-switches='))).toBe(true)
    }
  })
})
