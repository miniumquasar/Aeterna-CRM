/**
 * Presenting mode on a Mac (P9.74k, M-031). While the person shows the app on
 * a projector or a second display, other clients' names and details, marked
 * `data-private` where they are drawn, are blurred on screen (mac.css), and
 * whatever sits inside `data-presenting-show`, the client being presented,
 * stays readable.
 *
 * It hides; it does not protect. The blurred words are still in the page:
 * the accessibility tree, a copy of the page's text and anyone at the
 * keyboard can still read them. It only keeps them off the shared screen.
 *
 * Session-only: the state is held in memory and never saved, so the app
 * always opens with it off. When a display is plugged in
 * (window.screen.isExtended turns true), a toast offers to turn it on. The
 * display watch runs while something on the page uses usePresenting() (the
 * title bar's toggle, P9.74l).
 *
 * Off a Mac nothing here does anything: the attribute is never set, the state
 * stays off, and no display listener is added.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import { toast } from '../stores/toast'
import { isMac } from './platform'

/** What the toast offers when a display is plugged in. */
export const PRESENTING_OFFER = 'Hide other clients while presenting'
const OFFER_DETAIL = 'Another display is connected. Other clients’ names are blurred on screen until you turn this off. It hides them; it doesn’t protect them.'

const usePresentingStore = create<{ on: boolean }>(() => ({ on: false }))

/** The offer on show, if any, so a newer one, or turning the mode on, takes it away. */
let offer: number | null = null

function withdrawOffer(): void {
  if (offer !== null) toast.dismiss(offer)
  offer = null
}

/** Turns presenting mode on or off: html[data-presenting] on a Mac. Off a Mac it stays off and nothing is set. */
export function setPresenting(on: boolean): void {
  if (!isMac()) return
  const root = document.documentElement
  if (on) {
    root.dataset.presenting = ''
    withdrawOffer()
  } else {
    delete root.dataset.presenting
  }
  usePresentingStore.setState({ on })
}

/** Turns presenting mode on if it is off, and off if it is on (the title bar's toggle). */
export function togglePresenting(): void {
  setPresenting(!usePresentingStore.getState().on)
}

/** Whether presenting mode is on now. */
export function isPresenting(): boolean {
  return usePresentingStore.getState().on
}

function offerPresenting(): void {
  withdrawOffer()
  offer = toast.info(PRESENTING_OFFER, {
    description: OFFER_DETAIL,
    durationMs: 12000,
    action: { label: 'Turn on', onClick: () => setPresenting(true) }
  })
}

/** window.screen as Chromium has it: an event target that says whether the desktop spans more than one display. */
type DisplayScreen = Partial<Pick<EventTarget, 'addEventListener' | 'removeEventListener'>> & { isExtended?: unknown }

/**
 * Watches for a display being plugged in; returns a function that stops. Each time window.screen.isExtended turns
 * true, a toast offers presenting mode, unless it is on already. Off a Mac, or where the browser can't tell, it adds
 * no listener and returns a function that does nothing.
 */
export function watchDisplays(): () => void {
  if (!isMac()) return () => undefined
  const screen = window.screen as unknown as DisplayScreen
  if (typeof screen.isExtended !== 'boolean' || typeof screen.addEventListener !== 'function') return () => undefined
  let extended = screen.isExtended
  const onChange = (): void => {
    const now = screen.isExtended === true
    if (now && !extended && !usePresentingStore.getState().on) offerPresenting()
    extended = now
  }
  screen.addEventListener('change', onChange)
  return () => screen.removeEventListener?.('change', onChange)
}

let users = 0
let stopWatching: (() => void) | null = null

/** Whether presenting mode is on, for a view; on a Mac the first user starts the display watch and the last one stops it. */
export function usePresenting(): boolean {
  const on = usePresentingStore((s) => s.on)
  useEffect(() => {
    if (!isMac()) return undefined
    users += 1
    if (users === 1) stopWatching = watchDisplays()
    return () => {
      users -= 1
      if (users === 0) {
        stopWatching?.()
        stopWatching = null
      }
    }
  }, [])
  return on
}
