/**
 * Billing's numbering and defaults: the invoice and credit note prefixes
 * and next numbers (a number is given when an invoice is issued and never
 * reused), the usual days to pay, and the usual VAT rate. Kept in the
 * settings table under 'billing'; managers and partners change them.
 * Owned by the work domain.
 */
import type { BillingSettings, BillingSettingsInput, InvoiceKind, VatRate } from '@shared/contracts/work'
import { BILLING_LIMITS, VAT_RATES, invoiceNumber, prefixProblem } from '@shared/domain/work'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import { requireRole } from '../../access/policy'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { invalid } from '../../ipc/errors'
import { oneOf, optionalInteger, optionalText, record } from '../../ipc/input'
import { has } from './common'

const GROUP = 'billing'

export interface StoredBillingSettings {
  invoicePrefix: string
  nextInvoiceNumber: number
  creditNotePrefix: string
  nextCreditNoteNumber: number
  defaultDueDays: number
  defaultVatRate: VatRate
}

export const DEFAULT_BILLING_SETTINGS: StoredBillingSettings = {
  invoicePrefix: 'INV-',
  nextInvoiceNumber: 1,
  creditNotePrefix: 'CN-',
  nextCreditNoteNumber: 1,
  defaultDueDays: 30,
  defaultVatRate: 'standard'
}

const KEYS = Object.keys(DEFAULT_BILLING_SETTINGS) as Array<keyof StoredBillingSettings>

export function readBillingSettings(db: Db): StoredBillingSettings {
  const out = { ...DEFAULT_BILLING_SETTINGS } as Record<string, unknown>
  for (const key of KEYS) {
    const v = getSetting(db, GROUP, key)
    if (v !== undefined && v !== null) out[key] = v
  }
  const s = out as unknown as StoredBillingSettings
  if (!(VAT_RATES as readonly string[]).includes(s.defaultVatRate)) s.defaultVatRate = 'standard'
  return s
}

/**
 * Where the highest number ever given is kept, apart from the settings a
 * manager changes: it only goes up, so a number stays used after a partner
 * deletes the invoice that had it.
 */
const ISSUED_KEY: Record<InvoiceKind, string> = { invoice: 'highestInvoiceIssued', credit_note: 'highestCreditNoteIssued' }

const NEXT_KEY: Record<InvoiceKind, 'nextInvoiceNumber' | 'nextCreditNoteNumber'> = { invoice: 'nextInvoiceNumber', credit_note: 'nextCreditNoteNumber' }

const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null)

/**
 * The high-water mark. A database from before it was kept has none: the
 * next number stored is then the floor instead (issuing always set it one
 * above the number given, and it could only be lowered to above the highest
 * still on file), so everything below it counts as given out.
 */
function issuedMark(db: Db, kind: InvoiceKind): { value: number; stored: boolean } {
  const issued = whole(getSetting(db, GROUP, ISSUED_KEY[kind]))
  if (issued !== null) return { value: issued, stored: true }
  const next = whole(getSetting(db, GROUP, NEXT_KEY[kind]))
  return { value: next !== null && next > 0 ? next - 1 : 0, stored: false }
}

/** The highest number ever given to an invoice (or credit note), including one since deleted. */
export function highestSequence(db: Db, kind: InvoiceKind): number {
  const onFile = (db.prepare('SELECT coalesce(max(sequence), 0) AS n FROM invoices WHERE kind = ?').get(kind) as { n: number }).n
  return Math.max(onFile, issuedMark(db, kind).value)
}

export function billingSettings(db: Db, actor: Actor): BillingSettings {
  const s = readBillingSettings(db)
  const highestInvoice = highestSequence(db, 'invoice')
  const highestCredit = highestSequence(db, 'credit_note')
  const nextInvoice = Math.max(s.nextInvoiceNumber, highestInvoice + 1)
  const nextCredit = Math.max(s.nextCreditNoteNumber, highestCredit + 1)
  return {
    ...s,
    nextInvoiceNumber: nextInvoice,
    nextCreditNoteNumber: nextCredit,
    highestInvoiceNumber: highestInvoice,
    highestCreditNoteNumber: highestCredit,
    nextInvoicePreview: invoiceNumber(s.invoicePrefix, nextInvoice),
    nextCreditNotePreview: invoiceNumber(s.creditNotePrefix, nextCredit),
    canChange: roleAtLeast(actor.role, 'manager')
  }
}

function nextNumberOf(value: unknown, field: string, label: string, highest: number): number {
  const n = optionalInteger(value, field, label, { min: 1, max: BILLING_LIMITS.number })
  if (n === null) throw invalid(`Enter ${label.charAt(0).toLowerCase()}${label.slice(1)}.`, field)
  if (n <= highest) throw invalid(`${label} must be above ${highest.toLocaleString('en-GB')}, the highest already used or set aside: a number is never reused.`, field)
  return n
}

