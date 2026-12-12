/**
 * The app's menu (plain data), how its actions reach the screens, and the
 * offline spelling checker.
 *
 * P9.71c: the Mac's menu bar gains File → Print… and Edit → Substitutions and
 * loses Services, and nothing on it hands selected text to another program
 * (OD-137 (a)); Windows' menu is pinned by a snapshot of its labels, roles and
 * accelerators taken before that change.
 *
 * P9.71d: a Go menu between View and Window opens the main screens on ⌘1 to
 * ⌘6 through 'menu.goTo', whose route now names them; Windows' menu is the
 * same snapshot and never sends them.
 *
 * P9.71n: a screen printed with File → Print… is handed on to be recorded in
 * the audit log as the person signed in on its window; a cancelled or failed
 * print is not, and a signed-out window records nothing.
 *
 * P9.71t: that person is taken when Print… is chosen, so a session that ends
 * while the print sheet is open is still recorded; and start-up's call that
 * hands the prints to the audit log is read from src/main/index.ts.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { DOWNLOAD_PAGE, PRODUCT_NAME, SUPPORT_EMAIL } from '@shared/product'
import { GO_MENU, SUPPORT_MAILTO, menuTemplate, type MenuRoute } from '@main/release/menu-template'
import { DICTIONARY_FILE, OFFLINE_DOWNLOAD_URL, dictionaryPlan, installDictionary, installOfflineSpellCheck, type SpellCheckSession } from '@main/release/spellcheck'
import { isAllowedExternalUrl } from '@main/app/external-links'
import {
  installAppMenu,
  printerOf,
  recordScreenPrint,
  screenOfUrl,
  screenPrintChange,
  type PrintedScreen,
  type ScreenPrintAudit,
  type ScreenPrintDeps
} from '@main/app/menu'
import { createMemoryLogger, log, setAppLogger } from '@main/app/logger'
import { tapEvents } from '@main/events'

/** A stand-in main window and menu: installAppMenu hands its template to Menu. */
const fake = vi.hoisted(() => ({
  template: [] as MenuItemConstructorOptions[],
  calls: [] as string[],
  printed: [] as Array<{ options: unknown; done: (printed: boolean, reason: string) => void }>,
  window: {
    isDestroyed: () => false,
    show: () => fake.calls.push('show'),
    webContents: {
      id: 7,
      getURL: () => 'app://aeterna/index.html',
      focus: () => fake.calls.push('focus'),
      executeJavaScript: () => fake.calls.push('executeJavaScript'),
      sendInputEvent: () => fake.calls.push('sendInputEvent'),
      print: (options: unknown, done: (printed: boolean, reason: string) => void) => fake.printed.push({ options, done })
    }
  }
}))
vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => fake.window, getAllWindows: () => [fake.window] },
  Menu: { buildFromTemplate: (t: MenuItemConstructorOptions[]) => ((fake.template = t), t), setApplicationMenu: () => undefined }
}))
vi.mock('@main/app/window', () => ({ isAppUrl: () => true, openExternalIfAllowed: () => undefined }))

/** The person signed in on the stand-in window, in the File → Print… tests. */
const printer = { id: 4, username: 'robin', name: 'Robin Reviewer', role: 'manager' as const }

/** Every menu item, depth first. */
function items(menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menu.flatMap((m) => [m, ...(Array.isArray(m.submenu) ? items(m.submenu) : [])])
}

/** A menu's labels, roles, accelerators and separators, in order: what a person sees and the keys that work. */
function projection(menu: MenuItemConstructorOptions[]): unknown[] {
  return menu.map((i) => {
    const o: Record<string, unknown> = {}
    for (const key of ['label', 'role', 'accelerator', 'type', 'registerAccelerator'] as const) if (i[key] !== undefined) o[key] = i[key]
    if (Array.isArray(i.submenu)) o.submenu = projection(i.submenu)
    return o
  })
}

