/**
 * The app's menu (plain data), how its actions reach the screens, and the
 * offline spelling checker.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { DOWNLOAD_PAGE, PRODUCT_NAME, SUPPORT_EMAIL } from '@shared/product'
import { SUPPORT_MAILTO, menuTemplate, type MenuRoute } from '@main/release/menu-template'
import { DICTIONARY_FILE, OFFLINE_DOWNLOAD_URL, dictionaryPlan, installDictionary, installOfflineSpellCheck, type SpellCheckSession } from '@main/release/spellcheck'
import { isAllowedExternalUrl } from '@main/app/external-links'
import { installAppMenu } from '@main/app/menu'
import { tapEvents } from '@main/events'

/** A stand-in main window and menu: installAppMenu hands its template to Menu. */
const fake = vi.hoisted(() => ({
  template: [] as MenuItemConstructorOptions[],
  calls: [] as string[],
  window: {
    isDestroyed: () => false,
    show: () => fake.calls.push('show'),
    webContents: {
      getURL: () => 'app://aeterna/index.html',
      focus: () => fake.calls.push('focus'),
      executeJavaScript: () => fake.calls.push('executeJavaScript'),
      sendInputEvent: () => fake.calls.push('sendInputEvent')
    }
  }
}))
vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => fake.window, getAllWindows: () => [fake.window] },
  Menu: { buildFromTemplate: (t: MenuItemConstructorOptions[]) => ((fake.template = t), t), setApplicationMenu: () => undefined }
}))
vi.mock('@main/app/window', () => ({ isAppUrl: () => true, openExternalIfAllowed: () => undefined }))

/** Every menu item, depth first. */
function items(menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menu.flatMap((m) => [m, ...(Array.isArray(m.submenu) ? items(m.submenu) : [])])
}

describe('the app’s menu', () => {
  const went: MenuRoute[] = []
  const opened: string[] = []
  let goTos = 0
  const hooks = { goTo: (r: MenuRoute) => went.push(r), openGoTo: () => (goTos += 1), openExternal: (u: string) => opened.push(u) }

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
