/**
 * How AETERNA CRM's desktop notifications behave on a Mac (P9.76, OD-142;
 * the Mac enhancements catalogue's M-133 and M-135).
 *
 *  - A clear rule for when a notice makes a sound (M-133): on a Mac a
 *    desktop notice that goes through macNotificationOptions is silent
 *    unless it is 'danger'. The notifier's notices (services/notifier.ts:
 *    deadlines and the others the bell announces) and the licence's
 *    (licence/startup.ts) go through it: an overdue deadline and the
 *    licence's grace reminder sound, the rest are quiet. The backup notices
 *    (backup/platform.ts) don't use it yet and keep Electron's default. No
 *    new setting.
 *  - Missed notices are not lost (M-135, OD-136's graceful degradation): an
 *    app signed ad hoc may never be allowed to show notifications, so the
 *    first time in a run that macOS refuses one (Electron's Notification
 *    emits 'failed', or isSupported() is false) one start-up notice says so
 *    in the database status banner, and the bell still lists every one.
 *    The deadline notices (services/notifier.ts) and the licence notices
 *    (licence/startup.ts) share this module's one flag, so it is said once.
 *
 * Off a Mac both do nothing: Windows keeps today's notifications exactly.
 * No group and no second line: they wait for OD-143 (M-134, M-136).
 */
import type { NotificationSeverity } from '@shared/contracts/insights'
import { addStartupNotice } from './notices'

/** What a Mac adds to a Notification's options; nothing elsewhere. */
export interface MacNotificationOptions {
  silent?: boolean
}

/** The start-up notice when macOS isn't showing the app's notifications. */
export const NOTIFICATIONS_MISSING_NOTICE = 'macOS isn’t showing AETERNA CRM’s notices on the desktop. The bell still lists them.'

/**
 * The options a notice of this severity adds on this platform: on a Mac it
 * is silent unless it is 'danger' (a notice with no severity is silent);
 * elsewhere nothing, so the options are exactly what they were.
 */
export function macNotificationOptions(severity: NotificationSeverity | undefined, platform: NodeJS.Platform = process.platform): MacNotificationOptions {
  if (platform !== 'darwin') return {}
  return { silent: severity !== 'danger' }
}

/** Set once a run, the first time macOS doesn't show a notice. */
let missingNoted = false

/**
 * Called when a notification failed or can't be shown at all. On a Mac the
 * first call in a run adds one start-up notice; later calls do nothing.
 * Elsewhere it does nothing.
 */
export function notificationsMissing(platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'darwin' || missingNoted) return
  missingNoted = true
  addStartupNotice('info', NOTIFICATIONS_MISSING_NOTICE)
}

/** Forgets that the notice was given (tests). */
export function resetNotificationsMissing(): void {
  missingNoted = false
}
