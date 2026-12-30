/**
 * One client: reading it, adding it, changing it, assigning it, changing its
 * status, deleting it and looking at a sealed value.
 *
 *   seeing     staff see and change only the clients assigned to them;
 *              managers and partners see and change everyone
 *   assigning  who looks after a client, and its responsible partner, are
 *              chosen by a manager or partner; a member of staff's new
 *              client is theirs
 *   codes      given automatically (CL0042), changed by a manager or
 *              partner, never removed (codes.ts)
 *   references checked as they are everywhere in the app; one that fails
 *              its check is kept as entered and flagged as a data issue,
 *              which resolves itself once it is corrected (reference-issues.ts)
 *   sealed     the NI number and the Companies House authentication code are
 *              sealed (field-crypto) and only ever shown when asked for, and
 *              every look is in the audit log
 *   status     moving a client to Former client, Ceased or Dissolved notes
 *              the day the relationship ended (AML records are kept five
 *              years from it); bringing them back clears it
 *   stopping   the two stop dates (ceased_on, trading_ceased_on) are never
 *              part of clients.update: it refuses them, and only
 *              setStopDates() writes them, for Stop deadlines… and its undo
 *   deleting   managers and partners, and never while records the practice
 *              must keep are held (hooks.ts): Former client is offered instead
 *   audit      every change, with the values before and after, in the same
 *              transaction
 */
import {
  CLIENT_REFERENCE_FIELDS,
  MAX_BULK,
  STOP_DATES_REFUSAL,
  STOP_DATE_FIELDS,
  STOP_DATE_MAX_DAYS_AHEAD,
  type AssignInput,
  type BulkResult,
  type Client,
  type ClientReferenceField,
  type ClientSaveResult,
  type DeleteCheck,
  type QuickAddInput,
  type QuickAddResult,
  type RevealInput,
  type RevealResult,
  type SetStatusInput,
  type StopDateField,
  type StopDates,
  type StopDatesInput,
  type StopDatesResult,
  type YearEnd
} from '@shared/contracts/clients'
import {
  CLIENT_LIMITS,
  CLIENT_TYPES,
  VAT_SCHEMES,
  VAT_STAGGERS,
  emailProblem,
  maxYearEndDay,
  phoneProblem,
  tidyPostcode
} from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, isNoLongerStatus, type ClientStatus } from '@shared/domain/client-status'
import { addDays, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { MAX_REFERENCE_LENGTH, formatNino, keptAsEntered, type ReferenceResult } from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess, requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError, conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, requiredText } from '../../ipc/input'
import { decryptField, encryptField } from '../../security/field-crypto'
import { chosenCode, peekNextCode, takeNextCode } from './codes'
import { activePerson, auditChange, dateIf, has, idList, listInWords, onlyChanged, pastDateIf, record, requiredId, textIf, type Row } from './common'
import { announceClientChange, keptRecordBlockers } from './hooks'
import { noteFor, savedNote, settleReference } from './reference-issues'
import { CLIENT_REFERENCE_COLUMNS, SEALED, auditableClient, clientRowOrNotFound, referenceInSentence, storedCheck, toClient, type ClientRow } from './rows'

// ── Reading ─────────────────────────────────────────────────────────────────

export function getClient(db: Db, actor: Actor, id: number): Client {
  assertClientAccess(db, actor, id)
  return toClient(clientRowOrNotFound(db, id), actor)
}

export function nextCode(db: Db): { code: string } {
  return { code: peekNextCode(db) }
}

// ── Reading a client's fields from what the screen sent ─────────────────────

/** A reference typed into a box: null to clear it, or its check (what to store, and the verdict). */
function referenceIf(body: Record<string, unknown>, key: string, label: string, check: (raw: string) => ReferenceResult): ReferenceResult | null | undefined {
  if (!has(body, key)) return undefined
  const value = body[key]
  if (value === null || value === '') return null
  if (typeof value !== 'string' && typeof value !== 'number') throw invalid(`${label} must be text.`, key)
  const text = keptAsEntered(String(value))
  if (!text) return null
  if (text.length > MAX_REFERENCE_LENGTH) throw invalid(`${label} can be at most ${MAX_REFERENCE_LENGTH} characters.`, key)
  return check(text)
}

function yearEndIf(body: Record<string, unknown>): YearEnd | null | undefined {
  if (!has(body, 'yearEnd')) return undefined
  const v = body.yearEnd
  if (v === null || v === '') return null
  if (!v || typeof v !== 'object') throw invalid('Choose the year end’s day and month.', 'yearEnd')
  const { month, day } = v as { month?: unknown; day?: unknown }
  if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) throw invalid('Choose the month of the year end.', 'yearEnd')
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > maxYearEndDay(month)) throw invalid('That day isn’t in the month chosen for the year end.', 'yearEnd')
  return { month, day }
}

