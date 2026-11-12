/**
 * The registers on the client file: PAYE schemes with a line per tax year,
 * workplace pensions, the Self Assessment registration and the client's
 * sources of income, links between clients (read from both sides), other
 * names, and the partners, LLP members, trustees and others on a client's
 * own register.
 *
 *   who         staff work on their own clients' registers; managers and
 *               partners on everyone's. A link needs both clients to be ones
 *               the person may work on.
 *   checking    references are checked as they are everywhere in the app
 *               (src/shared/domain/references.ts): one that fails is kept as
 *               entered and flagged under Issues, never refused; the flag
 *               resolves itself when it is corrected, cleared or removed.
 *   following   the client record's PAYE and Accounts Office references and
 *               UTR are filled from a scheme or registration when the record
 *               has none and the value passes its check. A pension's duties
 *               start date drives its re-declaration deadlines: compliance
 *               listens for the change (hooks.ts) and keeps them in step.
 *   audit       every change, with the values before and after, in the same
 *               transaction, naming the client it was about.
 */
import {
  CLIENT_LIMITS,
  DECLARATION_STATUSES,
  FILING_ROUTES,
  INCOME_SOURCE_KINDS,
  INCOME_SOURCE_LABELS,
  LINK_KINDS,
  LINK_KIND_LABELS,
  MEMBER_KINDS,
  MEMBER_KIND_LABELS,
  OTHER_NAME_KINDS,
  PAYROLL_FREQUENCIES,
  PAYROLL_STATUSES,
  RTI_STATUSES,
  SA_STATUSES,
  SYMMETRIC_LINKS,
  emailProblem,
  linkSentence,
  normaliseTaxYear,
  phoneProblem,
  type ClientLink,
  type ClientMember,
  type ClientRegisters,
  type DeclarationStatus,
  type FilingRoute,
  type IncomeSource,
  type IncomeSourceKind,
  type LinkKind,
  type MemberKind,
  type OtherName,
  type OtherNameKind,
  type PayrollFrequency,
  type PayrollScheme,
  type PayrollStatus,
  type PayrollYear,
  type PensionScheme,
  type RtiStatus,
  type SaRegistration,
  type SaStatus
} from '@shared/contracts/clients'
import { noLongerLabel } from '@shared/domain/client-status'
import {
  MAX_REFERENCE_LENGTH,
  checkAccountsOfficeReference,
  checkLetterCode,
  checkNino,
  checkPayeReference,
  checkUtr,
  compactReference,
  keptAsEntered,
  type ReferenceResult
} from '@shared/domain/references'
import { linkKindProblem, otherClientProblem, payeReferenceProblem, taxYearProblem, type RegisterProblem } from '@shared/domain/registers'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { recordChange } from '../../access/audit'
import { assertClientAccess } from '../../access/policy'
import type { Db } from '../../db/connection'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalDate, requiredText } from '../../ipc/input'
import { decryptField, encryptField } from '../../security/field-crypto'
import { auditChange, countIf, has, insertRow, onlyChanged, pastDateIf, penceIf, record, requiredId, textIf, updateRow, type Row } from './common'
import { announceClientChange, type ClientRegister } from './hooks'
import { noteFor, settleReference, settleRemovedRecord, type ReferenceEntity } from './reference-issues'
import { SEALED, clientRowOrNotFound } from './rows'
import { nameKey } from './search'

// ── Small shared pieces ─────────────────────────────────────────────────────

/** Refuses the save with a shared register rule's problem (src/shared/domain/registers.ts), when there is one. */
function refuse(problem: RegisterProblem | null): void {
  if (problem) throw invalid(problem.message, problem.field)
}

/** A value a shared register rule wants there: refuses with the rule's problem when it is missing, so what comes back is the value. */
function required<T>(value: T | null | undefined, problem: RegisterProblem | null): T {
  refuse(problem)
  if (value === null || value === undefined) throw new Error('A register rule let a missing value through.')
  return value
}

/** A reference typed into a box: null to clear it, or its check. Too long is the only refusal. */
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

function oneOfOrNull<T extends string>(body: Record<string, unknown>, key: string, allowed: readonly T[], label: string): T | null | undefined {
  if (!has(body, key)) return undefined
  const v = body[key]
  return v === null || v === '' ? null : oneOf(v, allowed, key, label)
}

function taxYearIf(body: Record<string, unknown>, key: string, label: string): string | null | undefined {
  if (!has(body, key)) return undefined
  const v = body[key]
  if (v === null || v === '') return null
  const year = typeof v === 'string' ? normaliseTaxYear(v) : null
  if (!year) throw invalid(`${label} should be a tax year, like 2025-26.`, key)
  return year
}

/** The row a register change is about, with its client checked against the person. */
function existing<T extends { client_id: number }>(db: Db, actor: Actor, table: string, id: number, noun: string): T {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as T | undefined
  if (!row) throw notFound(`That ${noun} is no longer on the client’s file.`)
  assertClientAccess(db, actor, row.client_id)
  return row
}

interface SaveOutcome {
  id: number
  after: Row
  before: Row | null
}

/**
 * Writes a register row: every column on a new one, only what changed on an
 * existing one; records it in the audit log and tells the listeners. Returns
 * null when nothing changed.
 */
function persist(
  db: Db,
  actor: Actor,
  spec: { table: string; entity: string; register: ClientRegister; action: string; clientId: number; summary: (after: Row, isNew: boolean) => string },
  before: Row | null,
  values: Row,
  now: Date
): SaveOutcome | null {
  const changes = before ? onlyChanged(before, values) : values
  if (before && Object.keys(changes).length === 0) return null
  const id = before ? (before.id as number) : insertRow(db, spec.table, { ...values, client_id: spec.clientId }, actor, now)
  if (before) updateRow(db, spec.table, id, changes, actor, now)
  const after = db.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).get(id) as Row
  auditChange(db, actor, { action: spec.action, entity: spec.entity, entityId: id, clientId: spec.clientId, summary: spec.summary(after, !before), before, after }, now)
  announceClientChange(db, { kind: 'registers', clientId: spec.clientId, register: spec.register, id }, { actor, now })
  return { id, after, before }
}

