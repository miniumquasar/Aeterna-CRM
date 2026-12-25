/**
 * P11.8bb: the bridge the preload leaves on the page (src/preload/index.ts):
 * exactly `invoke`, `on` and `info`; a channel or an event that isn't in the
 * contract is refused before anything reaches the main process; and `info`
 * carries the Phase 11 switches the main process told this process were on
 * (the `--aeterna-switches=` argument, src/shared/files-and-messages.ts),
 * frozen, with every switch off when it was told nothing.
 *
 * Electron is stood in for: the preload runs only inside a page's process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { EVENT_CHANNEL, INVOKE_CHANNEL } from '@shared/ipc/transport'

const exposeInMainWorld = vi.fn()
const invoke = vi.fn()
const on = vi.fn()

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (...args: unknown[]) => exposeInMainWorld(...args) },
  ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args), on: (...args: unknown[]) => on(...args) }
}))

const ARGV = [...process.argv]

/** Runs the preload afresh, as a new page's process does, started with these arguments after Chromium's own. */
async function loadBridge(extra: readonly string[] = []): Promise<AeternaBridge> {
  process.argv = ['/opt/AETERNA CRM/aeterna-crm', '--type=renderer', '--enable-sandbox', ...extra]
  vi.resetModules()
  exposeInMainWorld.mockClear()
  await import('../../src/preload/index')
  expect(exposeInMainWorld).toHaveBeenCalledTimes(1)
  const [name, bridge] = exposeInMainWorld.mock.calls[0] as [string, AeternaBridge]
  expect(name).toBe('aeterna')
  return bridge
}

beforeEach(() => {
  vi.stubGlobal('__APP_VERSION__', '9.8.7')
  exposeInMainWorld.mockReset()
  invoke.mockReset()
  on.mockReset()
})
afterEach(() => {
  process.argv = [...ARGV]
  vi.unstubAllGlobals()
})

describe('the bridge', () => {
  it('is exactly invoke, on and info, with the app’s version', async () => {
    const bridge = await loadBridge()
    expect(Object.keys(bridge).sort()).toEqual(['info', 'invoke', 'on'])
    expect(bridge.info.versions.app).toBe('9.8.7')
    expect(bridge.info.platform).toBe(process.platform)
    expect(Object.isFrozen(bridge.info)).toBe(true)
    expect(Object.isFrozen(bridge.info.versions)).toBe(true)
  })

  it('tells the page every switch is off when the main process told this process nothing', async () => {
    const bridge = await loadBridge()
    expect(bridge.info.switches).toEqual({ clientFolders: false })
    expect(Object.isFrozen(bridge.info.switches)).toBe(true)
  })

  it('tells the page the switches the main process told this process were on', async () => {
    expect((await loadBridge(['--aeterna-switches='])).info.switches).toEqual({ clientFolders: false })
    const bridge = await loadBridge(['--aeterna-switches=clientFolders'])
    expect(bridge.info.switches).toEqual({ clientFolders: true })
    expect(Object.isFrozen(bridge.info.switches)).toBe(true)
  })

  it('sends a channel of the contract to the main process, and refuses any other without sending it', async () => {
    const bridge = await loadBridge()
    invoke.mockResolvedValue({ ok: true, data: { state: 'off' } })
    await expect(bridge.invoke('fileLocation.get', undefined)).resolves.toEqual({ ok: true, data: { state: 'off' } })
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNEL, 'fileLocation.get', undefined)

    const refused = await (bridge.invoke as (channel: string, req: unknown) => Promise<unknown>)('files.readAnyPath', { path: '/etc/passwd' })
    expect(refused).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('listens on the one event channel, and refuses an event the app does not send', async () => {
    const bridge = await loadBridge()
    expect(on).toHaveBeenCalledTimes(1)
    expect(on.mock.calls[0]?.[0]).toBe(EVENT_CHANNEL)
    expect(() => (bridge.on as (event: string, listener: () => void) => unknown)('no.suchEvent', () => undefined)).toThrow(/isn’t an event/)
  })
})