function emailIf(body: Record<string, unknown>, key: string): string | null | undefined {
  const v = textIf(body, key, 'The email address', CLIENT_LIMITS.email)
  if (v) {
    const problem = emailProblem(v)
    if (problem) throw invalid(problem, key)
  }
  return v
}

function phoneIf(body: Record<string, unknown>, key: string, label = 'The phone number'): string | null | undefined {
  const v = textIf(body, key, label, CLIENT_LIMITS.phone)
  if (v) {
    const problem = phoneProblem(v)
    if (problem) throw invalid(problem, key)
  }
  return v
}

/** The columns an address writes to, from { line1, town, postcode… }. */
function addressColumns(body: Record<string, unknown>, out: Row): void {
  if (!has(body, 'address')) return
  const a = body.address
  if (a === null) {
    for (const c of ['address_line1', 'address_line2', 'town', 'county', 'postcode', 'country']) out[c] = null
    return
  }
  if (typeof a !== 'object') throw invalid('The address couldn’t be read.', 'address')
  const v = a as Record<string, unknown>
  const line = (key: string, column: string, label: string, max: number = CLIENT_LIMITS.text): void => {
    const t = textIf(v, key, label, max)
    if (t !== undefined) out[column] = t
  }
  line('line1', 'address_line1', 'The first line of the address')
  line('line2', 'address_line2', 'The second line of the address')
  line('town', 'town', 'The town')
  line('county', 'county', 'The county')
  line('country', 'country', 'The country', 80)
  if (has(v, 'postcode')) {
    const raw = textIf(v, 'postcode', 'The postcode', CLIENT_LIMITS.postcode)
    out.postcode = raw ? tidyPostcode(raw).value : null
  }
}

interface ParsedClient {
  values: Row
  /** The references being set or cleared, with their check (null: cleared). */
  references: Partial<Record<ClientReferenceField, ReferenceResult | null>>
}

const REFERENCE_INPUT_KEYS: Record<ClientReferenceField, string> = {
  companyNumber: 'companyNumber',
  utr: 'utr',
  ctUtr: 'ctUtr',
  vatNumber: 'vatNumber',
  payeRef: 'payeRef',
  accountsOfficeRef: 'accountsOfficeRef',
  charityNumber: 'charityNumber',
  nino: 'nino',
  chAuthCode: 'chAuthCode'
}