/** Windows' menu as it was before P9.71c (packaged, and run from source), taken from 3fe6939's menuTemplate('win32', …). */
const WINDOWS_MENU_BEFORE = {
  packaged:
    '[{"label":"&File","submenu":[{"label":"Settings","accelerator":"Ctrl+,"},{"type":"separator"},{"label":"E&xit","role":"quit"}]},{"label":"&Edit","submenu":[{"role":"undo"},{"role":' +
    '"redo"},{"type":"separator"},{"role":"cut"},{"role":"copy"},{"role":"paste"},{"role":"delete"},{"type":"separator"},{"role":"selectAll"}]},{"label":"&View","submenu":[{"label":"Go ' +
    'to…","accelerator":"CmdOrCtrl+K","registerAccelerator":false},{"type":"separator"},{"label":"Actual size","role":"resetZoom"},{"label":"Zoom in","role":"zoomIn"},{"label":"Zoom out' +
    '","role":"zoomOut"},{"type":"separator"},{"label":"Full screen","role":"togglefullscreen"}]},{"label":"&Help","role":"help","submenu":[{"label":"Guides and help"},{"label":"Contact' +
    ' support…"},{"label":"Download page"},{"type":"separator"},{"label":"About AETERNA CRM"}]}]',
  fromSource:
    '[{"label":"&File","submenu":[{"label":"Settings","accelerator":"Ctrl+,"},{"type":"separator"},{"label":"E&xit","role":"quit"}]},{"label":"&Edit","submenu":[{"role":"undo"},{"role":' +
    '"redo"},{"type":"separator"},{"role":"cut"},{"role":"copy"},{"role":"paste"},{"role":"delete"},{"type":"separator"},{"role":"selectAll"}]},{"label":"&View","submenu":[{"label":"Go ' +
    'to…","accelerator":"CmdOrCtrl+K","registerAccelerator":false},{"type":"separator"},{"label":"Actual size","role":"resetZoom"},{"label":"Zoom in","role":"zoomIn"},{"label":"Zoom out' +
    '","role":"zoomOut"},{"type":"separator"},{"label":"Full screen","role":"togglefullscreen"},{"type":"separator"},{"role":"reload"},{"role":"toggleDevTools"}]},{"label":"&Help","role' +
    '":"help","submenu":[{"label":"Guides and help"},{"label":"Contact support…"},{"label":"Download page"},{"type":"separator"},{"label":"About AETERNA CRM"}]}]'
}

/** Runs `fn` with process.platform reading as `platform`. */
function onPlatform<T>(platform: NodeJS.Platform, fn: () => T): T {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  Object.defineProperty(process, 'platform', { ...real, value: platform })
  try {
    return fn()
  } finally {
    Object.defineProperty(process, 'platform', real)
  }
}