function removeRow(db: Db, actor: Actor, spec: { table: string; entity: string; register: ClientRegister; action: string; summary: string; issues?: ReferenceEntity }, row: Row & { id: number; client_id: number }, now: Date, extra: Row = {}): void {
  db.prepare(`DELETE FROM ${spec.table} WHERE id = ?`).run(row.id)
  recordChange(db, actor, { action: spec.action, entity: spec.entity, entityId: row.id, clientId: row.client_id, summary: spec.summary, before: { ...row, ...extra } }, now)
  if (spec.issues) settleRemovedRecord(db, spec.issues, row.id, now)
  announceClientChange(db, { kind: 'registers', clientId: row.client_id, register: spec.register, id: row.id, removed: true }, { actor, now })
}

/** Fills one of the client record's references when it has none, recording that it was filled. */
function fillClientReference(db: Db, actor: Actor, clientId: number, column: 'paye_ref' | 'accounts_office_ref' | 'utr', value: string, from: string, now: Date): void {
  const row = db.prepare(`SELECT ${column} AS v, name FROM clients WHERE id = ?`).get(clientId) as { v: string | null; name: string } | undefined
  if (!row || (row.v !== null && row.v.trim() !== '')) return
  db.prepare(`UPDATE clients SET ${column} = ?, updated_at = ?, updated_by = ? WHERE id = ?`).run(value, now.toISOString(), actor.id, clientId)
  recordChange(db, actor, { action: 'clients.update', entity: 'client', entityId: clientId, clientId, summary: `Filled in the client’s ${from}`, before: { [column]: null }, after: { [column]: value } }, now)
}

const clientIdOf = (body: Record<string, unknown>): number => requiredId(body.clientId, 'clientId', 'The client')

// ── Reading every register ──────────────────────────────────────────────────

interface SchemeRow {
  id: number
  client_id: number
  paye_reference: string
  accounts_office_ref: string | null
  frequency: PayrollFrequency | null
  status: PayrollStatus
  payroll_contact_id: number | null
  contact_name: string | null
  cis_contractor: number
  notes: string | null
}

interface YearRow {
  id: number
  scheme_id: number
  tax_year: string
  employees: number | null
  cis_subcontractors: number | null
  rti_status: RtiStatus | null
  payroll_file: string | null
  notes: string | null
}

interface PensionRow {
  id: number
  client_id: number
  provider: string | null
  letter_code: string | null
  duties_start_date: string | null
  declaration_date: string | null
  declaration_status: DeclarationStatus | null
  last_payment_date: string | null
  notes: string | null
}

interface SaRow {
  id: number
  client_id: number
  utr: string | null
  status: SaStatus
  registered_on: string | null
  business_description: string | null
  filing_routes: string
  first_year_on_file: string | null
  last_year_on_file: string | null
  notes: string | null
}

interface IncomeRow {
  id: number
  client_id: number
  kind: IncomeSourceKind
  detail: string
  active: number
  notes: string | null
}

interface LinkRow {
  id: number
  from_client_id: number
  to_client_id: number
  kind: LinkKind
  basis: string | null
}

interface OtherNameRow {
  id: number
  client_id: number
  name: string
  kind: OtherNameKind
}

interface MemberRow {
  id: number
  client_id: number
  kind: MemberKind
  name: string
  utr: string | null
  nino_enc: string | null
  date_of_birth: string | null
  share_basis_points: number | null
  capital_pence: number | null
  appointed_on: string | null
  resigned_on: string | null
  email: string | null
  phone: string | null
  notes: string | null
}

const toYear = (r: YearRow): PayrollYear => ({
  id: r.id,
  schemeId: r.scheme_id,
  taxYear: r.tax_year,
  employees: r.employees,
  cisSubcontractors: r.cis_subcontractors,
  rtiStatus: r.rti_status,
  payrollFile: r.payroll_file,
  notes: r.notes
})

function toScheme(r: SchemeRow, years: PayrollYear[]): PayrollScheme {
  const paye = noteFor(checkPayeReference(r.paye_reference))
  const ao = noteFor(r.accounts_office_ref ? checkAccountsOfficeReference(r.accounts_office_ref) : null)
  return {
    id: r.id,
    clientId: r.client_id,
    payeReference: r.paye_reference,
    accountsOfficeRef: r.accounts_office_ref,
    frequency: r.frequency,
    status: r.status,
    payrollContact: r.payroll_contact_id !== null && r.contact_name !== null ? { id: r.payroll_contact_id, name: r.contact_name } : null,
    cisContractor: r.cis_contractor === 1,
    notes: r.notes,
    years,
    referenceNotes: { ...(paye ? { payeReference: paye } : {}), ...(ao ? { accountsOfficeRef: ao } : {}) }
  }
}

function toPension(r: PensionRow): PensionScheme {
  const note = noteFor(r.letter_code ? checkLetterCode(r.letter_code) : null)
  return {
    id: r.id,
    clientId: r.client_id,
    provider: r.provider,
    letterCode: r.letter_code,
    dutiesStartDate: r.duties_start_date,
    declarationDate: r.declaration_date,
    declarationStatus: r.declaration_status,
    lastPaymentDate: r.last_payment_date,
    notes: r.notes,
    referenceNotes: note ? { letterCode: note } : {}
  }
}

function routesOf(json: string): FilingRoute[] {
  try {
    const list = JSON.parse(json) as unknown
    return Array.isArray(list) ? (list.filter((r) => (FILING_ROUTES as readonly unknown[]).includes(r)) as FilingRoute[]) : []
  } catch {
    return []
  }
}