/** Managers and partners change the numbering and defaults. */
export function saveBillingSettings(db: Db, actor: Actor, req: BillingSettingsInput | undefined, now: Date): BillingSettings {
  requireRole(actor, 'manager', 'change the invoice numbering')
  const body = record(req)
  const before = readBillingSettings(db)
  const next = { ...before }
  if (has(body, 'invoicePrefix')) {
    const prefix = optionalText(body.invoicePrefix, 'invoicePrefix', 'The invoice prefix')
    const problem = prefixProblem(prefix)
    if (prefix === null || problem) throw invalid(problem ?? 'Enter a prefix, like INV-.', 'invoicePrefix')
    next.invoicePrefix = prefix
  }
  if (has(body, 'creditNotePrefix')) {
    const prefix = optionalText(body.creditNotePrefix, 'creditNotePrefix', 'The credit note prefix')
    const problem = prefixProblem(prefix)
    if (prefix === null || problem) throw invalid(problem ?? 'Enter a prefix, like INV-.', 'creditNotePrefix')
    next.creditNotePrefix = prefix
  }
  if (next.invoicePrefix.toLowerCase() === next.creditNotePrefix.toLowerCase()) throw invalid('Give credit notes a different prefix from invoices, so their numbers never clash.', 'creditNotePrefix')
  if (has(body, 'nextInvoiceNumber')) next.nextInvoiceNumber = nextNumberOf(body.nextInvoiceNumber, 'nextInvoiceNumber', 'The next invoice number', highestSequence(db, 'invoice'))
  if (has(body, 'nextCreditNoteNumber')) next.nextCreditNoteNumber = nextNumberOf(body.nextCreditNoteNumber, 'nextCreditNoteNumber', 'The next credit note number', highestSequence(db, 'credit_note'))
  if (has(body, 'defaultDueDays')) {
    const d = optionalInteger(body.defaultDueDays, 'defaultDueDays', 'The days to pay', { min: 0, max: BILLING_LIMITS.dueDays })
    if (d === null) throw invalid('Enter how many days clients have to pay.', 'defaultDueDays')
    next.defaultDueDays = d
  }
  if (has(body, 'defaultVatRate')) next.defaultVatRate = oneOf(body.defaultVatRate, VAT_RATES, 'defaultVatRate', 'The VAT rate')
  const diff = changedFields(before as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>)
  if (Object.keys(diff).length === 0) return billingSettings(db, actor)
  db.transaction(() => {
    // Keep the mark taken from the next number before that number changes, so raising it by mistake can be undone.
    for (const kind of ['invoice', 'credit_note'] as const) if (!issuedMark(db, kind).stored) setSetting(db, GROUP, ISSUED_KEY[kind], highestSequence(db, kind), actor.id)
    for (const key of Object.keys(diff) as Array<keyof StoredBillingSettings>) setSetting(db, GROUP, key, next[key], actor.id)
    recordChange(
      db,
      actor,
      {
        action: 'billing.saveSettings',
        entity: 'setting',
        entityId: 'billing',
        summary: `Changed the billing settings (${Object.keys(diff)
          .map((k) => ({ invoicePrefix: 'invoice prefix', nextInvoiceNumber: 'next invoice number', creditNotePrefix: 'credit note prefix', nextCreditNoteNumber: 'next credit note number', defaultDueDays: 'days to pay', defaultVatRate: 'VAT rate' })[k] ?? k)
          .join(', ')})`,
        before: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.before])),
        after: Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, v.after]))
      },
      now
    )
  })()
  return billingSettings(db, actor)
}

/**
 * The next number for an invoice or credit note, taken: the later of the
 * setting and the highest used plus one, so a number is never reused even
 * if the setting was wound back, and the high-water mark moves up with it.
 * Runs inside the caller's transaction.
 */
export function takeNextNumber(db: Db, kind: InvoiceKind, actorId: number | null): { number: string; prefix: string; sequence: number } {
  const s = readBillingSettings(db)
  const prefix = kind === 'invoice' ? s.invoicePrefix : s.creditNotePrefix
  const key = NEXT_KEY[kind]
  const sequence = Math.max(s[key], highestSequence(db, kind) + 1)
  setSetting(db, GROUP, key, sequence + 1, actorId)
  setSetting(db, GROUP, ISSUED_KEY[kind], sequence, actorId)
  return { number: invoiceNumber(prefix, sequence), prefix, sequence }
}
