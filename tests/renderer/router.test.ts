// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashToLocation, installHashSync, locationToHash, navigate, recallRoute, rememberRoute, useRouter } from '@renderer/stores/router'
import { ROUTES, ROUTE_IDS } from '@renderer/navigation/routes'
import { NAV_GROUPS, navFor } from '@renderer/navigation/nav'

beforeEach(() => useRouter.getState().reset())

describe('routes', () => {
  it('declares every route once, each in a known group or none', () => {
    expect(ROUTES.map((r) => r.id)).toEqual([...ROUTE_IDS])
    const groups = new Set(NAV_GROUPS.map((g) => g.id))
    for (const r of ROUTES) if (r.group) expect(groups.has(r.group)).toBe(true)
  })

  it('shows staff the sidebar without manager-only screens, and hides development screens in builds', () => {
    const staff = navFor('staff', false).flatMap((g) => g.routes.map((r) => r.id))
    expect(staff).toContain('clients')
    expect(staff).not.toContain('forecast')
    expect(navFor('partner', false).flatMap((g) => g.routes.map((r) => r.id))).toContain('forecast')
    expect(navFor('partner', false).flatMap((g) => g.routes)).not.toContainEqual(expect.objectContaining({ id: 'design' }))
  })

  it('keeps the sidebar to sixteen entries at most, for everyone (OD-67)', () => {
    for (const role of ['staff', 'manager', 'partner'] as const) {
      expect(navFor(role, false).flatMap((g) => g.routes).length, role).toBeLessThanOrEqual(16)
    }
  })
})

describe('the router', () => {
  it('writes and reads routes in the address', () => {
    expect(locationToHash({ id: 'clientFile', params: { clientId: 42, tab: 'aml' } })).toBe('#/clientFile?clientId=42&tab=aml')
    expect(hashToLocation('#/clientFile?clientId=42&tab=aml')).toEqual({ id: 'clientFile', params: { clientId: 42, tab: 'aml' } })
    expect(hashToLocation('#/home')).toEqual({ id: 'home', params: {} })
    expect(hashToLocation('#/nowhere')).toBeNull()
    expect(hashToLocation('')).toBeNull()
  })

  it('reads the parameters without writing a property the address names (P1.15a)', () => {
    const found = hashToLocation('#/clientFile?__proto__=x&constructor=y&prototype=z&clientId=42')
    expect(found).toEqual({ id: 'clientFile', params: { clientId: 42 } })
    const params = found?.params ?? {}
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype)
    for (const name of ['__proto__', 'constructor', 'prototype']) expect(Object.hasOwn(params, name), name).toBe(false)
    expect(params.constructor).toBe(Object)
    // A name given twice keeps its last value, and its first place, as before.
    expect(hashToLocation('#/clientFile?tab=aml&clientId=7&tab=hmrc')).toEqual({ id: 'clientFile', params: { tab: 'hmrc', clientId: 7 } })
    expect(Object.keys(hashToLocation('#/clientFile?tab=aml&clientId=7&tab=hmrc')?.params ?? {})).toEqual(['tab', 'clientId'])
  })

  it('drops a parameter named after anything every object inherits (P1.15c)', () => {
    const found = hashToLocation('#/clientFile?toString=a&hasOwnProperty=b&valueOf=1&clientId=42')
    expect(found).toEqual({ id: 'clientFile', params: { clientId: 42 } })
    const params = found?.params ?? {}
    expect(() => String(params)).not.toThrow()
    expect(Object.keys(params)).toEqual(['clientId'])
    // Every name Object.prototype holds, __defineGetter__ and toLocaleString among them, is dropped alike.
    const inherited = Object.getOwnPropertyNames(Object.prototype)
    expect(inherited).toContain('propertyIsEnumerable')
    const every = hashToLocation(`#/clientFile?${inherited.map((name) => `${name}=x`).join('&')}&tab=aml&clientId=7`)
    expect(every).toEqual({ id: 'clientFile', params: { tab: 'aml', clientId: 7 } })
    expect(Object.keys(every?.params ?? {})).toEqual(['tab', 'clientId'])
  })

  it('goes back and forward', () => {
    navigate('clients')
    navigate('clientFile', { clientId: 7 })
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 7 } })
    useRouter.getState().goBack()
    expect(useRouter.getState().location.id).toBe('clients')
    useRouter.getState().goBack()
    expect(useRouter.getState().location.id).toBe('home')
    useRouter.getState().goForward()
    expect(useRouter.getState().location.id).toBe('clients')
    navigate('deadlines')
    expect(useRouter.getState().forward).toEqual([])
  })

  it('replaces without adding to history, and ignores going where it already is', () => {
    navigate('settings')
    navigate('settings', { section: 'appearance' }, { replace: true })
    expect(useRouter.getState().back.map((l) => l.id)).toEqual(['home'])
    navigate('settings', { section: 'appearance' })
    expect(useRouter.getState().back).toHaveLength(1)
  })
})

