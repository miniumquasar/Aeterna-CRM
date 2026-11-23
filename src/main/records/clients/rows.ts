/**
 * Reading clients out of the database in the shapes the contract gives the
 * screens. Sealed values never leave here: a record says only whether one
 * is held. Owned by the clients domain.
 */
import {
  CLIENT_REFERENCE_LABELS,
  type Client,
  type ClientReferenceField,
  type ClientType,
  type PersonRef,
  type ReferenceNote,
  type VatScheme,
  type VatStagger,
  type YearEnd
} from '@shared/contracts/clients'
import { isNoLongerStatus, noLongerLabel, type ClientStatus } from '@shared/domain/client-status'
import {
  checkAccountsOfficeReference,
  checkAuthenticationCode,
  checkCharityNumber,
  checkCompanyNumber,
  checkNino,
  checkPayeReference,
  checkUtr,
  checkVatNumber,
  type ReferenceResult
} from '@shared/domain/references'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { decryptField } from '../../security/field-crypto'
import { notFound } from '../../ipc/errors'
import { noteFor } from './reference-issues'

/** The context each sealed column is bound to (field-crypto). The import domain seals with the same. */
export const SEALED = {
  clientNino: 'clients.nino',
  clientAuthCode: 'clients.ch_auth_code',
  memberNino: 'client_members.nino'
} as const

export interface ClientRow {
  id: number
  code: string
  name: string
  trading_name: string | null
  type: ClientType
  status: ClientStatus
  company_number: string | null
  company_status: string | null
  incorporation_date: string | null
  year_end_month: number | null
  year_end_day: number | null
  utr: string | null
  ct_utr: string | null
  nino_enc: string | null
  vat_number: string | null
  vat_stagger: VatStagger | null
  vat_scheme: VatScheme | null
  vat_registered_on: string | null
  mtd_vat: number
  paye_ref: string | null
  accounts_office_ref: string | null
  ch_auth_code_enc: string | null
  email: string | null
  phone: string | null
  address_line1: string | null
  address_line2: string | null
  town: string | null
  county: string | null
  postcode: string | null
  country: string | null
  assigned_to: number | null
  partner_id: number | null
  engagement_letter_on: string | null
  relationship_ended_on: string | null
  ceased_on: string | null
  trading_ceased_on: string | null
  fee_pence: number | null
  notes: string | null
  legacy_ref: string | null
  date_of_birth: string | null
  charity_number: string | null
  website: string | null
  created_at: string
  updated_at: string
  created_by: number | null
  updated_by: number | null
}

export interface ClientRowWithNames extends ClientRow {
  assignee_name: string | null
  partner_name: string | null
  updated_by_name: string | null
}

export const SELECT_CLIENT = `
  SELECT c.*, a.name AS assignee_name, p.name AS partner_name, u.name AS updated_by_name
  FROM clients c
  LEFT JOIN users a ON a.id = c.assigned_to
  LEFT JOIN users p ON p.id = c.partner_id
  LEFT JOIN users u ON u.id = c.updated_by`

export function clientRow(db: Db, id: number): ClientRowWithNames | null {
  return (db.prepare(`${SELECT_CLIENT} WHERE c.id = ?`).get(id) as ClientRowWithNames | undefined) ?? null
}

export function clientRowOrNotFound(db: Db, id: number): ClientRowWithNames {
  const row = clientRow(db, id)
  if (!row) throw notFound('That client no longer exists.')
  return row
}

export const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

export const yearEndOf = (row: { year_end_month: number | null; year_end_day: number | null }): YearEnd | null =>
  row.year_end_month !== null && row.year_end_day !== null ? { month: row.year_end_month, day: row.year_end_day } : null

/** The column for each of the client record's references, and its check. */
export const CLIENT_REFERENCE_COLUMNS: Record<ClientReferenceField, { column: keyof ClientRow; check: (raw: string) => ReferenceResult; sealed?: string }> = {
  companyNumber: { column: 'company_number', check: checkCompanyNumber },
  utr: { column: 'utr', check: checkUtr },
  ctUtr: { column: 'ct_utr', check: checkUtr },
  vatNumber: { column: 'vat_number', check: checkVatNumber },
  payeRef: { column: 'paye_ref', check: checkPayeReference },
  accountsOfficeRef: { column: 'accounts_office_ref', check: checkAccountsOfficeReference },
  charityNumber: { column: 'charity_number', check: checkCharityNumber },
  nino: { column: 'nino_enc', check: checkNino, sealed: SEALED.clientNino },
  chAuthCode: { column: 'ch_auth_code_enc', check: checkAuthenticationCode, sealed: SEALED.clientAuthCode }
}

