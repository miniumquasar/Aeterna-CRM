// @vitest-environment jsdom
/**
 * The theme as the app applies it — saved through appearance.set, written
 * to <html> at once (density, effects, transparency, a print theme in Day),
 * cached for the next start — and the shell around it: the splash (short,
 * skippable, none under reduced motion) and the sidebar's folding groups,
 * remembered for each person on this PC — and the application menu's typed
 * events, which open a screen or Go to… in the shell, and where a screen
 * opens: at the top for another route, where it was for the same route's
 * params — and the boundaries above the screen: a render error in the Gate,
 * sign-in or setup shows a plain message with Try again and Restart
 * AETERNA CRM instead of an empty window (GAP-AF-01) — and the shell's
 * own parts: a throw in the title bar, the sidebar, a banner, Go to… or the
 * idle warning shows a message in that part's place and leaves the screen
 * usable (GAP-AF-01) — and Go to… when a provider's search fails: a line
 * under its heading, the other providers' results still shown (GAP-AF-06)
 * — and back and forward by keyboard: ⌘[ and ⌘] on a Mac only, never from a
 * field or under a dialog, and Alt+← / Alt+→ everywhere (block 9G) — and the
 * key the title bar shows for Go to…: Ctrl K, or ⌘K on a Mac, each the key
 * that opens and closes it there (on a Mac through the View menu, P9.65c).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, normaliseAppearance, type AppearancePrefs } from '@shared/theme/appearance'
import { PALETTES } from '@shared/theme/palettes'
import { hexToChannels } from '@shared/theme/variables'
import { App, queryClient } from '@renderer/App'
import { AppShell, PartBoundary } from '@renderer/components/layout/AppShell'
import { RootBoundary } from '@renderer/components/layout/RootBoundary'
import { ScreenBoundary } from '@renderer/components/layout/ScreenBoundary'
import { CommandPalette } from '@renderer/components/layout/CommandPalette'
import { SEARCH_PROVIDERS, SearchFailed, type SearchResult } from '@renderer/navigation/searchProviders'
import { Sidebar } from '@renderer/components/layout/Sidebar'
import { useRouter } from '@renderer/stores/router'
import type * as TitleBarModule from '@renderer/components/layout/TitleBar'
import type * as SidebarModule from '@renderer/components/layout/Sidebar'
import type * as CommandPaletteModule from '@renderer/components/layout/CommandPalette'
import type * as LicenceBannerModule from '@renderer/components/licence/LicenceBanner'
import type * as IdleWarningModule from '@renderer/components/session/IdleWarning'
import { ThemeProvider, useTheme } from '@renderer/theme'

const failing = vi.hoisted(() => ({ signIn: false, setup: false, chrome: new Set<string>() }))

function failWhen(part: string): void {
  if (failing.chrome.has(part)) throw new Error(`${part} broke`)
}

// Each chrome part draws as itself until a test makes it throw.
vi.mock('@renderer/components/layout/TitleBar', async (load) => {
  const real = await load<typeof TitleBarModule>()
  return { ...real, TitleBar: (props: Parameters<typeof real.TitleBar>[0]): JSX.Element => (failWhen('titleBar'), <real.TitleBar {...props} />) }
})
vi.mock('@renderer/components/layout/Sidebar', async (load) => {
  const real = await load<typeof SidebarModule>()
  return { ...real, Sidebar: (props: Parameters<typeof real.Sidebar>[0]): JSX.Element => (failWhen('sidebar'), <real.Sidebar {...props} />) }
})
vi.mock('@renderer/components/layout/CommandPalette', async (load) => {
  const real = await load<typeof CommandPaletteModule>()
  return { ...real, CommandPalette: (props: Parameters<typeof real.CommandPalette>[0]): JSX.Element => (failWhen('palette'), <real.CommandPalette {...props} />) }
})
vi.mock('@renderer/components/licence/LicenceBanner', async (load) => {
  const real = await load<typeof LicenceBannerModule>()
  return { ...real, LicenceBanner: (): JSX.Element => (failWhen('licence'), <real.LicenceBanner />) }
})
vi.mock('@renderer/components/session/IdleWarning', async (load) => {
  const real = await load<typeof IdleWarningModule>()
  return { ...real, IdleWarning: (): JSX.Element => (failWhen('idle'), <real.IdleWarning />) }
})

vi.mock('@renderer/screens/auth/SignInScreen', () => ({
  SignInScreen: (): JSX.Element => {
    if (failing.signIn) throw new Error('sign-in broke')
    return <p>The sign-in form</p>
  }
}))

vi.mock('@renderer/screens/setup/SetupWizard', () => ({
  SetupWizard: (): JSX.Element => {
    if (failing.setup) throw new Error('setup broke')
    return <p>The setup wizard</p>
  }
}))

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

function bridge(initial: Partial<AppearancePrefs> = {}): AeternaBridge & { saved: Array<Partial<AppearancePrefs>> } {
  let stored = normaliseAppearance({ ...DEFAULT_APPEARANCE, ...initial })
  const saved: Array<Partial<AppearancePrefs>> = []
  return {
    saved,
    invoke: (async (channel: string, req: unknown) => {
      if (channel === 'appearance.get') return { ok: true, data: stored }
      if (channel === 'appearance.set') {
        saved.push(req as Partial<AppearancePrefs>)
        stored = normaliseAppearance({ ...stored, ...(req as object) })
        return { ok: true, data: stored }
      }
      if (channel === 'auth.signOut') return { ok: true, data: undefined }
      return { ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }
    }) as AeternaBridge['invoke'],
    on: (() => () => undefined) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.4.2', electron: '41' } }
  }
}

function withTheme(ui: JSX.Element): JSX.Element {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>{ui}</ThemeProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  const root = document.documentElement
  for (const key of Object.keys(root.dataset)) delete root.dataset[key]
  root.removeAttribute('style')
  document.getElementById('aeterna-print-theme')?.remove()
})

describe('the theme', () => {
  it('saves a change, shows it at once on <html>, prints in Day, and caches it for the next start', async () => {
    const fake = bridge({ mode: 'night' })
    window.aeterna = fake
    let set: (patch: Partial<AppearancePrefs>) => void = () => undefined
    function Grab(): JSX.Element {
      const theme = useTheme()
      set = theme.setPrefs
      return <p>{`${theme.palette.id} ${theme.mode} ${theme.prefs.density}`}</p>
    }
    render(withTheme(<Grab />))
    await screen.findByText('burgundy night comfortable')
    const root = document.documentElement
    expect(root.dataset.mode).toBe('night')
    expect(root.dataset.effects).toBe('balanced')
    expect(root.dataset.density).toBe('comfortable')
    expect(root.dataset.theme).toBe('on')

    act(() => set({ palette: 'petrol', density: 'compact', effects: 'lite', reduceTransparency: true }))
    await screen.findByText('petrol night compact')
    expect(root.dataset.palette).toBe('petrol')
    expect(root.dataset.density).toBe('compact')
    expect(root.dataset.effects).toBe('lite')
    expect(root.dataset.transparency).toBe('reduce')
    // Reduce transparency: the glass is opaque.
    expect(root.style.getPropertyValue('--surface')).toBe(hexToChannels(PALETTES.petrol.night.solid.surface))
    expect(root.style.getPropertyValue('--surface-alpha')).toBe('1')
    await waitFor(() => expect(fake.saved).toEqual([{ palette: 'petrol', density: 'compact', effects: 'lite', reduceTransparency: true }]))

    // Paper gets Petrol's Day tokens, whatever is on screen.
    const print = document.getElementById('aeterna-print-theme')
    expect(print?.getAttribute('media')).toBe('print')
    expect(print?.textContent).toContain(`--text: ${hexToChannels(PALETTES.petrol.day.text)} !important;`)

    // The next start paints from the cache before the database answers.
    expect(JSON.parse(window.localStorage.getItem('aeterna.appearance') ?? '{}')).toMatchObject({ palette: 'petrol', density: 'compact' })
  })

  it('puts the choice back and says so when it can’t be saved', async () => {
    const fake = bridge()
    fake.invoke = (async (channel: string) =>
      channel === 'appearance.get' ? { ok: true, data: DEFAULT_APPEARANCE } : { ok: false, error: { code: 'internal', message: 'Something went wrong.' } }) as AeternaBridge['invoke']
    window.aeterna = fake
    let set: (patch: Partial<AppearancePrefs>) => void = () => undefined
    function Grab(): JSX.Element {
      const theme = useTheme()
      set = theme.setPrefs
      return <p>{theme.prefs.palette}</p>
    }
    render(withTheme(<Grab />))
    await screen.findByText('burgundy')
    act(() => set({ palette: 'emerald' }))
    await screen.findByText('emerald')
    await screen.findByText('burgundy')
  })
})

describe('the splash', () => {
  beforeEach(() => vi.resetModules())

  it('shows the mark for under a second, once per start', async () => {
    const { Splash, SPLASH_HOLD_MS, SPLASH_FADE_MS } = await import('@renderer/components/layout/Splash')
    expect(SPLASH_HOLD_MS + SPLASH_FADE_MS).toBeLessThan(1000)
    const { unmount } = render(<Splash />)
    expect(screen.getByTestId('splash').getAttribute('aria-hidden')).toBe('true')
    await act(() => sleep(SPLASH_HOLD_MS + 30))
    expect(screen.getByTestId('splash').style.opacity).toBe('0')
    await act(() => sleep(SPLASH_FADE_MS + 30))
    expect(screen.queryByTestId('splash')).toBeNull()
    unmount()
    render(<Splash />)
    expect(screen.queryByTestId('splash')).toBeNull()
  })

  it('goes at once on a key or a click', async () => {
    const { Splash, SPLASH_FADE_MS } = await import('@renderer/components/layout/Splash')
    render(<Splash />)
    expect(screen.getByTestId('splash')).toBeTruthy()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(screen.getByTestId('splash').style.opacity).toBe('0')
    await act(() => sleep(SPLASH_FADE_MS + 40))
    expect(screen.queryByTestId('splash')).toBeNull()
  })

  it('never shows under reduced motion', async () => {
    document.documentElement.dataset.motion = 'reduce'
    const { Splash } = await import('@renderer/components/layout/Splash')
    render(<Splash />)
    expect(screen.queryByTestId('splash')).toBeNull()
  })
})

describe('the sidebar', () => {
  it('folds a group away for this person, keeps the screen you are on showing, and remembers it', async () => {
    window.aeterna = bridge()
    const user = userEvent.setup()
    act(() => useRouter.getState().navigate('billing'))
    const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
    const { unmount } = render(withTheme(<Sidebar actor={actor} />))
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(nav.querySelector('[data-nav="billing"]')?.getAttribute('aria-current')).toBe('page')
    expect(nav.querySelector('[data-nav="forecast"]')).not.toBeNull()
    const money = screen.getByRole('button', { name: 'Money' })
    expect(money.getAttribute('aria-expanded')).toBe('true')
    await user.click(money)
    expect(money.getAttribute('aria-expanded')).toBe('false')
    expect(nav.querySelector('[data-nav="forecast"]')).toBeNull()
    expect(nav.querySelector('[data-nav="billing"]')).not.toBeNull()
    unmount()
    render(withTheme(<Sidebar actor={actor} />))
    expect(screen.getByRole('button', { name: 'Money' }).getAttribute('aria-expanded')).toBe('false')
    // Someone else on this PC has their own sidebar.
    cleanup()
    render(withTheme(<Sidebar actor={{ ...actor, id: 8 }} />))
    expect(screen.getByRole('button', { name: 'Money' }).getAttribute('aria-expanded')).toBe('true')
    // The footer: the mode switch as the brief has it, the version, and Sign out.
    expect(screen.getByRole('radiogroup', { name: 'Theme mode' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Day' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'About and help, version 1.4.2' }).textContent).toBe('Version 1.4.2')
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()
  })
})

describe('the menu events', () => {
  it('opens the screen a menu item names and opens Go to… when asked', async () => {
    const fake = bridge()
    const listeners = new Map<string, Set<(payload: unknown) => void>>()
    fake.on = ((event: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    }) as AeternaBridge['on']
    const fire = (event: string, payload: unknown): void => {
      for (const l of listeners.get(event) ?? []) l(payload)
    }
    window.aeterna = fake
    act(() => useRouter.getState().navigate('billing'))
    const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
    render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    await waitFor(() => expect(listeners.get('menu.goTo')?.size).toBe(1))
    expect(listeners.get('menu.openGoTo')?.size).toBe(1)

    act(() => fire('menu.goTo', { route: 'settings' }))
    expect(useRouter.getState().location.id).toBe('settings')
    act(() => fire('menu.goTo', { route: 'about' }))
    expect(useRouter.getState().location.id).toBe('about')

    expect(screen.queryByRole('dialog', { name: 'Go to a client or a screen' })).toBeNull()
    act(() => fire('menu.openGoTo', { at: '2026-11-14T09:00:00Z' }))
    await screen.findByRole('dialog', { name: 'Go to a client or a screen' })
  })
})

describe('the menu’s screens under a dialog (P9.71o)', () => {
  const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
  const GO_TO = 'Go to a client or a screen'

  /** The shell on a platform at Settings, with the menu's events fired as the main process sends them. */
  async function shellOn(platform: 'darwin' | 'win32'): Promise<(route: string) => void> {
    document.documentElement.dataset.platform = platform
    const fake = bridge()
    const listeners = new Map<string, Set<(payload: unknown) => void>>()
    fake.on = ((event: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    }) as AeternaBridge['on']
    window.aeterna = fake
    act(() => {
      useRouter.getState().reset()
      useRouter.getState().navigate('settings')
    })
    render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    await waitFor(() => expect(listeners.get('menu.goTo')?.size).toBe(1))
    return (route) =>
      act(() => {
        for (const l of listeners.get('menu.goTo') ?? []) l({ route })
      })
  }

  it('on a Mac leaves the screen as it is while a dialog is open, and opens it once the dialog has closed', async () => {
    const goTo = await shellOn('darwin')
    fireEvent.click(within(screen.getByTestId('title-bar')).getByRole('button', { name: GO_TO }))
    await screen.findByRole('dialog', { name: GO_TO })
    goTo('clients')
    expect(useRouter.getState().location.id).toBe('settings')
    expect(screen.getByRole('dialog', { name: GO_TO })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('dialog', { name: GO_TO }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: GO_TO })).toBeNull())
    goTo('clients')
    expect(useRouter.getState().location.id).toBe('clients')
  })

  it('on Windows still opens the screen with a dialog open, as before', async () => {
    const goTo = await shellOn('win32')
    fireEvent.click(within(screen.getByTestId('title-bar')).getByRole('button', { name: GO_TO }))
    await screen.findByRole('dialog', { name: GO_TO })
    goTo('about')
    expect(useRouter.getState().location.id).toBe('about')
  })
})