function toSa(r: SaRow, recordUtr: string | null): SaRegistration {
  const note = noteFor(r.utr ? checkUtr(r.utr) : null)
  return {
    id: r.id,
    clientId: r.client_id,
    utr: r.utr,
    status: r.status,
    registeredOn: r.registered_on,
    businessDescription: r.business_description,
    filingRoutes: routesOf(r.filing_routes),
    firstYearOnFile: r.first_year_on_file,
    lastYearOnFile: r.last_year_on_file,
    notes: r.notes,
    referenceNotes: note ? { utr: note } : {},
    utrDiffersFromRecord: !!r.utr && !!recordUtr && compactReference(r.utr).replace(/K$/, '') !== compactReference(recordUtr).replace(/K$/, '')
  }
}

const toIncome = (r: IncomeRow): IncomeSource => ({ id: r.id, clientId: r.client_id, kind: r.kind, detail: r.detail, active: r.active === 1, notes: r.notes })

const toOtherName = (r: OtherNameRow): OtherName => ({ id: r.id, clientId: r.client_id, name: r.name, kind: r.kind })

function memberNinoCheck(r: MemberRow): ReferenceResult | null {
  if (!r.nino_enc) return null
  try {
    const v = decryptField(r.nino_enc, SEALED.memberNino)
    return v ? checkNino(v) : null
  } catch {
    return { value: '', verdict: 'invalid', note: 'The stored NI number couldn’t be opened with this database’s key. Enter it again.' }
  }
}

function toMember(r: MemberRow): ClientMember {
  const utr = noteFor(r.utr ? checkUtr(r.utr) : null)
  const nino = noteFor(memberNinoCheck(r))
  return {
    id: r.id,
    clientId: r.client_id,
    kind: r.kind,
    name: r.name,
    utr: r.utr,
    nino: { set: !!r.nino_enc },
    dateOfBirth: r.date_of_birth,
    sharePercent: r.share_basis_points === null ? null : r.share_basis_points / 100,
    capitalPence: r.capital_pence,
    appointedOn: r.appointed_on,
    resignedOn: r.resigned_on,
    email: r.email,
    phone: r.phone,
    notes: r.notes,
    referenceNotes: { ...(utr ? { utr } : {}), ...(nino ? { nino } : {}) }
  }
}

function payrollOf(db: Db, clientId: number, onlyId: number | null = null): PayrollScheme[] {
  const schemes = db
    .prepare(
      `SELECT s.*, c.name AS contact_name FROM payroll_schemes s LEFT JOIN client_contacts c ON c.id = s.payroll_contact_id
       WHERE s.client_id = ? AND (? IS NULL OR s.id = ?)
       ORDER BY CASE s.status WHEN 'running' THEN 0 WHEN 'not_started' THEN 1 WHEN 'unknown' THEN 2 WHEN 'dormant' THEN 3 ELSE 4 END, s.paye_reference`
    )
    .all(clientId, onlyId, onlyId) as SchemeRow[]
  const years = db.prepare('SELECT * FROM payroll_scheme_years WHERE scheme_id = ? ORDER BY tax_year DESC')
  return schemes.map((s) => toScheme(s, (years.all(s.id) as YearRow[]).map(toYear)))
}

function linksOf(db: Db, actor: Actor, clientId: number, onlyId: number | null = null): ClientLink[] {
  const rows = db
    .prepare('SELECT * FROM client_links WHERE (from_client_id = ? OR to_client_id = ?) AND (? IS NULL OR id = ?) ORDER BY id')
    .all(clientId, clientId, onlyId, onlyId) as LinkRow[]
  const other = db.prepare('SELECT id, code, name, status, company_status, assigned_to FROM clients WHERE id = ?')
  const seesAll = roleAtLeast(actor.role, 'manager')
  return rows.map((r) => {
    const direction = r.from_client_id === clientId ? 'outgoing' : 'incoming'
    const o = other.get(direction === 'outgoing' ? r.to_client_id : r.from_client_id) as {
      id: number
      code: string
      name: string
      status: string
      company_status: string | null
      assigned_to: number | null
    }
    const visible = seesAll || o.assigned_to === actor.id
    const shownName = visible ? o.name : `another client (${o.code})`
    return {
      id: r.id,
      kind: r.kind,
      direction,
      other: { id: o.id, code: o.code, name: visible ? o.name : null, noLonger: noLongerLabel({ status: o.status, companyStatus: o.company_status }) },
      basis: r.basis,
      sentence: linkSentence(r.kind, direction, shownName)
    }
  })
}

const MEMBER_ORDER = `CASE WHEN resigned_on IS NULL THEN 0 ELSE 1 END, CASE kind ${MEMBER_KINDS.map((k, i) => `WHEN '${k}' THEN ${i}`).join(' ')} END, name COLLATE NOCASE`

export function readRegisters(db: Db, actor: Actor, clientId: number): ClientRegisters {
  assertClientAccess(db, actor, clientId)
  const client = clientRowOrNotFound(db, clientId)
  const sa = db.prepare('SELECT * FROM sa_registrations WHERE client_id = ?').get(clientId) as SaRow | undefined
  return {
    payroll: payrollOf(db, clientId),
    pensions: (db.prepare('SELECT * FROM pension_schemes WHERE client_id = ? ORDER BY duties_start_date IS NULL, duties_start_date, id').all(clientId) as PensionRow[]).map(toPension),
    sa: sa ? toSa(sa, client.utr) : null,
    incomeSources: (db.prepare('SELECT * FROM client_income_sources WHERE client_id = ? ORDER BY active DESC, kind, detail').all(clientId) as IncomeRow[]).map(toIncome),
    links: linksOf(db, actor, clientId),
    otherNames: (db.prepare('SELECT * FROM client_other_names WHERE client_id = ? ORDER BY kind, name COLLATE NOCASE').all(clientId) as OtherNameRow[]).map(toOtherName),
    members: (db.prepare(`SELECT * FROM client_members WHERE client_id = ? ORDER BY ${MEMBER_ORDER}`).all(clientId) as MemberRow[]).map(toMember)
  }
}

