/**
 * How long a lost enquiry and a held message are kept (block 11C, 08 §6;
 * docs/04_TRD.md §9.20). Owned by the intake domain.
 *
 * Both are 90 days until a partner says otherwise. A new period holds from
 * then on and for what already waits: each lost enquiry's day, and each held
 * message's, moves with it. A shorter one can bring some due at once, and
 * then it is asked about first, with how many.
 *
 * Held messages are the messages domain's, which is above this one, so it
 * registers how they are counted and moved (setHeldMessages()), as the backup
 * domain is told where the client folders are (src/main/ipc/files.ts).
 */
import type { IntakePeriods, IntakePeriodsSaved } from '@shared/contracts/intake'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { LOST_ENQUIRY_DAYS } from '@shared/domain/intake'
import { HELD_MESSAGE_DAYS } from '@shared/domain/messages'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import { getSetting, setSetting } from '../db/settings'
import { optionalInteger, record } from '../ipc/input'

const GROUP = 'intake'

/** The messages domain's part: how many held messages a period would bring due by a day, and moving their days to it. */
export interface HeldMessagesKeeper {
  dueBy(db: Db, today: CivilDate, days: number): number
  moveTo(db: Db, days: number): void
}
let heldMessages: HeldMessagesKeeper | null = null
export function setHeldMessages(keeper: HeldMessagesKeeper | null): void {
  heldMessages = keeper
}

type Limits = { readonly usual: number; readonly min: number; readonly max: number }

/** A stored period, or the usual one where none is stored or what is stored is not one. */
function stored(db: Db, key: keyof IntakePeriods, limits: Limits): number {
  const value = getSetting(db, GROUP, key)
  return typeof value === 'number' && Number.isInteger(value) && value >= limits.min && value <= limits.max ? value : limits.usual
}

/** The periods in force. */
export function intakePeriods(db: Db): IntakePeriods {
  return { lostDays: stored(db, 'lostDays', LOST_ENQUIRY_DAYS), heldDays: stored(db, 'heldDays', HELD_MESSAGE_DAYS) }
}

/** The periods, for managers and partners. */
export function readIntakePeriods(db: Db, actor: Actor): IntakePeriods {
  requireRole(actor, 'manager', 'see how long enquiries and messages are kept')
  return intakePeriods(db)
}

/** The day a lost enquiry is erased under a period, in SQL: whole days in the calendar, whatever the clocks do. */
const ERASE_ON = "date(lost_on, '+' || ? || ' days')"

/** Saves the periods, for partners, and moves the days of what already waits. */
export function saveIntakePeriods(db: Db, actor: Actor, req: unknown, now: Date): IntakePeriodsSaved {
  requireRole(actor, 'partner', 'change how long enquiries and messages are kept')
  const body = record(req)
  return db.transaction((): IntakePeriodsSaved => {
    const before = intakePeriods(db)
    const next: IntakePeriods = {
      lostDays: optionalInteger(body.lostDays, 'lostDays', 'How long a lost enquiry is kept', LOST_ENQUIRY_DAYS) ?? before.lostDays,
      heldDays: optionalInteger(body.heldDays, 'heldDays', 'How long a held message is kept', HELD_MESSAGE_DAYS) ?? before.heldDays
    }
    const lostChanged = next.lostDays !== before.lostDays
    const heldChanged = next.heldDays !== before.heldDays
    if (!lostChanged && !heldChanged) return { saved: before }

    if (body.confirm !== true) {
      const today = todayInLondon(now)
      const dueUnder = (days: number): number => Number(db.prepare(`SELECT count(*) FROM enquiries WHERE status = 'lost' AND ${ERASE_ON} <= ?`).pluck().get(days, today))
      // What is due already is due whatever is saved, so only what the change brings is asked about.
      const enquiries = lostChanged ? Math.max(0, dueUnder(next.lostDays) - dueUnder(before.lostDays)) : 0
      const messages = heldChanged && heldMessages ? Math.max(0, heldMessages.dueBy(db, today, next.heldDays) - heldMessages.dueBy(db, today, before.heldDays)) : 0
      if (enquiries + messages > 0) return { confirm: { enquiries, messages } }
    }

    if (lostChanged) {
      setSetting(db, GROUP, 'lostDays', next.lostDays, actor.id)
      db.prepare(`UPDATE enquiries SET erase_on = ${ERASE_ON} WHERE status = 'lost'`).run(next.lostDays)
    }
    if (heldChanged) {
      setSetting(db, GROUP, 'heldDays', next.heldDays, actor.id)
      heldMessages?.moveTo(db, next.heldDays)
    }
    recordChange(db, actor, { action: 'intake.settings', entity: 'settings', entityId: GROUP, summary: 'Changed how long enquiries and held messages are kept', before: { ...before }, after: { ...next } }, now)
    return { saved: next }
  })()
}