describe('where a screen opens', () => {
  it('opens another route at the top and keeps the scroll for a change of the same route’s params', async () => {
    window.aeterna = bridge()
    act(() => useRouter.getState().navigate('settings'))
    const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
    const { container } = render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    const scroller = container.querySelector<HTMLElement>('[data-main-scroll]')
    expect(scroller).not.toBeNull()
    if (!scroller) return

    // A section of the same screen chosen while scrolled keeps the scroll.
    scroller.scrollTop = 640
    act(() => useRouter.getState().navigate('settings', { section: 'appearance' }))
    expect(useRouter.getState().location.params).toEqual({ section: 'appearance' })
    expect(scroller.scrollTop).toBe(640)

    // Another screen opens at the top.
    act(() => useRouter.getState().navigate('home'))
    expect(scroller.scrollTop).toBe(0)

    // And so does going back to the one before.
    scroller.scrollTop = 320
    act(() => useRouter.getState().goBack())
    expect(useRouter.getState().location.id).toBe('settings')
    expect(scroller.scrollTop).toBe(0)
  })
})

describe('back and forward by keyboard', () => {
  const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
  const at = (): string => useRouter.getState().location.id
  const press = (init: KeyboardEventInit, target: Window | Element = window): boolean => fireEvent.keyDown(target, init)

  /** The shell on a platform, set before the first draw as main.tsx sets it, three screens deep: Home, Settings, About. */
  function shellOn(platform: 'darwin' | 'win32' | 'linux'): void {
    document.documentElement.dataset.platform = platform
    window.aeterna = bridge()
    act(() => {
      useRouter.getState().reset()
      useRouter.getState().navigate('settings')
      useRouter.getState().navigate('about')
    })
    render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
  }

  it('goes back with ⌘[ and forward with ⌘] on a Mac', () => {
    shellOn('darwin')
    press({ key: '[', metaKey: true })
    expect(at()).toBe('settings')
    press({ key: '[', metaKey: true })
    expect(at()).toBe('home')
    press({ key: ']', metaKey: true })
    expect(at()).toBe('settings')
    // Ctrl is not the Mac's key, and a bracket on its own is typing.
    press({ key: '[', ctrlKey: true })
    press({ key: ']', ctrlKey: true })
    press({ key: '[' })
    expect(at()).toBe('settings')
  })

  it('leaves ⌘[ and ⌘] alone on a Mac while someone types in a field, or a dialog is open', async () => {
    shellOn('darwin')
    const field = document.createElement('input')
    document.body.append(field)
    try {
      press({ key: '[', metaKey: true }, field)
      expect(at()).toBe('about')
    } finally {
      field.remove()
    }
    press({ key: '[', metaKey: true })
    expect(at()).toBe('settings')

    // Go to… is a dialog; on a Mac ⌘K reaches it through the View menu (P9.65c), so the title bar's button opens it here.
    fireEvent.click(within(screen.getByTestId('title-bar')).getByRole('button', { name: 'Go to a client or a screen' }))
    await screen.findByRole('dialog', { name: 'Go to a client or a screen' })
    press({ key: '[', metaKey: true })
    press({ key: ']', metaKey: true })
    expect(at()).toBe('settings')
  })

  it.each(['win32', 'linux'] as const)('does nothing for Ctrl+[ and Ctrl+] on %s', (platform) => {
    shellOn(platform)
    press({ key: '[', ctrlKey: true })
    press({ key: '[', metaKey: true })
    expect(at()).toBe('about')
    act(() => useRouter.getState().goBack())
    press({ key: ']', ctrlKey: true })
    press({ key: ']', metaKey: true })
    expect(at()).toBe('settings')
  })

  it.each(['darwin', 'win32'] as const)('still goes back with Alt+← and forward with Alt+→ on %s', (platform) => {
    shellOn(platform)
    press({ key: 'ArrowLeft', altKey: true })
    expect(at()).toBe('settings')
    press({ key: 'ArrowRight', altKey: true })
    expect(at()).toBe('about')
  })
})