/** Reads every field the screen sent (left out: kept). Throws a plain sentence for anything that can't be saved. */
function parseClientValues(db: Db, actor: Actor, body: Record<string, unknown>, before: ClientRow | null, now: Date): ParsedClient {
  const values: Row = {}
  const references: ParsedClient['references'] = {}
  const manager = roleAtLeast(actor.role, 'manager')

  // The stop dates are set only through Stop deadlines… (setStopDates), for every role.
  for (const key of [...STOP_DATE_FIELDS, 'ceased_on', 'trading_ceased_on']) if (has(body, key)) throw invalid(STOP_DATES_REFUSAL, key)

  if (has(body, 'name')) values.name = requiredText(body.name, 'name', 'The client’s name', { max: CLIENT_LIMITS.name })
  if (has(body, 'code')) {
    const typed = typeof body.code === 'string' ? body.code.trim().toUpperCase() : body.code
    if (!before || typed !== before.code.toUpperCase()) {
      if (before && !manager) throw new UserFacingError('forbidden', 'Only a manager or a partner can change a client’s code.', 'code')
      values.code = chosenCode(db, actor, body.code, before?.id ?? null, now)
    }
  }
  const trading = textIf(body, 'tradingName', 'The trading name', CLIENT_LIMITS.name)
  if (trading !== undefined) values.trading_name = trading
  if (has(body, 'type')) values.type = oneOf(body.type, CLIENT_TYPES, 'type', 'The type of client')
  if (has(body, 'status')) values.status = oneOf(body.status, CLIENT_STATUSES, 'status', 'The status')

  for (const field of CLIENT_REFERENCE_FIELDS) {
    const spec = CLIENT_REFERENCE_COLUMNS[field]
    const result = referenceIf(body, REFERENCE_INPUT_KEYS[field], referenceInSentence(field), spec.check)
    if (result === undefined) continue
    references[field] = result
    values[spec.column] = result === null ? null : spec.sealed ? encryptField(result.value, spec.sealed) : result.value
  }
  // A sealed value sent again unchanged isn't a change (the sealed text differs every time).
  for (const field of ['nino', 'chAuthCode'] as const) {
    const spec = CLIENT_REFERENCE_COLUMNS[field]
    const result = references[field]
    if (!before || result === undefined || result === null) continue
    const was = storedCheck(before, field)
    if (was && was.value === result.value) {
      delete values[spec.column]
      delete references[field]
    }
  }

  const incorporation = pastDateIf(body, 'incorporationDate', 'The incorporation date', now)
  if (incorporation !== undefined) values.incorporation_date = incorporation
  const yearEnd = yearEndIf(body)
  if (yearEnd !== undefined) {
    values.year_end_month = yearEnd?.month ?? null
    values.year_end_day = yearEnd?.day ?? null
  }
  const dob = pastDateIf(body, 'dateOfBirth', 'The date of birth', now)
  if (dob !== undefined) values.date_of_birth = dob
  if (has(body, 'vatStagger')) values.vat_stagger = body.vatStagger === null || body.vatStagger === '' ? null : oneOf(body.vatStagger, VAT_STAGGERS, 'vatStagger', 'The VAT periods')
  if (has(body, 'vatScheme')) values.vat_scheme = body.vatScheme === null || body.vatScheme === '' ? null : oneOf(body.vatScheme, VAT_SCHEMES, 'vatScheme', 'The VAT scheme')
  // Any real date: HMRC can give a registration date that is still to come.
  const vatRegistered = dateIf(body, 'vatRegisteredOn', 'The VAT registration date')
  if (vatRegistered !== undefined) values.vat_registered_on = vatRegistered
  if (has(body, 'mtdVat')) values.mtd_vat = body.mtdVat === true || body.mtdVat === 1 ? 1 : 0
  const email = emailIf(body, 'email')
  if (email !== undefined) values.email = email
  const phone = phoneIf(body, 'phone')
  if (phone !== undefined) values.phone = phone
  const website = textIf(body, 'website', 'The website', CLIENT_LIMITS.text)
  if (website !== undefined) values.website = website
  addressColumns(body, values)

  if (has(body, 'assignedToId')) {
    const to = body.assignedToId === null || body.assignedToId === '' ? null : requiredId(body.assignedToId, 'assignedToId', 'The person')
    if (!before || to !== before.assigned_to) {
      if (before && !manager) throw new UserFacingError('forbidden', 'Only a manager or a partner can choose who looks after a client.', 'assignedToId')
      if (to !== null) activePerson(db, to, 'assignedToId')
      values.assigned_to = to
    }
  }
  if (has(body, 'partnerId')) {
    const to = body.partnerId === null || body.partnerId === '' ? null : requiredId(body.partnerId, 'partnerId', 'The partner')
    if (!before || to !== before.partner_id) {
      if (!manager) throw new UserFacingError('forbidden', 'Only a manager or a partner can choose the responsible partner.', 'partnerId')
      if (to !== null) {
        const p = activePerson(db, to, 'partnerId')
        if (p.role !== 'partner') throw invalid(`${p.name} isn’t a partner. Choose one of the practice’s partners.`, 'partnerId')
      }
      values.partner_id = to
    }
  }
  const letter = pastDateIf(body, 'engagementLetterOn', 'The engagement letter date', now)
  if (letter !== undefined) values.engagement_letter_on = letter
  const ended = pastDateIf(body, 'relationshipEndedOn', 'The date the relationship ended', now)
  if (ended !== undefined) values.relationship_ended_on = ended
  const notes = textIf(body, 'notes', 'The notes', CLIENT_LIMITS.notes)
  if (notes !== undefined) values.notes = notes
  return { values, references }
}

/** A client with this company number already, as a plain refusal. */
function refuseDuplicateCompanyNumber(db: Db, actor: Actor, companyNumber: string | null | undefined, exceptId: number | null): void {
  if (!companyNumber) return
  const other = db.prepare('SELECT id, name, code, assigned_to FROM clients WHERE company_number = ? AND id IS NOT ?').get(companyNumber, exceptId) as
    | { id: number; name: string; code: string; assigned_to: number | null }
    | undefined
  if (!other) return
  const visible = roleAtLeast(actor.role, 'manager') || other.assigned_to === actor.id
  throw conflict(
    visible ? `A client with this company number already exists: ${other.name} (${other.code}).` : 'Another client already has this company number. Ask a manager or a partner to look.',
    'companyNumber'
  )
}

/** Raises or resolves the data issue for each reference that was set or cleared; returns the sentences to show. */
function settleReferences(db: Db, actor: Actor, clientId: number, references: ParsedClient['references'], now: Date): string[] {
  const notes: string[] = []
  for (const [field, result] of Object.entries(references) as Array<[ClientReferenceField, ReferenceResult | null]>) {
    const spec = CLIENT_REFERENCE_COLUMNS[field]
    settleReference(db, { entity: 'client', entityId: clientId, field: spec.column, clientId, what: referenceInSentence(field) }, result, actor.id, now)
    if (result) {
      const note = savedNote(referenceInSentence(field), result)
      if (note) notes.push(note)
    }
  }
  return notes
}

