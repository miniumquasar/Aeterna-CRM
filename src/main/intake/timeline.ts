/**
 * An enquiry's timeline (block 11C, 08 §6). Owned by the intake domain.
 *
 * It holds what has passed between the practice and someone who is not a
 * client yet: the messages attached to the enquiry, the calls, meetings and
 * notes a person logs, and the enquiry's own steps. When the enquiry becomes a
 * client, all but the steps become the client's communications
 * (src/main/intake/convert.ts).
 *
 * A person can change or remove what they logged by hand, and a manager or a
 * partner what anybody did, while the enquiry is open. A message and a step
 * are a record of what happened, so nobody changes one.
 *
 * What is logged is audited by what was done and on which enquiry, and never
 * by what it says (docs/04_TRD.md §9.20). Everything here also moves the
 * enquiry's own last-changed time, which the list is in order of.
 */
import type { EnquiryEntry, LogEnquiryEntryInput } from '@shared/contracts/intake'
import { COMM_DIRECTIONS, channelHasDuration, type CommDirection } from '@shared/domain/comms'
import { ENQUIRY_LIMITS, LOGGED_ENTRY_KINDS, isLoggedEntryKind, isOpenEnquiry, type EnquiryEntryKind, type EnquiryStatus, type LoggedEntryKind } from '@shared/domain/intake'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import type { EnquiryEntriesRow } from '../db/schema.generated'
import { UserFacingError, notFound } from '../ipc/errors'
import { oneOf, optionalInteger, optionalText, record, requiredId, requiredText } from '../ipc/input'
import { optionalInstant } from '../records/comms/common'
import { enquiryFor } from './access'
import { requireOpen } from './enquiries'

/** What an entry holds, as the code that writes one gives it. */
export interface NewEntry {
  enquiryId: number
  kind: EnquiryEntryKind
  direction?: CommDirection | null
  subject?: string | null
  body?: string
  movedTo?: EnquiryStatus | null
  happenedAt: string
  durationMinutes?: number | null
  authorId: number | null
}

/** Moves the enquiry's own last-changed time: something about it has just happened. */
export function touchEnquiry(db: Db, enquiryId: number, by: number | null, now: Date): void {
  db.prepare('UPDATE enquiries SET updated_at = ?, updated_by = ? WHERE id = ?').run(now.toISOString(), by, enquiryId)
}

/** Writes an entry and gives its id. The caller has checked who may, holds a transaction, and audits what it did. */
export function writeEntry(db: Db, entry: NewEntry, by: number | null, now: Date): number {
  const at = now.toISOString()
  const added = db
    .prepare(
      `INSERT INTO enquiry_entries (enquiry_id, kind, direction, subject, body, moved_to, happened_at, duration_minutes, author_id, created_at, updated_at, created_by, updated_by)
       VALUES (@enquiryId, @kind, @direction, @subject, @body, @movedTo, @happenedAt, @durationMinutes, @authorId, @at, @at, @by, @by)`
    )
    .run({ direction: null, subject: null, body: '', movedTo: null, durationMinutes: null, ...entry, at, by })
  touchEnquiry(db, entry.enquiryId, by, now)
  return Number(added.lastInsertRowid)
}

type EntryRow = EnquiryEntriesRow & { author_name: string | null }
const SELECT = 'SELECT x.*, a.name AS author_name FROM enquiry_entries x LEFT JOIN users a ON a.id = x.author_id'

/** Whether this person may change what was logged, while the enquiry is open. */
const mayChange = (actor: Actor, row: EntryRow): boolean => isLoggedEntryKind(row.kind) && (row.author_id === actor.id || roleAtLeast(actor.role, 'manager'))

function entryOf(actor: Actor, open: boolean, row: EntryRow): EnquiryEntry {
  return {
    id: row.id,
    kind: row.kind as EnquiryEntryKind,
    direction: row.direction as CommDirection | null,
    subject: row.subject,
    body: row.body,
    movedTo: row.moved_to as EnquiryStatus | null,
    happenedAt: row.happened_at,
    durationMinutes: row.duration_minutes,
    author: row.author_name === null ? null : { id: Number(row.author_id), name: row.author_name },
    mayChange: open && mayChange(actor, row)
  }
}

/** An enquiry's whole timeline, the newest first, for a person who may see the enquiry. */
export function enquiryTimeline(db: Db, actor: Actor, enquiryId: number): EnquiryEntry[] {
  const open = isOpenEnquiry(enquiryFor(db, actor, enquiryId).status as EnquiryStatus)
  const rows = db.prepare(`${SELECT} WHERE x.enquiry_id = ? ORDER BY x.happened_at DESC, x.id DESC`).all(enquiryId) as EntryRow[]
  return rows.map((row) => entryOf(actor, open, row))
}