describe('Go to…’s shortcut in the title bar', () => {
  const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }
  const GO_TO = 'Go to a client or a screen'

  /** The title bar's Go to… on a platform (undefined: none set, as in the tests above): its button, the keys its hint shows, and its markup. */
  /** The menu's events as the main process sends them (src/main/app/menu.ts), for the cases below. */
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const menuOpensGoTo = (): void => {
    act(() => {
      for (const l of listeners.get('menu.openGoTo') ?? []) l({ at: '2026-12-10T09:00:00Z' })
    })
  }

  function goToOn(platform: 'darwin' | 'win32' | 'linux' | undefined): { button: HTMLElement; keys: Array<string | null>; html: string } {
    if (platform) document.documentElement.dataset.platform = platform
    const fake = bridge()
    listeners.clear()
    fake.on = ((event: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set()
      set.add(listener)
      listeners.set(event, set)
      return () => set.delete(listener)
    }) as AeternaBridge['on']
    window.aeterna = fake
    render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    const button = within(screen.getByTestId('title-bar')).getByRole('button', { name: GO_TO })
    const box = button.parentElement as HTMLElement
    return { button, keys: [...box.querySelectorAll('kbd')].map((k) => k.textContent), html: box.innerHTML }
  }

  it.each([['win32'], ['linux'], [undefined]] as const)('shows Ctrl K, named Control+K, on %s, as before the Mac build', (platform) => {
    const { button, keys } = goToOn(platform)
    expect(keys).toEqual(['Ctrl', 'K'])
    expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+K')
    expect(button.textContent).toBe('Go to…')
  })

  it('shows ⌘ K, named Meta+K, on a Mac, and nothing else in its markup differs from Windows', () => {
    const win = goToOn('win32')
    cleanup()
    const mac = goToOn('darwin')
    expect(mac.keys).toEqual(['⌘', 'K'])
    expect(mac.button.getAttribute('aria-keyshortcuts')).toBe('Meta+K')
    expect(mac.html).not.toBe(win.html)
    expect(mac.html.replace('aria-keyshortcuts="Meta+K"', 'aria-keyshortcuts="Control+K"').replace('>⌘</kbd>', '>Ctrl</kbd>')).toBe(win.html)
  })

  it('leaves ⌘K to the View menu on a Mac, whose Go to… opens it and then closes it, and Ctrl+K to the Mac', async () => {
    goToOn('darwin')
    // macOS ignores the menu item's registerAccelerator: false, so the menu holds ⌘K; the page acts on neither key.
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    await waitFor(() => expect(listeners.get('menu.openGoTo')?.size).toBe(1))
    expect(screen.queryByRole('dialog', { name: GO_TO })).toBeNull()
    menuOpensGoTo()
    await screen.findByRole('dialog', { name: GO_TO })
    menuOpensGoTo()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: GO_TO })).toBeNull())
  })

  it('on Windows the menu’s Go to… only opens it, and Ctrl+K opens and closes it, as before', async () => {
    goToOn('win32')
    await waitFor(() => expect(listeners.get('menu.openGoTo')?.size).toBe(1))
    menuOpensGoTo()
    await screen.findByRole('dialog', { name: GO_TO })
    menuOpensGoTo()
    expect(screen.getByRole('dialog', { name: GO_TO })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: GO_TO })).toBeNull())
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await screen.findByRole('dialog', { name: GO_TO })
  })

  it('opens Go to… with Ctrl+K on Windows, as before', async () => {
    goToOn('win32')
    expect(screen.queryByRole('dialog', { name: GO_TO })).toBeNull()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await screen.findByRole('dialog', { name: GO_TO })
  })
})

