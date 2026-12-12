/**
 * Links that open a client or a deadline on a Mac (P9.72e; OD-142, M-109).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_LINK_SCHEME, followAppLinks, holdOpenedBackup, OPENED_BACKUP_MS, openedBackup, openRequestFor, parseAppLink, takeOpenedBackup } from '../../../src/main/app/app-links'
import { electronPlatform } from '../../../src/main/backup/platform'
import { createMemoryLogger } from '../../../src/main/app/logger'
import { EVENTS, isEventName } from '@shared/ipc/events'

/** Electron's file dialog, as chooseBackupFile sees it here: records each time it is shown. */
const dialogs = vi.hoisted(() => ({ shown: 0, answer: { canceled: false, filePaths: ['/chosen/in/the/dialog.aeterna'] } }))
vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: async () => {
      dialogs.shown += 1
      return dialogs.answer
    }
  }
}))
vi.mock('../../../src/main/app/window', () => ({ getMainWindow: () => null }))

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')

describe('parseAppLink (P9.72e)', () => {
  it('follows a client link and a deadline link, with record numbers of one to nine digits', () => {
    const logger = createMemoryLogger()
    expect(parseAppLink('aeterna-crm://client/12', logger)).toEqual({ kind: 'client', id: 12 })
    expect(parseAppLink('aeterna-crm://deadline/34', logger)).toEqual({ kind: 'deadline', id: 34 })
    expect(parseAppLink('aeterna-crm://client/1', logger)).toEqual({ kind: 'client', id: 1 })
    expect(parseAppLink('aeterna-crm://deadline/999999999', logger)).toEqual({ kind: 'deadline', id: 999999999 })
    expect(logger.lines).toEqual([])
  })

  it('refuses anything else, and logs each refusal by its length alone', () => {
    const refused = [
      'aeterna-crm://client/12?x=1',
      'aeterna-crm://client/12#top',
      'aeterna-crm://user@client/12',
      'aeterna-crm://user:pw@client/12',
      'aeterna-crm://client:80/12',
      'aeterna-crm://client/12/',
      'aeterna-crm://client/12/notes',
      'aeterna-crm://client/',
      'aeterna-crm://client/0',
      'aeterna-crm://client/012',
      'aeterna-crm://client/-1',
      'aeterna-crm://client/1.5',
      'aeterna-crm://client/1e3',
      'aeterna-crm://client/1234567890',
      'aeterna-crm://client/ 12',
      'aeterna-crm://client/12 ',
      ' aeterna-crm://client/12',
      'aeterna-crm://client/12\n',
      'aeterna-crm://Client/12',
      'aeterna-crm://clients/12',
      'aeterna-crm://task/12',
      'aeterna-crm://settings/backups',
      'aeterna-crm:client/12',
      'aeterna-crm:///client/12',
      'aeterna://app/client/12',
      'https://client/12',
      'file:///client/12',
      'aeterna-crm://client/%31%32',
      'aeterna-crm://client/１２',
      `aeterna-crm://client/${'1'.repeat(200)}`,
      ''
    ]
    for (const url of refused) {
      const logger = createMemoryLogger()
      expect(parseAppLink(url, logger), url).toBeNull()
      expect(logger.lines, url).toHaveLength(1)
      expect(logger.lines[0]).toContain(`An app link was refused`)
      expect(logger.lines[0]).toContain(`(${url.length} characters)`)
    }
    // What a stranger wrote never reaches the log.
    const logger = createMemoryLogger()
    parseAppLink('aeterna-crm://client/12?secret=hunter2', logger)
    expect(logger.lines.join('\n')).not.toContain('hunter2')
  })

  it('refuses what is not text', () => {
    for (const value of [undefined, null, 12, { kind: 'client', id: 12 }, ['aeterna-crm://client/12']]) {
      const logger = createMemoryLogger()
      expect(parseAppLink(value, logger)).toBeNull()
      expect(logger.lines).toHaveLength(1)
    }
  })

  it('is pure: it imports no Electron and registers nothing, so nothing runs on Windows', () => {
    const code = read('src/main/app/app-links.ts')
    expect(code).not.toMatch(/from 'electron'/)
    expect(code).not.toMatch(/setAsDefaultProtocolClient|registerSchemesAsPrivileged|protocol\./)
    expect(APP_LINK_SCHEME).toBe('aeterna-crm')
    // The link name is registered for the Mac build alone (electron-builder.yml's mac section, P9.72b).
    const yml = read('electron-builder.yml')
    expect(yml.match(/^ {8}- aeterna-crm$/gm)).toHaveLength(1)
    const win = /^win:\n([\s\S]*?)^\S/m.exec(yml)?.[1] ?? ''
    expect(win).not.toContain('aeterna-crm')
  })
})

describe("the 'app.openRequested' event (P9.72e)", () => {
  it('is declared once', () => {
    expect(isEventName('app.openRequested')).toBe(true)
    expect(EVENTS.filter((name) => name === 'app.openRequested')).toHaveLength(1)
  })
})