// ── PAYE schemes and their years ────────────────────────────────────────────

export function savePayrollScheme(db: Db, actor: Actor, req: unknown, now: Date): PayrollScheme {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The PAYE scheme')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : existing<SchemeRow>(db, actor, 'payroll_schemes', id, 'PAYE scheme')
    if (before && before.client_id !== clientId) throw notFound('That PAYE scheme is no longer on this client’s file.')
    const values: Row = {}
    const paye = referenceIf(v, 'payeReference', 'The PAYE reference', checkPayeReference)
    if (!before) refuse(payeReferenceProblem(paye?.value))
    if (paye === null) throw invalid('A PAYE scheme needs its employer PAYE reference. Remove the scheme instead if it no longer applies.', 'payeReference')
    if (paye) values.paye_reference = paye.value
    const ao = referenceIf(v, 'accountsOfficeRef', 'The Accounts Office reference', checkAccountsOfficeReference)
    if (ao !== undefined) values.accounts_office_ref = ao?.value ?? null
    const frequency = oneOfOrNull(v, 'frequency', PAYROLL_FREQUENCIES, 'How often they pay')
    if (frequency !== undefined) values.frequency = frequency
    if (!before || has(v, 'status')) values.status = oneOf(v.status ?? 'running', PAYROLL_STATUSES, 'status', 'Where the scheme stands')
    if (has(v, 'payrollContactId')) {
      const contactId = v.payrollContactId === null || v.payrollContactId === '' ? null : requiredId(v.payrollContactId, 'payrollContactId', 'The payroll contact')
      if (contactId !== null && !db.prepare('SELECT 1 FROM client_contacts WHERE id = ? AND client_id = ?').get(contactId, clientId)) {
        throw invalid('Choose one of this client’s contacts for payroll.', 'payrollContactId')
      }
      values.payroll_contact_id = contactId
    }
    if (has(v, 'cisContractor')) values.cis_contractor = v.cisContractor === true || v.cisContractor === 1 ? 1 : 0
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    if (values.paye_reference !== undefined) {
      const clash = db.prepare('SELECT 1 FROM payroll_schemes WHERE client_id = ? AND upper(paye_reference) = upper(?) AND id IS NOT ?').get(clientId, values.paye_reference, id)
      if (clash) throw conflict(`This client already has PAYE scheme ${String(values.paye_reference)}.`, 'payeReference')
    }
    const out = persist(
      db,
      actor,
      { table: 'payroll_schemes', entity: 'payroll_scheme', register: 'payroll', action: 'clients.savePayrollScheme', clientId, summary: (a, isNew) => `${isNew ? 'Added' : 'Changed'} PAYE scheme ${String(a.paye_reference)}` },
      before as unknown as Row | null,
      values,
      now
    )
    const schemeId = out?.id ?? before!.id
    const scheme = payrollOf(db, clientId, schemeId)[0]
    if (out) {
      const place = (field: string, what: string) => ({ entity: 'payroll_scheme' as const, entityId: schemeId, field, clientId, what })
      if (paye && 'paye_reference' in (out.before ? onlyChanged(out.before, values) : values)) {
        settleReference(db, place('paye_reference', `The PAYE reference of scheme ${scheme.payeReference}`), paye, actor.id, now)
      }
      if (ao !== undefined) settleReference(db, place('accounts_office_ref', `The Accounts Office reference of PAYE scheme ${scheme.payeReference}`), ao, actor.id, now)
      if (paye?.verdict === 'valid') fillClientReference(db, actor, clientId, 'paye_ref', paye.value, 'PAYE reference from its payroll scheme', now)
      if (ao?.verdict === 'valid') fillClientReference(db, actor, clientId, 'accounts_office_ref', ao.value, 'Accounts Office reference from its payroll scheme', now)
    }
    return scheme
  })()
}

export function removePayrollScheme(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = existing<SchemeRow>(db, actor, 'payroll_schemes', id, 'PAYE scheme')
    const years = (db.prepare('SELECT count(*) AS n FROM payroll_scheme_years WHERE scheme_id = ?').get(id) as { n: number }).n
    removeRow(
      db,
      actor,
      { table: 'payroll_schemes', entity: 'payroll_scheme', register: 'payroll', action: 'clients.removePayrollScheme', summary: `Removed PAYE scheme ${row.paye_reference}`, issues: 'payroll_scheme' },
      row as unknown as Row & { id: number; client_id: number },
      now,
      { tax_years: years }
    )
  })()
}

function schemeOf(db: Db, actor: Actor, schemeId: number): SchemeRow {
  return existing<SchemeRow>(db, actor, 'payroll_schemes', schemeId, 'PAYE scheme')
}

