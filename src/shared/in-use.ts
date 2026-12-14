/**
 * The address of the start-up "In use on another PC" window (07 §15.3 item 1,
 * §15.5; P6.3): the app's own page at #/in-use, opened by start-up step 2
 * while another PC holds the data folder's lease (src/main/startup/in-use-window.ts).
 *
 * The window opens before the IPC registry exists and declares no channel
 * (07 §15.6 names only the data.* channels), so the address is the whole
 * conversation. The main process puts what the page shows in the address it
 * loads; the page answers by moving to one of three routes, which the window
 * watches and answers by loading the address again or closing:
 *
 *   #/in-use?state=…&pc=…&user=…&since=…&heartbeat=…&checked=…   what the page shows
 *   #/in-use/try-again    read the lease again
 *   #/in-use/take-over    take over a lease that isn't fresh (the page has asked first)
 *   #/in-use/quit         close the app
 *
 * On a network folder (P6.3c) the window shows the strict lease's lock
 * (`data-lease.lock`): the PC, the person and since when, and no heartbeat,
 * since that lock's silence is judged by its counter, never by its clock.
 * While its counter hasn't been seen to move the page is `checking`, for up
 * to 75 seconds, and the main process changes the address in place, to
 * `stale` or `fresh`, as the lock is watched.
 *
 * Both sides read and write the address only through this file.
 */

export const IN_USE_ROUTE = '#/in-use'

/**
 *   fresh       another PC has the folder open just now (a heartbeat under 3 minutes old, or a network
 *               folder's lock whose counter was seen to move): never taken over
 *   checking    a network folder's lock whose counter hasn't been seen to move yet, watched for up to
 *               75 seconds of this PC's monotonic clock (07 §58.2 item 4): never taken over
 *   stale       another PC's lease, not heard from for 3 minutes or more, or a network folder's lock
 *               whose counter hasn't moved for 75 seconds (that PC crashed or lost the share)
 *   unreadable  a lease file that can't be read as one (taken over as a stale one is)
 */
export type InUseState = 'fresh' | 'checking' | 'stale' | 'unreadable'

export const IN_USE_STATES: readonly InUseState[] = ['fresh', 'checking', 'stale', 'unreadable']

/** What the page shows. Times are ISO 8601; the holder's details are null for an unreadable lease. */
export interface InUseView {
  state: InUseState
  /** The computer holding the lease. */
  pc: string | null
  /** The Windows user on it. */
  user: string | null
  /** When it opened the folder. */
  since: string | null
  /** Its last sign of life; null for a network folder's lock, whose sign of life is its counter. */
  heartbeat: string | null
  /** When this PC read the lease. */
  checked: string
}

export type InUseChoice = 'try-again' | 'take-over' | 'quit'

export const IN_USE_CHOICES: readonly InUseChoice[] = ['try-again', 'take-over', 'quit']

/** True when the page was opened as the in-use window (any of its routes). */
export function isInUsePage(hash: string): boolean {
  return hash === IN_USE_ROUTE || hash.startsWith(`${IN_USE_ROUTE}?`) || hash.startsWith(`${IN_USE_ROUTE}/`)
}

/** Only a lease that is stale or can't be read may be taken over, and only after a confirmation: never a fresh one, nor one still being checked. */
export function mayTakeOver(view: InUseView): boolean {
  return view.state === 'stale' || view.state === 'unreadable'
}

/** The #hash that shows `view`. */
export function inUseHash(view: InUseView): string {
  const q = new URLSearchParams({ state: view.state })
  if (view.pc !== null) q.set('pc', view.pc)
  if (view.user !== null) q.set('user', view.user)
  if (view.since !== null) q.set('since', view.since)
  if (view.heartbeat !== null) q.set('heartbeat', view.heartbeat)
  q.set('checked', view.checked)
  return `${IN_USE_ROUTE}?${q.toString()}`
}

const isTime = (v: string | null): boolean => v !== null && !Number.isNaN(Date.parse(v))
const text = (v: string | null): string | null => (v !== null && v.trim() !== '' ? v : null)

/** What a #hash made by inUseHash shows, or null for any other hash (a choice route included). */
export function readInUseHash(hash: string): InUseView | null {
  if (!hash.startsWith(`${IN_USE_ROUTE}?`)) return null
  const q = new URLSearchParams(hash.slice(IN_USE_ROUTE.length + 1))
  const state = q.get('state')
  const checked = q.get('checked')
  if (!IN_USE_STATES.includes(state as InUseState) || checked === null || !isTime(checked)) return null
  const since = q.get('since')
  const heartbeat = q.get('heartbeat')
  return {
    state: state as InUseState,
    pc: text(q.get('pc')),
    user: text(q.get('user')),
    since: isTime(since) ? since : null,
    heartbeat: isTime(heartbeat) ? heartbeat : null,
    checked
  }
}

/** The #hash the page moves to for `choice`. */
export function inUseChoiceHash(choice: InUseChoice): string {
  return `${IN_USE_ROUTE}/${choice}`
}

/** The choice a #hash asks for, or null when it asks for none. */
export function readInUseChoice(hash: string): InUseChoice | null {
  if (!hash.startsWith(`${IN_USE_ROUTE}/`)) return null
  const choice = hash.slice(IN_USE_ROUTE.length + 1)
  return IN_USE_CHOICES.includes(choice as InUseChoice) ? (choice as InUseChoice) : null
}
