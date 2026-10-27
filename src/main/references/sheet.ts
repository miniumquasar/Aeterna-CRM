/**
 * The client's reference sheet (everything the References tab shows in one
 * read) and "whose reference is this?": a number typed into Go to… finds
 * the client (or the practice) it belongs to, compared after tidying so
 * 'GB 123 4567 82' finds GB123456782. Owned by the references domain.
 */
import type { ClientType, ReferenceNote } from '@shared/contracts/clients'
import { LOOKUP_MIN_LENGTH, type ClientReferenceSheet, type CoreReference, type DerivedReference, type ReferenceMatch } from '@shared/contracts/references'
import { noLongerLabel } from '@shared/domain/client-status'
import { todayInLondon } from '@shared/domain/dates'
import { referenceTypeOf } from '@shared/domain/reference-types'
import {
  checkAccountsOfficeReference,
  checkCharityNumber,
  checkCompanyNumber,
  checkLetterCode,
  checkPayeReference,
  checkUtr,
  checkVatNumber,
  compactReference,
  formatAccountsOfficeReference,
  formatUtr,
  formatVatNumber,
  selfAssessmentPaymentReference,
  type ReferenceResult
} from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../access/policy'
import type { Db } from '../db/connection'
import { notFound } from '../ipc/errors'
import { optionalInteger, optionalText, record } from '../ipc/input'
import { clientAuthorisations } from './authorisations'
import { inSentence, noteOf } from './common'
import { clientIdentifiers } from './identifiers'
import { activeConsent, clientLogins, consentHistory, vaultStatus } from './vault'

interface ClientRow {
  id: number
  code: string
  name: string
  type: ClientType
  status: string
  company_status: string | null
  company_number: string | null
  utr: string | null
  ct_utr: string | null
  nino_enc: string | null
  vat_number: string | null
  paye_ref: string | null
  accounts_office_ref: string | null
  ch_auth_code_enc: string | null
  charity_number: string | null
}

const COMPANY_LIKE = new Set<ClientType>(['company', 'llp', 'charity'])
const PERSON = new Set<ClientType>(['individual', 'sole_trader'])

function utrLabel(type: ClientType): string {
  if (PERSON.has(type)) return 'Self Assessment UTR'
  if (type === 'partnership' || type === 'llp') return 'Partnership UTR'
  if (type === 'trust') return 'Trust UTR'
  return 'UTR'
}

const note = (value: string | null, check: (raw: string) => ReferenceResult): ReferenceNote | null => (value ? noteOf(check(value)) : null)