describe('the boundaries above the screen', () => {
  function gateBridge(status: unknown): AeternaBridge {
    const base = bridge()
    return {
      ...base,
      invoke: (async (channel: string, req: unknown) => {
        if (channel === 'auth.status') return { ok: true, data: status }
        return base.invoke(channel as never, req as never)
      }) as AeternaBridge['invoke']
    }
  }
  const signedOut = { setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: 'Test Practice' }

  let quiet: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    queryClient.clear()
  })
  afterEach(() => {
    quiet.mockRestore()
    failing.signIn = false
    failing.setup = false
    queryClient.clear()
  })

  it('catches a throw in sign-in on its own, and Try again draws it afresh', async () => {
    failing.signIn = true
    window.aeterna = gateBridge(signedOut)
    render(<App />)
    expect(await screen.findByText('Sign-in ran into a problem')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Restart AETERNA CRM/ })).toBeTruthy()
    failing.signIn = false
    await userEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByText('The sign-in form')).toBeTruthy()
  })

  it('catches a throw in setup on its own', async () => {
    failing.setup = true
    window.aeterna = gateBridge({ ...signedOut, setupNeeded: true, setupComplete: false })
    render(<App />)
    expect(await screen.findByText('Setup ran into a problem')).toBeTruthy()
    expect(screen.queryByText('Sign-in ran into a problem')).toBeNull()
  })

  it('catches a throw in the Gate instead of leaving an empty window', async () => {
    window.aeterna = gateBridge(null)
    render(<App />)
    expect(await screen.findByText('AETERNA CRM ran into a problem')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy()
  })

  it('restarts when asked, and draws nothing for a quiet host', async () => {
    const restart = vi.fn()
    const Broken = (): JSX.Element => {
      throw new Error('broke')
    }
    render(
      <>
        <RootBoundary part="Setup" onRestart={restart}>
          <Broken />
        </RootBoundary>
        <RootBoundary part="Notifications" fallback="none">
          <Broken />
        </RootBoundary>
      </>
    )
    await userEvent.click(screen.getByRole('button', { name: /Restart AETERNA CRM/ }))
    expect(restart).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Notifications ran into a problem')).toBeNull()
  })
})