export function savePayrollYear(db: Db, actor: Actor, req: unknown, now: Date): PayrollYear {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The tax year')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : (db.prepare('SELECT * FROM payroll_scheme_years WHERE id = ?').get(id) as YearRow | undefined) ?? null
    if (id !== null && !before) throw notFound('That tax year is no longer on the scheme.')
    const scheme = schemeOf(db, actor, before ? before.scheme_id : requiredId(body.schemeId, 'schemeId', 'The PAYE scheme'))
    const values: Row = {}
    const year = taxYearIf(v, 'taxYear', 'The tax year')
    // A new line needs its year; an existing one can leave it as it is, but not clear it.
    if (!before || year === null) refuse(taxYearProblem(year))
    if (year) {
      const clash = db.prepare('SELECT 1 FROM payroll_scheme_years WHERE scheme_id = ? AND tax_year = ? AND id IS NOT ?').get(scheme.id, year, id)
      if (clash) throw conflict(`This scheme already has a line for ${year}.`, 'taxYear')
      values.tax_year = year
    }
    const employees = countIf(v, 'employees', 'The number of employees')
    if (employees !== undefined) values.employees = employees
    const subs = countIf(v, 'cisSubcontractors', 'The number of CIS subcontractors')
    if (subs !== undefined) values.cis_subcontractors = subs
    const rti = oneOfOrNull(v, 'rtiStatus', RTI_STATUSES, 'The RTI submissions')
    if (rti !== undefined) values.rti_status = rti
    const file = textIf(v, 'payrollFile', 'Where the payroll is kept', CLIENT_LIMITS.text)
    if (file !== undefined) values.payroll_file = file
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    const changes = before ? onlyChanged(before as unknown as Row, values) : values
    if (before && Object.keys(changes).length === 0) return toYear(before)
    const rowId = before ? before.id : insertRow(db, 'payroll_scheme_years', { ...values, scheme_id: scheme.id }, actor, now)
    if (before) updateRow(db, 'payroll_scheme_years', rowId, changes, actor, now)
    const after = db.prepare('SELECT * FROM payroll_scheme_years WHERE id = ?').get(rowId) as YearRow
    auditChange(
      db,
      actor,
      {
        action: 'clients.savePayrollYear',
        entity: 'payroll_scheme_year',
        entityId: rowId,
        clientId: scheme.client_id,
        summary: `${before ? 'Changed' : 'Added'} ${after.tax_year} on PAYE scheme ${scheme.paye_reference}`,
        before: before as unknown as Row | null,
        after: after as unknown as Row
      },
      now
    )
    announceClientChange(db, { kind: 'registers', clientId: scheme.client_id, register: 'payroll', id: scheme.id }, { actor, now })
    return toYear(after)
  })()
}

export function removePayrollYear(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM payroll_scheme_years WHERE id = ?').get(id) as YearRow | undefined
    if (!row) throw notFound('That tax year is no longer on the scheme.')
    const scheme = schemeOf(db, actor, row.scheme_id)
    db.prepare('DELETE FROM payroll_scheme_years WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'clients.removePayrollYear',
        entity: 'payroll_scheme_year',
        entityId: id,
        clientId: scheme.client_id,
        summary: `Removed ${row.tax_year} from PAYE scheme ${scheme.paye_reference}`,
        before: row
      },
      now
    )
    announceClientChange(db, { kind: 'registers', clientId: scheme.client_id, register: 'payroll', id: scheme.id }, { actor, now })
  })()
}

// ── Workplace pensions ──────────────────────────────────────────────────────

export function savePension(db: Db, actor: Actor, req: unknown, now: Date): PensionScheme {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The workplace pension')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : existing<PensionRow>(db, actor, 'pension_schemes', id, 'workplace pension')
    if (before && before.client_id !== clientId) throw notFound('That workplace pension is no longer on this client’s file.')
    const values: Row = {}
    const provider = textIf(v, 'provider', 'The provider', CLIENT_LIMITS.text)
    if (provider !== undefined) values.provider = provider
    const letter = referenceIf(v, 'letterCode', 'The letter code', checkLetterCode)
    if (letter !== undefined) {
      values.letter_code = letter?.value ?? null
      if (letter) {
        const other = db
          .prepare('SELECT p.client_id, c.name, c.code, c.assigned_to FROM pension_schemes p JOIN clients c ON c.id = p.client_id WHERE p.letter_code = ? AND p.id IS NOT ?')
          .get(letter.value, id) as { client_id: number; name: string; code: string; assigned_to: number | null } | undefined
        if (other) {
          const whose = other.client_id === clientId ? 'another of this client’s pensions' : roleAtLeast(actor.role, 'manager') || other.assigned_to === actor.id ? `${other.name} (${other.code})` : 'another client'
          throw conflict(`That letter code is already recorded for ${whose}. Each employer has its own letter code.`, 'letterCode')
        }
      }
    }
    if (has(v, 'dutiesStartDate')) values.duties_start_date = optionalDate(v.dutiesStartDate, 'dutiesStartDate', 'The duties start date')
    const declared = pastDateIf(v, 'declarationDate', 'The declaration date', now)
    if (declared !== undefined) values.declaration_date = declared
    const status = oneOfOrNull(v, 'declarationStatus', DECLARATION_STATUSES, 'The declaration')
    if (status !== undefined) values.declaration_status = status
    const paid = pastDateIf(v, 'lastPaymentDate', 'The last payment date', now)
    if (paid !== undefined) values.last_payment_date = paid
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    const out = persist(
      db,
      actor,
      {
        table: 'pension_schemes',
        entity: 'pension_scheme',
        register: 'pensions',
        action: 'clients.savePension',
        clientId,
        summary: (a, isNew) => `${isNew ? 'Added' : 'Changed'} the workplace pension${a.provider ? ` with ${String(a.provider)}` : ''}`
      },
      before as unknown as Row | null,
      values,
      now
    )
    const rowId = out?.id ?? before!.id
    if (out && letter !== undefined) settleReference(db, { entity: 'pension_scheme', entityId: rowId, field: 'letter_code', clientId, what: 'The Pensions Regulator letter code' }, letter, actor.id, now)
    return toPension(db.prepare('SELECT * FROM pension_schemes WHERE id = ?').get(rowId) as PensionRow)
  })()
}

export function removePension(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = existing<PensionRow>(db, actor, 'pension_schemes', id, 'workplace pension')
    removeRow(
      db,
      actor,
      { table: 'pension_schemes', entity: 'pension_scheme', register: 'pensions', action: 'clients.removePension', summary: `Removed the workplace pension${row.provider ? ` with ${row.provider}` : ''}`, issues: 'pension_scheme' },
      row as unknown as Row & { id: number; client_id: number },
      now
    )
  })()
}

// ── Self Assessment ─────────────────────────────────────────────────────────

