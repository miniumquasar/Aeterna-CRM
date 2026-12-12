/**
 * A two-finger swipe goes back and forward on a Mac (P9.71m; OD-142, the
 * catalogue's M-145), as ⌘[ and ⌘] do (P9.65a). Owned by the design domain
 * (the shell); useAppShell mounts it.
 *
 * Whether a swipe navigates is the Mac's own setting (System Settings →
 * Trackpad → Swipe between pages), which the main process sends as
 * 'window.macInput' each time the page finishes loading (mac-window.ts,
 * P9.71l). The preload keeps no buffer, and the page loads long before anyone
 * signs in and the shell mounts (App.tsx), so this module listens from the
 * moment it loads (App.tsx imports AppShell statically, so at start-up) and
 * keeps the latest value in a small store; the hook reads it with
 * useSyncExternalStore.
 *
 * Off a Mac (appInfo().platform other than 'darwin') the module listens for
 * nothing and the hook adds no wheel listener, so scrolling on Windows is
 * exactly as it was.
 *
 * A swipe is a run of wheel events, mostly sideways (|deltaX| > 3·|deltaY|),
 * whose sideways distance sums past 120 px; it goes back or forward once per
 * gesture (the run ends after a pause of GESTURE_GAP_MS). It does nothing
 * from a text box, inside anything that scrolls sideways (a wide table), with
 * a dialog open, or on a pinch (a wheel event with ctrlKey).
 *
 * Which way is back, and the 250 ms gap, are this file's assumptions, which
 * P9.69 line (41) checks on the owner's Mac with Natural scrolling on and
 * off: the fingers moving right go back, as in Safari. The wheel's sideways
 * sign follows System Settings → Trackpad → Natural scrolling, so with it on
 * (macOS's default) a sum below zero is taken as the fingers moving right;
 * when the main process says it is off ('window.macInput' with
 * naturalScrolling: false, P9.71u), the sign is read the other way round
 * (P9.71v; pass 357, review 3).
 *
 *   useSwipeNavigation()   // in useAppShell
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { ApiEvents } from '@shared/ipc/events'
import { appInfo, onEvent } from '../../lib/api'
import { useRouter } from '../../stores/router'
import { dialogOpen } from '../ui'

/** The sideways distance, in pixels, a gesture must sum past before it navigates. */
export const SWIPE_DISTANCE = 120
/** A gesture's wheel events must be this many times more sideways than up and down. */
export const SWIPE_RATIO = 3
/** A pause this long (ms) between wheel events ends a gesture. */
export const GESTURE_GAP_MS = 250

type MacInput = ApiEvents['window.macInput']
type Subscribe = (event: 'window.macInput', listener: (payload: MacInput) => void) => () => void

/** The latest 'window.macInput' the main process sent, for useSyncExternalStore. */
export interface MacInputStore {
  subscribe(onChange: () => void): () => void
  swipeNavigates(): boolean
  /** False when the latest 'window.macInput' said Natural scrolling is off (P9.71v); true otherwise. */
  naturalScrolling(): boolean
}

/**
 * A store of the Mac's swipe and scrolling settings. On darwin it subscribes
 * to 'window.macInput' at once and keeps the latest values; anywhere else it
 * subscribes to nothing and always answers false for swipes.
 */
export function createMacInputStore(platform: string, subscribe: Subscribe): MacInputStore {
  let swipe = false
  let natural = true
  const watchers = new Set<() => void>()
  if (platform === 'darwin') {
    subscribe('window.macInput', (payload) => {
      swipe = payload.swipeNavigates === true
      natural = payload.naturalScrolling !== false
      for (const watcher of watchers) watcher()
    })
  }
  return {
    subscribe(onChange) {
      watchers.add(onChange)
      return () => watchers.delete(onChange)
    },
    swipeNavigates: () => swipe,
    naturalScrolling: () => natural
  }
}

/** The app's store, listening from the moment this module loads (before the page's first load ends). */
export const macInput: MacInputStore = createMacInputStore(appInfo().platform, onEvent)

/** True when the element, or one around it, is a text box. */
function inTextBox(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null
}

/** True when the element, or one around it, can scroll sideways (a wide table): the swipe is its scrolling. */
function inSidewaysScroller(target: EventTarget | null): boolean {
  let node: Element | null = target instanceof Element ? target : null
  while (node && node !== document.documentElement) {
    if (node.scrollWidth > node.clientWidth) {
      const overflowX = window.getComputedStyle(node).overflowX
      if (overflowX === 'auto' || overflowX === 'scroll') return true
    }
    node = node.parentElement
  }
  return false
}

/** Goes back or forward on a Mac's two-finger swipe, when the Mac's own setting allows it. */
export function useSwipeNavigation(store: MacInputStore = macInput): void {
  const swipe = useSyncExternalStore(store.subscribe, store.swipeNavigates)
  useEffect(() => {
    if (!swipe) return
    let sum = 0
    let done = false
    let last = 0
    const onWheel = (e: WheelEvent): void => {
      const now = e.timeStamp || Date.now()
      if (now - last > GESTURE_GAP_MS) {
        sum = 0
        done = false
      }
      last = now
      if (done || e.ctrlKey) return
      if (Math.abs(e.deltaX) <= SWIPE_RATIO * Math.abs(e.deltaY)) return
      if (inTextBox(e.target) || inSidewaysScroller(e.target)) return
      sum += e.deltaX
      if (Math.abs(sum) <= SWIPE_DISTANCE) return
      done = true
      if (dialogOpen()) return
      // The fingers moving right go back: a sum below zero with Natural scrolling on, above zero with it off.
      const fingersRight = store.naturalScrolling() ? sum < 0 : sum > 0
      if (fingersRight) useRouter.getState().goBack()
      else useRouter.getState().goForward()
    }
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => window.removeEventListener('wheel', onWheel)
  }, [swipe, store])
}