describe('old HMRC & AML addresses (OD-63)', () => {
  // The one screen with an HMRC and an AML tab became two screens: its addresses and remembered routes
  // open the screen their tab went to, and keep working once the old route is gone.
  const OLD = [
    { hash: '#/hmrcAml?tab=aml', params: { tab: 'aml' }, opens: 'aml' },
    { hash: '#/hmrcAml?tab=hmrc', params: { tab: 'hmrc' }, opens: 'hmrc' },
    { hash: '#/hmrcAml', params: {}, opens: 'hmrc' }
  ] as const

  afterEach(() => {
    window.history.replaceState(null, '', window.location.pathname)
    window.localStorage.clear()
  })

  it.each(OLD)('opens $hash as $opens at start', async ({ hash, opens }) => {
    window.history.replaceState(null, '', hash)
    vi.resetModules()
    const fresh = await import('@renderer/stores/router')
    expect(fresh.useRouter.getState().location).toEqual({ id: opens, params: {} })
  })

  it.each(OLD)('opens $hash as $opens when the address changes to it', async ({ hash, opens }) => {
    const stop = installHashSync()
    try {
      expect(window.location.hash).toBe('#/home')
      window.location.hash = hash
      await vi.waitFor(() => expect(useRouter.getState().location).toEqual({ id: opens, params: {} }))
      expect(window.location.hash).toBe(`#/${opens}`)
    } finally {
      stop()
    }
  })

  it.each(OLD)('opens the remembered $hash as $opens', ({ params, opens }) => {
    // Saved by an earlier version, when hmrcAml was a route.
    window.localStorage.setItem('aeterna.lastRoute.7', JSON.stringify({ id: 'hmrcAml', params }))
    expect(recallRoute(7)).toEqual({ id: opens, params: {} })
  })

  it('opens HMRC for any other tab, and drops only the tab', () => {
    expect(hashToLocation('#/hmrcAml?tab=returns')).toEqual({ id: 'hmrc', params: {} })
    expect(hashToLocation('#/hmrcAml?tab=aml&clientId=3')).toEqual({ id: 'aml', params: { clientId: 3 } })
  })

  it('leaves every other address and remembered route as it was', () => {
    expect(hashToLocation('#/hmrc')).toEqual({ id: 'hmrc', params: {} })
    expect(hashToLocation('#/aml?tab=hmrc')).toEqual({ id: 'aml', params: { tab: 'hmrc' } })
    expect(hashToLocation('#/clientFile?clientId=42&tab=aml')).toEqual({ id: 'clientFile', params: { clientId: 42, tab: 'aml' } })
    expect(hashToLocation('#/hmrcaml?tab=aml')).toBeNull()
    rememberRoute(7, { id: 'clientFile', params: { clientId: 42, tab: 'aml' } })
    expect(recallRoute(7)).toEqual({ id: 'clientFile', params: { clientId: 42, tab: 'aml' } })
    window.localStorage.setItem('aeterna.lastRoute.7', JSON.stringify({ id: 'nowhere', params: { tab: 'aml' } }))
    expect(recallRoute(7)).toBeNull()
    expect(recallRoute(8)).toBeNull()
  })
})

