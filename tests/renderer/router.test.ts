// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { hashToLocation, installHashSync, locationToHash, navigate, recallRoute, rememberRoute, useRouter } from '@renderer/stores/router'
import { ROUTE_BY_ID, ROUTES, ROUTE_IDS } from '@renderer/navigation/routes'
import { canOpen, NAV_GROUPS, navFor } from '@renderer/navigation/nav'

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

  it('opens a route that waits for a switch only while that switch is on', () => {
    const waiting = ROUTES.filter((r) => r.behind).map((r) => r.id)
    expect(waiting).toEqual(['enquiry'])
    expect(canOpen(ROUTE_BY_ID.enquiry, 'partner', true)).toBe(false)
    window.aeterna = { info: { platform: 'win32', versions: {}, switches: { ...FILES_AND_MESSAGES, clientFolders: false, enquiries: true } } } as never
    try {
      expect(canOpen(ROUTE_BY_ID.enquiry, 'staff', false)).toBe(true)
      expect(canOpen(ROUTE_BY_ID.enquiry, null, false)).toBe(false)
    } finally {
      delete window.aeterna
    }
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