/** How each reference reads in a sentence ('The UTR', 'The company number'). */
export function referenceInSentence(field: ClientReferenceField): string {
  const label = CLIENT_REFERENCE_LABELS[field]
  const lower = ['UTR', 'VAT', 'PAYE', 'Companies', 'National', 'Corporation', 'Accounts'].some((w) => label.startsWith(w)) ? label : label.charAt(0).toLowerCase() + label.slice(1)
  return `The ${lower}`
}

/** A stored value's check, opening a sealed one; null when nothing is held (or a sealed one can't be opened). */
export function storedCheck(row: ClientRow, field: ClientReferenceField): ReferenceResult | null {
  const spec = CLIENT_REFERENCE_COLUMNS[field]
  const stored = row[spec.column] as string | null
  if (!stored) return null
  let value: string | null = stored
  if (spec.sealed) {
    try {
      value = decryptField(stored, spec.sealed)
    } catch {
      return { value: '', verdict: 'invalid', note: 'The stored value couldn’t be opened with this database’s key. Enter it again.' }
    }
  }
  return value ? spec.check(value) : null
}

export function toClient(row: ClientRowWithNames, actor: Actor): Client {
  const notes: Partial<Record<ClientReferenceField, ReferenceNote>> = {}
  for (const field of Object.keys(CLIENT_REFERENCE_COLUMNS) as ClientReferenceField[]) {
    const note = noteFor(storedCheck(row, field))
    if (note) notes[field] = note
  }
  const manager = roleAtLeast(actor.role, 'manager')
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    tradingName: row.trading_name,
    type: row.type,
    status: row.status,
    companyStatus: row.company_status,
    companyNumber: row.company_number,
    incorporationDate: row.incorporation_date,
    yearEnd: yearEndOf(row),
    dateOfBirth: row.date_of_birth,
    charityNumber: row.charity_number,
    utr: row.utr,
    ctUtr: row.ct_utr,
    vatNumber: row.vat_number,
    vatStagger: row.vat_stagger,
    vatScheme: row.vat_scheme,
    vatRegisteredOn: row.vat_registered_on,
    mtdVat: row.mtd_vat === 1,
    payeRef: row.paye_ref,
    accountsOfficeRef: row.accounts_office_ref,
    nino: { set: !!row.nino_enc },
    chAuthCode: { set: !!row.ch_auth_code_enc },
    email: row.email,
    phone: row.phone,
    website: row.website,
    address: { line1: row.address_line1, line2: row.address_line2, town: row.town, county: row.county, postcode: row.postcode, country: row.country },
    assignedTo: person(row.assigned_to, row.assignee_name),
    partner: person(row.partner_id, row.partner_name),
    engagementLetterOn: row.engagement_letter_on,
    relationshipEndedOn: row.relationship_ended_on,
    ceasedOn: row.ceased_on,
    tradingCeasedOn: row.trading_ceased_on,
    notes: row.notes,
    legacyRef: row.legacy_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by_name,
    noLonger: noLongerLabel({ status: row.status, companyStatus: row.company_status }),
    referenceNotes: notes,
    can: { edit: true, assign: manager, changeCode: manager, delete: manager }
  }
}

/** The row as the audit log should see it: everything but the bookkeeping columns. */
export function auditableClient(row: ClientRow): Record<string, unknown> {
  const { created_at: _c, updated_at: _u, created_by: _cb, updated_by: _ub, ...rest } = row
  const out: Record<string, unknown> = { ...rest }
  for (const k of ['assignee_name', 'partner_name', 'updated_by_name']) delete out[k]
  return out
}

/** Whether the status means the practice no longer acts for the client. */
export const statusIsNoLonger = (status: string): boolean => isNoLongerStatus(status)

/** The client's name and code, for messages: 'Alder Ltd (CL0042)'. */
export function clientLabel(db: Db, id: number): string {
  const row = db.prepare('SELECT name, code FROM clients WHERE id = ?').get(id) as { name: string; code: string } | undefined
  return row ? `${row.name} (${row.code})` : 'That client'
}