describe('what the boundaries report', () => {
  function reportingBridge(): AeternaBridge & { reports: unknown[] } {
    const base = bridge()
    const reports: unknown[] = []
    return {
      ...base,
      reports,
      invoke: (async (channel: string, req: unknown) => {
        if (channel === 'system.reportRendererError') {
          reports.push(req)
          return { ok: true, data: { saved: true } }
        }
        return base.invoke(channel as never, req as never)
      }) as AeternaBridge['invoke']
    }
  }

  let quiet: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    quiet.mockRestore()
  })

  it.each([
    ['the screen boundary', (child: JSX.Element) => <ScreenBoundary resetKey="clients">{child}</ScreenBoundary>],
    ['a root boundary', (child: JSX.Element) => <RootBoundary part="Sign-in">{child}</RootBoundary>],
    ['a quiet root boundary', (child: JSX.Element) => <RootBoundary part="Dialogs" fallback="none">{child}</RootBoundary>],
    ['a shell part’s boundary', (child: JSX.Element) => <PartBoundary part="The sidebar" place="panel">{child}</PartBoundary>]
  ])('%s sends the error once with the route id and no params', async (_name, wrap) => {
    const b = reportingBridge()
    window.aeterna = b
    act(() => useRouter.getState().navigate('clients', { search: 'Ackroyd Holdings' }))
    const thrown = new Error('drawing broke')
    const Broken = (): JSX.Element => {
      throw thrown
    }
    render(wrap(<Broken />))
    await waitFor(() => expect(b.reports).toHaveLength(1))
    expect(b.reports[0]).toEqual({ kind: 'boundary', message: 'drawing broke', stack: thrown.stack, route: '/clients' })
    expect(JSON.stringify(b.reports[0])).not.toContain('Ackroyd')
  })

  it('keeps the message on screen when the report can’t be sent', async () => {
    window.aeterna = {
      ...bridge(),
      invoke: (async () => {
        throw new Error('the bridge is gone')
      }) as AeternaBridge['invoke']
    }
    const Broken = (): JSX.Element => {
      throw new Error('broke')
    }
    render(<ScreenBoundary resetKey="home"><Broken /></ScreenBoundary>)
    expect(await screen.findByText('This screen ran into a problem')).toBeTruthy()
  })
})