/** When a client leaves (or comes back), the day the relationship ended follows, unless the screen set it. */
function followStatus(values: Row, before: ClientRow | null, today: string): void {
  if (!('status' in values) || 'relationship_ended_on' in values) return
  const wasNoLonger = before ? isNoLongerStatus(before.status) : false
  const nowNoLonger = isNoLongerStatus(String(values.status))
  if (nowNoLonger && !wasNoLonger && !before?.relationship_ended_on) values.relationship_ended_on = today
  if (!nowNoLonger && wasNoLonger && before?.relationship_ended_on) values.relationship_ended_on = null
}

const CONTRACT_NAMES: Record<string, string> = {
  name: 'name',
  code: 'code',
  trading_name: 'tradingName',
  type: 'type',
  status: 'status',
  company_number: 'companyNumber',
  incorporation_date: 'incorporationDate',
  year_end_month: 'yearEnd',
  year_end_day: 'yearEnd',
  date_of_birth: 'dateOfBirth',
  charity_number: 'charityNumber',
  utr: 'utr',
  ct_utr: 'ctUtr',
  nino_enc: 'nino',
  vat_number: 'vatNumber',
  vat_stagger: 'vatStagger',
  vat_scheme: 'vatScheme',
  vat_registered_on: 'vatRegisteredOn',
  mtd_vat: 'mtdVat',
  paye_ref: 'payeRef',
  accounts_office_ref: 'accountsOfficeRef',
  ch_auth_code_enc: 'chAuthCode',
  email: 'email',
  phone: 'phone',
  website: 'website',
  address_line1: 'address',
  address_line2: 'address',
  town: 'address',
  county: 'address',
  postcode: 'address',
  country: 'address',
  assigned_to: 'assignedToId',
  partner_id: 'partnerId',
  engagement_letter_on: 'engagementLetterOn',
  relationship_ended_on: 'relationshipEndedOn',
  ceased_on: 'ceasedOn',
  trading_ceased_on: 'tradingCeasedOn',
  notes: 'notes'
}

const contractFields = (columns: string[]): string[] => [...new Set(columns.map((c) => CONTRACT_NAMES[c] ?? c))]

/** What changed, in words, for the audit log's summary. */
function changeSummary(columns: string[]): string {
  const words: Record<string, string> = {
    name: 'name',
    code: 'code',
    tradingName: 'trading name',
    type: 'type',
    status: 'status',
    companyNumber: 'company number',
    incorporationDate: 'incorporation date',
    yearEnd: 'year end',
    dateOfBirth: 'date of birth',
    charityNumber: 'charity number',
    utr: 'UTR',
    ctUtr: 'Corporation Tax UTR',
    nino: 'NI number',
    vatNumber: 'VAT number',
    vatStagger: 'VAT periods',
    vatScheme: 'VAT scheme',
    vatRegisteredOn: 'VAT registration date',
    mtdVat: 'Making Tax Digital for VAT',
    payeRef: 'PAYE reference',
    accountsOfficeRef: 'Accounts Office reference',
    chAuthCode: 'authentication code',
    email: 'email',
    phone: 'phone',
    website: 'website',
    address: 'address',
    assignedToId: 'who looks after them',
    partnerId: 'responsible partner',
    engagementLetterOn: 'engagement letter date',
    relationshipEndedOn: 'date the relationship ended',
    ceasedOn: 'date the business ceased',
    tradingCeasedOn: 'date trading stopped',
    notes: 'notes'
  }
  const list = contractFields(columns).map((f) => words[f] ?? f)
  const text = listInWords(list.slice(0, 6)) + (list.length > 6 ? ' and more' : '')
  return `Changed the ${text}`
}

// ── Adding ──────────────────────────────────────────────────────────────────

