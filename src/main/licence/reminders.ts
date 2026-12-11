/**
 * The licence's background work (start-up step 9 starts it; tests never do):
 *
 *   licence.clock     every 5 minutes: seals the latest time seen (to the
 *                     hour) and tells the screens when anything they show
 *                     changed — a new day, the trial or licence ending,
 *                     grace beginning — so read-only starts and ends on
 *                     time without a restart;
 *   licence.reminder  every hour: from 30 days before the end, and through
 *                     the grace, one desktop notification a day, and a
 *                     notification for partners and managers in the app.
 */
import type { LicenceStatus } from '@shared/contracts/licence'
import { dayCount } from '@shared/domain/licence-keys'
import { formatCivilDate } from '@shared/domain/dates'
import { notify, type NotificationSeverity } from '../access/notify'
import type { JobContext } from '../jobs'
import { appFocuser, desktopNotifier, licenceService } from './runtime'
import { RENEWAL_SUBJECT } from './service'

export interface ReminderWords {
  /** For the desktop notification, given once a day: '…ends in 12 days'. */
  title: string
  /** For the notification in the app, which stays until dealt with: '…ends on 1 Oct 2027'. */
  listTitle: string
  body: string
  severity: NotificationSeverity
}

/** What a reminder says for this status, or null when none is due. */
export function reminderWords(s: LicenceStatus): ReminderWords | null {
  if (!s.remind || s.readOnly) return null
  const until = formatCivilDate(s.validUntil)
  if (s.state === 'grace') {
    return {
      title: 'The AETERNA CRM licence has ended',
      listTitle: `The licence ended on ${until}`,
      body: `The licence ended on ${until}. Everything keeps working until ${formatCivilDate(s.graceEndsOn)}, then AETERNA CRM becomes read-only until a renewal key is entered.`,
      severity: 'danger'
    }
  }
  if (s.state === 'trial') {
    return {
      title: `The free trial ends in ${dayCount(s.daysRemaining)}`,
      listTitle: `The free trial ends on ${until}`,
      body: `The AETERNA CRM trial ends on ${until}. To keep making changes after that, buy a licence from Bitopi and enter the key in Settings → Licence.`,
      severity: s.daysRemaining <= 7 ? 'warning' : 'info'
    }
  }
  return {
    title: `The licence ends in ${dayCount(s.daysRemaining)}`,
    listTitle: `The licence ends on ${until}`,
    body: `The AETERNA CRM licence${s.licensedTo ? ` for ${s.licensedTo}` : ''} ends on ${until}. Renew with Bitopi: the new year starts the day after this one ends, so renewing early loses nothing.`,
    severity: s.daysRemaining <= 7 ? 'warning' : 'info'
  }
}

export function clockTick(ctx: JobContext): void {
  const service = licenceService()
  if (!service) return
  const { changed, status } = service.tick(ctx.now())
  if (changed) {
    ctx.log.info(`The licence is now ${status.state}${status.readOnly ? ' (read-only)' : ''}.`)
    ctx.emit('licence.changed', { readOnly: status.readOnly })
  }
}

export function reminderTick(ctx: JobContext): void {
  const service = licenceService()
  if (!service) return
  const now = ctx.now()
  const status = service.takeReminder(now)
  if (!status) return
  const words = reminderWords(status)
  if (!words) return
  const dedupeKey = `licence.reminder:${status.state}:${status.validUntil ?? 'none'}`
  ctx.db.transaction(() => {
    // An earlier reminder (the trial's, before a licence's grace) is overtaken by this one.
    ctx.db
      .prepare(
        "UPDATE notifications SET done_at = ?, done_reason = 'expired', updated_at = ? WHERE subject_key = ? AND dedupe_key <> ? AND done_at IS NULL"
      )
      .run(now.toISOString(), now.toISOString(), RENEWAL_SUBJECT, dedupeKey)
    notify(
      ctx.db,
      {
        audience: 'managers',
        kind: 'licence.reminder',
        severity: words.severity,
        title: words.listTitle,
        body: words.body,
        subjectKey: RENEWAL_SUBJECT,
        dedupeKey,
        route: 'licence'
      },
      now
    )
  })()
  const shown =
    desktopNotifier()?.({
      title: words.title,
      body: words.body,
      severity: words.severity,
      onClick: () => {
        appFocuser()?.()
        ctx.emit('licence.reminderOpened', { at: new Date().toISOString() })
      }
    }) ?? false
  ctx.log.info(`Licence reminder given${shown ? ' on the desktop' : ''}: ${words.title}.`)
}
