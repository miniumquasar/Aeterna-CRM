/**
 * One work in progress entry, drawn: the form (the client, the date, time
 * at an hourly rate or a fixed fee, what the work was, the service, the time
 * and rate or the fee, the value worked out, who did it and whether it is
 * billable, with Delete for an entry being changed), and an entry already on
 * an invoice, shown and not changed, with the way to that invoice. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything they show
 * and do comes from useWipForm() and useWipDialog(). Owned by the work
 * domain.
 */
import { FileText } from 'lucide-react'
import { Amount, Checkbox, DateInput, Field, GlassButton, GlassModal, MoneyInput, Segmented, Select, TextInput } from '@renderer/components/ui'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { Facts } from '@renderer/screens/clients/kit/ui'
import { MinutesInput, Pair, StandingBadge, WorkFormDialog } from './kit'
import type { BilledEntryState, WipFormState } from './useWipDialog'

export function WipDialogView({
  onClose,
  title,
  description,
  saveLabel,
  saving,
  save,
  remove,
  removing,
  problem,
  errors,
  client,
  chooseClient,
  entryDate,
  changeEntryDate,
  today,
  kind,
  setKind,
  kindOptions,
  workDescription,
  changeWorkDescription,
  focusDescription,
  service,
  setService,
  serviceOptions,
  minutes,
  changeMinutes,
  minutesValidity,
  rate,
  changeRate,
  rateValidity,
  fee,
  changeFee,
  feeValidity,
  valueLabel,
  valuePence,
  personValue,
  personOptions,
  peopleReading,
  choosePerson,
  billable,
  setBillable
}: WipFormState): JSX.Element {
  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={title}
      description={description}
      saveLabel={saveLabel}
      saving={saving}
      onSave={save}
      onRemove={remove}
      removing={removing}
      problem={problem}
      what="record work"
      testId="wip-save"
    >
      <ClientPicker label="Client" value={client} onChange={chooseClient} error={errors.clientId ?? null} />
      <Pair>
        <Field label="Date" required error={errors.entryDate ?? null}>
          <DateInput value={entryDate} onChange={changeEntryDate} max={today} />
        </Field>
        <Field label="Kind">
          <Segmented label="Kind" value={kind} onChange={setKind} options={kindOptions} fullWidth />
        </Field>
      </Pair>
      <Field label="What the work was" required error={errors.description ?? null}>
        <TextInput value={workDescription} onChange={(e) => changeWorkDescription(e.target.value)} maxLength={500} autoFocus={focusDescription} data-testid="wip-description" />
      </Field>
      <Field label="Service" optional hint="Billing by service adds the entries for each service into one line." error={errors.service ?? null}>
        <Select value={service} onChange={setService} options={serviceOptions} />
      </Field>
      {kind === 'time' ? (
        <Pair>
          <Field label="Time spent" required error={errors.minutes ?? null}>
            <MinutesInput value={minutes} onChange={changeMinutes} onValidityChange={minutesValidity} />
          </Field>
          <Field label="Hourly rate" required error={errors.ratePence ?? null}>
            <MoneyInput value={rate} onChange={changeRate} label="The hourly rate" onValidityChange={rateValidity} />
          </Field>
        </Pair>
      ) : (
        <Field label="Fee" required error={errors.valuePence ?? null}>
          <MoneyInput value={fee} onChange={changeFee} label="The fee" onValidityChange={feeValidity} />
        </Field>
      )}
      <p className="flex items-baseline justify-between rounded-xl bg-fg/[0.03] px-4 py-2.5 text-sm" aria-live="polite">
        <span className="text-fg-muted">{valueLabel}</span>
        <Amount pence={valuePence} className="font-semibold text-fg" />
      </p>
      <Pair>
        <Field label="Who did it" error={errors.personId ?? null}>
          <Select value={personValue} options={personOptions} disabled={peopleReading} onChange={choosePerson} />
        </Field>
        <Field label="Billing">
          <div className="pt-1.5">
            <Checkbox checked={billable} onChange={setBillable} label="Billable" description="Untick for work written off or covered by a fixed fee." />
          </div>
        </Field>
      </Pair>
    </WorkFormDialog>
  )
}

export function BilledEntryView({
  onClose,
  title,
  description,
  openInvoice,
  openInvoiceLabel,
  invoiceName,
  standing,
  remedy,
  valuePence,
  timeText,
  serviceLabel,
  personName
}: BilledEntryState): JSX.Element {
  return (
    <GlassModal
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          {openInvoice && (
            <GlassButton variant="ghost" icon={FileText} className="mr-auto" onClick={openInvoice}>
              {openInvoiceLabel}
            </GlassButton>
          )}
          <GlassButton variant="primary" onClick={onClose}>
            Close
          </GlassButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-6 text-fg">
          This entry is on {invoiceName} <StandingBadge standing={standing} />, so it can’t be changed here. {remedy}
        </p>
        <Facts
          items={[
            { label: 'Value', value: <Amount pence={valuePence} /> },
            { label: 'Time', value: timeText },
            { label: 'Service', value: serviceLabel, empty: 'None in particular' },
            { label: 'Who', value: personName, empty: 'Not recorded' }
          ]}
        />
      </div>
    </GlassModal>
  )
}