function insertClient(db: Db, actor: Actor, values: Row, now: Date): number {
  const at = now.toISOString()
  const all: Row = { ...values, created_at: at, updated_at: at, created_by: actor.id, updated_by: actor.id }
  const cols = Object.keys(all)
  const r = db.prepare(`INSERT INTO clients (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all)
  return Number(r.lastInsertRowid)
}

/** A client added with the few details needed to start; the rest is filled in on the client file. */
export function quickAddClient(db: Db, actor: Actor, req: QuickAddInput | undefined, now: Date): QuickAddResult {
  const body = record(req)
  const manager = roleAtLeast(actor.role, 'manager')
  if (!has(body, 'name')) throw invalid('Enter the client’s name.', 'name')
  if (!has(body, 'type')) throw invalid('Choose the type of client.', 'type')
  const input: Record<string, unknown> = { name: body.name, type: body.type, status: body.status ?? 'active' }
  for (const k of ['email', 'phone'] as const) if (has(body, k)) input[k] = body[k]
  if (body.code !== null && body.code !== undefined && String(body.code).trim() !== '') input.code = body.code
  // A member of staff's new client is theirs, so they can see it.
  input.assignedToId = manager ? (body.assignedToId ?? null) : actor.id
  return db.transaction(() => {
    const { values } = parseClientValues(db, actor, input, null, now)
    if (!values.code) values.code = takeNextCode(db, now)
    followStatus(values, null, todayInLondon(now))
    const id = insertClient(db, actor, values, now)
    const row = clientRowOrNotFound(db, id)
    recordChange(db, actor, { action: 'clients.create', entity: 'client', entityId: id, clientId: id, summary: `Added ${row.name} (${row.code})`, after: auditableClient(row) }, now)
    announceClientChange(db, { kind: 'created', clientId: id }, { actor, now })
    if (row.assigned_to !== null) announceClientChange(db, { kind: 'assigned', clientId: id, from: null, to: row.assigned_to }, { actor, now })
    return { id, code: row.code, name: row.name }
  })()
}

/** Adds a client from a pasted list (paste-import.ts), or from the enquiry it was (intake/convert.ts), with
 *  references checked and flagged like any other. `input` is as the edit dialog sends it. */
export function addClientFrom(db: Db, actor: Actor, source: 'list' | 'enquiry', input: Record<string, unknown>, now: Date): { id: number; code: string; name: string; notes: string[] } {
  const from = source === 'list' ? { action: 'clients.import', words: 'a pasted list' } : { action: 'clients.create', words: 'an enquiry' }
  const { values, references } = parseClientValues(db, actor, input, null, now)
  refuseDuplicateCompanyNumber(db, actor, values.company_number as string | null | undefined, null)
  if (!values.code) values.code = takeNextCode(db, now)
  followStatus(values, null, todayInLondon(now))
  const id = insertClient(db, actor, values, now)
  const row = clientRowOrNotFound(db, id)
  recordChange(db, actor, { action: from.action, entity: 'client', entityId: id, clientId: id, summary: `Added ${row.name} (${row.code}) from ${from.words}`, after: auditableClient(row) }, now)
  const notes = settleReferences(db, actor, id, references, now)
  announceClientChange(db, { kind: 'created', clientId: id }, { actor, now })
  if (row.assigned_to !== null) announceClientChange(db, { kind: 'assigned', clientId: id, from: null, to: row.assigned_to }, { actor, now })
  return { id, code: row.code, name: row.name, notes }
}

// ── Changing ────────────────────────────────────────────────────────────────

export function updateClient(db: Db, actor: Actor, req: { id: number; values: unknown } | undefined, now: Date): ClientSaveResult {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The client')
  assertClientAccess(db, actor, id)
  const valuesIn = record(body.values)
  return db.transaction(() => {
    const before = clientRowOrNotFound(db, id)
    const parsed = parseClientValues(db, actor, valuesIn, before, now)
    followStatus(parsed.values, before, todayInLondon(now))
    const values = onlyChanged(before as unknown as Row, parsed.values)
    // A reference sent again unchanged needs no new issue check, but one that failed before keeps its issue.
    const references = Object.fromEntries(
      Object.entries(parsed.references).filter(([field]) => CLIENT_REFERENCE_COLUMNS[field as ClientReferenceField].column in values)
    ) as ParsedClient['references']
    if ('company_number' in values) refuseDuplicateCompanyNumber(db, actor, values.company_number as string | null, id)
    const columns = Object.keys(values)
    if (columns.length === 0) return { client: toClient(before, actor), notes: [] }

    const at = now.toISOString()
    db.prepare(`UPDATE clients SET ${columns.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({
      ...values,
      __at: at,
      __by: actor.id,
      __id: id
    })
    const after = clientRowOrNotFound(db, id)
    auditChange(
      db,
      actor,
      { action: 'clients.update', entity: 'client', entityId: id, clientId: id, summary: changeSummary(columns), before: auditableClient(before), after: auditableClient(after) },
      now
    )
    const notes = settleReferences(db, actor, id, references, now)
    const ctx = { actor, now }
    announceClientChange(db, { kind: 'updated', clientId: id, fields: contractFields(columns) }, ctx)
    if ('assigned_to' in values) announceClientChange(db, { kind: 'assigned', clientId: id, from: before.assigned_to, to: after.assigned_to }, ctx)
    if ('status' in values) announceClientChange(db, { kind: 'status', clientId: id, from: before.status, to: after.status }, ctx)
    return { client: toClient(after, actor), notes }
  })()
}

