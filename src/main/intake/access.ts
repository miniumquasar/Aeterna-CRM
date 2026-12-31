/**
 * Who may see and work on an enquiry (block 11C, 08 §6). Owned by the intake
 * domain.
 *
 *  - Managers and partners: every enquiry, and those that are nobody's yet.
 *  - Staff: the enquiries they own, and no others. One a member of staff adds
 *    is theirs.
 *  - The app itself, when it files an email that is plainly one's: every one.
 *
 * As for clients (src/main/access/policy.ts), one that isn't there is
 * `not_found` and one that is somebody else's is `forbidden`.
 */
import type { Actor } from '@shared/domain/roles'
import { personIdOf, seesAllClients, type Doer, type ScopeSql } from '../access/policy'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { UserFacingError, forbidden, notFound } from '../ipc/errors'

/** Whether this person sees every enquiry. */
export const seesAllEnquiries = (actor: Doer): boolean => seesAllClients(actor)

/** The enquiry's row, if it is there and this person may work on it; otherwise a refusal in plain words. */
export function enquiryFor(db: Db, actor: Doer | null, enquiryId: number): EnquiriesRow {
  if (!actor) throw new UserFacingError('unauthenticated', 'Sign in to carry on.')
  const row = db.prepare('SELECT * FROM enquiries WHERE id = ?').get(enquiryId) as EnquiriesRow | undefined
  if (!row) throw notFound('That enquiry no longer exists.')
  if (!seesAllEnquiries(actor) && row.owner_id !== personIdOf(actor)) {
    throw forbidden('That enquiry isn’t yours. Ask a manager or a partner if you need to work on it.')
  }
  return row
}

/** Refuses unless the enquiry is there and this person may work on it. */
export function assertEnquiryAccess(db: Db, actor: Actor | null, enquiryId: number): void {
  enquiryFor(db, actor, enquiryId)
}

/** The condition that limits a list of enquiries to those this person may see, to AND into a WHERE clause. */
export function enquiryScopeSql(actor: Actor, alias = 'enquiries'): ScopeSql {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Unsafe table alias: ${alias}`)
  if (seesAllEnquiries(actor)) return { sql: '1 = 1', params: [] }
  return { sql: `${alias}.owner_id = ?`, params: [actor.id] }
}

/** How many enquiries are this person's, whatever became of them. With countEntriesBy(), what keeps a person's record (05_Schema.md §7.5). */
export function countOwnedBy(db: Db, userId: number): number {
  return Number(db.prepare('SELECT count(*) FROM enquiries WHERE owner_id = ?').pluck().get(userId))
}

/** How many entries this person made on enquiries' timelines, steps included. */
export function countEntriesBy(db: Db, userId: number): number {
  return Number(db.prepare('SELECT count(*) FROM enquiry_entries WHERE author_id = ?').pluck().get(userId))
}