describe('the boundaries around the shell’s parts', () => {
  const actor = { id: 7, username: 'pat', name: 'Pat Partner', role: 'partner' as const }

  let quiet: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    quiet.mockRestore()
    failing.chrome.clear()
  })

  it.each([
    ['titleBar', 'The title bar'],
    ['sidebar', 'The sidebar'],
    ['licence', 'The licence notice'],
    ['palette', 'Go to…'],
    ['idle', 'The idle warning']
  ])('a throw in %s shows its message in its place and keeps the screen', async (key, part) => {
    failing.chrome.add(key)
    window.aeterna = bridge()
    act(() => useRouter.getState().navigate('settings'))
    const { container } = render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    const box = container.querySelector(`[data-part-boundary="${part}"]`)
    expect(box).not.toBeNull()
    expect(box?.textContent).toContain(`${part} couldn’t be shown`)
    // The screen and the other parts are still there.
    expect(container.querySelector('main[data-route="settings"]')).not.toBeNull()
    expect(container.querySelector('[data-main-scroll]')?.textContent).not.toContain('This screen ran into a problem')
    expect(container.querySelectorAll('[data-part-boundary]')).toHaveLength(1)
    if (key !== 'titleBar') expect(screen.getByTestId('title-bar')).toBeTruthy()
    if (key !== 'sidebar') expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy()
  })

  it('keeps the title bar a drag region, and Try again draws the part afresh', async () => {
    failing.chrome.add('titleBar')
    window.aeterna = bridge()
    const { container } = render(withTheme(<AppShell actor={actor} firmName="Test Practice" />))
    const box = container.querySelector('[data-part-boundary="The title bar"]')
    expect(box?.classList.contains('titlebar')).toBe(true)
    failing.chrome.clear()
    await userEvent.click(within(box as HTMLElement).getByRole('button', { name: /Try again/ }))
    expect(await screen.findByTestId('title-bar')).toBeTruthy()
    expect(container.querySelector('[data-part-boundary]')).toBeNull()
  })
})

