/**
 * The notifier: keeps notifications up to date while the app runs (every
 * five minutes, soon after start, and at once when the bell asks), tells
 * the window about new ones (the bell's count and a toast each), and shows
 * desktop notifications when AETERNA CRM isn't in front — unless the
 * practice or the person has turned those off. Nobody signed in: nothing is
 * announced, so the sign-in screen never shows a client's name.
 *
 * What is announced is worked out in ./scheduler.ts. The window, Electron's
 * Notification and the signed-in person come through a platform the tests
 * replace with setNotifierPlatform(); desktopNotices() is Electron's part of
 * it, which the tests drive with stand-ins.
 *
 * On a Mac (P9.76a, OD-142; M-133, M-135, M-089) a notice is silent unless
 * it is 'danger', the first one macOS doesn't show leaves one start-up
 * notice (app/mac-notify.ts), and a click brings the app to the front from
 * behind another app. Elsewhere the notification is exactly what it was.
 */
import type { NotificationCounts, NotificationRefreshResult, NotificationSeverity } from '@shared/contracts/insights'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { Emit } from '../events'
import { resolveActor } from '../ipc/context'
import type { JobContext } from '../jobs'
import type { Logger } from '../app/logger'
import { macNotificationOptions, notificationsMissing } from '../app/mac-notify'
import { audiencesOf, notificationCounts, personalSettings, practiceSettings, toNotification } from '../records/insights/notifications'
import { isFor, refreshNotifications, type RaisedNotification } from './scheduler'

export interface DesktopNotice {
  title: string
  body: string
  /** How urgent it is: on a Mac only a 'danger' notice makes a sound (P9.76a). */
  severity?: NotificationSeverity
  onClick?: () => void
}

export interface NotifierPlatform {
  /** The person signed in on the main window, or null. */
  signedIn(db: Db, now: Date): Actor | null
  /** The app is in front (a desktop notification would be noise). */
  isFocused(): boolean
  /** Shows a desktop notification; false when this PC can't. */
  showDesktop(notice: DesktopNotice): boolean
  focusApp(): void
}

let platform: NotifierPlatform | null = null

/** Tests (and start-up, if it wants) replace the platform; null goes back to Electron's. */
export function setNotifierPlatform(next: NotifierPlatform | null): void {
  platform = next
}

/** Desktop notifications on screen, held so a click still reaches its handler (one that is garbage-collected loses it). */
const shown: Array<{ close: () => void }> = []
const HOLD = 20

/** A desktop notification as desktopNotices() uses it (Electron's Notification). */
export interface DesktopNotificationHandle {
  on(event: 'close', listener: () => void): unknown
  on(event: 'click', listener: () => void): unknown
  on(event: 'failed', listener: () => void): unknown
  show(): void
  close(): void
}

/** The parts of Electron desktopNotices() needs: the app (to come to the front) and Notification. */
export interface DesktopElectron {
  app: { focus(options?: { steal: boolean }): void }
  Notification: {
    isSupported(): boolean
    new (options: { title: string; body: string; silent?: boolean }): DesktopNotificationHandle
  }
}

/** The main window as desktopNotices() brings it forward. */
export interface FocusableWindow {
  isMinimized(): boolean
  restore(): void
  show(): void
  focus(): void
}

/**
 * Shows desktop notices with Electron's Notification, and brings the main
 * window forward. On a Mac a notice adds macNotificationOptions(severity)
 * (silent unless 'danger'), a notice macOS refuses ('failed', or
 * isSupported() false) calls notificationsMissing() (one start-up notice a
 * run), and coming forward first takes the front from another app
 * (app.focus({ steal: true })). Elsewhere the options are exactly
 * { title, body } and the click path is as it was.
 */
