/**
 * Billing's numbering and defaults, drawn: the invoice and credit note
 * prefixes with what the next of each will be called, the next numbers
 * with the highest already used, the usual days to pay and the usual VAT
 * rate, with Save. While the settings are read, or when they couldn't be,
 * a small dialog says so (with Try again).
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useBillingSettingsDialog() and
 * useBillingSettingsForm(). Owned by the work domain.
 */
import { VAT_RATES, VAT_RATE_LABELS } from '@shared/domain/work'
import { Field, GlassModal, LoadProblem, Loading, Select, TextInput } from '@renderer/components/ui'
import { formatCount } from '@renderer/lib/format'
import { Pair, WorkFormDialog } from './kit'
import type { BillingSettingsFormState, BillingSettingsLoadFailed, BillingSettingsOpening } from './useBillingSettingsDialog'

export type BillingSettingsDialogViewProps = BillingSettingsFormState

const VAT_OPTIONS = VAT_RATES.map((r) => ({ value: r, label: VAT_RATE_LABELS[r] }))

/** The small dialog shown while the settings are read, or when they couldn't be. */
export function BillingSettingsOpeningView(props: BillingSettingsOpening | BillingSettingsLoadFailed): JSX.Element {
  return (
    <GlassModal open onClose={props.onClose} title="Invoice numbering">
      {props.status === 'problem' ? (
        <LoadProblem size="sm" title="The settings couldn’t be read" error={props.error} onRetry={props.retry} retrying={props.retrying} />
      ) : (
        <Loading label="Reading the settings…" />
      )}
    </GlassModal>
  )
}

export function BillingSettingsDialogView(props: BillingSettingsDialogViewProps): JSX.Element {
  const { errors } = props
  return (
    <WorkFormDialog open onClose={props.onClose} title="Invoice numbering" description="Numbers are given when an invoice is issued, and never reused." saveLabel="Save" saving={props.saving} onSave={props.save} problem={props.problem} what="change the billing settings">
      <Pair>
        <Field label="Invoice prefix" required hint={props.nextInvoiceName !== null ? `The next invoice will be ${props.nextInvoiceName}` : 'Like INV-'} error={errors.invoicePrefix ?? null}>
          <TextInput value={props.invoicePrefix} onChange={(e) => props.setInvoicePrefix(e.target.value)} className="ref-figures" maxLength={12} data-autofocus />
        </Field>
        <Field label="Next invoice number" required hint={props.highestInvoiceNumber ? `Highest used so far: ${formatCount(props.highestInvoiceNumber)}` : 'None issued yet'} error={errors.nextInvoiceNumber ?? null}>
          <TextInput value={props.nextInvoice} onChange={(e) => props.setNextInvoice(e.target.value)} inputMode="numeric" className="tabular" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Credit note prefix" required hint={props.nextCreditNoteName !== null ? `The next credit note will be ${props.nextCreditNoteName}` : 'Like CN-'} error={errors.creditNotePrefix ?? null}>
          <TextInput value={props.creditPrefix} onChange={(e) => props.setCreditPrefix(e.target.value)} className="ref-figures" maxLength={12} />
        </Field>
        <Field label="Next credit note number" required hint={props.highestCreditNoteNumber ? `Highest used so far: ${formatCount(props.highestCreditNoteNumber)}` : 'None issued yet'} error={errors.nextCreditNoteNumber ?? null}>
          <TextInput value={props.nextCredit} onChange={(e) => props.setNextCredit(e.target.value)} inputMode="numeric" className="tabular" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Days to pay" required hint="From the invoice date to the due date, unless a due date is given." error={errors.defaultDueDays ?? null}>
          <TextInput value={props.dueDays} onChange={(e) => props.setDueDays(e.target.value)} inputMode="numeric" className="tabular" />
        </Field>
        <Field label="Usual VAT rate" hint="For new lines; each line can be changed." error={errors.defaultVatRate ?? null}>
          <Select value={props.vatRate} onChange={props.setVatRate} options={VAT_OPTIONS} />
        </Field>
      </Pair>
    </WorkFormDialog>
  )
}
