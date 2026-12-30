/**
 * Moving an enquiry through its steps (block 11C, 08 §6). Owned by the intake
 * domain.
 *
 * New, Contacted and Proposal sent go either way. Marking one as lost asks
 * why, and sets the day its details are erased by the period in force
 * (settings.ts); opening it again clears that. Won is refused here:
 * converting the enquiry to a client does it (convert.ts). Each move is an
 * entry on the timeline, and the audit log says which status it moved to, and
 * neither whose enquiry it is nor why it was lost.
 */
import type { Enquiry, SetEnquiryStatusInput } from '@shared/contracts/intake'
import { todayInLondon } from '@shared/domain/dates'
import { ENQUIRY_LIMITS, ENQUIRY_STATUS_LABELS, ENQUIRY_STATUSES, LOST_REASONS, canMoveEnquiry, enquiryEraseDate, type EnquiryStatus } from '@shared/domain/intake'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import { UserFacingError } from '../ipc/errors'
import { oneOf, optionalText, record, requiredId } from '../ipc/input'
import { enquiryFor } from './access'
import { getEnquiry } from './enquiries'
import { BEING_ERASED, isBeingErased } from './erase'
import { intakePeriods } from './settings'
import { writeEntry } from './timeline'

/** What the audit log says of a move. */
const summaryOf = (from: EnquiryStatus, to: EnquiryStatus): string => {
  if (to === 'lost') return 'Marked an enquiry as lost'
  return from === 'lost' ? `Opened an enquiry again, as ${ENQUIRY_STATUS_LABELS[to]}` : `Moved an enquiry to ${ENQUIRY_STATUS_LABELS[to]}`
}

/** Moves an enquiry to another status. Asked for the one it has, it changes nothing. */
export function setEnquiryStatus(db: Db, actor: Actor, req: SetEnquiryStatusInput | undefined, now: Date): Enquiry {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The enquiry')
  const to = oneOf(body.status, ENQUIRY_STATUSES, 'status', 'The status')
  return db.transaction(() => {
    const from = enquiryFor(db, actor, id).status as EnquiryStatus
    if (from === 'won') throw new UserFacingError('conflict', 'This enquiry is a client now, so its status stays as it is.')
    if (to === 'won') throw new UserFacingError('conflict', 'An enquiry is won by converting it to a client.', 'status')
    if (!canMoveEnquiry(from, to)) return getEnquiry(db, actor, id)
    if (isBeingErased(id)) throw new UserFacingError('conflict', BEING_ERASED)

    const reason = to === 'lost' ? oneOf(body.reason, LOST_REASONS, 'reason', 'Why it was lost') : null
    const note = to === 'lost' ? optionalText(body.note, 'note', 'The note', { max: ENQUIRY_LIMITS.lostNote }) : null
    const lostOn = to === 'lost' ? todayInLondon(now) : null
    const eraseOn = lostOn === null ? null : enquiryEraseDate(lostOn, intakePeriods(db).lostDays)
    db.prepare('UPDATE enquiries SET status = ?, lost_reason = ?, lost_note = ?, lost_on = ?, erase_on = ? WHERE id = ?').run(to, reason, note, lostOn, eraseOn, id)
    writeEntry(db, { enquiryId: id, kind: 'step', movedTo: to, happenedAt: now.toISOString(), authorId: actor.id }, actor.id, now)
    recordChange(db, actor, { action: 'enquiries.setStatus', entity: 'enquiry', entityId: id, summary: summaryOf(from, to) }, now)
    return getEnquiry(db, actor, id)
  })()
}
