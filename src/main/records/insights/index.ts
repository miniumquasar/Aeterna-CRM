/**
 * What the insights domain offers the other domains' main-process code.
 *
 *   notificationCounts(db, actor)          open, unread and urgent, for the person
 *   listNotifications(db, actor, query)    the person's list (their own and their audiences')
 *   refreshNotifications(db, now)          the scheduler: deadline and task notices raised once each,
 *                                          notices about things dealt with marked done (services/scheduler.ts)
 *   homeSummary(db, actor, now, facts)     Home's figures, every one from the domain that owns it
 *   activityDay / recentActivity           the audit log as people read it
 *   calendarRange                          open deadlines and tasks in a range of days
 *
 * Raise a notification with core notify() (src/main/access/notify.ts) and
 * name its subject, so completeSubject() marks it done when that is dealt
 * with; the bell, toasts and desktop notifications follow by themselves.
 */
export { activityDay, activityHealth, recentActivity, kindOf, londonDayStart, dayBounds, type HealthDeps, type BackupFacts } from './activity'
export { calendarRange, MAX_RANGE_DAYS } from './calendar'
export { liveFacts, readLicence, readBackup, readHealth, readNotices } from './facts'
export { homeSummary, deadlinesByMonth, monthsFrom } from './home'
export {
  audiencesOf,
  mineSql,
  listNotifications,
  getNotification,
  notificationCounts,
  markRead,
  markDone,
  reopenNotification,
  notificationSettings,
  saveNotificationSettings,
  practiceSettings,
  personalSettings,
  deadlineWindow,
  SETTINGS_GROUP
} from './notifications'
