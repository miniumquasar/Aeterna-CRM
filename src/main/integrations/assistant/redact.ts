/**
 * What the assistant is never given: a client's tax references, NI number
 * and authentication codes — the client's own, as recorded, and anything
 * shaped like one wherever it turns up (an issue found by an import, a note
 * typed on a call). Company numbers, which are public, stay.
 */
import type { Db } from '../../db/connection'
import { decryptField } from '../../security/field-crypto'

/** What a withheld value is replaced by. */
export const WITHHELD = '[withheld]'

/**
 * Shapes of the identifiers the assistant is never given: NI numbers,
 * ten-digit UTRs (with or without the K), PAYE and Accounts Office
 * references, and GB VAT numbers.
 */
const IDENTIFIER_SHAPES: readonly RegExp[] = [
  // NI number: two letters, six digits, and a last letter that tells it from a company number such as SC123456.
  /\b[A-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi,
  /\b\d{5}\s?\d{5}K?\b/gi, // UTR
  /\b\d{3}\s?\/\s?[A-Z0-9]{1,10}\b/gi, // PAYE reference
  /\b\d{3}P[A-Z]\d{7,8}[0-9X]?\b/gi, // Accounts Office reference
  /\bGB\s?\d{3}\s?\d{4}\s?\d{2}(\s?\d{3})?\b/gi // VAT number
]

/** The client's own references, as recorded: to take out wherever they appear, however they are spaced. */
export function referencesOf(db: Db, clientId: number): string[] {
  const values = new Set<string>()
  // A reference has a digit and at least five characters: a word typed in the field ("none", "TBC") is never one.
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v.replace(/\s+/g, '').length >= 5 && /\d/.test(v)) values.add(v.trim())
  }
  const opened = (v: unknown, context: string): string | null => {
    try {
      return typeof v === 'string' ? decryptField(v, context) : null
    } catch {
      return null
    }
  }
  const c = db.prepare('SELECT utr, ct_utr, vat_number, paye_ref, accounts_office_ref, nino_enc, ch_auth_code_enc FROM clients WHERE id = ?').get(clientId) as Record<string, unknown> | undefined
  if (c) {
    for (const k of ['utr', 'ct_utr', 'vat_number', 'paye_ref', 'accounts_office_ref']) add(c[k])
    add(opened(c.nino_enc, 'clients.nino'))
    add(opened(c.ch_auth_code_enc, 'clients.ch_auth_code'))
  }
  for (const r of db.prepare('SELECT paye_reference, accounts_office_ref FROM payroll_schemes WHERE client_id = ?').all(clientId) as Array<{ paye_reference: string; accounts_office_ref: string | null }>) {
    add(r.paye_reference)
    add(r.accounts_office_ref)
  }
  for (const r of db.prepare('SELECT utr FROM sa_registrations WHERE client_id = ?').all(clientId) as Array<{ utr: string | null }>) add(r.utr)
  for (const r of db.prepare('SELECT utr, nino_enc FROM client_members WHERE client_id = ?').all(clientId) as Array<{ utr: string | null; nino_enc: string | null }>) {
    add(r.utr)
    add(opened(r.nino_enc, 'client_members.nino'))
  }
  return [...values]
}

/** `text` with every given reference, and anything shaped like one, replaced by [withheld]. */
export function withholdIdentifiers(text: string, references: readonly string[] = []): string {
  let out = text
  for (const value of [...references].sort((a, b) => b.length - a.length)) {
    // Spaced as typed or not at all: "QQ 12 34 56 C" and "QQ123456C" are the same number.
    const pattern = value
      .replace(/\s+/g, '')
      .split('')
      .map((c) => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&'))
      .join('\\s*')
    out = out.replace(new RegExp(pattern, 'gi'), WITHHELD)
  }
  for (const shape of IDENTIFIER_SHAPES) out = out.replace(shape, WITHHELD)
  return out
}