describe('changes of screen on a Mac and off it (P9.74j)', () => {
  type Start = (options: { update: () => void; types: string[] }) => { finished: Promise<void> }
  const root = document.documentElement
  /** The transitions asked for, by their types. */
  let started: string[][] = []
  /** Updates a transition hasn't run yet (Chromium runs one once it has the old screen). */
  let waiting: Array<() => void> = []
  /** Like Chromium: runs the update and returns the transition. */
  const atOnce: Start = (options) => {
    started.push(options.types)
    options.update()
    return { finished: Promise.resolve() }
  }
  /** Holds the update until the test runs it. */
  const later: Start = (options) => {
    started.push(options.types)
    waiting.push(options.update)
    return { finished: Promise.resolve() }
  }
  const offer = (start: Start): void => {
    Object.defineProperty(document, 'startViewTransition', { value: start, configurable: true, writable: true })
  }
  const where = (): string => useRouter.getState().location.id
  const history = (): { back: string[]; forward: string[] } => ({
    back: useRouter.getState().back.map((l) => l.id),
    forward: useRouter.getState().forward.map((l) => l.id)
  })

  beforeEach(() => {
    started = []
    waiting = []
  })

  afterEach(() => {
    Reflect.deleteProperty(document, 'startViewTransition')
    delete root.dataset.platform
    delete root.dataset.motion
    vi.unstubAllGlobals()
  })

  it.each([['win32'], ['linux'], [undefined]])('off a Mac (%s) sets the state at once, as before, and starts no transition', (platform) => {
    if (platform) root.dataset.platform = platform
    offer(atOnce)
    const seen: string[] = []
    const stop = useRouter.subscribe((s) => seen.push(`${s.location.id} ← ${s.back.map((l) => l.id).join(',')} → ${s.forward.map((l) => l.id).join(',')}`))
    try {
      navigate('clients')
      expect(where()).toBe('clients')
      navigate('clientFile', { clientId: 7 })
      useRouter.getState().goBack()
      expect(where()).toBe('clients')
      useRouter.getState().goForward()
      expect(where()).toBe('clientFile')
      navigate('settings', { section: 'appearance' }, { replace: true })
      navigate('settings', { section: 'appearance' })
      useRouter.getState().goForward()
    } finally {
      stop()
    }
    // One change of state for each change of screen, each made at once; going where it is, or forward with nowhere to go, changes nothing.
    expect(seen).toEqual([
      'clients ← home → ',
      'clientFile ← home,clients → ',
      'clients ← home → clientFile',
      'clientFile ← home,clients → ',
      'settings ← home,clients → '
    ])
    expect(started).toEqual([])
  })

  it('cross-fades a change of screen on a Mac, as a transition typed route', () => {
    root.dataset.platform = 'darwin'
    offer(atOnce)
    navigate('clients')
    expect(started).toEqual([['route']])
    expect(where()).toBe('clients')
    useRouter.getState().goBack()
    expect(where()).toBe('home')
    useRouter.getState().goForward()
    expect(where()).toBe('clients')
    navigate('settings', { section: 'appearance' }, { replace: true })
    expect(useRouter.getState().location).toEqual({ id: 'settings', params: { section: 'appearance' } })
    expect(history()).toEqual({ back: ['home'], forward: [] })
    expect(started).toEqual([['route'], ['route'], ['route'], ['route']])
  })

  it('changes the screen only when the transition runs its update, in the order the changes were made', () => {
    root.dataset.platform = 'darwin'
    offer(later)
    navigate('clients')
    // The old screen stays until Chromium has it.
    expect(where()).toBe('home')
    navigate('deadlines')
    navigate('clientFile', { clientId: 7 })
    for (const update of waiting.splice(0)) update()
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 7 } })
    expect(history()).toEqual({ back: ['home', 'clients', 'deadlines'], forward: [] })
    useRouter.getState().goBack()
    useRouter.getState().goBack()
    expect(where()).toBe('clientFile')
    for (const update of waiting.splice(0)) update()
    expect(where()).toBe('clients')
    expect(history()).toEqual({ back: ['home'], forward: ['deadlines', 'clientFile'] })
    // A change already made by the time its update runs changes nothing more.
    navigate('home')
    navigate('home')
    expect(waiting).toHaveLength(2)
    for (const update of waiting.splice(0)) update()
    expect(where()).toBe('home')
    expect(history()).toEqual({ back: ['home', 'clients'], forward: [] })
  })

  it('starts no transition for going where it is, back with nowhere to go back to, or forward with nowhere ahead', () => {
    root.dataset.platform = 'darwin'
    offer(atOnce)
    navigate('home')
    useRouter.getState().goBack()
    useRouter.getState().goForward()
    expect(started).toEqual([])
    expect(where()).toBe('home')
  })

  it('sets the state at once on a Mac under the app’s Reduce motion', () => {
    root.dataset.platform = 'darwin'
    root.dataset.motion = 'reduce'
    offer(atOnce)
    navigate('clients')
    useRouter.getState().goBack()
    useRouter.getState().goForward()
    expect(where()).toBe('clients')
    expect(started).toEqual([])
  })

  it('and when the computer asks for less movement', () => {
    root.dataset.platform = 'darwin'
    root.dataset.motion = 'full'
    const asked: string[] = []
    vi.stubGlobal('matchMedia', (query: string) => {
      asked.push(query)
      return { matches: query === '(prefers-reduced-motion: reduce)' }
    })
    offer(atOnce)
    navigate('clients')
    expect(where()).toBe('clients')
    expect(started).toEqual([])
    expect(asked).toEqual(['(prefers-reduced-motion: reduce)'])
    // With the computer's setting off, it cross-fades.
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    navigate('deadlines')
    expect(started).toEqual([['route']])
  })

  it('sets the state at once on a Mac whose browser has no view transitions', () => {
    root.dataset.platform = 'darwin'
    expect('startViewTransition' in document).toBe(false)
    navigate('clients')
    expect(where()).toBe('clients')
  })

  it('sets the state at once if the transition can’t start, and lets a skipped one go', async () => {
    root.dataset.platform = 'darwin'
    offer(() => {
      throw new Error('InvalidStateError')
    })
    navigate('clients')
    expect(where()).toBe('clients')
    // Chromium rejects `finished` when a transition is skipped (a newer one, or the window hidden): nothing is left unhandled.
    offer((options) => {
      options.update()
      return { finished: Promise.reject(new Error('skipped')) }
    })
    navigate('deadlines')
    expect(where()).toBe('deadlines')
    await Promise.resolve()
  })

  it('leaves reset() as it was on a Mac', () => {
    root.dataset.platform = 'darwin'
    offer(atOnce)
    useRouter.getState().reset({ id: 'clients', params: {} })
    expect(where()).toBe('clients')
    expect(started).toEqual([])
  })
})
