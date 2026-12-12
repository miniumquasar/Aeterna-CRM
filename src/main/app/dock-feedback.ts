/**
 * What the Mac's Dock icon shows while the app works (P9.71f; OD-142, the
 * catalogue's M-090 and M-094):
 *
 *  - a progress bar on the icon while a backup, a test of one, a restore or
 *    a tidy runs ('backup.progressed'), and while the HMRC sync
 *    ('hmrcSync.progressed') or the Companies House check
 *    ('companiesHouse.checkProgressed') runs. Done of total fills it; with
 *    no total yet it is indeterminate (a value above 1, as Electron's
 *    setProgressBar takes it); it is cleared (a value below 0) when the last
 *    of them ends. With two running, the one that moved last is shown;
 *  - one informational bounce of the icon when a backup activity ends while
 *    the app isn't in front. The sync and the check end without a bounce;
 *  - the signed-in person's unread notifications as the red number on the
 *    icon ('notifications.changed', the count the bell shows; it is not an
 *    overdue count). On a Mac every sign-in sends it with the person's count
 *    (ipc/auth.ts bindNewSession, P9.71r), since the bell reads its own
 *    number and nothing else is sent at the start of a session; it is set to
 *    nothing when a session ends: 'session.ended',
 *    and every other ending of a session, a sign-out from the menu among
 *    them, through the session-end listeners (ipc/context.ts), since
 *    auth.signOut sends no event. The badge is a number only, never a name.
 *
 * It listens to the main process's own events (events.ts tapEvents), so no
 * service changes. A listener that throws would come back out of the emit
 * that called it, so each one catches and logs its own failure.
 *
 * Off a Mac nothing is listened to: the Windows taskbar shows no progress
 * and no badge, as today.
 */
import type { ApiEvents, EventName } from '@shared/ipc/events'
import { log } from './logger'

/** The part of Electron's app this needs; `dock` is there on a Mac only. */
export interface DockFeedbackApp {
  isActive(): boolean
  setBadgeCount(count?: number): boolean
  readonly dock: { bounce(type?: 'critical' | 'informational'): number } | undefined
}

/** The part of the main window this needs. */
export interface DockFeedbackWindow {
  isDestroyed(): boolean
  setProgressBar(progress: number): void
}

/** What installDockFeedback needs: the event tap, the main window, the app and the platform. */
export interface DockFeedbackDeps {
  /** events.ts tapEvents: sees every event emitted; returns a function that stops it. */
  tap: (listener: (event: EventName, payload: unknown) => void) => () => void
  getWindow: () => DockFeedbackWindow | null
  app: DockFeedbackApp
  /** Told of every ending of a session (ipc/context.ts onSessionEnd); the badge is cleared each time. */
  onSessionEnded?: (listener: () => void) => void
  platform?: NodeJS.Platform
}

/** What drives the progress bar: one of these at a time is shown. */
type ProgressSource = 'backup' | 'hmrcSync' | 'companiesHouse'

/** The progress bar's value for done of total: 0 to 1, or 2 (indeterminate) when there is no total yet. */
export function progressValue(done: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 2
  const value = done / total
  if (!Number.isFinite(value)) return 2
  return Math.min(1, Math.max(0, value))
}

/** The badge's number: a whole count, never below 0. */
export function badgeCount(unread: unknown): number {
  return typeof unread === 'number' && Number.isFinite(unread) && unread > 0 ? Math.floor(unread) : 0
}

/**
 * On a Mac, follows the events above and keeps the Dock icon's progress bar,
 * bounce and badge in step with them. Returns a function that stops it. Off a
 * Mac it never calls `tap`, reads nothing of the app and returns a function
 * that does nothing.
 */
export function installDockFeedback(deps: DockFeedbackDeps): () => void {
  const platform = deps.platform ?? process.platform
  if (platform !== 'darwin') return () => undefined
  const { app, getWindow } = deps

  /** Each running source's latest value, the one that moved last at the end. */
  const running = new Map<ProgressSource, number>()

  const showProgress = (): void => {
    const win = getWindow()
    if (!win || win.isDestroyed()) return
    const values = [...running.values()]
    win.setProgressBar(values.length ? values[values.length - 1] : -1)
  }

  const moved = (source: ProgressSource, value: number | null): boolean => {
    const was = running.has(source)
    if (value === null && !was) return false
    running.delete(source)
    if (value !== null) running.set(source, value)
    showProgress()
    return was
  }

  const setBadge = (count: number): void => {
    app.setBadgeCount(count)
  }

  const handle = (event: EventName, payload: unknown): void => {
    if (event === 'backup.progressed') {
      const p = payload as ApiEvents['backup.progressed']
      const ended = p === null && moved('backup', null)
      if (p !== null) moved('backup', progressValue(p.done, p.total))
      if (ended && !app.isActive()) app.dock?.bounce('informational')
    } else if (event === 'hmrcSync.progressed') {
      const p = payload as ApiEvents['hmrcSync.progressed']
      moved('hmrcSync', p === null ? null : progressValue(p.done, p.total))
    } else if (event === 'companiesHouse.checkProgressed') {
      const p = payload as ApiEvents['companiesHouse.checkProgressed']
      moved('companiesHouse', p === null ? null : progressValue(p.done, p.total))
    } else if (event === 'notifications.changed') {
      setBadge(badgeCount((payload as ApiEvents['notifications.changed']).unread))
    } else if (event === 'session.ended') {
      setBadge(0)
    }
  }

  const stop = deps.tap((event, payload) => {
    try {
      handle(event, payload)
    } catch (err) {
      log().warn(`The Dock icon couldn’t show “${event}”.`, err)
    }
  })
  deps.onSessionEnded?.(() => {
    try {
      setBadge(0)
    } catch (err) {
      log().warn('The Dock icon’s badge couldn’t be cleared when the session ended.', err)
    }
  })
  return stop
}