describe('the app’s menu', () => {
  const went: MenuRoute[] = []
  const opened: string[] = []
  let goTos = 0
  let prints = 0
  const hooks = { goTo: (r: MenuRoute) => went.push(r), openGoTo: () => (goTos += 1), openExternal: (u: string) => opened.push(u), print: () => (prints += 1) }

  it('has no reload or developer tools in a packaged build, on any platform', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const roles = items(menuTemplate(platform, true, hooks)).map((i) => i.role)
      expect(roles).not.toContain('reload')
      expect(roles).not.toContain('forceReload')
      expect(roles).not.toContain('toggleDevTools')
    }
    expect(items(menuTemplate('win32', false, hooks)).map((i) => i.role)).toContain('toggleDevTools')
  })

  it('is File, Edit, View and Help on Windows, with the app’s own menu first on a Mac', () => {
    expect(menuTemplate('win32', true, hooks).map((m) => m.label?.replace('&', ''))).toEqual(['File', 'Edit', 'View', 'Help'])
    expect(menuTemplate('darwin', true, hooks)[0].label).toBe(PRODUCT_NAME)
  })

  it('leaves Ctrl K to the screens, and sends its actions to them', () => {
    const all = items(menuTemplate('win32', true, hooks))
    const goTo = all.find((i) => i.label === 'Go to…')
    expect(goTo).toMatchObject({ accelerator: 'CmdOrCtrl+K', registerAccelerator: false })
    for (const label of ['Go to…', 'Guides and help', 'Settings', 'Contact support…', 'Download page', `About ${PRODUCT_NAME}`]) {
      const item = all.find((i) => i.label === label)
      expect(item, label).toBeDefined()
      ;(item?.click as unknown as () => void)()
    }
    expect(goTos).toBe(1)
    expect(went).toEqual(['about', 'settings', 'about'])
    expect(opened).toEqual([SUPPORT_MAILTO, DOWNLOAD_PAGE])
    expect(SUPPORT_MAILTO.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true)
  })

  it('opens only places on the app’s allow-list', () => {
    expect(isAllowedExternalUrl(SUPPORT_MAILTO)).toBe(true)
    expect(isAllowedExternalUrl(DOWNLOAD_PAGE)).toBe(true)
  })

  it('is on Windows exactly what it was before the Mac’s menu changed (P9.71c)', () => {
    expect(JSON.stringify(projection(menuTemplate('win32', true, hooks)))).toBe(WINDOWS_MENU_BEFORE.packaged)
    expect(JSON.stringify(projection(menuTemplate('win32', false, hooks)))).toBe(WINDOWS_MENU_BEFORE.fromSource)
    expect(items(menuTemplate('win32', true, hooks)).map((i) => i.label)).not.toContain('Print…')
  })

  it('on a Mac is the app’s menu, File, Edit, View, Go, Window and Help, with Print… alone in File (P9.71c, P9.71d)', () => {
    const menu = menuTemplate('darwin', true, hooks)
    // P9.71d adds Go between View and Window. Was (P9.71c): [PRODUCT_NAME, 'File', 'Edit', 'View', 'windowMenu', 'Help'].
    expect(menu.map((m) => m.label ?? m.role)).toEqual([PRODUCT_NAME, 'File', 'Edit', 'View', 'Go', 'windowMenu', 'Help'])
    expect(projection(menu[1].submenu as MenuItemConstructorOptions[])).toEqual([{ label: 'Print…', accelerator: 'Cmd+P' }])
    const print = items(menu).find((i) => i.label === 'Print…')
    ;(print?.click as unknown as () => void)()
    expect(prints).toBe(1)
    // The one window has no Close item on ⌘W.
    expect(items(menu).map((i) => i.accelerator).filter((a) => a && /W$/i.test(a))).toEqual([])
  })

  it('on a Mac has Edit → Substitutions with the system’s own switches, and no Speech (P9.71c)', () => {
    const edit = menuTemplate('darwin', true, hooks)[2]
    expect(edit.label).toBe('Edit')
    const subs = (edit.submenu as MenuItemConstructorOptions[]).find((i) => i.label === 'Substitutions')
    expect(projection(subs?.submenu as MenuItemConstructorOptions[])).toEqual([
      { role: 'showSubstitutions' },
      { type: 'separator' },
      { role: 'toggleSmartQuotes' },
      { role: 'toggleSmartDashes' },
      { role: 'toggleTextReplacement' }
    ])
    expect((edit.submenu as MenuItemConstructorOptions[]).map((i) => i.label)).not.toContain('Speech')
  })

  it('on a Mac has a Go menu opening Home, Clients, Deadlines, Calendar, Tasks and Activity on ⌘1 to ⌘6 (P9.71d)', () => {
    went.length = 0
    const go = menuTemplate('darwin', true, hooks).find((m) => m.label === 'Go')
    expect(projection(go?.submenu as MenuItemConstructorOptions[])).toEqual([
      { label: 'Home', accelerator: 'Cmd+1' },
      { label: 'Clients', accelerator: 'Cmd+2' },
      { label: 'Deadlines', accelerator: 'Cmd+3' },
      { label: 'Calendar', accelerator: 'Cmd+4' },
      { label: 'Tasks', accelerator: 'Cmd+5' },
      { label: 'Activity', accelerator: 'Cmd+6' }
    ])
    for (const item of go?.submenu as MenuItemConstructorOptions[]) (item.click as unknown as () => void)()
    expect(went).toEqual(['home', 'clients', 'deadlines', 'calendar', 'tasks', 'activity'])
    went.length = 0
  })

  it('names in the Go menu only screens the app has, by their route ids (P9.71d)', () => {
    const routes = readFileSync(join(__dirname, '../../../src/renderer/src/navigation/routes.ts'), 'utf8')
    for (const { route } of GO_MENU) expect(routes, route).toContain(`{ id: '${route}', `)
    // Every route 'menu.goTo' may carry, checked by the compiler against the event's own type.
    const all: MenuRoute[] = ['about', 'settings', 'home', 'clients', 'deadlines', 'calendar', 'tasks', 'activity']
    expect(new Set([...GO_MENU.map((g) => g.route), 'about', 'settings'])).toEqual(new Set(all))
  })

  it('on Windows has no Go menu and never sends its routes (P9.71d)', () => {
    went.length = 0
    for (const packaged of [true, false]) {
      const menu = menuTemplate('win32', packaged, hooks)
      expect(menu.map((m) => m.label)).not.toContain('Go')
      for (const item of items(menu)) if (typeof item.click === 'function') (item.click as unknown as () => void)()
    }
    expect(new Set(went)).toEqual(new Set(['about', 'settings']))
    went.length = 0
  })

  it('on a Mac hands selected text to no other program: no Services, Look Up, Share or Speech anywhere (P9.71c, OD-137 (a))', () => {
    for (const packaged of [true, false]) {
      const menu = menuTemplate('darwin', packaged, hooks)
      const roles = items(menu).map((i) => i.role)
      for (const role of ['services', 'lookUp', 'shareMenu', 'startSpeaking', 'stopSpeaking']) expect(roles).not.toContain(role)
      // The app's own menu keeps Hide, Hide Others, Show All and Quit, with no separator left doubled where Services was.
      const app = menu[0].submenu as MenuItemConstructorOptions[]
      expect(app.map((i) => i.role ?? i.label ?? i.type)).toEqual([`About ${PRODUCT_NAME}`, 'separator', 'Settings…', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit'])
    }
  })
})

