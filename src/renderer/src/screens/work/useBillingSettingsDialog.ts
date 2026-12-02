/**
 * Billing's numbering and defaults: state and actions for
 * BillingSettingsDialogView.tsx, which draws what these return (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the work domain.
 *
 * useBillingSettingsDialog(onClose) holds the opening:
 *  - `billing.settings`: the prefixes, the next numbers, the highest already
 *    used, the usual days to pay and the usual VAT rate;
 *  - it says the dialog is opening until they have come, or that they
 *    couldn't be read, with Try again, then what the form starts from.
 *
 * useBillingSettingsForm(settings, onClose) holds the form:
 *  - the invoice and credit note prefixes, the next invoice and credit note
 *    numbers, the days to pay and the usual VAT rate, as typed; a change to
 *    a box clears its field's message;
 *  - what the next invoice and credit note will be called, while the prefix
 *    and the number typed allow it;
 *  - the dialog's own checks (each prefix through `prefixProblem`, a whole
 *    next number from 1 above the highest already used, and the days to pay
 *    from 0 to 365), and main's refusal put by the field it names, or under
 *    the fields;
 *  - `billing.saveSettings` (Save), with its toast and closing the dialog,
 *    invalidating through WORK_QUERIES.
 *
 * The form is drawn only once the opening is done, so what was typed starts
 * afresh each time the dialog opens.
 *
 *   const s = useBillingSettingsDialog(onClose)
 *   if (s.status !== 'ready') <BillingSettingsOpeningView {...s} />
 *   const f = useBillingSettingsForm(s.settings, onClose)
 *   <BillingSettingsDialogView {...f} />
 */
import { useState } from 'react'
import type { BillingSettings, VatRate } from '@shared/contracts/work'
import { invoiceNumber, prefixProblem } from '@shared/domain/work'
import { toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES } from './kit'

/** The fields main may name in a refusal; any other refusal goes under the fields. */
const SETTINGS_FIELDS: readonly string[] = ['invoicePrefix', 'nextInvoiceNumber', 'creditNotePrefix', 'nextCreditNoteNumber', 'defaultDueDays', 'defaultVatRate']

/** Until the settings have come. */
export interface BillingSettingsOpening {
  status: 'opening'
  onClose: () => void
}