const KIND_WORDS: Record<LoggedEntryKind, string> = { note: 'a note', call: 'a call', meeting: 'a meeting' }

/** The entry named, if it is on an open enquiry this person may work on, and theirs to change. */
function entryToChange(db: Db, actor: Actor, id: number, verb: 'change' | 'remove'): EntryRow {
  const row = db.prepare(`${SELECT} WHERE x.id = ?`).get(id) as EntryRow | undefined
  if (!row) throw notFound('That entry is no longer on the timeline.')
  requireOpen(enquiryFor(db, actor, row.enquiry_id))
  if (!isLoggedEntryKind(row.kind)) throw new UserFacingError('conflict', `${row.kind === 'step' ? 'A step' : 'A message'} is a record of what happened, so nobody can ${verb} it. Add a note instead.`)
  if (!mayChange(actor, row)) throw new UserFacingError('forbidden', `Only ${row.author_name ?? 'the person who logged it'}, a manager or a partner can ${verb} this entry.`)
  return row
}

/** Logs a note, a call or a meeting on an open enquiry's timeline, or changes one. */
export function logEntry(db: Db, actor: Actor, req: LogEnquiryEntryInput | undefined, now: Date): EnquiryEntry {
  const body = record(req)
  const enquiryId = requiredId(body.enquiryId, 'enquiryId', 'The enquiry')
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The entry')
  const values = record(body.values)
  const kind = oneOf(values.kind, LOGGED_ENTRY_KINDS, 'kind', 'What happened')
  const entry = {
    kind,
    direction: kind === 'call' ? oneOf(values.direction, COMM_DIRECTIONS, 'direction', 'Which way the call went') : null,
    subject: optionalText(values.subject, 'subject', 'The subject', { max: ENQUIRY_LIMITS.entrySubject }),
    body: requiredText(values.body, 'body', 'What was said', { max: ENQUIRY_LIMITS.entryBody }),
    happenedAt: optionalInstant(values.happenedAt, 'happenedAt', 'When it happened', now),
    durationMinutes: channelHasDuration(kind) ? optionalInteger(values.durationMinutes, 'durationMinutes', 'How long it took', { min: 0, max: ENQUIRY_LIMITS.durationMinutes }) : null
  }
  return db.transaction(() => {
    let saved: number
    if (id === null) {
      requireOpen(enquiryFor(db, actor, enquiryId))
      saved = writeEntry(db, { enquiryId, ...entry, happenedAt: entry.happenedAt ?? now.toISOString(), authorId: actor.id }, actor.id, now)
      recordChange(db, actor, { action: 'enquiries.log', entity: 'enquiry', entityId: enquiryId, summary: `Logged ${KIND_WORDS[kind]} on an enquiry` }, now)
    } else {
      const before = entryToChange(db, actor, id, 'change')
      if (before.enquiry_id !== enquiryId) throw notFound('That entry is not on this enquiry’s timeline.')
      saved = id
      db.prepare(
        'UPDATE enquiry_entries SET kind = @kind, direction = @direction, subject = @subject, body = @body, happened_at = @happenedAt, duration_minutes = @durationMinutes, updated_at = @at, updated_by = @by WHERE id = @id'
      ).run({ ...entry, happenedAt: entry.happenedAt ?? before.happened_at, at: now.toISOString(), by: actor.id, id })
      touchEnquiry(db, enquiryId, actor.id, now)
      recordChange(db, actor, { action: 'enquiries.changeEntry', entity: 'enquiry', entityId: enquiryId, summary: `Changed ${KIND_WORDS[kind]} on an enquiry` }, now)
    }
    return entryOf(actor, true, db.prepare(`${SELECT} WHERE x.id = ?`).get(saved) as EntryRow)
  })()
}

/** Removes a note, a call or a meeting that was logged by hand, and gives the enquiry it was on. */
export function removeEntry(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): number {
  const id = requiredId(record(req).id, 'id', 'The entry')
  return db.transaction(() => {
    const row = entryToChange(db, actor, id, 'remove')
    db.prepare('DELETE FROM enquiry_entries WHERE id = ?').run(id)
    touchEnquiry(db, row.enquiry_id, actor.id, now)
    recordChange(db, actor, { action: 'enquiries.removeEntry', entity: 'enquiry', entityId: row.enquiry_id, summary: `Removed ${KIND_WORDS[row.kind as LoggedEntryKind]} from an enquiry` }, now)
    return row.enquiry_id
  })()
}