/** A stand-in for Electron's app that records each listener added, and fires them as macOS would. */
function stubApp(): { calls: string[]; fire: (event: string, ...args: unknown[]) => void; on: (event: string, listener: (...args: never[]) => void) => unknown } {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  const calls: string[] = []
  return {
    calls,
    on(event, listener) {
      calls.push(event)
      listeners.set(event, [...(listeners.get(event) ?? []), listener as (...args: unknown[]) => void])
      return this
    },
    fire(event, ...args) {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    }
  }
}

/** followAppLinks on a stub app, recording what it emits and each time it shows the window. */
function follow(platform: string, now: () => number = Date.now): { app: ReturnType<typeof stubApp>; sent: unknown[]; shown: number[]; prevented: number[]; links: ReturnType<typeof followAppLinks>; open: (url: string) => void; openFile: (path: string) => void } {
  const app = stubApp()
  const sent: unknown[] = []
  const shown: number[] = []
  const prevented: number[] = []
  const links = followAppLinks(app, { emit: (event, payload) => sent.push([event, payload]), showWindow: () => shown.push(sent.length), log: createMemoryLogger(), now }, platform)
  return { app, sent, shown, prevented, links, open: (url) => app.fire('open-url', { preventDefault: () => prevented.push(1) }, url), openFile: (path: string) => app.fire('open-file', { preventDefault: () => prevented.push(1) }, path) }
}

