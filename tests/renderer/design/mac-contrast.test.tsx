// @vitest-environment jsdom
/**
 * Differentiate without colour, as the page keeps it (P9.74e). On a Mac,
 * appearance.get's answer also carries the Mac's Accessibility setting
 * (P9.74d). ThemeProvider keeps it beside the preferences, never among them,
 * so it never reaches the context, the cache or appearance.set; apply.ts puts
 * it on <html data-differentiate="true">; and each appearance.osChanged asks
 * for appearance.get again, so a change in System Settings shows without a
 * restart if nativeTheme's 'updated' fires for it (P9.69 line (57)). A
 * sign-in asks again too (P9.74w): while the data was closed, appearance.get
 * was answered from the copy taken at closing.
 *
 * Off a Mac (Windows, Linux, or a page whose platform isn't set yet) the
 * attribute is never set and neither the event nor a sign-in asks for
 * anything: the requests are exactly one appearance.get, and <html> carries exactly the attributes it
 * carried before (src at 3fe6939), so the Windows render is unchanged.
 */
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AppearanceAnswer } from '@shared/contracts/appearance'
import type { AeternaBridge } from '@shared/ipc/bridge'
import { DEFAULT_APPEARANCE, type AppearancePrefs } from '@shared/theme/appearance'
import { applyTheme, ThemeProvider, useTheme, type ThemeContextValue } from '@renderer/theme'

type Platform = 'darwin' | 'win32' | 'linux' | undefined

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

/** The main process as this test runs it: what is saved, the Mac's setting, every request, and its events. */
interface Main {
  saved: AppearancePrefs
  /** The Mac's setting; undefined answers no mac block, as the main process does off a Mac. */
  differentiate: boolean | undefined
  requests: Array<{ channel: string; req: unknown }>
  emit(event: string, payload: unknown): void
}

function fakeMain(differentiate: boolean | undefined, saved: Partial<AppearancePrefs> = {}): Main {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const main: Main = {
    saved: { ...DEFAULT_APPEARANCE, ...saved },
    differentiate,
    requests: [],
    emit(event, payload) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(payload)
    }
  }
  window.aeterna = {
    invoke: (async (channel: string, req: unknown) => {
      main.requests.push({ channel, req })
      if (channel === 'appearance.get') {
        const answer: AppearanceAnswer =
          main.differentiate === undefined ? { ...main.saved } : { ...main.saved, mac: { differentiateWithoutColor: main.differentiate } }
        return { ok: true, data: answer }
      }
      if (channel === 'appearance.set') {
        main.saved = { ...main.saved, ...(req as Partial<AppearancePrefs>) }
        return { ok: true, data: { ...main.saved } }
      }
      return { ok: false, error: { code: 'unavailable', message: 'Not in this test.' } }
    }) as AeternaBridge['invoke'],
    on: ((event: string, listener: (payload: unknown) => void) => {
      const set = listeners.get(event) ?? new Set<(payload: unknown) => void>()
      set.add(listener)
      listeners.set(event, set)
      return () => void set.delete(listener)
    }) as AeternaBridge['on'],
    info: { platform: 'win32', versions: { app: '1.4.2', electron: '41' } }
  }
  return main
}

/** The theme the page sees, as a screen would read it (kept after each render). */
let seen: ThemeContextValue | null = null
function Probe(): null {
  const theme = useTheme()
  useEffect(() => {
    seen = theme
  })
  return null
}

/** Draws the theme on a platform set before the first draw, as main.tsx sets it; undefined is a page it has not run on. */
function draw(platform: Platform, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })): void {
  if (platform) document.documentElement.dataset.platform = platform
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

const root = (): HTMLElement => document.documentElement
const calls = (main: Main, channel: string): unknown[] => main.requests.filter((r) => r.channel === channel).map((r) => r.req)
const cached = (): unknown => JSON.parse(window.localStorage.getItem('aeterna.appearance') ?? 'null')
/** Lets any request a render would send go out. */
const settle = (): Promise<void> => act(() => new Promise<void>((done) => setTimeout(done, 20)))
/** auth.status's answer as the sign-in gate (App.tsx) keeps it in the query cache; ThemeProvider only reads it. */
const status = (signedIn: boolean): unknown => ({ signedIn, actor: signedIn ? { id: 1 } : null })
const AUTH_KEY = ['auth.status', null]
/** A query client holding auth.status signed out, as the sign-in screen has it, or with nothing yet. */
function signedOutClient(known = true): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (known) client.setQueryData(AUTH_KEY, status(false))
  return client
}

beforeEach(() => {
  window.localStorage.clear()
  seen = null
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  const html = root()
  for (const key of Object.keys(html.dataset)) delete html.dataset[key]
  html.removeAttribute('style')
  document.getElementById('aeterna-print-theme')?.remove()
})

