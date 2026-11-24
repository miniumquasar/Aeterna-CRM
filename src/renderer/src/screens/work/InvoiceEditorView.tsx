/**
 * A draft invoice or credit note, drawn: the client, the kind (until a
 * draft exists), the invoice a credit note is against, the dates and the
 * client's reference, the lines with VAT each and the totals to the penny,
 * and the notes; Save draft, Save and issue…, and Delete draft for a draft
 * that exists. While the client and the practice's settings are read, a
 * small dialog says it is opening.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useInvoiceEditor(). Owned by the work domain.
 */
import { Plus, Send, X } from 'lucide-react'
import { SERVICE_KINDS } from '@shared/contracts/clients'
import { INVOICE_KINDS, INVOICE_KIND_LABELS, VAT_RATES, VAT_RATE_LABELS } from '@shared/contracts/work'
import { Amount, DateInput, Field, GlassButton, MoneyInput, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { cx } from '@renderer/lib/cx'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { WorkFormDialog } from './kit'
import type { InvoiceEditorReady, InvoiceEditorState } from './useInvoiceEditor'

export type InvoiceEditorViewProps = InvoiceEditorState

const SERVICE_OPTIONS = [{ value: 'none', label: 'No service' }, ...SERVICE_KINDS.map((s) => ({ value: s.key, label: s.label }))]
const VAT_OPTIONS = VAT_RATES.map((r) => ({ value: r, label: VAT_RATE_LABELS[r] }))
const KIND_OPTIONS = INVOICE_KINDS.map((k) => ({ value: k, label: INVOICE_KIND_LABELS[k] }))

export function InvoiceEditorView(props: InvoiceEditorViewProps): JSX.Element {
  if (props.status === 'opening') {
    return (
      <WorkFormDialog open onClose={props.onClose} title={props.draft ? 'Draft' : 'New invoice'} saveLabel="Save draft" saving={false} onSave={() => undefined} what="change invoices">
        <p className="text-sm text-fg-muted">Opening…</p>
      </WorkFormDialog>
    )
  }
  return <EditorForm {...props} />
}

function EditorForm(props: InvoiceEditorReady): JSX.Element {
  const { invoice, kind, client, errors } = props
  return (
    <WorkFormDialog
      open
      onClose={props.onClose}
      title={invoice ? `Draft ${INVOICE_KIND_LABELS[invoice.kind].toLowerCase()}` : kind === 'credit_note' ? 'New credit note' : 'New invoice'}
      description={invoice ? `${invoice.client.name} (${invoice.client.code})` : 'A draft until it is issued, when it gets its number'}
      size="xl"
      saveLabel="Save draft"
      saving={props.busy}
      onSave={props.saveDraft}
      onRemove={invoice ? props.remove : undefined}
      removeLabel="Delete draft"
      removing={props.removing}
      problem={props.problem}
      what={kind === 'credit_note' ? 'raise credit notes' : 'raise invoices'}
      testId="invoice-save-draft"
      secondary={
        <WriteButton icon={Send} loading={props.issuing} disabled={props.saving} onClick={props.saveAndIssue} data-testid="invoice-issue">
          Save and issue…
        </WriteButton>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_auto]">
        <ClientPicker label="Client" value={client} onChange={props.chooseClient} error={errors.clientId ?? null} />
        {props.canChooseKind && (
          <Field label="Kind">
            <Segmented label="Kind" value={kind} onChange={props.setKind} options={KIND_OPTIONS} />
          </Field>
        )}
      </div>
      {kind === 'credit_note' && client && (
        <Field label="Against invoice" optional hint="The credit comes off that invoice first; without one, off the oldest open invoice." error={errors.creditsInvoiceId ?? null}>
          <Select
            value={props.creditsInvoiceId === null ? '' : String(props.creditsInvoiceId)}
            placeholder={props.creditTargetsLoading ? 'Reading the invoices…' : 'No particular invoice'}
            options={props.creditTargets}
            disabled={props.creditTargetsLoading}
            onChange={(v) => props.setCreditsInvoiceId(v ? Number(v) : null)}
          />
        </Field>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label={kind === 'credit_note' ? 'Date' : 'Invoice date'} optional hint="Left empty, the day it is issued." error={errors.invoiceDate ?? null}>
          <DateInput value={props.invoiceDate} onChange={props.setInvoiceDate} />
        </Field>
        {kind === 'invoice' && (
          <Field label="Due" optional hint="Left empty, the practice’s usual days to pay." error={errors.dueDate ?? null}>
            <DateInput value={props.dueDate} onChange={props.setDueDate} min={props.invoiceDate ?? undefined} />
          </Field>
        )}
        <Field label="Client’s reference" optional error={errors.reference ?? null}>
          <TextInput value={props.reference} onChange={(e) => props.setReference(e.target.value)} placeholder="Purchase order, their reference" maxLength={100} autoComplete="off" />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[13px] font-medium leading-5 text-fg">Lines</legend>
        <div className="hidden grid-cols-[1fr_10rem_8.5rem_11rem_6rem_2.25rem] gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted md:grid">
          <span>Description</span>
          <span>Service</span>
          <span className="text-right">Net</span>
          <span>VAT</span>
          <span className="text-right">Total</span>
          <span />
        </div>
        {props.lines.map((l, i) => (
          <div key={l.key} className="rounded-xl bg-fg/[0.03] p-2">
            <div className="grid grid-cols-1 items-start gap-2 md:grid-cols-[1fr_10rem_8.5rem_11rem_6rem_2.25rem]">
              <TextInput
                value={l.description}
                onChange={(e) => props.setLineDescription(l.key, e.target.value)}
                aria-label={`Line ${i + 1}: description`}
                placeholder="What the fee is for"
                maxLength={500}
                invalid={l.refused || undefined}
                autoFocus={!!client && i === 0 && !invoice}
              />
              <Select aria-label={`Line ${i + 1}: service`} value={l.service} options={SERVICE_OPTIONS} onChange={(v) => props.setLineService(l.key, v)} />
              <MoneyInput
                aria-label={`Line ${i + 1}: amount before VAT`}
                value={l.netPence}
                onChange={(p) => props.setLineNet(l.key, p)}
                label={`Line ${i + 1}’s amount`}
                onValidityChange={(msg) => props.setLineAmountProblem(l.key, msg)}
              />
              <Select aria-label={`Line ${i + 1}: VAT rate`} value={l.vatRate} options={VAT_OPTIONS} onChange={(v) => props.setLineVatRate(l.key, v)} />
              <span className="flex h-9 flex-col items-end justify-center text-sm">
                <Amount pence={l.grossPence} className="text-fg" />
                <span className="text-[11px] text-fg-muted">VAT {formatAmountText(l.vatPence)}</span>
              </span>
              <GlassButton variant="ghost" iconOnly icon={X} aria-label={`Remove line ${i + 1}`} disabled={props.lines.length === 1} onClick={() => props.removeLine(l.key)} />
            </div>
            {l.error && (
              <p role="alert" className="mt-1 px-1 text-[13px] text-danger">
                {l.error}
              </p>
            )}
          </div>
        ))}
        {errors.lines && (
          <p role="alert" className="px-1 text-[13px] text-danger">
            {errors.lines}
          </p>
        )}
        <div className="flex items-center justify-between gap-4">
          <GlassButton size="sm" variant="ghost" icon={Plus} onClick={props.addLine}>
            Add a line
          </GlassButton>
          <dl className="grid grid-cols-[auto_8rem] gap-x-4 gap-y-0.5 text-right text-sm">
            <dt className="text-fg-muted">Net</dt>
            <dd>
              <Amount pence={props.totals.netPence} />
            </dd>
            <dt className="text-fg-muted">VAT</dt>
            <dd>
              <Amount pence={props.totals.vatPence} />
            </dd>
            <dt className={cx('font-semibold text-fg')}>{kind === 'credit_note' ? 'Total credited' : 'Total'}</dt>
            <dd>
              <Amount pence={props.totals.grossPence} className="font-semibold text-fg" />
            </dd>
          </dl>
        </div>
      </fieldset>

      <Field label="Notes on the invoice" optional hint="Payment details, thanks, anything the client should read." error={errors.notes ?? null}>
        <TextArea value={props.notes} onChange={(e) => props.setNotes(e.target.value)} rows={2} maxLength={2000} />
      </Field>
      {props.busy && <p className="sr-only" role="status">Saving…</p>}
      <p className="text-[13px] text-fg-muted">
        {kind === 'credit_note'
          ? 'Issued, the credit note reduces what the client owes.'
          : `Issued, the invoice gets the next number and falls due ${props.dueDate ? formatDate(props.dueDate) : 'after the practice’s usual days'}; today is ${formatDate(props.today)}.`}
      </p>
    </WorkFormDialog>
  )
}