describe('the menu’s actions reach the screens as typed events', () => {
  it('sends menu.goTo and menu.openGoTo, and never runs script in the page or fakes a key press', () => {
    installAppMenu(true)
    const seen: Array<[string, unknown]> = []
    const stop = tapEvents((event, payload) => seen.push([event, payload]))
    const click = (label: string): void => {
      const item = items(fake.template).find((i) => i.label === label)
      expect(item, label).toBeDefined()
      ;(item?.click as unknown as () => void)()
    }
    try {
      click('Settings')
      click(`About ${PRODUCT_NAME}`)
      click('Go to…')
    } finally {
      stop()
    }
    expect(seen.map(([event]) => event)).toEqual(['menu.goTo', 'menu.goTo', 'menu.openGoTo'])
    expect(seen[0][1]).toEqual({ route: 'settings' })
    expect(seen[1][1]).toEqual({ route: 'about' })
    expect(typeof (seen[2][1] as { at: unknown }).at).toBe('string')
    expect(fake.calls).toEqual(['show', 'show', 'show', 'focus'])
  })

  it('on a Mac prints the main window’s screen through the system’s dialog, and logs a print that fails but not one cancelled (P9.71c)', () => {
    onPlatform('darwin', () => installAppMenu(true))
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      const print = items(fake.template).find((i) => i.label === 'Print…')
      ;(print?.click as unknown as () => void)()
      expect(fake.printed.map((p) => p.options)).toEqual([{ silent: false, printBackground: true }])
      fake.printed[0].done(true, '')
      fake.printed[0].done(false, 'cancelled')
      expect(memory.lines).toEqual([])
      fake.printed[0].done(false, 'failed')
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN The screen couldn’t be printed: failed\.$/)
    } finally {
      setAppLogger(before)
      fake.printed.length = 0
    }
  })

  it('on a Mac opens a main screen from the Go menu through menu.goTo (P9.71d)', () => {
    onPlatform('darwin', () => installAppMenu(true))
    const seen: Array<[string, unknown]> = []
    const stop = tapEvents((event, payload) => seen.push([event, payload]))
    try {
      const clients = items(fake.template).find((i) => i.label === 'Clients')
      ;(clients?.click as unknown as () => void)()
    } finally {
      stop()
    }
    expect(seen).toEqual([['menu.goTo', { route: 'clients' }]])
  })

  it('on a Mac hands a printed screen on to be recorded, and a cancelled or failed one not (P9.71n)', () => {
    const handed: PrintedScreen[] = []
    onPlatform('darwin', () => installAppMenu(true, { whoPrints: () => printer, printed: (printed) => handed.push(printed) }))
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    const print = (): void => (items(fake.template).find((i) => i.label === 'Print…')?.click as unknown as () => void)()
    try {
      print()
      fake.printed[0].done(false, 'Print job canceled')
      fake.printed[0].done(false, 'failed')
      expect(handed).toEqual([])
      expect(memory.lines).toHaveLength(1)
      fake.printed[0].done(true, '')
      expect(handed).toEqual([{ senderId: 7, url: 'app://aeterna/index.html', actor: printer }])
      expect(memory.lines).toHaveLength(1)
    } finally {
      setAppLogger(before)
      fake.printed.length = 0
    }
  })

  it('logs a fault in recording a printed screen and never throws it into the print (P9.71n)', () => {
    onPlatform('darwin', () =>
      installAppMenu(true, {
        whoPrints: () => printer,
        printed: () => {
          throw new Error('database closed')
        }
      })
    )
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      ;(items(fake.template).find((i) => i.label === 'Print…')?.click as unknown as () => void)()
      expect(() => fake.printed[0].done(true, '')).not.toThrow()
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN The printed screen couldn’t be recorded in the audit log\./)
    } finally {
      setAppLogger(before)
      fake.printed.length = 0
    }
  })
})