export function saveSaRegistration(db: Db, actor: Actor, req: unknown, now: Date): SaRegistration {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const v = record(body.values)
  return db.transaction(() => {
    const before = (db.prepare('SELECT * FROM sa_registrations WHERE client_id = ?').get(clientId) as SaRow | undefined) ?? null
    const values: Row = {}
    const utr = referenceIf(v, 'utr', 'The UTR', checkUtr)
    if (utr !== undefined) values.utr = utr?.value ?? null
    if (!before || has(v, 'status')) values.status = oneOf(v.status ?? 'registered', SA_STATUSES, 'status', 'Where the registration stands')
    const registered = pastDateIf(v, 'registeredOn', 'The date registered', now)
    if (registered !== undefined) values.registered_on = registered
    const trade = textIf(v, 'businessDescription', 'What the business does', CLIENT_LIMITS.text)
    if (trade !== undefined) values.business_description = trade
    if (has(v, 'filingRoutes')) {
      const list = v.filingRoutes
      if (list !== null && !Array.isArray(list)) throw invalid('Choose how the return is filed from the list.', 'filingRoutes')
      const keys = [...new Set((list ?? []) as unknown[])]
      for (const k of keys) if (!(FILING_ROUTES as readonly unknown[]).includes(k)) throw invalid('Choose how the return is filed from the list.', 'filingRoutes')
      values.filing_routes = JSON.stringify(FILING_ROUTES.filter((r) => keys.includes(r)))
    }
    const first = taxYearIf(v, 'firstYearOnFile', 'The first year on file')
    if (first !== undefined) values.first_year_on_file = first
    const last = taxYearIf(v, 'lastYearOnFile', 'The last year on file')
    if (last !== undefined) values.last_year_on_file = last
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    const will = (k: keyof SaRow): unknown => (k in values ? values[k] : (before?.[k] ?? null))
    const f = will('first_year_on_file')
    const l = will('last_year_on_file')
    if (typeof f === 'string' && typeof l === 'string' && l < f) throw invalid('The last year on file is before the first.', 'lastYearOnFile')
    const out = persist(
      db,
      actor,
      { table: 'sa_registrations', entity: 'sa_registration', register: 'selfAssessment', action: 'clients.saveSaRegistration', clientId, summary: (_a, isNew) => `${isNew ? 'Added' : 'Changed'} the Self Assessment registration` },
      before as unknown as Row | null,
      values,
      now
    )
    const after = db.prepare('SELECT * FROM sa_registrations WHERE client_id = ?').get(clientId) as SaRow
    if (out && utr !== undefined) settleReference(db, { entity: 'sa_registration', entityId: after.id, field: 'utr', clientId, what: 'The UTR of the Self Assessment registration' }, utr, actor.id, now)
    if (out && utr?.verdict === 'valid') fillClientReference(db, actor, clientId, 'utr', utr.value, 'UTR from its Self Assessment registration', now)
    return toSa(after, clientRowOrNotFound(db, clientId).utr)
  })()
}

export function removeSaRegistration(db: Db, actor: Actor, req: unknown, now: Date): void {
  const clientId = clientIdOf(record(req))
  assertClientAccess(db, actor, clientId)
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM sa_registrations WHERE client_id = ?').get(clientId) as SaRow | undefined
    if (!row) throw notFound('This client has no Self Assessment registration on file.')
    removeRow(
      db,
      actor,
      { table: 'sa_registrations', entity: 'sa_registration', register: 'selfAssessment', action: 'clients.removeSaRegistration', summary: 'Removed the Self Assessment registration', issues: 'sa_registration' },
      row as unknown as Row & { id: number; client_id: number },
      now
    )
  })()
}

export function saveIncomeSource(db: Db, actor: Actor, req: unknown, now: Date): IncomeSource {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The source of income')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : existing<IncomeRow>(db, actor, 'client_income_sources', id, 'source of income')
    if (before && before.client_id !== clientId) throw notFound('That source of income is no longer on this client’s file.')
    const values: Row = {}
    if (!before || has(v, 'kind')) values.kind = oneOf(v.kind, INCOME_SOURCE_KINDS, 'kind', 'The kind of income')
    if (!before || has(v, 'detail')) values.detail = textIf(v, 'detail', 'The detail', CLIENT_LIMITS.text) ?? ''
    if (has(v, 'active')) values.active = v.active === true || v.active === 1 ? 1 : 0
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    const will = (k: keyof IncomeRow): unknown => (k in values ? values[k] : (before?.[k] ?? null))
    const clash = db.prepare('SELECT 1 FROM client_income_sources WHERE client_id = ? AND kind = ? AND detail = ? AND id IS NOT ?').get(clientId, will('kind'), will('detail') ?? '', id)
    if (clash) throw conflict('This client already has that source of income.', 'detail')
    const out = persist(
      db,
      actor,
      {
        table: 'client_income_sources',
        entity: 'income_source',
        register: 'incomeSources',
        action: 'clients.saveIncomeSource',
        clientId,
        summary: (a, isNew) => `${isNew ? 'Added' : 'Changed'} the source of income ${INCOME_SOURCE_LABELS[a.kind as IncomeSourceKind]}${a.detail ? `: ${String(a.detail)}` : ''}`
      },
      before as unknown as Row | null,
      values,
      now
    )
    return toIncome(db.prepare('SELECT * FROM client_income_sources WHERE id = ?').get(out?.id ?? before!.id) as IncomeRow)
  })()
}

export function removeIncomeSource(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = existing<IncomeRow>(db, actor, 'client_income_sources', id, 'source of income')
    removeRow(
      db,
      actor,
      {
        table: 'client_income_sources',
        entity: 'income_source',
        register: 'incomeSources',
        action: 'clients.removeIncomeSource',
        summary: `Removed the source of income ${INCOME_SOURCE_LABELS[row.kind]}${row.detail ? `: ${row.detail}` : ''}`
      },
      row as unknown as Row & { id: number; client_id: number },
      now
    )
  })()
}

// ── Links between clients ───────────────────────────────────────────────────

