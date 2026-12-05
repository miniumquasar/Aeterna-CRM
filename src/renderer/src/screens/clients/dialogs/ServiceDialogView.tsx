/**
 * Adding or changing a service the practice provides the client, with its
 * fee in pounds and pence and how often it is charged. Deadlines and the
 * forecast's expected billing follow the services. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useServiceDialog(). Owned by the clients domain.
 */
import { SERVICE_FEE_PER, SERVICE_FREQUENCIES, SERVICE_FREQUENCY_LABELS } from '@shared/domain/clients'
import { DateInput, Field, MoneyInput, Select, TextArea, Toggle } from '@renderer/components/ui'
import { formatAmountText } from '@renderer/lib/format'
import { FormDialog, Pair } from '../kit/ui'
import type { ServiceDialogState } from './useServiceDialog'

const FREQUENCY_OPTIONS = SERVICE_FREQUENCIES.map((f) => ({ value: f, label: SERVICE_FREQUENCY_LABELS[f] }))

export function ServiceDialogView(s: ServiceDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={s.onClose}
      title={s.editing ? `Edit ${s.label}` : 'Add a service'}
      what="add or change services"
      saveLabel={s.editing ? 'Save service' : 'Add service'}
      saving={s.saving}
      onSave={s.save}
      onRemove={s.remove}
      removeLabel="Remove service"
      removing={s.removing}
      problem={s.problem}
    >
      <Field label="Service" error={s.errors.service}>
        <Select value={s.serviceKey} placeholder="Choose a service…" options={s.serviceOptions} onChange={s.chooseService} data-autofocus />
      </Field>
      <Pair>
        <Field label="Fee" optional hint={s.yearlyPence !== null ? `${formatAmountText(s.yearlyPence)} over a year` : undefined} error={s.errors.feePence}>
          <MoneyInput value={s.fee} onChange={s.setFee} onValidityChange={s.setFeeProblem} label="The fee" aria-label={`Fee, ${SERVICE_FEE_PER[s.frequency]}`} />
        </Field>
        <Field label="Charged" error={s.errors.frequency}>
          <Select value={s.frequency} onChange={s.setFrequency} options={FREQUENCY_OPTIONS} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Starts" optional error={s.errors.startsOn}>
          <DateInput value={s.startsOn} onChange={s.setStartsOn} />
        </Field>
        <Field label="Ends" optional error={s.errors.endsOn}>
          <DateInput value={s.endsOn} onChange={s.setEndsOn} min={s.startsOn ?? undefined} />
        </Field>
      </Pair>
      <Toggle label="Running" description="Off keeps the service on file without new deadlines or expected fees" checked={s.active} onChange={s.setActive} />
      <Field label="Notes" optional>
        <TextArea value={s.notes} onChange={(e) => s.setNotes(e.target.value)} rows={3} />
      </Field>
    </FormDialog>
  )
}