export function desktopNotices(electron: DesktopElectron, getWindow: () => FocusableWindow | null, platform: NodeJS.Platform = process.platform): Pick<NotifierPlatform, 'showDesktop' | 'focusApp'> {
  const { app, Notification } = electron
  const mac = platform === 'darwin'
  return {
    showDesktop(notice) {
      if (!Notification.isSupported()) {
        notificationsMissing(platform)
        return false
      }
      const n = new Notification({ title: notice.title, body: notice.body, ...macNotificationOptions(notice.severity, platform) })
      const entry = { close: () => n.close() }
      shown.push(entry)
      if (shown.length > HOLD) shown.splice(0, shown.length - HOLD)
      const forget = (): void => {
        const i = shown.indexOf(entry)
        if (i >= 0) shown.splice(i, 1)
      }
      n.on('close', forget)
      n.on('click', () => {
        forget()
        notice.onClick?.()
      })
      if (mac) {
        n.on('failed', () => {
          forget()
          notificationsMissing(platform)
        })
      }
      n.show()
      return true
    },
    focusApp() {
      const win = getWindow()
      if (!win) return
      if (mac) app.focus({ steal: true })
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  }
}

async function electronPlatform(): Promise<NotifierPlatform> {
  const { app, BrowserWindow, Notification } = await import('electron')
  const { getMainWindow } = await import('../app/window')
  return {
    signedIn(db, now) {
      const win = getMainWindow()
      return win ? resolveActor(db, win.webContents.id, now) : null
    },
    isFocused: () => BrowserWindow.getFocusedWindow() !== null,
    ...desktopNotices({ app, Notification }, getMainWindow)
  }
}

async function currentPlatform(): Promise<NotifierPlatform> {
  if (platform) return platform
  platform = await electronPlatform()
  return platform
}

/** The check runs 5 seconds after start, then every 5 minutes. */
export const NOTIFICATION_CHECK = { name: 'insights.notifications', firstRunAfterMs: 5_000, everyMs: 5 * 60_000 } as const

/** When the last tick ran: notifications other domains raised since then are announced too. Null before the first tick. */
let lastTickAt: string | null = null

/** Forgets the last tick (tests). */
export function resetNotifier(): void {
  lastTickAt = null
}

const SELECT = `SELECT n.id, n.kind, n.severity, n.title, n.body, n.client_id, c.name AS client_name, c.code AS client_code, n.route, n.route_params,
    n.audience, n.recipient_id, n.created_at, n.read_at, n.done_at, n.done_reason
  FROM notifications n LEFT JOIN clients c ON c.id = n.client_id`

/** Open notifications raised (by any domain) since an instant, newest first. */
export function raisedSince(db: Db, since: string): RaisedNotification[] {
  return (db.prepare(`${SELECT} WHERE n.done_at IS NULL AND n.created_at > ? ORDER BY n.id DESC`).all(since) as Array<Parameters<typeof toNotification>[0] & { recipient_id: number | null }>).map((r) => ({
    ...toNotification(r),
    recipientId: r.recipient_id
  }))
}

export interface PushDeps {
  db: Db
  now: Date
  emit: Emit
  log: Logger
}

/**
 * Tells the signed-in person about what was raised for them: the bell's
 * count, a toast each, and desktop notifications when the app isn't in
 * front (each of a few, or one for many). Returns the counts for the
 * person, or null when nobody is signed in.
 */
export function pushRaised(deps: PushDeps, created: readonly RaisedNotification[], resolved: number, p: NotifierPlatform): NotificationCounts | null {
  const me = p.signedIn(deps.db, deps.now)
  if (!me) return null
  const mine = created.filter((n) => isFor(n, me, audiencesOf(me)))
  const counts = notificationCounts(deps.db, me)
  if (mine.length === 0 && resolved === 0) return counts
  deps.emit('notifications.changed', { unread: counts.unread })
  if (mine.length) {
    deps.emit('notifications.raised', {
      items: mine.slice(0, 5).map((n) => ({ id: n.id, kind: n.kind, severity: n.severity, title: n.title, body: n.body, route: n.route, routeParams: n.routeParams })),
      ...counts
    })
    const desktop = practiceSettings(deps.db).desktop && personalSettings(deps.db, me.id).desktop
    // The licence has its own daily desktop reminder (the licence domain), so it isn't shown twice.
    const forDesktop = mine.filter((n) => !n.kind.startsWith('licence.'))
    if (desktop && forDesktop.length && !p.isFocused()) announce(forDesktop, p, deps)
  }
  return counts
}

/** How severe, for the one notice that stands for many: danger, then warning, then info and success alike. */
const RANK: Record<NotificationSeverity, number> = { danger: 2, warning: 1, info: 0, success: 0 }

/** The most severe of the items (the first of the most severe). */
function mostSevere(items: readonly RaisedNotification[]): NotificationSeverity {
  return items.reduce<NotificationSeverity>((most, n) => (RANK[n.severity] > RANK[most] ? n.severity : most), items[0].severity)
}

function announce(items: readonly RaisedNotification[], p: NotifierPlatform, deps: PushDeps): void {
  const onClick = (): void => {
    p.focusApp()
    deps.emit('notifications.openRequested', { at: new Date().toISOString() })
  }
  if (items.length <= 3) {
    for (const n of items) p.showDesktop({ title: n.title, body: n.body ?? '', severity: n.severity, onClick })
    return
  }
  p.showDesktop({
    title: `${items.length} new notifications`,
    body: `${items[0].title}, and ${items.length - 1} more. Open AETERNA CRM to go through them.`,
    severity: mostSevere(items),
    onClick
  })
}

/**
 * The background job's tick: the scheduler's own notices, plus anything
 * another domain raised since the last tick (a follow-up, an AML review, a
 * failed backup), announced the same way.
 */
export async function notifierTick(ctx: JobContext): Promise<void> {
  const p = await currentPlatform()
  const now = ctx.now()
  const since = lastTickAt
  lastTickAt = now.toISOString()
  const outcome = refreshNotifications(ctx.db, now)
  const own = new Set(outcome.created.map((n) => n.id))
  const others = since ? raisedSince(ctx.db, since).filter((n) => !own.has(n.id) && n.createdAt <= lastTickAt!) : []
  const created = [...outcome.created, ...others]
  if (created.length || outcome.resolved) ctx.log.info(`Notifications: ${created.length} raised, ${outcome.resolved} dealt with.`)
  pushRaised({ db: ctx.db, now, emit: ctx.emit, log: ctx.log }, created, outcome.resolved, p)
}

/** Brings the list up to date now for the person asking (the bell, the Notifications list). */
export function refreshForActor(db: Db, actor: Actor, now: Date, emit: Emit): NotificationRefreshResult {
  const outcome = refreshNotifications(db, now)
  const mine = outcome.created.filter((n) => isFor(n, actor, audiencesOf(actor)))
  const counts = notificationCounts(db, actor)
  if (mine.length || outcome.resolved) emit('notifications.changed', { unread: counts.unread })
  return { ...counts, created: mine.map(({ recipientId: _r, ...n }) => n), resolved: outcome.resolved }
}