/** The references on the client record and in its registers, in the order the tab lists them. */
export function coreReferences(db: Db, c: ClientRow): CoreReference[] {
  const out: CoreReference[] = []
  const company = COMPANY_LIKE.has(c.type)
  const add = (key: string, label: string, value: string | null, display: ((v: string) => string) | null, check: ((raw: string) => ReferenceResult) | null, source = 'Client record'): void => {
    out.push({ key, label, value, display: value ? (display ? display(value) : value) : null, sealed: null, source, note: check ? note(value, check) : null })
  }
  if (company) add('companyNumber', 'Company number', c.company_number, null, checkCompanyNumber)
  if (!company || c.utr) add('utr', utrLabel(c.type), c.utr, formatUtr, checkUtr)
  if (c.type === 'company' || c.type === 'charity' || c.ct_utr) add('ctUtr', 'Corporation Tax UTR', c.ct_utr, formatUtr, checkUtr)
  if (PERSON.has(c.type) || c.nino_enc) {
    out.push({ key: 'nino', label: 'National Insurance number', value: null, display: null, sealed: { kind: 'client', id: c.id, field: 'nino', set: c.nino_enc !== null }, source: 'Client record', note: null })
  }
  add('vatNumber', 'VAT number', c.vat_number, formatVatNumber, checkVatNumber)
  add('payeRef', 'Employer PAYE reference', c.paye_ref, null, checkPayeReference)
  add('accountsOfficeRef', 'Accounts Office reference', c.accounts_office_ref, formatAccountsOfficeReference, checkAccountsOfficeReference)
  if (company || c.ch_auth_code_enc) {
    out.push({ key: 'chAuthCode', label: 'Companies House authentication code', value: null, display: null, sealed: { kind: 'client', id: c.id, field: 'chAuthCode', set: c.ch_auth_code_enc !== null }, source: 'Client record', note: null })
  }
  if (c.type === 'charity' || c.charity_number) add('charityNumber', 'Charity number', c.charity_number, null, checkCharityNumber)

  const schemes = db.prepare('SELECT id, paye_reference, accounts_office_ref FROM payroll_schemes WHERE client_id = ? ORDER BY id').all(c.id) as Array<{ id: number; paye_reference: string; accounts_office_ref: string | null }>
  for (const s of schemes) {
    if (s.paye_reference && s.paye_reference !== c.paye_ref) add(`payroll:${s.id}:paye`, 'PAYE reference (payroll scheme)', s.paye_reference, null, checkPayeReference, 'Payroll register')
    if (s.accounts_office_ref && s.accounts_office_ref !== c.accounts_office_ref) add(`payroll:${s.id}:aor`, 'Accounts Office reference (payroll scheme)', s.accounts_office_ref, formatAccountsOfficeReference, checkAccountsOfficeReference, 'Payroll register')
  }
  const pensions = db.prepare("SELECT id, provider, letter_code FROM pension_schemes WHERE client_id = ? AND letter_code IS NOT NULL AND letter_code <> '' ORDER BY id").all(c.id) as Array<{ id: number; provider: string | null; letter_code: string }>
  for (const p of pensions) add(`pension:${p.id}`, `Pensions Regulator letter code${p.provider ? ` (${p.provider})` : ''}`, p.letter_code, null, checkLetterCode, 'Pension register')
  const sa = db.prepare('SELECT utr FROM sa_registrations WHERE client_id = ?').get(c.id) as { utr: string | null } | undefined
  if (sa?.utr && sa.utr !== c.utr) add('sa:utr', 'Self Assessment UTR (registration)', sa.utr, formatUtr, checkUtr, 'Self Assessment register')
  if (company) {
    // How many of the people who must verify their identity have a Companies House personal code on their contact record.
    const codes = db
      .prepare(
        `SELECT count(*) AS people, sum(CASE WHEN ch_personal_code IS NOT NULL AND ch_personal_code <> '' THEN 1 ELSE 0 END) AS coded
         FROM client_contacts WHERE client_id = ? AND (role IN ('director', 'psc', 'member') OR (ch_personal_code IS NOT NULL AND ch_personal_code <> ''))`
      )
      .get(c.id) as { people: number; coded: number | null }
    out.push({ key: 'personalCodes', label: 'Companies House personal codes', value: codes.people ? `${codes.coded ?? 0} of ${codes.people} people` : null, display: codes.people ? `${codes.coded ?? 0} of ${codes.people} people` : null, sealed: null, source: 'Contacts', note: null })
  }
  return out
}

export function clientReferenceSheet(db: Db, actor: Actor, clientId: number, now: Date): ClientReferenceSheet {
  assertClientAccess(db, actor, clientId)
  const c = db
    .prepare('SELECT id, code, name, type, status, company_status, company_number, utr, ct_utr, nino_enc, vat_number, paye_ref, accounts_office_ref, ch_auth_code_enc, charity_number FROM clients WHERE id = ?')
    .get(clientId) as ClientRow | undefined
  if (!c) throw notFound('That client no longer exists.')
  const derived: DerivedReference[] = []
  const sa = selfAssessmentPaymentReference(c.utr)
  if (sa && !COMPANY_LIKE.has(c.type)) derived.push({ label: 'Self Assessment payment reference', value: sa, note: 'The UTR followed by K, for every Self Assessment payment: balancing payments, payments on account and penalties.' })
  const manage = roleAtLeast(actor.role, 'manager')
  return {
    client: { id: c.id, code: c.code, name: c.name, type: c.type, noLonger: noLongerLabel({ status: c.status, companyStatus: c.company_status }) },
    today: todayInLondon(now),
    core: coreReferences(db, c),
    derived,
    identifiers: clientIdentifiers(db, clientId),
    authorisations: clientAuthorisations(db, clientId, now),
    consent: { active: activeConsent(db, clientId), history: consentHistory(db, clientId) },
    logins: clientLogins(db, clientId),
    vault: vaultStatus(db, actor, now),
    can: { edit: true, manage }
  }
}

