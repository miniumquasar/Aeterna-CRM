/**
 * P11.8c: the Phase 11 switches as the page reads them
 * (src/renderer/src/lib/switches.ts): what the bridge was told, when it
 * carries them; otherwise the constants; and, only where there is no window
 * at all (a registry imported under Node by the smoke test),
 * AETERNA_CLIENT_FOLDERS=1 and AETERNA_ENQUIRIES=1.
 *
 * This file runs under Node, with no window, and gives itself one where a
 * case needs a page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AeternaBridge, BridgeInfo } from '@shared/ipc/bridge'
import { CLIENT_FOLDERS_OVERRIDE, ENQUIRIES_OVERRIDE, FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { currentSwitches } from '@renderer/lib/switches'

/** A page whose bridge carries this `info`, or a page with no bridge (the browser preview). */
function page(info?: BridgeInfo): void {
  const bridge = info ? ({ info } as unknown as AeternaBridge) : undefined
  vi.stubGlobal('window', { aeterna: bridge })
}

const WINDOWS: BridgeInfo = { platform: 'win32', versions: { app: '5.1.0', electron: '42' } }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('the switches the page goes by', () => {
  it('are what the bridge was told', () => {
    page({ ...WINDOWS, switches: { ...FILES_AND_MESSAGES, clientFolders: true } })
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
    page({ ...WINDOWS, switches: { ...FILES_AND_MESSAGES, clientFolders: false } })
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: false })
  })

  it('are the bridge’s even when the variable says otherwise', () => {
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, '1')
    page({ ...WINDOWS, switches: { ...FILES_AND_MESSAGES, clientFolders: false } })
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: false })
  })

  it('are the constants in a page whose bridge carries none, and in the browser preview', () => {
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, '1')
    page(WINDOWS)
    expect(currentSwitches()).toBe(FILES_AND_MESSAGES)
    page()
    expect(currentSwitches()).toBe(FILES_AND_MESSAGES)
  })

  it('are the constants under Node when the variable is not set, or is not 1', () => {
    expect(typeof window).toBe('undefined')
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, '')
    expect(currentSwitches()).toBe(FILES_AND_MESSAGES)
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, 'yes')
    expect(currentSwitches()).toBe(FILES_AND_MESSAGES)
  })

  it('turn client folders on under Node when the variable is 1, so the smoke test’s registries agree with the app it drives', () => {
    expect(typeof window).toBe('undefined')
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, ' 1 ')
    const switches = currentSwitches()
    expect(switches).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
    expect(Object.isFrozen(switches)).toBe(true)
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
  })

  it('turn enquiries on under Node by their own variable, and neither switch turns the other on', () => {
    vi.stubEnv(ENQUIRIES_OVERRIDE, '1')
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, enquiries: true })
    vi.stubEnv(CLIENT_FOLDERS_OVERRIDE, '1')
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true, enquiries: true })
    vi.stubEnv(ENQUIRIES_OVERRIDE, 'on')
    expect(currentSwitches()).toEqual({ ...FILES_AND_MESSAGES, clientFolders: true })
    page()
    expect(currentSwitches()).toBe(FILES_AND_MESSAGES)
  })
})