describe('followAppLinks: links reach the main process on a Mac (P9.72f)', () => {
  it("listens for 'open-url' only once macOS says it will finish launching, so a link that starts the app is caught", () => {
    const f = follow('darwin')
    expect(f.app.calls).toEqual(['will-finish-launching'])
    f.app.fire('will-finish-launching')
    // 'open-file' beside it since P9.72g.
    expect(f.app.calls).toEqual(['will-finish-launching', 'open-url', 'open-file'])
  })

  it('holds a link that comes before the window is ready, the newest only, and sends it once after', () => {
    const f = follow('darwin')
    f.app.fire('will-finish-launching')
    f.open('aeterna-crm://client/12')
    f.open('aeterna-crm://deadline/34')
    expect(f.prevented).toHaveLength(2)
    expect(f.sent).toEqual([])
    expect(f.shown).toEqual([])
    f.links.windowReady()
    expect(f.sent).toEqual([['app.openRequested', { route: 'deadlines', params: { deadlineId: 34 } }]])
    // The window comes forward before the event goes.
    expect(f.shown).toEqual([0])
    f.links.windowReady()
    expect(f.sent).toHaveLength(1)
  })

  it('after the window is ready sends each link at once: a client link for its file, a deadline link for the deadline', () => {
    const f = follow('darwin')
    f.app.fire('will-finish-launching')
    f.links.windowReady()
    expect(f.sent).toEqual([])
    f.open('aeterna-crm://client/12')
    f.open('aeterna-crm://deadline/7')
    expect(f.sent).toEqual([
      ['app.openRequested', { route: 'clientFile', params: { clientId: 12 } }],
      ['app.openRequested', { route: 'deadlines', params: { deadlineId: 7 } }]
    ])
    expect(f.shown).toEqual([0, 1])
    expect(openRequestFor({ kind: 'client', id: 5 })).toEqual({ route: 'clientFile', params: { clientId: 5 } })
  })

  it('sends nothing for a refused link, before or after the window is ready, and drops nothing held for it', () => {
    const f = follow('darwin')
    f.app.fire('will-finish-launching')
    f.open('aeterna-crm://client/12')
    f.open('aeterna-crm://client/12?then=delete')
    f.links.windowReady()
    expect(f.sent).toEqual([['app.openRequested', { route: 'clientFile', params: { clientId: 12 } }]])
    f.open('https://example.com/')
    f.open('aeterna-crm://settings/backups')
    expect(f.sent).toHaveLength(1)
    expect(f.shown).toEqual([0])
  })

  it('on Windows and Linux adds no listener and never emits', () => {
    for (const platform of ['win32', 'linux']) {
      const f = follow(platform)
      expect(f.app.calls).toEqual([])
      f.app.fire('will-finish-launching')
      f.open('aeterna-crm://client/12')
      f.links.windowReady()
      expect(f.app.calls).toEqual([])
      expect(f.sent).toEqual([])
      expect(f.shown).toEqual([])
    }
  })

  it('index.ts follows links once, before start-up, and says the window is ready once its page has loaded', () => {
    const index = read('src/main/index.ts')
    expect(index.match(/followAppLinks\(/g)).toHaveLength(1)
    expect(index).toContain('const appLinks = followAppLinks(app, { emit, showWindow: () => void bringMainToFront() }, process.platform)')
    expect(index.match(/appLinks\.windowReady\(\)/g)).toHaveLength(1)
    expect(index).toContain("win.webContents.once('did-finish-load', () => appLinks.windowReady())")
    // At the top level, not inside start(), so the listener is there before macOS finishes launching the app.
    expect(index.indexOf('const appLinks = followAppLinks(')).toBeGreaterThan(index.indexOf('\n}\n', index.indexOf('async function start()')))
    expect(index.indexOf('const appLinks = followAppLinks(')).toBeLessThan(index.indexOf('start().catch('))
  })
})

describe('a backup file opened from Finder: the main process holds it (P9.72g)', () => {
  const realPlatform = process.platform
  const onPlatform = (platform: string): void => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  }
  const BACKUP = '/Users/someone/Desktop/Practice 2026-12-12.aeterna'
  beforeEach(() => {
    takeOpenedBackup(Date.now(), 'darwin')
    dialogs.shown = 0
  })
  afterEach(() => {
    onPlatform(realPlatform)
    takeOpenedBackup(Date.now(), 'darwin')
  })

  it('holds a .aeterna file opened before the window is ready and asks for Settings → Backups once it is', () => {
    let clock = 1_000_000
    const f = follow('darwin', () => clock)
    f.app.fire('will-finish-launching')
    f.openFile(BACKUP)
    expect(f.prevented).toHaveLength(1)
    expect(f.sent).toEqual([])
    expect(openedBackup(clock, 'darwin')).toEqual({ path: BACKUP, name: 'Practice 2026-12-12.aeterna' })
    f.links.windowReady()
    expect(f.sent).toEqual([['app.openRequested', { route: 'settings', params: { section: 'backups' } }]])
    expect(f.shown).toEqual([0])
    // Held for ten minutes, then gone.
    clock += OPENED_BACKUP_MS - 1
    expect(openedBackup(clock, 'darwin')?.path).toBe(BACKUP)
    clock += 1
    expect(openedBackup(clock, 'darwin')).toBeNull()
  })

  it('after the window is ready asks at once; a newer file replaces the one held, and the newest request is the one held before', () => {
    const f = follow('darwin')
    f.app.fire('will-finish-launching')
    f.open('aeterna-crm://client/12')
    f.openFile('/a/older.AETERNA')
    f.openFile(BACKUP)
    f.links.windowReady()
    expect(f.sent).toEqual([['app.openRequested', { route: 'settings', params: { section: 'backups' } }]])
    expect(openedBackup(Date.now(), 'darwin')?.path).toBe(BACKUP)
    f.openFile('/b/again.aeterna')
    expect(f.sent).toHaveLength(2)
    expect(openedBackup(Date.now(), 'darwin')?.name).toBe('again.aeterna')
  })

  it('refuses any other file: nothing is held or asked for, and the log names no path', () => {
    const logger = createMemoryLogger()
    const app = stubApp()
    const sent: unknown[] = []
    const links = followAppLinks(app, { emit: (event, payload) => sent.push([event, payload]), showWindow: () => undefined, log: logger }, 'darwin')
    app.fire('will-finish-launching')
    links.windowReady()
    for (const path of ['/Users/someone/secret-plans.xlsx', '/x/backup.aeterna.zip', '/x/aeterna', '/x/.aeterna.txt']) app.fire('open-file', { preventDefault: () => undefined }, path)
    expect(sent).toEqual([])
    expect(openedBackup(Date.now(), 'darwin')).toBeNull()
    expect(logger.lines).toHaveLength(4)
    expect(logger.lines.join('\n')).not.toMatch(/secret-plans|someone/)
  })

  it('chooseBackupFile takes the fresh file instead of showing the dialog, once, then forgets it', async () => {
    onPlatform('darwin')
    holdOpenedBackup(BACKUP)
    expect(await electronPlatform.chooseBackupFile()).toBe(BACKUP)
    expect(dialogs.shown).toBe(0)
    expect(await electronPlatform.chooseBackupFile()).toBe('/chosen/in/the/dialog.aeterna')
    expect(dialogs.shown).toBe(1)
    // A file held longer than ten minutes is not taken.
    holdOpenedBackup(BACKUP, Date.now() - OPENED_BACKUP_MS)
    expect(await electronPlatform.chooseBackupFile()).toBe('/chosen/in/the/dialog.aeterna')
    expect(dialogs.shown).toBe(2)
  })

  it('on Windows nothing is held and chooseBackupFile always shows the dialog', async () => {
    const f = follow('win32')
    f.app.fire('will-finish-launching')
    f.openFile(BACKUP)
    f.links.windowReady()
    expect(f.app.calls).toEqual([])
    expect(f.sent).toEqual([])
    expect(openedBackup(Date.now(), 'darwin')).toBeNull()
    onPlatform('win32')
    // Even a path held by some other way is not taken off a Mac.
    holdOpenedBackup(BACKUP)
    expect(openedBackup(Date.now(), 'win32')).toBeNull()
    expect(await electronPlatform.chooseBackupFile()).toBe('/chosen/in/the/dialog.aeterna')
    expect(await electronPlatform.chooseBackupFile()).toBe('/chosen/in/the/dialog.aeterna')
    expect(dialogs.shown).toBe(2)
  })
})