/** Gives one client or many to a person (or to nobody). Managers and partners. All or nothing. */
export function assignClients(db: Db, actor: Actor, req: AssignInput | undefined, now: Date): BulkResult {
  requireRole(actor, 'manager', 'assign clients')
  const body = record(req)
  const ids = idList(body.ids, MAX_BULK)
  const userId = body.userId === null || body.userId === undefined ? null : requiredId(body.userId, 'userId', 'The person')
  const to = userId === null ? null : activePerson(db, userId, 'userId')
  return db.transaction(() => {
    let changed = 0
    let unchanged = 0
    const find = db.prepare('SELECT c.id, c.name, c.code, c.assigned_to, u.name AS assignee FROM clients c LEFT JOIN users u ON u.id = c.assigned_to WHERE c.id = ?')
    const update = db.prepare('UPDATE clients SET assigned_to = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    const rows = ids.map((id) => find.get(id) as { id: number; name: string; code: string; assigned_to: number | null; assignee: string | null } | undefined)
    if (rows.some((r) => !r)) throw notFound('One of those clients no longer exists, so nothing was changed. Refresh the list and try again.')
    for (const row of rows as Array<{ id: number; name: string; code: string; assigned_to: number | null; assignee: string | null }>) {
      const id = row.id
      if (row.assigned_to === (to?.id ?? null)) {
        unchanged += 1
        continue
      }
      update.run(to?.id ?? null, now.toISOString(), actor.id, id)
      recordChange(
        db,
        actor,
        {
          action: 'clients.assign',
          entity: 'client',
          entityId: id,
          clientId: id,
          summary: to ? `Gave ${row.name} to ${to.name}` : `Left ${row.name} with nobody`,
          before: { assigned_to: row.assigned_to, assigned_to_name: row.assignee },
          after: { assigned_to: to?.id ?? null, assigned_to_name: to?.name ?? null }
        },
        now
      )
      announceClientChange(db, { kind: 'assigned', clientId: id, from: row.assigned_to, to: to?.id ?? null }, { actor, now })
      changed += 1
    }
    return { changed, unchanged }
  })()
}

/** Changes the status of one client or many (staff: only their own). All or nothing. */
export function setClientStatus(db: Db, actor: Actor, req: SetStatusInput | undefined, now: Date): BulkResult {
  const body = record(req)
  const ids = idList(body.ids, MAX_BULK)
  const status = oneOf(body.status, CLIENT_STATUSES, 'status', 'The status') as ClientStatus
  const today = todayInLondon(now)
  for (const id of ids) assertClientAccess(db, actor, id)
  return db.transaction(() => {
    let changed = 0
    let unchanged = 0
    for (const id of ids) {
      const before = clientRowOrNotFound(db, id)
      if (before.status === status) {
        unchanged += 1
        continue
      }
      const values: Row = { status }
      followStatus(values, before, today)
      const cols = Object.keys(values)
      db.prepare(`UPDATE clients SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({
        ...values,
        __at: now.toISOString(),
        __by: actor.id,
        __id: id
      })
      const after = clientRowOrNotFound(db, id)
      auditChange(
        db,
        actor,
        {
          action: 'clients.setStatus',
          entity: 'client',
          entityId: id,
          clientId: id,
          summary: `Changed the status from ${CLIENT_STATUS_LABELS[before.status]} to ${CLIENT_STATUS_LABELS[status]}`,
          before: auditableClient(before),
          after: auditableClient(after)
        },
        now
      )
      announceClientChange(db, { kind: 'status', clientId: id, from: before.status, to: status }, { actor, now })
      changed += 1
    }
    return { changed, unchanged }
  })()
}

// ── Stop dates ──────────────────────────────────────────────────────────────

const STOP_DATE_COLUMNS: Record<StopDateField, 'ceased_on' | 'trading_ceased_on'> = { ceasedOn: 'ceased_on', tradingCeasedOn: 'trading_ceased_on' }

const STOP_DATE_WORDS: Record<StopDateField, { label: string; inSummary: string }> = {
  ceasedOn: { label: 'The date the business ceased', inSummary: 'the date the business ceased' },
  tradingCeasedOn: { label: 'The date trading stopped', inSummary: 'the date trading stopped' }
}

function stopDatesOf(row: ClientRow): StopDates {
  const r = row as unknown as Row
  return { ceasedOn: (r.ceased_on as CivilDate | null) ?? null, tradingCeasedOn: (r.trading_ceased_on as CivilDate | null) ?? null }
}

/**
 * Checks the stop dates as they would be after the change: neither before
 * incorporation, neither more than STOP_DATE_MAX_DAYS_AHEAD days ahead (a
 * DS01 already filed), and trading never stopping after the business ceased.
 */
function checkStopDates(next: StopDates, incorporation: string | null, today: CivilDate, sent: StopDateField[]): void {
  const latest = addDays(today, STOP_DATE_MAX_DAYS_AHEAD)
  for (const field of sent) {
    const date = next[field]
    if (!date) continue
    const { label } = STOP_DATE_WORDS[field]
    if (incorporation && date < incorporation) throw invalid(`${label} can’t be before the company was incorporated (${formatCivilDate(incorporation, 'long')}).`, field)
    if (date > latest) throw invalid(`${label} can be at most ${STOP_DATE_MAX_DAYS_AHEAD} days ahead, up to ${formatCivilDate(latest, 'long')}.`, field)
  }
  if (next.ceasedOn && next.tradingCeasedOn && next.tradingCeasedOn > next.ceasedOn) {
    throw invalid('Trading can’t stop after the business ceased. Check the two dates.', sent.includes('tradingCeasedOn') ? 'tradingCeasedOn' : 'ceasedOn')
  }
}

/**
 * Sets or clears a client's stop dates (07 §36.5). Internal: compliance's
 * Stop deadlines… and its undo call it inside their own transaction; no
 * channel reaches it. Managers and partners. A date left out keeps its
 * value, null clears it. Validated, audited with the values before and
 * after, and announced as an update of the fields that changed, so the
 * deadlines follow.
 */
export function setStopDates(db: Db, actor: Actor, req: StopDatesInput | undefined, now: Date): StopDatesResult {
  requireRole(actor, 'manager', 'stop a client’s deadlines')
  const body = record(req)
  const id = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, id)
  const sent = STOP_DATE_FIELDS.filter((f) => has(body, f))
  const given: Partial<StopDates> = {}
  for (const field of sent) given[field] = dateIf(body, field, STOP_DATE_WORDS[field].label) ?? null
  return db.transaction(() => {
    const before = clientRowOrNotFound(db, id)
    const was = stopDatesOf(before)
    const next: StopDates = { ...was, ...given }
    checkStopDates(next, before.incorporation_date, todayInLondon(now), sent)
    const changed = STOP_DATE_FIELDS.filter((f) => next[f] !== was[f])
    if (changed.length === 0) return { before: was, after: was, changed }

    const values: Row = Object.fromEntries(changed.map((f) => [STOP_DATE_COLUMNS[f], next[f]]))
    const columns = Object.keys(values)
    db.prepare(`UPDATE clients SET ${columns.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({
      ...values,
      __at: now.toISOString(),
      __by: actor.id,
      __id: id
    })
    const after = clientRowOrNotFound(db, id)
    const summary = changed
      .map((f) => (next[f] ? `set ${STOP_DATE_WORDS[f].inSummary} to ${formatCivilDate(next[f], 'long')}` : `cleared ${STOP_DATE_WORDS[f].inSummary}`))
      .join(' and ')
    auditChange(
      db,
      actor,
      {
        action: 'clients.setStopDates',
        entity: 'client',
        entityId: id,
        clientId: id,
        summary: summary.charAt(0).toUpperCase() + summary.slice(1),
        before: auditableClient(before),
        after: auditableClient(after)
      },
      now
    )
    announceClientChange(db, { kind: 'updated', clientId: id, fields: [...changed] }, { actor, now })
    return { before: was, after: stopDatesOf(after), changed }
  })()
}

// ── Deleting ────────────────────────────────────────────────────────────────

/** Whether the client can be deleted, and if not, what stops it. */
export function clientDeleteCheck(db: Db, actor: Actor, id: number): DeleteCheck {
  assertClientAccess(db, actor, id)
  const row = clientRowOrNotFound(db, id)
  const suggestFormer = !isNoLongerStatus(row.status)
  if (!roleAtLeast(actor.role, 'manager')) {
    return { canDelete: false, blockers: [], reason: 'Only a manager or a partner can delete a client.', suggestFormer }
  }
  const blockers = keptRecordBlockers(db, id)
  if (blockers.length === 0) return { canDelete: true, blockers, reason: null, suggestFormer }
  return {
    canDelete: false,
    blockers,
    reason: `${row.name} has records the practice must keep (${listInWords(blockers.map((b) => b.label))}), so the client can’t be deleted.`,
    suggestFormer
  }
}

interface Dependant {
  table: string
  from: string
  to: string
  onDelete: string
}

/** Tables whose rows point at `parent` through a foreign key, read from the schema. */
function dependantsOf(db: Db, parent: string): Dependant[] {
  const out: Dependant[] = []
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>
  for (const { name } of tables) {
    const fks = db.prepare('SELECT * FROM pragma_foreign_key_list(?)').all(name) as Array<{ table: string; from: string; to: string | null; on_delete: string }>
    for (const fk of fks) if (fk.table === parent) out.push({ table: name, from: fk.from, to: fk.to ?? 'id', onDelete: fk.on_delete.toUpperCase() })
  }
  return out
}

/** How many rows deleting the parent rows removes (CASCADE, at every level) or unlinks (SET NULL), by table: for the audit entry. */
function deletionReach(db: Db, parent: string, where: string, params: unknown[], removed: Record<string, number>, unlinked: Record<string, number>, depth = 0): void {
  if (depth > 5) return
  for (const d of dependantsOf(db, parent)) {
    if (d.onDelete !== 'CASCADE' && d.onDelete !== 'SET NULL') continue
    const q = (s: string): string => `"${s.replace(/"/g, '""')}"`
    const sub = `${q(d.from)} IN (SELECT ${q(d.to)} FROM ${q(parent)} WHERE ${where})`
    const { n } = db.prepare(`SELECT count(*) AS n FROM ${q(d.table)} WHERE ${sub}`).get(...params) as { n: number }
    if (!n) continue
    if (d.onDelete === 'SET NULL') {
      unlinked[d.table] = (unlinked[d.table] ?? 0) + n
      continue
    }
    removed[d.table] = (removed[d.table] ?? 0) + n
    deletionReach(db, d.table, sub, params, removed, unlinked, depth + 1)
  }
}

export function deleteClient(db: Db, actor: Actor, id: number, now: Date): void {
  requireRole(actor, 'manager', 'delete clients')
  assertClientAccess(db, actor, id)
  db.transaction(() => {
    const check = clientDeleteCheck(db, actor, id)
    if (!check.canDelete) {
      throw conflict(`${check.reason ?? 'The client can’t be deleted.'} Mark them as a former client instead: everything is kept, and everyday work leaves them out.`)
    }
    const before = clientRowOrNotFound(db, id)
    announceClientChange(db, { kind: 'deleting', clientId: id }, { actor, now })
    const removed: Record<string, number> = {}
    const unlinked: Record<string, number> = {}
    deletionReach(db, 'clients', 'id = ?', [id], removed, unlinked)
    db.prepare('DELETE FROM clients WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'clients.delete',
        entity: 'client',
        entityId: id,
        clientId: id,
        summary: `Deleted ${before.name} (${before.code})`,
        before: auditableClient(before),
        after: { records_removed: removed, ...(Object.keys(unlinked).length ? { records_unlinked: unlinked } : {}) }
      },
      now
    )
  })()
}

// ── Sealed values ───────────────────────────────────────────────────────────

const FIELD_WORDS = { nino: 'National Insurance number', chAuthCode: 'Companies House authentication code' } as const

/** Shows a sealed value, recording the look in the audit log (never the value). */
export function revealSealed(db: Db, actor: Actor, req: RevealInput | undefined, now: Date): RevealResult {
  const body = record(req)
  const kind = oneOf(body.kind, ['client', 'member'] as const, 'kind', 'What to show')
  const id = requiredId(body.id, 'id', 'The record')
  const field = oneOf(body.field, ['nino', 'chAuthCode'] as const, 'field', 'The value')
  let clientId: number
  let stored: string | null
  let context: string
  let whose: string
  if (kind === 'client') {
    assertClientAccess(db, actor, id)
    const row = clientRowOrNotFound(db, id)
    clientId = id
    stored = field === 'nino' ? row.nino_enc : row.ch_auth_code_enc
    context = field === 'nino' ? SEALED.clientNino : SEALED.clientAuthCode
    whose = row.name
  } else {
    if (field !== 'nino') throw invalid('Only a member’s NI number is held sealed.', 'field')
    const row = db.prepare('SELECT client_id, name, nino_enc FROM client_members WHERE id = ?').get(id) as { client_id: number; name: string; nino_enc: string | null } | undefined
    if (!row) throw notFound('That person is no longer on the client’s register.')
    assertClientAccess(db, actor, row.client_id)
    clientId = row.client_id
    stored = row.nino_enc
    context = SEALED.memberNino
    whose = row.name
  }
  if (!stored) return { value: null, display: null }
  let value: string
  try {
    value = decryptField(stored, context) ?? ''
  } catch {
    throw new UserFacingError('unavailable', `The stored ${FIELD_WORDS[field]} couldn’t be opened with this database’s key. Enter it again to replace it.`)
  }
  recordChange(
    db,
    actor,
    {
      action: 'clients.reveal',
      entity: kind === 'client' ? 'client' : 'client_member',
      entityId: id,
      clientId,
      summary: `Looked at the ${FIELD_WORDS[field]} of ${whose}`,
      after: { shown: FIELD_WORDS[field] }
    },
    now
  )
  return { value, display: field === 'nino' ? formatNino(value) : value }
}

/** The notes kept beside a client's references, for the screens (re-exported for import). */
export { noteFor }