// ── Whose reference is this? ────────────────────────────────────────────────

interface ClientHit {
  id: number
  code: string
  name: string
  type: ClientType
  status: string
  company_status: string | null
}

const owner = (c: ClientHit): ReferenceMatch['owner'] => ({ kind: 'client', id: c.id, code: c.code, name: c.name, type: c.type, noLonger: noLongerLabel({ status: c.status, companyStatus: c.company_status }) })

/** Letters and digits only, upper case, the GB prefix of a VAT number dropped. */
const squash = (v: string): string => compactReference(v).replace(/\//g, '')
const sqlSquash = (column: string): string => `REPLACE(REPLACE(REPLACE(REPLACE(UPPER(${column}), ' ', ''), '-', ''), '.', ''), '/', '')`

const CLIENT_COLUMNS: ReadonlyArray<{ column: string; label: (type: ClientType) => string; display?: (v: string) => string }> = [
  { column: 'company_number', label: () => 'Company number' },
  { column: 'utr', label: utrLabel, display: formatUtr },
  { column: 'ct_utr', label: () => 'Corporation Tax UTR', display: formatUtr },
  { column: 'vat_number', label: () => 'VAT number', display: formatVatNumber },
  { column: 'paye_ref', label: () => 'Employer PAYE reference' },
  { column: 'accounts_office_ref', label: () => 'Accounts Office reference', display: formatAccountsOfficeReference },
  { column: 'charity_number', label: () => 'Charity number' }
]

const FIRM_COLUMNS: ReadonlyArray<{ column: string; label: string; display?: (v: string) => string }> = [
  { column: 'company_number', label: 'Company number' },
  { column: 'vat_number', label: 'VAT number', display: formatVatNumber },
  { column: 'utr', label: 'Corporation Tax UTR', display: formatUtr },
  { column: 'paye_ref', label: 'Employer PAYE reference' }
]

/**
 * Finds whose a reference is: the client record's own columns, the payroll,
 * pension, Self Assessment and members registers, the further references,
 * and the practice's own. Sealed values (NI numbers, codes) are never
 * searched. Staff find only their own clients'.
 */
export function lookupReferences(db: Db, actor: Actor, req: unknown): ReferenceMatch[] {
  const body = record(req)
  const query = optionalText(body.query, 'query', 'The reference', { max: 200 }) ?? ''
  const limit = optionalInteger(body.limit, 'limit', 'The limit', { min: 1, max: 100 }) ?? 20
  const wanted = squash(query)
  if (wanted.length < LOOKUP_MIN_LENGTH) return []
  const vatWanted = wanted.replace(/^GB/, '')
  // A company number typed without its leading zeros still finds the company.
  const companyWanted = /^\d{1,8}$/.test(wanted) ? wanted.padStart(8, '0') : wanted
  const wantedFor = (column: string): string => (column === 'vat_number' ? vatWanted : column === 'company_number' ? companyWanted : wanted)
  const scope = clientScopeSql(actor, 'c')
  const out: ReferenceMatch[] = []
  const seen = new Set<string>()
  const push = (m: ReferenceMatch): void => {
    if (seen.has(m.id) || out.length >= limit) return
    seen.add(m.id)
    out.push(m)
  }

  // The client record's own columns.
  const columnMatch = CLIENT_COLUMNS.map((s) => (s.column === 'vat_number' ? `REPLACE(${sqlSquash(`c.${s.column}`)}, 'GB', '') = ?` : `${sqlSquash(`c.${s.column}`)} = ?`)).join(' OR ')
  const clients = db
    .prepare(`SELECT c.id, c.code, c.name, c.type, c.status, c.company_status, ${CLIENT_COLUMNS.map((s) => `c.${s.column}`).join(', ')} FROM clients c WHERE (${columnMatch}) AND ${scope.sql} ORDER BY c.name COLLATE NOCASE LIMIT 50`)
    .all(...CLIENT_COLUMNS.map((s) => wantedFor(s.column)), ...scope.params) as Array<ClientHit & Record<string, string | null>>
  for (const c of clients) {
    for (const s of CLIENT_COLUMNS) {
      const value = c[s.column]
      if (!value) continue
      const have = s.column === 'vat_number' ? squash(value).replace(/^GB/, '') : squash(value)
      if (have !== wantedFor(s.column)) continue
      push({ id: `client:${c.id}:${s.column}`, owner: owner(c), kindLabel: s.label(c.type), value, display: s.display ? s.display(value) : value, where: 'Client record' })
    }
  }

  const registers: ReadonlyArray<{ table: string; column: string; label: string; where: string; display?: (v: string) => string }> = [
    { table: 'payroll_schemes', column: 'paye_reference', label: 'Employer PAYE reference', where: 'Payroll register' },
    { table: 'payroll_schemes', column: 'accounts_office_ref', label: 'Accounts Office reference', where: 'Payroll register', display: formatAccountsOfficeReference },
    { table: 'pension_schemes', column: 'letter_code', label: 'Pensions Regulator letter code', where: 'Pension register' },
    { table: 'sa_registrations', column: 'utr', label: 'Self Assessment UTR', where: 'Self Assessment register', display: formatUtr },
    { table: 'client_members', column: 'utr', label: 'UTR of a partner, member or trustee', where: 'Partners and trustees', display: formatUtr }
  ]
  for (const r of registers) {
    const rows = db
      .prepare(
        `SELECT c.id, c.code, c.name, c.type, c.status, c.company_status, r.id AS row_id, r.${r.column} AS value${r.table === 'client_members' ? ', r.name AS member_name' : ''}
         FROM ${r.table} r JOIN clients c ON c.id = r.client_id WHERE ${sqlSquash(`r.${r.column}`)} = ? AND ${scope.sql} ORDER BY c.name COLLATE NOCASE LIMIT 20`
      )
      .all(wanted, ...scope.params) as Array<ClientHit & { row_id: number; value: string; member_name?: string }>
    for (const row of rows) {
      push({ id: `${r.table}:${row.row_id}:${r.column}`, owner: owner(row), kindLabel: row.member_name ? `UTR of ${row.member_name}` : r.label, value: row.value, display: r.display ? r.display(row.value) : row.value, where: r.where })
    }
  }

  const identifiers = db
    .prepare(
      `SELECT c.id, c.code, c.name, c.type, c.status, c.company_status, i.id AS row_id, i.kind, i.value, i.context FROM client_identifiers i JOIN clients c ON c.id = i.client_id
       WHERE ${sqlSquash('i.value')} = ? AND ${scope.sql} ORDER BY c.name COLLATE NOCASE LIMIT 20`
    )
    .all(wanted, ...scope.params) as Array<ClientHit & { row_id: number; kind: string; value: string; context: string | null }>
  for (const i of identifiers) {
    const kind = referenceTypeOf(i.kind)
    push({ id: `client_identifier:${i.row_id}`, owner: owner(i), kindLabel: `${kind?.label ?? i.kind}${i.context ? ` · ${i.context}` : ''}`, value: i.value, display: i.value, where: 'Further references' })
  }

  const practice = db.prepare(`SELECT id, kind, value, context FROM practice_identifiers WHERE ${sqlSquash('value')} = ? ORDER BY kind LIMIT 20`).all(wanted) as Array<{ id: number; kind: string; value: string; context: string | null }>
  for (const p of practice) {
    const kind = referenceTypeOf(p.kind)
    push({ id: `practice_identifier:${p.id}`, owner: { kind: 'practice' }, kindLabel: `${kind?.label ?? p.kind}${p.context ? ` · ${p.context}` : ''}`, value: p.value, display: p.value, where: 'Practice details' })
  }
  const firm = db.prepare(`SELECT ${FIRM_COLUMNS.map((f) => f.column).join(', ')} FROM firm WHERE id = 1`).get() as Record<string, string | null> | undefined
  if (firm) {
    for (const f of FIRM_COLUMNS) {
      const value = firm[f.column]
      if (!value) continue
      const have = f.column === 'vat_number' ? squash(value).replace(/^GB/, '') : squash(value)
      if (have === wantedFor(f.column)) push({ id: `firm:${f.column}`, owner: { kind: 'practice' }, kindLabel: `The firm’s ${inSentence(f.label)}`, value, display: f.display ? f.display(value) : value, where: 'Firm details' })
    }
  }
  return out
}
