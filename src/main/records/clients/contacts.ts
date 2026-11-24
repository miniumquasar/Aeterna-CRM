/**
 * The people at a client: directors, people with significant control,
 * payroll and bookkeeping contacts and so on, one of them the primary
 * contact. A director's or PSC's Companies House personal code (identity
 * verification) is kept with them and checked as typed; one that looks
 * unusual is kept with a note.
 *
 * Staff work on their own clients' contacts; managers and partners on
 * everyone's. Every change is in the audit log.
 */
import type {
  ClientContact,
  ContactRole,
  IdvStatus,
  SaveContactInput
} from '@shared/contracts/clients'
import {
  CLIENT_LIMITS,
  CONTACT_ROLES,
  IDV_STATUSES,
  emailProblem,
  phoneProblem,
  tidyPostcode
} from '@shared/domain/clients'
import { MAX_REFERENCE_LENGTH, checkPersonalCode, keptAsEntered } from '@shared/domain/references'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { invalid, notFound } from '../../ipc/errors'
import { oneOf, requiredText } from '../../ipc/input'
import { auditChange, has, insertRow, onlyChanged, pastDateIf, record, requiredId, textIf, updateRow, type Row } from './common'
import { announceClientChange } from './hooks'
import { noteFor } from './reference-issues'

interface ContactRow {
  id: number
  client_id: number
  name: string
  role: ContactRole
  position: string | null
  email: string | null
  phone: string | null
  mobile: string | null
  is_primary: number
  ch_personal_code: string | null
  idv_status: IdvStatus
  date_of_birth: string | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
  notes: string | null
  updated_at: string
}

function toContact(r: ContactRow): ClientContact {
  const note = noteFor(r.ch_personal_code ? checkPersonalCode(r.ch_personal_code) : null)
  return {
    id: r.id,
    clientId: r.client_id,
    name: r.name,
    role: r.role,
    position: r.position,
    email: r.email,
    phone: r.phone,
    mobile: r.mobile,
    isPrimary: r.is_primary === 1,
    chPersonalCode: r.ch_personal_code,
    idvStatus: r.idv_status,
    dateOfBirth: r.date_of_birth,
    address: { line1: r.address_line1, line2: r.address_line2, town: r.town, county: r.county, postcode: r.postcode, country: r.country },
    notes: r.notes,
    referenceNotes: note ? { chPersonalCode: note } : {},
    updatedAt: r.updated_at
  }
}

const contactRow = (db: Db, id: number): ContactRow | undefined => db.prepare('SELECT * FROM client_contacts WHERE id = ?').get(id) as ContactRow | undefined

/** The client's contacts: the primary contact first, then by name. */
export function listContacts(db: Db, actor: Actor, clientId: number): ClientContact[] {
  assertClientAccess(db, actor, clientId)
  const rows = db.prepare('SELECT * FROM client_contacts WHERE client_id = ? ORDER BY is_primary DESC, name COLLATE NOCASE, id').all(clientId) as ContactRow[]
  return rows.map(toContact)
}