export function saveLink(db: Db, actor: Actor, req: unknown, now: Date): ClientLink {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The link')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : ((db.prepare('SELECT * FROM client_links WHERE id = ?').get(id) as LinkRow | undefined) ?? null)
    if (id !== null && !before) throw notFound('That link is no longer on the client’s file.')
    if (before && before.from_client_id !== clientId && before.to_client_id !== clientId) throw notFound('That link isn’t on this client’s file.')
    const wasOutgoing = before ? before.from_client_id === clientId : true
    const otherBefore = before ? (wasOutgoing ? before.to_client_id : before.from_client_id) : null
    const chosen = has(v, 'otherClientId') ? requiredId(v.otherClientId, 'otherClientId', 'The other client') : otherBefore
    const other = required(chosen, otherClientProblem(chosen))
    if (other === clientId) throw invalid('A client can’t be linked to itself.', 'otherClientId')
    assertClientAccess(db, actor, other)
    const kindChosen = (has(v, 'kind') ? oneOf(v.kind, LINK_KINDS, 'kind', 'How they are linked') : before?.kind) as LinkKind | undefined
    const kind = required(kindChosen, linkKindProblem(kindChosen))
    const direction = has(v, 'direction') ? oneOf(v.direction, ['outgoing', 'incoming'] as const, 'direction', 'Which way round') : wasOutgoing ? 'outgoing' : 'incoming'
    const outgoing = SYMMETRIC_LINKS.has(kind) ? true : direction === 'outgoing'
    const values: Row = { from_client_id: outgoing ? clientId : other, to_client_id: outgoing ? other : clientId, kind }
    const basis = textIf(v, 'basis', 'How we know', CLIENT_LIMITS.text)
    if (basis !== undefined) values.basis = basis
    const same = db.prepare('SELECT 1 FROM client_links WHERE from_client_id = ? AND to_client_id = ? AND kind = ? AND id IS NOT ?')
    if (same.get(values.from_client_id, values.to_client_id, kind, id) || (SYMMETRIC_LINKS.has(kind) && same.get(values.to_client_id, values.from_client_id, kind, id))) {
      throw conflict('These two clients are already linked that way.', 'kind')
    }
    const changes = before ? onlyChanged(before as unknown as Row, values) : values
    if (before && Object.keys(changes).length === 0) return linksOf(db, actor, clientId, before.id)[0]
    const rowId = before ? before.id : insertRow(db, 'client_links', values, actor, now)
    if (before) updateRow(db, 'client_links', rowId, changes, actor, now)
    const after = db.prepare('SELECT * FROM client_links WHERE id = ?').get(rowId) as Row
    const link = linksOf(db, actor, clientId, rowId)[0]
    auditChange(
      db,
      actor,
      {
        action: 'clients.saveLink',
        entity: 'client_link',
        entityId: rowId,
        clientId,
        summary: `${before ? 'Changed the link' : 'Linked'}: ${link.sentence} (${LINK_KIND_LABELS[kind]})`,
        before: before as unknown as Row | null,
        after
      },
      now
    )
    for (const c of new Set([clientId, other, ...(otherBefore !== null ? [otherBefore] : [])])) {
      announceClientChange(db, { kind: 'registers', clientId: c, register: 'links', id: rowId }, { actor, now })
    }
    return link
  })()
}

/** Removes a link, from either of its two clients' files. */
export function removeLink(db: Db, actor: Actor, req: unknown, now: Date): void {
  const body = record(req)
  const clientId = clientIdOf(body)
  const id = requiredId(body.id, 'id', 'The link')
  assertClientAccess(db, actor, clientId)
  db.transaction(() => {
    const row = db.prepare('SELECT * FROM client_links WHERE id = ?').get(id) as LinkRow | undefined
    if (!row) throw notFound('That link is no longer on the client’s file.')
    if (row.from_client_id !== clientId && row.to_client_id !== clientId) throw notFound('That link isn’t on this client’s file.')
    assertClientAccess(db, actor, row.from_client_id)
    assertClientAccess(db, actor, row.to_client_id)
    const sentence = linksOf(db, actor, clientId, id)[0]?.sentence ?? LINK_KIND_LABELS[row.kind]
    db.prepare('DELETE FROM client_links WHERE id = ?').run(id)
    recordChange(db, actor, { action: 'clients.removeLink', entity: 'client_link', entityId: id, clientId, summary: `Removed the link: ${sentence}`, before: row }, now)
    for (const c of [row.from_client_id, row.to_client_id]) announceClientChange(db, { kind: 'registers', clientId: c, register: 'links', id, removed: true }, { actor, now })
  })()
}

// ── Other names ─────────────────────────────────────────────────────────────

export function saveOtherName(db: Db, actor: Actor, req: unknown, now: Date): OtherName {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The other name')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : existing<OtherNameRow>(db, actor, 'client_other_names', id, 'other name')
    if (before && before.client_id !== clientId) throw notFound('That name is no longer on this client’s file.')
    const values: Row = {}
    if (!before || has(v, 'name')) {
      const name = requiredText(v.name, 'name', 'The other name', { max: CLIENT_LIMITS.name })
      const key = nameKey(name)
      if (!key) throw invalid('Write the other name in letters or digits.', 'name')
      const own = clientRowOrNotFound(db, clientId)
      if (nameKey(own.name) === key) throw invalid('That’s the client’s own name.', 'name')
      const clash = db.prepare('SELECT 1 FROM client_other_names WHERE client_id = ? AND name_key = ? AND id IS NOT ?').get(clientId, key, id)
      if (clash) throw conflict('This client already has that name.', 'name')
      values.name = name
      values.name_key = key
    }
    if (!before || has(v, 'kind')) values.kind = oneOf(v.kind ?? 'also_known_as', OTHER_NAME_KINDS, 'kind', 'What kind of name it is')
    const out = persist(
      db,
      actor,
      { table: 'client_other_names', entity: 'other_name', register: 'otherNames', action: 'clients.saveOtherName', clientId, summary: (a, isNew) => `${isNew ? 'Added' : 'Changed'} the other name ${String(a.name)}` },
      before as unknown as Row | null,
      values,
      now
    )
    return toOtherName(db.prepare('SELECT * FROM client_other_names WHERE id = ?').get(out?.id ?? before!.id) as OtherNameRow)
  })()
}

