/**
 * P11.8bb: the bridge the preload leaves on the page (src/preload/index.ts):
 * exactly `invoke`, `on`, the two `addDropped…` and `info`; a channel or an event that
 * isn't in the contract is refused before anything reaches the main process;
 * the paths of dropped files are read and sent by the bridge alone (P11.61a),
 * and the channel that takes them is refused to `invoke`; and `info`
 * carries the Phase 11 switches the main process told this process were on
 * (the `--aeterna-switches=` argument, src/shared/files-and-messages.ts),
 * frozen, with every switch off when it was told nothing.
 *
 * Electron is stood in for: the preload runs only inside a page's process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { switchesFromArguments } from '@shared/files-and-messages'
import { BRIDGE_ONLY, type AeternaBridge } from '@shared/ipc/bridge'
import { isChannel } from '@shared/ipc/contract'
import { EVENT_CHANNEL, INVOKE_CHANNEL } from '@shared/ipc/transport'

/** The Phase 11 switches with none of them on, whatever they are. */
const NONE_ON = switchesFromArguments([])

const exposeInMainWorld = vi.fn()
const invoke = vi.fn()
const on = vi.fn()
const getPathForFile = vi.fn()

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (...args: unknown[]) => exposeInMainWorld(...args) },
  ipcRenderer: { invoke: (...args: unknown[]) => invoke(...args), on: (...args: unknown[]) => on(...args) },
  webUtils: { getPathForFile: (...args: unknown[]) => getPathForFile(...args) }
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
  getPathForFile.mockReset()
})
afterEach(() => {
  process.argv = [...ARGV]
  vi.unstubAllGlobals()
})

describe('the bridge', () => {
  it('is exactly invoke, on, the two ways to drop files and info, with the app’s version', async () => {
    const bridge = await loadBridge()
    expect(Object.keys(bridge).sort()).toEqual(['addDropped', 'addDroppedToEnquiry', 'info', 'invoke', 'on'])
    expect(bridge.info.versions.app).toBe('9.8.7')
    expect(bridge.info.platform).toBe(process.platform)
    expect(Object.isFrozen(bridge.info)).toBe(true)
    expect(Object.isFrozen(bridge.info.versions)).toBe(true)
  })

  it('tells the page every switch is off when the main process told this process nothing', async () => {
    const bridge = await loadBridge()
    expect(bridge.info.switches).toEqual(NONE_ON)
    expect(Object.isFrozen(bridge.info.switches)).toBe(true)
  })

  it('tells the page the switches the main process told this process were on', async () => {
    expect((await loadBridge(['--aeterna-switches='])).info.switches).toEqual(NONE_ON)
    const bridge = await loadBridge(['--aeterna-switches=clientFolders'])
    expect(bridge.info.switches).toEqual({ ...NONE_ON, clientFolders: true })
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

describe('dropped files', () => {
  const REQ = { clientId: 7, subFolder: 'VAT' }
  const ADDED = { added: [{ id: 1, fileName: 'Letter.pdf', subFolder: 'VAT', sizeBytes: 9, already: null }], skipped: [{ name: 'A folder', reason: 'Only files can be added.' }], cancelled: false }
  /** Files as a drop gives them: Electron knows the path of each named here, and of no other. */
  const dropped = (paths: Record<string, string>, ...names: string[]): File[] => {
    const files = names.map((name) => new File(['made up'], name))
    getPathForFile.mockImplementation((file: unknown) => {
      if (!(file instanceof File)) throw new TypeError('not a File')
      return paths[file.name] ?? ''
    })
    return files
  }

  it('are sent by the bridge, which reads each path itself', async () => {
    const bridge = await loadBridge()
    invoke.mockResolvedValue({ ok: true, data: ADDED })
    const files = dropped({ 'Letter.pdf': '/made/Letter.pdf', 'A folder': '/made/A folder' }, 'Letter.pdf', 'A folder')
    await expect(bridge.addDropped!(REQ, files)).resolves.toEqual({ ok: true, data: ADDED })
    expect(invoke.mock.calls).toEqual([[INVOKE_CHANNEL, 'files.addDropped', { ...REQ, paths: ['/made/Letter.pdf', '/made/A folder'] }]])
  })

  it('leave a page no way to send a path: not in the request, not as a file it made up, and not through invoke', async () => {
    const bridge = await loadBridge()
    invoke.mockResolvedValue({ ok: true, data: ADDED })
    const files = dropped({ 'Letter.pdf': '/made/Letter.pdf' }, 'Letter.pdf')
    await bridge.addDropped!({ ...REQ, paths: ['/etc/passwd'] } as never, [...files, { name: 'passwd', path: '/etc/passwd' } as never])
    expect(invoke.mock.calls).toEqual([[INVOKE_CHANNEL, 'files.addDropped', { ...REQ, paths: ['/made/Letter.pdf'] }]])
    invoke.mockClear()

    expect([...BRIDGE_ONLY]).toEqual(['files.addDropped', 'enquiryFiles.addDropped'])
    for (const channel of BRIDGE_ONLY) {
      expect(isChannel(channel)).toBe(true)
      await expect(bridge.invoke(channel, { clientId: 7, paths: ['/etc/passwd'] } as never)).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } })
    }
    expect(invoke).not.toHaveBeenCalled()
  })

  it('go to an enquiry’s folder by the same rule, and by its own channel', async () => {
    const bridge = await loadBridge()
    const added = { added: [{ id: 1, fileName: 'Letter.pdf', subFolder: 'General', sizeBytes: 9 }], skipped: [], cancelled: false }
    invoke.mockResolvedValue({ ok: true, data: added })
    const files = dropped({ 'Letter.pdf': '/made/Letter.pdf' }, 'Attachment.msg', 'Letter.pdf')
    await expect(bridge.addDroppedToEnquiry!({ enquiryId: 3, paths: ['/etc/passwd'] } as never, files)).resolves.toMatchObject({ ok: true, data: { ...added, skipped: [{ name: 'Attachment.msg' }] } })
    expect(invoke.mock.calls).toEqual([[INVOKE_CHANNEL, 'enquiryFiles.addDropped', { enquiryId: 3, paths: ['/made/Letter.pdf'] }]])
  })

  it('with no path are named among the skipped, after what the main process skipped', async () => {
    const bridge = await loadBridge()
    invoke.mockResolvedValue({ ok: true, data: ADDED })
    const answer = await bridge.addDropped!(REQ, dropped({ 'Letter.pdf': '/made/Letter.pdf' }, 'Attachment.msg', 'Letter.pdf'))
    expect(answer).toEqual({ ok: true, data: { ...ADDED, skipped: [...ADDED.skipped, { name: 'Attachment.msg', reason: 'It isn’t a file on this computer yet. Save it first, then add it.' }] } })
    // A refusal is passed on as it came.
    const refusal = { ok: false, error: { code: 'conflict', message: 'Make the folder again first.' } }
    invoke.mockResolvedValue(refusal)
    await expect(bridge.addDropped!(REQ, dropped({ 'Letter.pdf': '/made/Letter.pdf' }, 'Attachment.msg', 'Letter.pdf'))).resolves.toEqual(refusal)
  })

  it('are not sent when none has a path', async () => {
    const bridge = await loadBridge()
    for (const files of [[], dropped({}, 'Attachment.msg'), [null as never]]) {
      await expect(bridge.addDropped!(REQ, files)).resolves.toMatchObject({ ok: false, error: { code: 'invalid', field: 'files' } })
    }
    expect(invoke).not.toHaveBeenCalled()
  })
})
