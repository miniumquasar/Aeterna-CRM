/**
 * Refreshing when the Mac app comes back to the front (P9.71j; OD-142, the
 * catalogue's M-072).
 *
 * A window left open for days should show what is true now when the person
 * clicks back into it. On a Mac, each time the app becomes the active one
 * (app 'did-become-active', macOS only), at most once a minute:
 *
 *  - a network folder's strict lease is read again at once
 *    (index.ts strictLeaseCheckNow, as on waking from sleep): found lost, the
 *    lease gate closes the data. With today's lease there is none to check;
 *  - 'system.statusChanged' is sent, so the status banner reads the
 *    database's health and the start-up notices again.
 *
 * Nothing is done when the app stops being the active one
 * ('did-resign-active'): nothing new on lock, sleep or a switch away beyond
 * today's idle sign-out (OD-139).
 *
 * Off a Mac nothing is listened for, so Windows is as it was.
 */
import type { ApiEvents } from '@shared/ipc/events'
import type { Logger } from './logger'

/** At most one refresh in this long, however often the person switches apps. */
export const ACTIVE_REFRESH_MS = 60_000

/** The part of Electron's app this needs. */
export interface ActiveApp {
  on(event: 'did-become-active', listener: () => void): unknown
}

/** What a refresh does, and its clock. */
export interface AppActiveDeps {
  /** The strict lease's check at once (index.ts strictLeaseCheckNow), true while this PC holds it; null with today's lease. */
  leaseCheck: ((when: string) => boolean) | null
  emit: (event: 'system.statusChanged', payload: ApiEvents['system.statusChanged']) => void
  now: () => Date
  /** Where the lease's line, and a refresh that fails, are written; none, no line. */
  log?: Pick<Logger, 'info' | 'warn'>
}

/**
 * On a Mac, refreshes the lease check and the status banner each time the app
 * comes back to the front, at most once a minute (the first time at once).
 * Off a Mac it registers nothing.
 */
export function followAppActive(app: ActiveApp, deps: AppActiveDeps, platform: string = process.platform): void {
  if (platform !== 'darwin') return
  let last: number | null = null
  app.on('did-become-active', () => {
    const now = deps.now()
    const at = now.getTime()
    if (last !== null && at - last < ACTIVE_REFRESH_MS && at >= last) return
    last = at
    try {
      if (deps.leaseCheck) {
        const held = deps.leaseCheck('on coming back to the front')
        deps.log?.info(
          held
            ? 'The network folder’s lease was read again on coming back to the front: this PC still holds it.'
            : 'The network folder’s lease was read again on coming back to the front: this PC no longer holds it.'
        )
      }
      deps.emit('system.statusChanged', { at: now.toISOString() })
    } catch (err) {
      deps.log?.warn('The app couldn’t refresh on coming back to the front.', err)
    }
  })
}