export function removeOtherName(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = existing<OtherNameRow>(db, actor, 'client_other_names', id, 'other name')
    removeRow(
      db,
      actor,
      { table: 'client_other_names', entity: 'other_name', register: 'otherNames', action: 'clients.removeOtherName', summary: `Removed the other name ${row.name}` },
      row as unknown as Row & { id: number; client_id: number },
      now
    )
  })()
}

// ── Partners, members, trustees ─────────────────────────────────────────────

export function saveMember(db: Db, actor: Actor, req: unknown, now: Date): ClientMember {
  const body = record(req)
  const clientId = clientIdOf(body)
  assertClientAccess(db, actor, clientId)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The person')
  const v = record(body.values)
  return db.transaction(() => {
    const before = id === null ? null : existing<MemberRow>(db, actor, 'client_members', id, 'person')
    if (before && before.client_id !== clientId) throw notFound('That person is no longer on this client’s register.')
    const values: Row = {}
    if (!before || has(v, 'kind')) values.kind = oneOf(v.kind, MEMBER_KINDS, 'kind', 'Their role')
    if (!before || has(v, 'name')) values.name = requiredText(v.name, 'name', 'Their name', { max: CLIENT_LIMITS.name })
    const utr = referenceIf(v, 'utr', 'Their UTR', checkUtr)
    if (utr !== undefined) values.utr = utr?.value ?? null
    let nino = referenceIf(v, 'nino', 'Their NI number', checkNino)
    if (nino !== undefined) {
      const was = before ? memberNinoCheck(before) : null
      // The same NI number sent again isn't a change (the sealed text differs every time).
      if (nino && was && was.value === nino.value) nino = undefined
      else values.nino_enc = nino ? encryptField(nino.value, SEALED.memberNino) : null
    }
    const dob = pastDateIf(v, 'dateOfBirth', 'Their date of birth', now)
    if (dob !== undefined) values.date_of_birth = dob
    if (has(v, 'sharePercent')) {
      const share = v.sharePercent
      if (share === null || share === '') values.share_basis_points = null
      else {
        const n = typeof share === 'number' ? share : Number(String(share).replace('%', '').trim())
        if (!Number.isFinite(n) || n < 0 || n > 100) throw invalid('Their share is a percentage from 0 to 100.', 'sharePercent')
        if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) throw invalid('Give their share to at most two decimal places.', 'sharePercent')
        values.share_basis_points = Math.round(n * 100)
      }
    }
    // A capital account can't be below zero (OD-9). One saved below zero before the rule is kept as it is, so the
    // person's other details can still be saved, and it isn't written again (persist() writes only what changed);
    // changing it to another amount below zero is refused.
    const capital = penceIf(v, 'capitalPence', 'Their capital account', true)
    if (capital !== undefined && capital !== null && capital < 0 && capital !== before?.capital_pence) throw invalid('Their capital account can’t be below zero.', 'capitalPence')
    if (capital !== undefined) values.capital_pence = capital
    const appointed = has(v, 'appointedOn') ? optionalDate(v.appointedOn, 'appointedOn', 'The date appointed') : undefined
    if (appointed !== undefined) values.appointed_on = appointed
    const resigned = pastDateIf(v, 'resignedOn', 'The date they left', now)
    if (resigned !== undefined) values.resigned_on = resigned
    const will = (k: keyof MemberRow): unknown => (k in values ? values[k] : (before?.[k] ?? null))
    const a = will('appointed_on')
    const r = will('resigned_on')
    if (typeof a === 'string' && typeof r === 'string' && r < a) throw invalid('The date they left is before the date they were appointed.', 'resignedOn')
    const email = textIf(v, 'email', 'Their email address', CLIENT_LIMITS.email)
    if (email !== undefined) {
      const problem = emailProblem(email)
      if (problem) throw invalid(problem, 'email')
      values.email = email
    }
    const phone = textIf(v, 'phone', 'Their phone number', CLIENT_LIMITS.phone)
    if (phone !== undefined) {
      const problem = phoneProblem(phone)
      if (problem) throw invalid(problem, 'phone')
      values.phone = phone
    }
    const notes = textIf(v, 'notes', 'The notes', CLIENT_LIMITS.notes)
    if (notes !== undefined) values.notes = notes
    const out = persist(
      db,
      actor,
      {
        table: 'client_members',
        entity: 'client_member',
        register: 'members',
        action: 'clients.saveMember',
        clientId,
        summary: (row, isNew) => `${isNew ? 'Added' : 'Changed'} ${String(row.name)} (${MEMBER_KIND_LABELS[row.kind as MemberKind].toLowerCase()})`
      },
      before as unknown as Row | null,
      values,
      now
    )
    const rowId = out?.id ?? before!.id
    if (out) {
      const after = out.after as unknown as MemberRow
      const place = (field: string, what: string) => ({ entity: 'client_member' as const, entityId: rowId, field, clientId, what: `${what} of ${after.name}` })
      if (utr !== undefined) settleReference(db, place('utr', 'The UTR'), utr, actor.id, now)
      if (nino !== undefined) settleReference(db, place('nino_enc', 'The NI number'), nino, actor.id, now)
    }
    return toMember(db.prepare('SELECT * FROM client_members WHERE id = ?').get(rowId) as MemberRow)
  })()
}

export function removeMember(db: Db, actor: Actor, id: number, now: Date): void {
  db.transaction(() => {
    const row = existing<MemberRow>(db, actor, 'client_members', id, 'person')
    removeRow(
      db,
      actor,
      { table: 'client_members', entity: 'client_member', register: 'members', action: 'clients.removeMember', summary: `Removed ${row.name} from the register`, issues: 'client_member' },
      row as unknown as Row & { id: number; client_id: number },
      now
    )
  })()
}