describe('who chose File → Print… on a Mac (P9.71t)', () => {
  const db = {} as Parameters<typeof recordScreenPrint>[0]
  const click = (): void => (items(fake.template).find((i) => i.label === 'Print…')?.click as unknown as () => void)()

  it('records the person signed in when Print… was chosen, even if the session ends before the print finishes', () => {
    let sessionOpen = true
    const lookups: number[] = []
    const recorded: unknown[] = []
    const deps: ScreenPrintDeps = {
      resolveActor: ((_db, senderId) => (lookups.push(senderId), sessionOpen ? printer : null)) as ScreenPrintDeps['resolveActor'],
      recordChange: ((_db, who, change) => (recorded.push([who, change.action, change.entityId]), 1)) as ScreenPrintDeps['recordChange']
    }
    const audit: ScreenPrintAudit = {
      whoPrints: (senderId) => printerOf(db, senderId, new Date(), deps),
      printed: (printed) => void recordScreenPrint(db, printed, new Date(), deps)
    }
    onPlatform('darwin', () => installAppMenu(true, audit))
    try {
      click()
      expect(lookups).toEqual([7])
      // The print sheet stays open past the idle time: the session ends, then the person prints.
      sessionOpen = false
      fake.printed[0].done(true, '')
      expect(lookups).toEqual([7])
      expect(recorded).toEqual([[printer, 'screen.print', null]])
    } finally {
      fake.printed.length = 0
    }
  })

  it('records nothing when no one was signed in as Print… was chosen, and nothing for a cancelled print', () => {
    const handed: PrintedScreen[] = []
    let who: typeof printer | null = null
    onPlatform('darwin', () => installAppMenu(true, { whoPrints: () => who, printed: (printed) => handed.push(printed) }))
    try {
      click()
      who = printer
      fake.printed[0].done(true, '')
      expect(handed).toEqual([{ senderId: 7, url: 'app://aeterna/index.html', actor: null }])
      expect(recordScreenPrint(db, handed[0], new Date(), { recordChange: () => 1 })).toBe(false)
      click()
      fake.printed[1].done(false, 'Print job canceled')
      expect(handed).toHaveLength(1)
    } finally {
      fake.printed.length = 0
    }
  })

  it('logs a fault in reading who chose Print…, prints all the same and records no one', () => {
    const handed: PrintedScreen[] = []
    onPlatform('darwin', () =>
      installAppMenu(true, {
        whoPrints: () => {
          throw new Error('database closed')
        },
        printed: (printed) => handed.push(printed)
      })
    )
    const before = log()
    const memory = createMemoryLogger()
    setAppLogger(memory)
    try {
      expect(() => click()).not.toThrow()
      expect(fake.printed).toHaveLength(1)
      expect(memory.lines).toHaveLength(1)
      expect(memory.lines[0]).toMatch(/ WARN Who chose Print… couldn’t be read for the audit log\./)
      fake.printed[0].done(true, '')
      expect(handed.map((p) => p.actor)).toEqual([null])
    } finally {
      setAppLogger(before)
      fake.printed.length = 0
    }
  })

  it('start-up hands File → Print… to the audit log: whoPrints through printerOf, printed through recordScreenPrint', () => {
    const text = readFileSync(join(__dirname, '../../../src/main/index.ts'), 'utf8')
    const at = text.indexOf('installAppMenu(installed, {')
    expect(at).toBeGreaterThan(0)
    expect(text.indexOf('installAppMenu(', at + 1)).toBe(-1)
    const call = text.slice(at, text.indexOf('})', at) + 2)
    expect(call).toMatch(/whoPrints: \(senderId\) => printerOf\(getDb\(\), senderId, new Date\(\)\)/)
    expect(call).toMatch(/printed: \(printed\) => recordScreenPrint\(getDb\(\), printed, new Date\(\)\)/)
  })
})

