/**
 * The in-app router: a store, not URLs. navigate('clientFile', { clientId: 42 }),
 * back and forward, and the last route remembered per person on this PC.
 * The current route is mirrored in the address's #hash, so a reload keeps
 * it (and the smoke test can open any route); an old address, or a
 * remembered route, naming a screen that has moved is sent to where it went.
 * On a Mac a change of screen cross-fades (P9.74j); everywhere else it lands
 * at once, as it always has.
 */
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { isMac } from '../lib/platform'
import { isRouteId, type RouteId, type RouteParams } from '../navigation/routes'

export interface RouteLocation {
  id: RouteId
  params: RouteParams
}

const HOME: RouteLocation = { id: 'home', params: {} }
const MAX_HISTORY = 50

function same(a: RouteLocation, b: RouteLocation): boolean {
  return a.id === b.id && JSON.stringify(a.params) === JSON.stringify(b.params)
}

export function locationToHash(location: RouteLocation): string {
  const query = new URLSearchParams(Object.entries(location.params).map(([k, v]) => [k, String(v)])).toString()
  return `#/${location.id}${query ? `?${query}` : ''}`
}

/**
 * Whether an address may name a parameter `name`: not `prototype`, and nothing
 * every object inherits (`__proto__`, `constructor`, `toString` …), which as
 * an own property of `params` would shadow Object.prototype. No route's
 * parameter has such a name (P1.15c).
 */
const isSafeParam = (name: string): boolean => name !== 'prototype' && !(name in Object.prototype)

/**
 * The route the address names, or null. A parameter whose name is `prototype`
 * or anything every object inherits is dropped; the rest are gathered in a Map
 * and made into an object by Object.fromEntries (P1.15a, P1.15c; CodeQL's
 * remote property injection).
 */
export function hashToLocation(hash: string): RouteLocation | null {
  const m = /^#\/([A-Za-z]+)(?:\?(.*))?$/.exec(hash)
  if (!m) return null
  const params = new Map<string, string | number>()
  for (const [k, v] of new URLSearchParams(m[2] ?? '')) {
    if (isSafeParam(k)) params.set(k, /^-?\d+$/.test(v) && v.length < 16 ? Number(v) : v)
  }
  return resolveLocation(m[1], Object.fromEntries(params))
}

/**
 * A route named in an address or a remembered route, as a location, or null
 * if it names no route. Old addresses are sent where their screen went before
 * the route list is consulted, so they keep working once the old route is
 * gone: `hmrcAml`, one screen with an HMRC and an AML tab, became the HMRC and
 * AML screens (OD-63), so `?tab=aml` opens AML and any other tab, or none,
 * HMRC, without the `tab`.
 */
function resolveLocation(id: unknown, params: RouteParams): RouteLocation | null {
  if (id === 'hmrcAml') {
    const { tab, ...rest } = params
    return { id: tab === 'aml' ? 'aml' : 'hmrc', params: rest }
  }
  return isRouteId(id) ? { id, params } : null
}

/** Whether the app's Reduce motion or the computer's asks for less movement (applyTheme writes both to data-motion). */
function reducedMotion(): boolean {
  if (document.documentElement.dataset.motion === 'reduce') return true
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  } catch {
    return false
  }
}

/**
 * Makes a change of screen (P9.74j, M-151). On a Mac whose browser has view
 * transitions, with neither the app's Reduce motion nor the computer's on,
 * the change lands inside document.startViewTransition, typed 'route', so the
 * old screen cross-fades into the new one (theme/apply.ts's morph does the
 * same for a change of theme); flushSync makes React draw the new screen
 * inside the transition's update. Off a Mac, without the API, under reduced
 * motion, or if the transition can't start, `apply` runs at once, as before.
 * `apply` reads the store when it runs, so changes made in quick succession
 * land in the order they were made.
 */
function change(apply: () => void): void {
  if (typeof document === 'undefined' || !isMac()) {
    apply()
    return
  }
  const doc: Partial<Pick<Document, 'startViewTransition'>> = document
  if (typeof doc.startViewTransition !== 'function' || reducedMotion()) {
    apply()
    return
  }
  try {
    doc.startViewTransition({ update: () => flushSync(apply), types: ['route'] }).finished.catch(() => undefined)
  } catch {
    apply()
  }
}

interface RouterState {
  location: RouteLocation
  back: RouteLocation[]
  forward: RouteLocation[]
  navigate(id: RouteId, params?: RouteParams, options?: { replace?: boolean }): void
  goBack(): void
  goForward(): void
  reset(location?: RouteLocation): void
}

function initial(): RouteLocation {
  if (typeof window === 'undefined') return HOME
  return hashToLocation(window.location.hash) ?? HOME
}

export const useRouter = create<RouterState>((set, get) => ({
  location: initial(),
  back: [],
  forward: [],
  navigate(id, params = {}, options = {}) {
    const next: RouteLocation = { id, params }
    if (same(get().location, next)) return
    change(() => {
      const { location, back } = get()
      if (same(location, next)) return
      if (options.replace) set({ location: next })
      else set({ location: next, back: [...back, location].slice(-MAX_HISTORY), forward: [] })
    })
  },
  goBack() {
    if (get().back.length === 0) return
    change(() => {
      const { location, back, forward } = get()
      const previous = back[back.length - 1]
      if (!previous) return
      set({ location: previous, back: back.slice(0, -1), forward: [location, ...forward].slice(0, MAX_HISTORY) })
    })
  },
  goForward() {
    if (get().forward.length === 0) return
    change(() => {
      const { location, back, forward } = get()
      const next = forward[0]
      if (!next) return
      set({ location: next, back: [...back, location].slice(-MAX_HISTORY), forward: forward.slice(1) })
    })
  },
  reset(location = HOME) {
    set({ location, back: [], forward: [] })
  }
}))

/** navigate() outside components. */
export function navigate(id: RouteId, params?: RouteParams, options?: { replace?: boolean }): void {
  useRouter.getState().navigate(id, params, options)
}

export function useRoute(): RouteLocation {
  return useRouter((s) => s.location)
}

/** Keeps the #hash and the store in step; returns a function that stops. */
export function installHashSync(): () => void {
  const write = (location: RouteLocation): void => {
    const hash = locationToHash(location)
    if (window.location.hash !== hash) window.history.replaceState(null, '', hash)
  }
  write(useRouter.getState().location)
  const unsubscribe = useRouter.subscribe((s) => write(s.location))
  const onHash = (): void => {
    const found = hashToLocation(window.location.hash)
    if (found) useRouter.getState().navigate(found.id, found.params)
  }
  window.addEventListener('hashchange', onHash)
  return () => {
    unsubscribe()
    window.removeEventListener('hashchange', onHash)
  }
}

const rememberKey = (userId: number): string => `aeterna.lastRoute.${userId}`

/** Saves where the person is, for next time (a convenience; nothing depends on it). */
export function rememberRoute(userId: number, location: RouteLocation): void {
  try {
    window.localStorage.setItem(rememberKey(userId), JSON.stringify(location))
  } catch {
    // Storage may be unavailable.
  }
}

export function recallRoute(userId: number): RouteLocation | null {
  try {
    const raw = window.localStorage.getItem(rememberKey(userId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { id?: unknown; params?: unknown }
    return resolveLocation(parsed.id, parsed.params && typeof parsed.params === 'object' ? (parsed.params as RouteParams) : {})
  } catch {
    return null
  }
}
