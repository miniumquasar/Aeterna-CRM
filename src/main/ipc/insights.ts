/**
 * IPC handlers for the insights domain: Home's figures, Activity → Today,
 * each person's notifications (the bell, the list, the settings) and the
 * calendar. The rules live in src/main/records/insights/ and
 * src/main/services/; working through one's own notifications is never
 * audited and stays open while the app is read-only.
 *
 * Registering also starts the notification check (5 seconds after start,
 * then every five minutes), which announces deadlines and tasks, tells the
 * window, and shows desktop notifications when the app isn't in front.
 * It also listens to clients: once one is given to someone else, the
 * notices about it on the bell of a member of staff who may no longer see
 * it are marked done (P1.47c).
 */
import { intervalJob, registerJob } from '../jobs'
import { registerClientChangeListener } from '../records/clients'
import { activityDay, activityHealth, calendarRange, homeSummary, listNotifications, liveFacts, markDone, markRead, notificationCounts, notificationSettings, reopenNotification, saveNotificationSettings } from '../records/insights'
import { retireMovedNotices } from '../records/insights/notifications'
import { NOTIFICATION_CHECK, notifierTick, refreshForActor } from '../services/notifier'
import { handle } from './registry'

export function registerInsightsHandlers(): void {
  registerJob(intervalJob(NOTIFICATION_CHECK.name, NOTIFICATION_CHECK, notifierTick))
  registerClientChangeListener({
    id: 'insights.notices',
    onChange: (db, change, ctx) => {
      if (change.kind === 'assigned') retireMovedNotices(db, change.clientId, change.from, ctx.now)
    }
  })

  // ── Home ──────────────────────────────────────────────────────────────────
  handle('home.summary', (_req, ctx) => homeSummary(ctx.db, ctx.requireActor(), ctx.now(), liveFacts))

  // ── Activity → Today ──────────────────────────────────────────────────────
  handle('activity.day', (req, ctx) => activityDay(ctx.db, ctx.requireActor(), req, ctx.now()))
  handle('activity.health', (_req, ctx) => activityHealth(ctx.db, ctx.requireActor(), ctx.now(), liveFacts))

  // ── Notifications: each person's own ──────────────────────────────────────
  handle('notifications.list', (req, ctx) => listNotifications(ctx.db, ctx.requireActor(), req))
  handle('notifications.count', (_req, ctx) => notificationCounts(ctx.db, ctx.requireActor()))
  handle('notifications.refresh', (_req, ctx) => refreshForActor(ctx.db, ctx.requireActor(), ctx.now(), ctx.emit))
  handle('notifications.markRead', (_req, ctx) => {
    const counts = markRead(ctx.db, ctx.requireActor(), ctx.now())
    ctx.emit('notifications.changed', { unread: counts.unread })
    return counts
  })
  handle('notifications.markDone', (req, ctx) => {
    const me = ctx.requireActor()
    const done = markDone(ctx.db, me, req, ctx.now())
    const counts = notificationCounts(ctx.db, me)
    if (done) ctx.emit('notifications.changed', { unread: counts.unread })
    return { done, ...counts }
  })
  handle('notifications.reopen', (req, ctx) => {
    const me = ctx.requireActor()
    const n = reopenNotification(ctx.db, me, req, ctx.now())
    ctx.emit('notifications.changed', { unread: notificationCounts(ctx.db, me).unread })
    return n
  })
  handle('notifications.settings', (_req, ctx) => notificationSettings(ctx.db, ctx.requireActor()))
  handle('notifications.saveSettings', (req, ctx) => saveNotificationSettings(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── Calendar ──────────────────────────────────────────────────────────────
  handle('calendar.range', (req, ctx) => calendarRange(ctx.db, ctx.requireActor(), req, ctx.now()))
}
