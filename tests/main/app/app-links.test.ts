/**
 * Links that open a client or a deadline on a Mac (P9.72e; OD-142, M-109).
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_LINK_SCHEME, followAppLinks, openRequestFor, parseAppLink } from '../../../src/main/app/app-links'
import { createMemoryLogger } from '../../../src/main/app/logger'
import { EVENTS, isEventName } from '@shared/ipc/events'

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
function follow(platform: string): { app: ReturnType<typeof stubApp>; sent: unknown[]; shown: number[]; prevented: number[]; links: ReturnType<typeof followAppLinks>; open: (url: string) => void } {
  const app = stubApp()
  const sent: unknown[] = []
  const shown: number[] = []
  const prevented: number[] = []
  const links = followAppLinks(app, { emit: (event, payload) => sent.push([event, payload]), showWindow: () => shown.push(sent.length), log: createMemoryLogger() }, platform)
  return { app, sent, shown, prevented, links, open: (url) => app.fire('open-url', { preventDefault: () => prevented.push(1) }, url) }
}

describe('followAppLinks: links reach the main process on a Mac (P9.72f)', () => {
  it("listens for 'open-url' only once macOS says it will finish launching, so a link that starts the app is caught", () => {
    const f = follow('darwin')
    expect(f.app.calls).toEqual(['will-finish-launching'])
    f.app.fire('will-finish-launching')
    expect(f.app.calls).toEqual(['will-finish-launching', 'open-url'])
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
