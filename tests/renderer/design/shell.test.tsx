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
 * AETERNA CRM instead of an empty window (GAP-AF-01).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, normaliseAppearance, type AppearancePrefs } from '@shared/theme/appearance'
import { PALETTES } from '@shared/theme/palettes'
import { hexToChannels } from '@shared/theme/variables'
import { App, queryClient } from '@renderer/App'
import { AppShell } from '@renderer/components/layout/AppShell'
import { RootBoundary } from '@renderer/components/layout/RootBoundary'
import { Sidebar } from '@renderer/components/layout/Sidebar'
import { useRouter } from '@renderer/stores/router'
import { ThemeProvider, useTheme } from '@renderer/theme'

const failing = vi.hoisted(() => ({ signIn: false, setup: false }))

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