describe('on a Mac', () => {
  it('sets data-differentiate from appearance.get and follows each change in System Settings', async () => {
    const main = fakeMain(true, { palette: 'onyx' })
    draw('darwin')
    await waitFor(() => expect(root().dataset.palette).toBe('onyx'))
    expect(root().getAttribute('data-differentiate')).toBe('true')
    expect(calls(main, 'appearance.get')).toHaveLength(1)

    // Switched off in System Settings: nativeTheme fires 'updated' and the main process sends osChanged.
    main.differentiate = false
    act(() => main.emit('appearance.osChanged', { dark: false }))
    await waitFor(() => expect(root().hasAttribute('data-differentiate')).toBe(false))
    expect(calls(main, 'appearance.get')).toHaveLength(2)

    main.differentiate = true
    act(() => main.emit('appearance.osChanged', { dark: true }))
    await waitFor(() => expect(root().dataset.differentiate).toBe('true'))
    expect(calls(main, 'appearance.get')).toHaveLength(3)
    // The event still does its own job: Auto follows the dark it carries.
    expect(seen?.osDark).toBe(true)
    expect(seen?.prefs.palette).toBe('onyx')
  })

  it.each([false, undefined])('sets nothing while the setting is off, or when the answer has no mac block (%s)', async (differentiate) => {
    fakeMain(differentiate, { palette: 'petrol' })
    draw('darwin')
    await waitFor(() => expect(root().dataset.palette).toBe('petrol'))
    expect(root().hasAttribute('data-differentiate')).toBe(false)
  })

  it('keeps the flag out of the preferences: the context, the cache and appearance.set never carry it', async () => {
    const main = fakeMain(true)
    draw('darwin')
    await waitFor(() => expect(root().dataset.differentiate).toBe('true'))
    expect(seen?.prefs).toStrictEqual(DEFAULT_APPEARANCE)
    expect(cached()).toStrictEqual(DEFAULT_APPEARANCE)

    act(() => seen?.setPrefs({ density: 'compact' }))
    await waitFor(() => expect(root().dataset.density).toBe('compact'))
    await settle()
    expect(calls(main, 'appearance.set')).toStrictEqual([{ density: 'compact' }])
    expect(seen?.prefs).toStrictEqual({ ...DEFAULT_APPEARANCE, density: 'compact' })
    expect(cached()).toStrictEqual({ ...DEFAULT_APPEARANCE, density: 'compact' })
    // Saving a preference leaves the Mac's setting as it was, and asks for nothing more.
    expect(root().dataset.differentiate).toBe('true')
    expect(calls(main, 'appearance.get')).toHaveLength(1)
  })

  it('asks again at a sign-in, so a change made while the data was closed shows (P9.74w)', async () => {
    const main = fakeMain(false, { palette: 'onyx' })
    const client = signedOutClient()
    draw('darwin', client)
    await waitFor(() => expect(root().dataset.palette).toBe('onyx'))
    expect(root().hasAttribute('data-differentiate')).toBe(false)

    // Switched on in System Settings while signed out: no osChanged reached the page with the live flag.
    main.differentiate = true
    act(() => client.setQueryData(AUTH_KEY, status(true)))
    await waitFor(() => expect(root().dataset.differentiate).toBe('true'))
    expect(calls(main, 'appearance.get')).toHaveLength(2)
    // ThemeProvider reads auth.status; it never asks for it.
    expect(calls(main, 'auth.status')).toHaveLength(0)

    // Signing out asks for nothing; the next sign-in asks again.
    act(() => client.setQueryData(AUTH_KEY, status(false)))
    await settle()
    expect(calls(main, 'appearance.get')).toHaveLength(2)
    main.differentiate = false
    act(() => client.setQueryData(AUTH_KEY, status(true)))
    await waitFor(() => expect(root().hasAttribute('data-differentiate')).toBe(false))
    expect(calls(main, 'appearance.get')).toHaveLength(3)
  })

  it('asks nothing more when the page starts signed in (a reload), with no sign-in seen', async () => {
    const main = fakeMain(true)
    const client = signedOutClient(false)
    draw('darwin', client)
    await waitFor(() => expect(root().dataset.differentiate).toBe('true'))
    act(() => client.setQueryData(AUTH_KEY, status(true)))
    await settle()
    expect(calls(main, 'appearance.get')).toHaveLength(1)
  })
})

describe('off a Mac, as before', () => {
  /** <html>'s data attributes before P9.74e (src/renderer/src/theme/apply.ts at 3fe6939), with data-platform where main.tsx set it. */
  const TODAY = ['density', 'effects', 'mode', 'motion', 'palette', 'scheme', 'theme', 'transparency']

  // undefined: the main process off a Mac answers no mac block; true: one that did would still set nothing.
  it.each([
    ['win32', undefined],
    ['win32', true],
    ['linux', undefined],
    ['linux', true],
    [undefined, undefined],
    [undefined, true]
  ] as const)('on %s (mac block %s), never sets data-differentiate, and neither osChanged nor a sign-in asks for anything', async (platform, differentiate) => {
    const main = fakeMain(differentiate, { palette: 'onyx' })
    const client = signedOutClient()
    draw(platform, client)
    await waitFor(() => expect(root().dataset.palette).toBe('onyx'))
    expect(root().hasAttribute('data-differentiate')).toBe(false)

    act(() => main.emit('appearance.osChanged', { dark: true }))
    await waitFor(() => expect(seen?.osDark).toBe(true))
    // A sign-in asks for nothing either (P9.74w).
    act(() => client.setQueryData(AUTH_KEY, status(true)))
    await settle()
    expect(main.requests).toStrictEqual([{ channel: 'appearance.get', req: undefined }])
    expect(root().hasAttribute('data-differentiate')).toBe(false)
    expect(Object.keys(root().dataset).sort()).toStrictEqual((platform ? [...TODAY, 'platform'] : TODAY).sort())
    // The context's preferences and the cache are the saved preferences alone.
    expect(seen?.prefs).toStrictEqual(main.saved)
    expect(cached()).toStrictEqual(main.saved)

    // <html>'s attributes and variables are what today's five-argument applyTheme writes for the same theme.
    const before = document.createElement('div')
    if (platform) before.dataset.platform = platform
    applyTheme(before, main.saved, root().dataset.mode === 'night' ? 'night' : 'day', false, false)
    expect({ ...root().dataset }).toStrictEqual({ ...before.dataset })
    expect(root().getAttribute('style')).toBe(before.getAttribute('style'))
  })
})
