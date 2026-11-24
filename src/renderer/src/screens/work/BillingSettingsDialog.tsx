/**
 * Billing's numbering and defaults: the invoice and credit note prefixes
 * and next numbers (never below one already used), the usual days to pay
 * and the usual VAT rate. Managers and partners. Owned by the work domain.
 */
import { useState } from 'react'
import type { BillingSettings, VatRate } from '@shared/contracts/work'
import { VAT_RATES, VAT_RATE_LABELS, invoiceNumber, prefixProblem } from '@shared/domain/work'
import { Field, GlassModal, LoadProblem, Loading, Select, TextInput, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatCount } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Pair, WORK_QUERIES, WorkFormDialog } from './kit'

export function BillingSettingsDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const q = useApiQuery('billing.settings', undefined)
  if (q.isError) {
    return (
      <GlassModal open onClose={onClose} title="Invoice numbering">
        <LoadProblem size="sm" title="The settings couldn’t be read" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      </GlassModal>
    )
  }
  if (!q.data) {
    return (
      <GlassModal open onClose={onClose} title="Invoice numbering">
        <Loading label="Reading the settings…" />
      </GlassModal>
    )
  }
  return <SettingsForm settings={q.data} onClose={onClose} />
}

function SettingsForm({ settings: s, onClose }: { settings: BillingSettings; onClose: () => void }): JSX.Element {
  const [invoicePrefix, setInvoicePrefix] = useState(s.invoicePrefix)
  const [nextInvoice, setNextInvoice] = useState(String(s.nextInvoiceNumber))
  const [creditPrefix, setCreditPrefix] = useState(s.creditNotePrefix)
  const [nextCredit, setNextCredit] = useState(String(s.nextCreditNoteNumber))
  const [dueDays, setDueDays] = useState(String(s.defaultDueDays))
  const [vatRate, setVatRate] = useState<VatRate>(s.defaultVatRate)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('billing.saveSettings', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))

  const number = (text: string, min: number): number | null => {
    const n = Number(text.trim())
    return text.trim() === '' || !Number.isInteger(n) || n < min ? null : n
  }
  const previewInvoice = number(nextInvoice, 1)
  const previewCredit = number(nextCredit, 1)

  const submit = (): void => {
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
    const days = number(dueDays, 0)
    if (days === null || days > 365) next.defaultDueDays = 'Enter the days to pay, from 0 to 365.'
    if (Object.keys(next).length) {
      setErrors(next)
      return
    }
    save.mutate(
      { invoicePrefix: invoicePrefix.trim(), nextInvoiceNumber: previewInvoice!, creditNotePrefix: creditPrefix.trim(), nextCreditNoteNumber: previewCredit!, defaultDueDays: days!, defaultVatRate: vatRate },
      {
        onSuccess: (r) => {
          toast.success('Billing settings saved', { description: `The next invoice will be ${r.nextInvoicePreview}.` })
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && ['invoicePrefix', 'nextInvoiceNumber', 'creditNotePrefix', 'nextCreditNoteNumber', 'defaultDueDays', 'defaultVatRate'].includes(f.field)) setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }

  return (
    <WorkFormDialog open onClose={onClose} title="Invoice numbering" description="Numbers are given when an invoice is issued, and never reused." saveLabel="Save" saving={save.isPending} onSave={submit} problem={problem} what="change the billing settings">
      <Pair>
        <Field label="Invoice prefix" required hint={previewInvoice !== null && !prefixProblem(invoicePrefix) ? `The next invoice will be ${invoiceNumber(invoicePrefix.trim(), previewInvoice)}` : 'Like INV-'} error={errors.invoicePrefix ?? null}>
          <TextInput
            value={invoicePrefix}
            onChange={(e) => {
              setInvoicePrefix(e.target.value)
              clear('invoicePrefix')
            }}
            className="ref-figures"
            maxLength={12}
            autoFocus
          />
        </Field>
        <Field label="Next invoice number" required hint={s.highestInvoiceNumber ? `Highest used so far: ${formatCount(s.highestInvoiceNumber)}` : 'None issued yet'} error={errors.nextInvoiceNumber ?? null}>
          <TextInput
            value={nextInvoice}
            onChange={(e) => {
              setNextInvoice(e.target.value)
              clear('nextInvoiceNumber')
            }}
            inputMode="numeric"
            className="tabular"
          />
        </Field>
      </Pair>
      <Pair>
        <Field label="Credit note prefix" required hint={previewCredit !== null && !prefixProblem(creditPrefix) ? `The next credit note will be ${invoiceNumber(creditPrefix.trim(), previewCredit)}` : 'Like CN-'} error={errors.creditNotePrefix ?? null}>
          <TextInput
            value={creditPrefix}
            onChange={(e) => {
              setCreditPrefix(e.target.value)
              clear('creditNotePrefix')
            }}
            className="ref-figures"
            maxLength={12}
          />
        </Field>
        <Field label="Next credit note number" required hint={s.highestCreditNoteNumber ? `Highest used so far: ${formatCount(s.highestCreditNoteNumber)}` : 'None issued yet'} error={errors.nextCreditNoteNumber ?? null}>
          <TextInput
            value={nextCredit}
            onChange={(e) => {
              setNextCredit(e.target.value)
              clear('nextCreditNoteNumber')
            }}
            inputMode="numeric"
            className="tabular"
          />
        </Field>
      </Pair>
      <Pair>
        <Field label="Days to pay" required hint="From the invoice date to the due date, unless a due date is given." error={errors.defaultDueDays ?? null}>
          <TextInput
            value={dueDays}
            onChange={(e) => {
              setDueDays(e.target.value)
              clear('defaultDueDays')
            }}
            inputMode="numeric"
            className="tabular"
          />
        </Field>
        <Field label="Usual VAT rate" hint="For new lines; each line can be changed." error={errors.defaultVatRate ?? null}>
          <Select value={vatRate} onChange={setVatRate} options={VAT_RATES.map((r) => ({ value: r, label: VAT_RATE_LABELS[r] }))} />
        </Field>
      </Pair>
    </WorkFormDialog>
  )
}