function contactValues(body: Record<string, unknown>, isNew: boolean, now: Date): Row {
  const v: Row = {}
  if (isNew || has(body, 'name')) v.name = requiredText(body.name, 'name', 'The contact’s name', { max: CLIENT_LIMITS.name })
  if (isNew || has(body, 'role')) v.role = oneOf(body.role ?? 'contact', CONTACT_ROLES, 'role', 'The contact’s role')
  const text = (key: string, column: string, label: string, max: number = CLIENT_LIMITS.text): void => {
    const t = textIf(body, key, label, max)
    if (t !== undefined) v[column] = t
  }
  text('position', 'position', 'The job title')
  const email = textIf(body, 'email', 'The email address', CLIENT_LIMITS.email)
  if (email !== undefined) {
    const problem = emailProblem(email)
    if (problem) throw invalid(problem, 'email')
    v.email = email
  }
  for (const [key, label] of [
    ['phone', 'The phone number'],
    ['mobile', 'The mobile number']
  ] as const) {
    const t = textIf(body, key, label, CLIENT_LIMITS.phone)
    if (t === undefined) continue
    const problem = phoneProblem(t)
    if (problem) throw invalid(problem, key)
    v[key] = t
  }
  if (has(body, 'isPrimary')) v.is_primary = body.isPrimary === true || body.isPrimary === 1 ? 1 : 0
  if (has(body, 'chPersonalCode')) {
    const raw = body.chPersonalCode
    const typed = raw === null || raw === undefined ? '' : keptAsEntered(String(raw))
    if (typed.length > MAX_REFERENCE_LENGTH) throw invalid(`The personal code can be at most ${MAX_REFERENCE_LENGTH} characters.`, 'chPersonalCode')
    v.ch_personal_code = typed ? checkPersonalCode(typed).value : null
  }
  if (has(body, 'idvStatus')) v.idv_status = oneOf(body.idvStatus, IDV_STATUSES, 'idvStatus', 'The identity verification')
  const dob = pastDateIf(body, 'dateOfBirth', 'The date of birth', now)
  if (dob !== undefined) v.date_of_birth = dob
  if (has(body, 'address')) {
    const a = body.address
    if (a !== null && typeof a !== 'object') throw invalid('The address couldn’t be read.', 'address')
    const addr = (a ?? {}) as Record<string, unknown>
    const cols: Array<[string, string, string, number]> = [
      ['line1', 'address_line1', 'The first line of the address', CLIENT_LIMITS.text],
      ['line2', 'address_line2', 'The second line of the address', CLIENT_LIMITS.text],
      ['town', 'town', 'The town', CLIENT_LIMITS.text],
      ['county', 'county', 'The county', CLIENT_LIMITS.text],
      ['country', 'country', 'The country', 80]
    ]
    for (const [key, column, label, max] of cols) {
      if (a === null) v[column] = null
      else {
        const t = textIf(addr, key, label, max)
        if (t !== undefined) v[column] = t
      }
    }
    if (a === null) v.postcode = null
    else if (has(addr, 'postcode')) {
      const p = textIf(addr, 'postcode', 'The postcode', CLIENT_LIMITS.postcode)
      v.postcode = p ? tidyPostcode(p).value : null
    }
  }
  text('notes', 'notes', 'The notes', CLIENT_LIMITS.notes)
  // A code held means identity verification is at least under way.
  if (v.ch_personal_code && !has(body, 'idvStatus') && isNew) v.idv_status = 'code_held'
  return v
}

/** Adds a contact (no id) or changes one. Making one the primary contact moves the mark from whoever had it. */
export function saveContact(db: Db, actor: Actor, req: SaveContactInput | undefined, now: Date): ClientContact {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The contact')
  const values = contactValues(record(body.values), id === null, now)
  return db.transaction(() => {
    const before = id === null ? null : contactRow(db, id)
    if (id !== null && (!before || before.client_id !== clientId)) throw notFound('That contact is no longer on this client’s file.')
    const isNewFirst = id === null && !(db.prepare('SELECT 1 FROM client_contacts WHERE client_id = ? LIMIT 1').get(clientId) as unknown)
    // The first contact added is the primary contact unless the screen said otherwise.
    if (isNewFirst && !('is_primary' in values)) values.is_primary = 1
    const changes = before ? onlyChanged(before as unknown as Row, values) : values
    if (before && Object.keys(changes).length === 0) return toContact(before)
    if (changes.is_primary === 1) {
      const holder = db.prepare('SELECT * FROM client_contacts WHERE client_id = ? AND is_primary = 1 AND id IS NOT ?').get(clientId, id) as ContactRow | undefined
      if (holder) {
        updateRow(db, 'client_contacts', holder.id, { is_primary: 0 }, actor, now)
        recordChange(
          db,
          actor,
          {
            action: 'clients.saveContact',
            entity: 'client_contact',
            entityId: holder.id,
            clientId,
            summary: `${holder.name} is no longer the primary contact`,
            before: { is_primary: 1 },
            after: { is_primary: 0 }
          },
          now
        )
      }
    }
    let rowId: number
    if (before) {
      updateRow(db, 'client_contacts', before.id, changes, actor, now)
      rowId = before.id
    } else {
      rowId = insertRow(db, 'client_contacts', { ...values, client_id: clientId }, actor, now)
    }
    const after = contactRow(db, rowId)!
    auditChange(
      db,
      actor,
      {
        action: 'clients.saveContact',
        entity: 'client_contact',
        entityId: rowId,
        clientId,
        summary: before ? `Changed contact ${after.name}` : `Added contact ${after.name}`,
        before: before as unknown as Row | null,
        after: after as unknown as Row
      },
      now
    )
    announceClientChange(db, { kind: 'contacts', clientId }, { actor, now })
    return toContact(after)
  })()
}

export function removeContact(db: Db, actor: Actor, id: number, now: Date): void {
  const before = contactRow(db, id)
  if (!before) throw notFound('That contact is no longer on the client’s file.')
  assertClientAccess(db, actor, before.client_id)
  db.transaction(() => {
    db.prepare('DELETE FROM client_contacts WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'clients.removeContact', entity: 'client_contact', entityId: id, clientId: before.client_id, summary: `Removed contact ${before.name}`, before },
      now
    )
    announceClientChange(db, { kind: 'contacts', clientId: before.client_id }, { actor, now })
  })()
}