describe('the audit entry for a printed screen (P9.71n)', () => {
  const db = {} as Parameters<typeof recordScreenPrint>[0]
  const now = new Date('2026-12-11T10:00:00Z')
  const actor = { id: 3, username: 'sam', name: 'Sam Staff', role: 'staff' as const }

  it('reads the screen from the page’s address and nothing else', () => {
    expect(screenOfUrl('app://aeterna/index.html#/clientFile?clientId=5&tab=documents')).toBe('clientFile')
    expect(screenOfUrl('app://aeterna/index.html#/clients')).toBe('clients')
    expect(screenOfUrl('app://aeterna/index.html')).toBeNull()
    expect(screenOfUrl('app://aeterna/index.html#/')).toBeNull()
    const change = screenPrintChange('app://aeterna/index.html#/clientFile?clientId=5')
    expect(change).toEqual({ action: 'screen.print', entity: 'screen', entityId: 'clientFile', summary: 'Printed the clientFile screen with File → Print…' })
    expect(JSON.stringify(change)).not.toContain('5')
    expect(screenPrintChange('app://aeterna/index.html').summary).toBe('Printed a screen with File → Print…')
  })

  it('records it as the person signed in on the window, and nothing for a signed-out window', () => {
    const recorded: unknown[] = []
    const deps = (signedIn: boolean): ScreenPrintDeps => ({
      resolveActor: ((_db, senderId) => (signedIn && senderId === 7 ? actor : null)) as ScreenPrintDeps['resolveActor'],
      recordChange: ((_db, who, change, at) => (recorded.push([who, change, at]), 1)) as ScreenPrintDeps['recordChange']
    })
    expect(printerOf(db, 7, now, deps(false))).toBeNull()
    expect(printerOf(db, 7, now, deps(true))).toEqual(actor)
    expect(recordScreenPrint(db, { senderId: 7, url: 'app://aeterna/index.html#/risk', actor: printerOf(db, 7, now, deps(false)) }, now, deps(false))).toBe(false)
    expect(recorded).toEqual([])
    expect(recordScreenPrint(db, { senderId: 7, url: 'app://aeterna/index.html#/risk', actor: printerOf(db, 7, now, deps(true)) }, now, deps(true))).toBe(true)
    expect(recorded).toEqual([[actor, { action: 'screen.print', entity: 'screen', entityId: 'risk', summary: 'Printed the risk screen with File → Print…' }, now]])
  })
})