describe('Go to… when a search fails', () => {
  const byId = (id: string): (typeof SEARCH_PROVIDERS)[number] => {
    const found = SEARCH_PROVIDERS.find((p) => p.id === id)
    if (!found) throw new Error(`no provider ${id}`)
    return found
  }
  const result = (id: string, title: string): SearchResult => ({ id, title, perform: () => undefined })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('says under the heading that a provider couldn’t search, and still shows the others’ results', async () => {
    window.aeterna = bridge()
    vi.spyOn(byId('clients'), 'search').mockRejectedValue(new Error('signed out'))
    vi.spyOn(byId('references'), 'search').mockResolvedValue([])
    vi.spyOn(byId('deadlines'), 'search').mockRejectedValue(new SearchFailed([result('deadlines:My deadlines', 'My deadlines')]))
    vi.spyOn(byId('work'), 'search').mockResolvedValue([result('work:task:1', 'Chase the bank statements')])
    render(withTheme(<CommandPalette open onClose={() => undefined} role="partner" />))
    await userEvent.type(screen.getByTestId('palette-input'), 'my')

    const clients = await screen.findByRole('group', { name: 'Clients' })
    expect(clients.textContent).toContain('Clients couldn’t be searched just now')
    const deadlines = screen.getByRole('group', { name: 'Deadlines' })
    expect(deadlines.textContent).toContain('Deadlines couldn’t be searched just now')
    expect(within(deadlines).getByRole('option', { name: /My deadlines/ })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Tasks and invoices' })).getByRole('option', { name: /Chase the bank statements/ })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Whose reference is this?' })).toBeNull()
    expect(screen.getAllByTestId('palette-problem')).toHaveLength(2)
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
  })

  it('uses the provider’s own noun, and says so instead of “Nothing matches …” when nothing else is found', async () => {
    window.aeterna = bridge()
    const references = byId('references')
    vi.spyOn(references, 'search').mockRejectedValue(new Error('busy'))
    vi.spyOn(byId('clients'), 'search').mockResolvedValue([])
    vi.spyOn(byId('deadlines'), 'search').mockResolvedValue([])
    vi.spyOn(byId('work'), 'search').mockResolvedValue([])
    vi.spyOn(byId('screens'), 'search').mockReturnValue([])
    const noun = references.noun
    references.noun = 'References'
    try {
      render(withTheme(<CommandPalette open onClose={() => undefined} role="partner" />))
      await userEvent.type(screen.getByTestId('palette-input'), '1234567')
      const group = await screen.findByRole('group', { name: 'Whose reference is this?' })
      expect(group.textContent).toContain('References couldn’t be searched just now')
      expect(screen.queryByText(/Nothing matches/)).toBeNull()
    } finally {
      references.noun = noun
    }
  })

  it('says so for the real client and reference searches when their channels fail', async () => {
    // The test bridge answers clients.search and references.lookup with a failure.
    window.aeterna = bridge()
    render(withTheme(<CommandPalette open onClose={() => undefined} role="partner" />))
    await userEvent.type(screen.getByTestId('palette-input'), 'settings')
    const clients = await screen.findByRole('group', { name: 'Clients' })
    expect(clients.textContent).toContain('Clients couldn’t be searched just now')
    const references = await screen.findByRole('group', { name: 'Whose reference is this?' })
    expect(references.textContent).toContain('References couldn’t be searched just now')
    expect(within(screen.getByRole('group', { name: 'Screens' })).getByRole('option', { name: /Settings/ })).toBeTruthy()
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
  })

  it('keeps the real deadline and work shortcuts, and says those searches failed, when their channels fail', async () => {
    // The test bridge answers deadlines.list, invoices.list and tasks.list with a failure.
    window.aeterna = bridge()
    render(withTheme(<CommandPalette open onClose={() => undefined} role="partner" />))
    await userEvent.type(screen.getByTestId('palette-input'), 'my')
    const deadlines = await screen.findByRole('group', { name: 'Deadlines' })
    expect(deadlines.textContent).toContain('Deadlines couldn’t be searched just now')
    expect(within(deadlines).getByRole('option', { name: /My deadlines/ })).toBeTruthy()
    const work = screen.getByRole('group', { name: 'Tasks and invoices' })
    expect(work.textContent).toContain('Tasks and invoices couldn’t be searched just now')
    expect(within(work).getByRole('option', { name: /My tasks/ })).toBeTruthy()
  })

  it('still says “Nothing matches …” when every search worked and found nothing', async () => {
    window.aeterna = bridge()
    for (const p of SEARCH_PROVIDERS) vi.spyOn(p, 'search').mockResolvedValue([])
    render(withTheme(<CommandPalette open onClose={() => undefined} role="partner" />))
    await userEvent.type(screen.getByTestId('palette-input'), 'zz')
    expect(await screen.findByText('Nothing matches “zz”. Try part of a name, a client code or a company number.')).toBeTruthy()
    expect(screen.queryByTestId('palette-problem')).toBeNull()
  })
})