/** The settings couldn't be read. */
export interface BillingSettingsLoadFailed {
  status: 'problem'
  onClose: () => void
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

export interface BillingSettingsReady {
  status: 'ready'
  settings: BillingSettings
}

export type BillingSettingsDialogState = BillingSettingsOpening | BillingSettingsLoadFailed | BillingSettingsReady

/** What BillingSettingsDialogView draws, and what it calls back. */
export interface BillingSettingsFormState {
  /** Cancel: close the dialog. */
  onClose: () => void
  invoicePrefix: string
  /** Change the invoice prefix, clearing its message. */
  setInvoicePrefix: (v: string) => void
  /** The next invoice number, as typed. */
  nextInvoice: string
  setNextInvoice: (v: string) => void
  creditPrefix: string
  setCreditPrefix: (v: string) => void
  /** The next credit note number, as typed. */
  nextCredit: string
  setNextCredit: (v: string) => void
  /** The days to pay, as typed. */
  dueDays: string
  setDueDays: (v: string) => void
  vatRate: VatRate
  setVatRate: (v: VatRate) => void
  /** What the next invoice will be called, while the prefix and the number typed allow it; null otherwise. */
  nextInvoiceName: string | null
  /** What the next credit note will be called, while the prefix and the number typed allow it; null otherwise. */
  nextCreditNoteName: string | null
  /** The highest numbers already used; 0 for none yet. */
  highestInvoiceNumber: number
  highestCreditNoteNumber: number
  /** A message under one field, by its name in BillingSettingsInput. */
  errors: Record<string, string>
  /** A refusal that names no field, shown under the fields. */
  problem: string | null
  saving: boolean
  /** Check the form, then save; closes the dialog once saved. */
  save: () => void
}

export function useBillingSettingsDialog(onClose: () => void): BillingSettingsDialogState {
  const q = useApiQuery('billing.settings', undefined)
  if (q.isError) return { status: 'problem', onClose, error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { status: 'opening', onClose }
  return { status: 'ready', settings: q.data }
}

/** The whole number typed, if it is `min` or more; null otherwise. */
function wholeNumber(text: string, min: number): number | null {
  const n = Number(text.trim())
  return text.trim() === '' || !Number.isInteger(n) || n < min ? null : n
}

/** What a prefix and a next number will make, while both are fine; null otherwise. */
function nameOf(prefix: string, next: number | null): string | null {
  return next !== null && !prefixProblem(prefix) ? invoiceNumber(prefix.trim(), next) : null
}

export function useBillingSettingsForm(s: BillingSettings, onClose: () => void): BillingSettingsFormState {
  const [invoicePrefix, setInvoicePrefix] = useState(s.invoicePrefix)
  const [nextInvoice, setNextInvoice] = useState(String(s.nextInvoiceNumber))
  const [creditPrefix, setCreditPrefix] = useState(s.creditNotePrefix)
  const [nextCredit, setNextCredit] = useState(String(s.nextCreditNoteNumber))
  const [dueDays, setDueDays] = useState(String(s.defaultDueDays))
  const [vatRate, setVatRate] = useState<VatRate>(s.defaultVatRate)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const saveCall = useApiMutation('billing.saveSettings', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  /** A setter for one box that also clears its field's message. */
  const typed =
    (set: (v: string) => void, field: string) =>
    (v: string): void => {
      set(v)
      clear(field)
    }

  const previewInvoice = wholeNumber(nextInvoice, 1)
  const previewCredit = wholeNumber(nextCredit, 1)

  const save = (): void => {
    setProblem(null)
    const next: Record<string, string> = {}
    const p1 = prefixProblem(invoicePrefix)
    if (p1) next.invoicePrefix = p1
    const p2 = prefixProblem(creditPrefix)
    if (p2) next.creditNotePrefix = p2
    if (previewInvoice === null) next.nextInvoiceNumber = 'Enter a whole number from 1.'
    else if (previewInvoice <= s.highestInvoiceNumber) next.nextInvoiceNumber = `It must be above ${formatCount(s.highestInvoiceNumber)}, the highest already used.`
    if (previewCredit === null) next.nextCreditNoteNumber = 'Enter a whole number from 1.'
    else if (previewCredit <= s.highestCreditNoteNumber) next.nextCreditNoteNumber = `It must be above ${formatCount(s.highestCreditNoteNumber)}, the highest already used.`
    const days = wholeNumber(dueDays, 0)
    if (days === null || days > 365) next.defaultDueDays = 'Enter the days to pay, from 0 to 365.'
    if (Object.keys(next).length) {
      setErrors(next)
      return
    }
    saveCall.mutate(
      { invoicePrefix: invoicePrefix.trim(), nextInvoiceNumber: previewInvoice!, creditNotePrefix: creditPrefix.trim(), nextCreditNoteNumber: previewCredit!, defaultDueDays: days!, defaultVatRate: vatRate },
      {
        onSuccess: (r) => {
          toast.success('Billing settings saved', { description: `The next invoice will be ${r.nextInvoicePreview}.` })
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && SETTINGS_FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }

  return {
    onClose,
    invoicePrefix,
    setInvoicePrefix: typed(setInvoicePrefix, 'invoicePrefix'),
    nextInvoice,
    setNextInvoice: typed(setNextInvoice, 'nextInvoiceNumber'),
    creditPrefix,
    setCreditPrefix: typed(setCreditPrefix, 'creditNotePrefix'),
    nextCredit,
    setNextCredit: typed(setNextCredit, 'nextCreditNoteNumber'),
    dueDays,
    setDueDays: typed(setDueDays, 'defaultDueDays'),
    vatRate,
    setVatRate,
    nextInvoiceName: nameOf(invoicePrefix, previewInvoice),
    nextCreditNoteName: nameOf(creditPrefix, previewCredit),
    highestInvoiceNumber: s.highestInvoiceNumber,
    highestCreditNoteNumber: s.highestCreditNoteNumber,
    errors,
    problem,
    saving: saveCall.isPending,
    save
  }
}
