/**
 * Adding an enquiry, changing one, and reading one whole (block 11C, 08 §6;
 * docs/04_TRD.md §9.20). Owned by the intake domain.
 *
 * An enquiry is someone who has asked about the practice's services and is not
 * a client. A name is all it needs; the rest is filled in as it is learnt, and
 * checked as a client's own fields are, since converting carries it all over.
 *
 * What the audit log says of one: which fields were changed, and never what
 * they held, before or after, nor the name. An entry in the log can't be
 * taken out again, and a lost enquiry's details must be (08 §6). Once an
 * enquiry is a client, the client's own entries are as any client's.
 */
import type { Enquiry, EnquiryInput, SaveEnquiryInput } from '@shared/contracts/intake'
import { CLIENT_TYPES, emailProblem, phoneProblem, type ClientType } from '@shared/domain/clients'
import { ENQUIRY_LIMITS, ENQUIRY_SOURCES, isOpenEnquiry, type EnquirySource, type EnquiryStatus, type LostReason } from '@shared/domain/intake'
import { MAX_REFERENCE_LENGTH, checkCompanyNumber } from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { UserFacingError, invalid } from '../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredId, requiredText } from '../ipc/input'
import { enquiryFor } from './access'
import { intakePeriods } from './settings'

/** The columns a person fills in. */
type Written = Pick<EnquiriesRow, 'name' | 'type' | 'contact_name' | 'email' | 'phone' | 'company_number' | 'source' | 'source_detail' | 'wants' | 'owner_id'>

/** What each column is called in the audit log, which says that it changed and never what it held. */
const FIELD_WORDS: Record<keyof Written, string> = {
  name: 'name',
  type: 'type',
  contact_name: 'contact',
  email: 'email address',
  phone: 'phone number',
  company_number: 'company number',
  source: 'where it came from',
  source_detail: 'more on where it came from',
  wants: 'what they want',
  owner_id: 'owner'
}

const has = (body: Record<string, unknown>, key: keyof EnquiryInput): boolean => body[key] !== undefined