describe('the offline spelling checker', () => {
  const env = (overrides: Partial<Parameters<typeof dictionaryPlan>[0]> = {}): Parameters<typeof dictionaryPlan>[0] => ({
    platform: 'win32',
    packaged: true,
    resourcesPath: '/app/resources',
    appPath: '/src',
    userData: '/profile',
    ...overrides
  })

  it('takes the dictionary from resources/dictionaries in an installed copy, build/dictionaries from source, and nothing on a Mac', () => {
    expect(dictionaryPlan(env())).toEqual({ source: join('/app/resources', 'dictionaries', DICTIONARY_FILE), target: join('/profile', 'Dictionaries', DICTIONARY_FILE) })
    expect(dictionaryPlan(env({ packaged: false }))).toEqual({ source: join('/src', 'build', 'dictionaries', DICTIONARY_FILE), target: join('/profile', 'Dictionaries', DICTIONARY_FILE) })
    expect(dictionaryPlan(env({ platform: 'darwin' }))).toBeNull()
  })

  it('copies the dictionary once, and leaves the same file alone next time', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spell-'))
    const source = join(dir, 'src', DICTIONARY_FILE)
    mkdirSync(join(dir, 'src'))
    writeFileSync(source, 'dictionary bytes')
    const plan = { source, target: join(dir, 'profile', 'Dictionaries', DICTIONARY_FILE) }
    expect(installDictionary(plan)).toBe('copied')
    expect(readFileSync(plan.target, 'utf8')).toBe('dictionary bytes')
    expect(installDictionary(plan)).toBe('present')
    expect(installDictionary({ ...plan, source: join(dir, 'nowhere.bdic') })).toBe('missing_source')
  })

  it('redirects downloads to this computer and chooses en-GB only when the dictionary is there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'spell-'))
    const calls: string[] = []
    const session: SpellCheckSession = {
      availableSpellCheckerLanguages: ['en-US', 'en-GB'],
      setSpellCheckerDictionaryDownloadURL: (url) => calls.push(`url ${url}`),
      setSpellCheckerLanguages: (langs) => calls.push(`langs ${langs.join(',')}`)
    }
    const warnings: string[] = []
    // No dictionary shipped: no language, so Chromium never tries to fetch one.
    const missing = installOfflineSpellCheck(env({ packaged: false, appPath: dir, userData: join(dir, 'profile') }), session, (m) => warnings.push(m))
    expect(missing).toEqual({ dictionary: 'missing_source', language: null })
    expect(calls).toEqual([`url ${OFFLINE_DOWNLOAD_URL}`, 'langs '])
    expect(warnings).toHaveLength(1)
    expect(OFFLINE_DOWNLOAD_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/.*\/$/)
    // The real bundled dictionary, from source.
    calls.length = 0
    const report = installOfflineSpellCheck(env({ packaged: false, appPath: join(__dirname, '../../..'), userData: join(dir, 'profile') }), session, (m) => warnings.push(m))
    expect(report).toEqual({ dictionary: 'copied', language: 'en-GB' })
    expect(existsSync(join(dir, 'profile', 'Dictionaries', DICTIONARY_FILE))).toBe(true)
    expect(calls).toEqual([`url ${OFFLINE_DOWNLOAD_URL}`, 'langs en-GB'])
    // macOS: nothing to do.
    expect(installOfflineSpellCheck(env({ platform: 'darwin' }), session, (m) => warnings.push(m))).toEqual({ dictionary: 'not_needed', language: null })
  })
})