/** 'name', 'name and owner', 'name, type and owner'. */
export function inWords(items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** Who an enquiry can be given to: someone in the practice who can sign in. */
function ownerFrom(db: Db, value: unknown): number | null {
  if (value === null || value === '') return null
  const id = requiredId(value, 'ownerId', 'The owner')
  const person = db.prepare('SELECT name, active FROM users WHERE id = ?').get(id) as { name: string; active: number } | undefined
  if (!person) throw invalid('That person isn’t in the practice any more.', 'ownerId')
  if (!person.active) throw invalid(`${person.name}’s access is turned off, so they couldn’t see the enquiry.`, 'ownerId')
  return id
}

/** Reads what a screen sent, field by field; a field left out is left out here too. */
function readValues(db: Db, actor: Actor, body: Record<string, unknown>, before: EnquiriesRow | null): Partial<Written> {
  const out: Partial<Written> = {}
  const text = (key: keyof EnquiryInput, label: string, max: number): string | null => optionalText(body[key], key, label, { max })
  if (has(body, 'name') || !before) out.name = requiredText(body.name, 'name', 'The name', { max: ENQUIRY_LIMITS.name })
  if (has(body, 'type')) out.type = optionalOneOf(body.type, CLIENT_TYPES, 'type', 'The type')
  if (has(body, 'contactName')) out.contact_name = text('contactName', 'The contact’s name', ENQUIRY_LIMITS.contactName)
  if (has(body, 'email')) {
    out.email = text('email', 'The email address', ENQUIRY_LIMITS.email)
    const problem = emailProblem(out.email)
    if (problem) throw invalid(problem, 'email')
  }
  if (has(body, 'phone')) {
    out.phone = text('phone', 'The phone number', ENQUIRY_LIMITS.phone)
    const problem = phoneProblem(out.phone)
    if (problem) throw invalid(problem, 'phone')
  }
  if (has(body, 'companyNumber')) {
    // One that doesn't look right is kept, with a note beside it, as a client's own references are.
    const typed = text('companyNumber', 'The company number', MAX_REFERENCE_LENGTH)
    out.company_number = typed === null ? null : checkCompanyNumber(typed).value
  }
  if (has(body, 'source')) out.source = oneOf(body.source, ENQUIRY_SOURCES, 'source', 'Where it came from')
  if (has(body, 'sourceDetail')) out.source_detail = text('sourceDetail', 'More on where it came from', ENQUIRY_LIMITS.sourceDetail)
  if (has(body, 'wants')) out.wants = text('wants', 'What they want', ENQUIRY_LIMITS.wants)

  if (!roleAtLeast(actor.role, 'manager')) {
    // A member of staff's new enquiry is theirs, so they can see it; one that is theirs already stays so.
    if (!before) out.owner_id = actor.id
    if (has(body, 'ownerId') && body.ownerId !== actor.id) throw new UserFacingError('forbidden', 'Only a manager or a partner can give an enquiry to someone else.', 'ownerId')
  } else if (has(body, 'ownerId') && body.ownerId !== before?.owner_id) {
    out.owner_id = ownerFrom(db, body.ownerId)
  }
  return out
}

/** The parts of `values` that differ from the row, or all of them for a new one. */
function changedOnly(values: Partial<Written>, before: EnquiriesRow | null): Array<[keyof Written, Written[keyof Written]]> {
  return (Object.entries(values) as Array<[keyof Written, Written[keyof Written]]>).filter(([column, value]) => !before || before[column] !== value)
}

/**
 * Adds an enquiry, or changes one that is open. Nothing is written when
 * nothing changed. One that is lost is opened again first, and one that has
 * become a client is changed on the client's own record.
 */
export function saveEnquiry(db: Db, actor: Actor, req: SaveEnquiryInput | undefined, now: Date): Enquiry {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The enquiry')
  return db.transaction(() => {
    const before = id === null ? null : enquiryFor(db, actor, id)
    if (before?.status === 'won') throw new UserFacingError('conflict', 'This enquiry is a client now. Change the client’s record instead.')
    if (before?.status === 'lost') throw new UserFacingError('conflict', 'This enquiry is marked as lost. Open it again to change it.')
    const changed = changedOnly(readValues(db, actor, record(body.values), before), before)
    if (before && changed.length === 0) return enquiryOf(db, before)

    const at = now.toISOString()
    const row = Object.fromEntries(changed)
    let savedId: number
    if (before) {
      savedId = before.id
      db.prepare(`UPDATE enquiries SET ${changed.map(([c]) => `${c} = @${c}`).join(', ')}, updated_at = @at, updated_by = @by WHERE id = @id`).run({ ...row, at, by: actor.id, id: savedId })
      recordChange(db, actor, { action: 'enquiries.update', entity: 'enquiry', entityId: savedId, summary: `Changed an enquiry: ${inWords(changed.map(([c]) => FIELD_WORDS[c]))}` }, now)
    } else {
      const columns = [...changed.map(([c]) => c), 'created_at', 'updated_at', 'created_by', 'updated_by']
      const added = db.prepare(`INSERT INTO enquiries (${columns.join(', ')}) VALUES (${columns.map((c) => `@${c}`).join(', ')})`)
      savedId = Number(added.run({ ...row, created_at: at, updated_at: at, created_by: actor.id, updated_by: actor.id }).lastInsertRowid)
      recordChange(db, actor, { action: 'enquiries.create', entity: 'enquiry', entityId: savedId, summary: 'Added an enquiry' }, now)
    }
    return getEnquiry(db, actor, savedId)
  })()
}

/** One enquiry, whole, for a person who may see it. */
export function getEnquiry(db: Db, actor: Actor | null, id: number): Enquiry {
  return enquiryOf(db, enquiryFor(db, actor, id))
}

/** A row as the screens are given it. */
function enquiryOf(db: Db, row: EnquiriesRow): Enquiry {
  const owner = row.owner_id === null ? null : (db.prepare('SELECT id, name FROM users WHERE id = ?').get(row.owner_id) as Enquiry['owner'])
  const client = row.client_id === null ? null : (db.prepare('SELECT id, code, name FROM clients WHERE id = ?').get(row.client_id) as Enquiry['client'])
  return {
    id: row.id,
    name: row.name,
    type: row.type as ClientType | null,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    companyNumber: row.company_number,
    companyNumberNote: row.company_number === null ? null : checkCompanyNumber(row.company_number).note,
    source: row.source as EnquirySource,
    sourceDetail: row.source_detail,
    wants: row.wants,
    status: row.status as EnquiryStatus,
    // The table holds the reason and both days exactly while it is lost.
    lost: row.lost_on === null ? null : { reason: row.lost_reason as LostReason, note: row.lost_note, on: row.lost_on, eraseOn: row.erase_on as string },
    lostDays: intakePeriods(db).lostDays,
    owner,
    client,
    wonAt: row.won_at,
    addedAt: row.created_at,
    updatedAt: row.updated_at
  }
}

/** Refuses unless the enquiry is still open: nothing is added to one that is a client now, or is lost. */
export function requireOpen(row: Pick<EnquiriesRow, 'status'>): void {
  const status = row.status as EnquiryStatus
  if (isOpenEnquiry(status)) return
  throw new UserFacingError('conflict', status === 'won' ? 'This enquiry is a client now. Work on the client’s record instead.' : 'This enquiry is marked as lost. Open it again first.')
}
