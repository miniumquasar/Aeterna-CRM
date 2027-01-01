/**
 * One service of the practice's fee table, drawn: which service it is, what a
 * letter calls it and says of it, the usual fee and how often it is charged.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useFeeDialog(). Owned by the intake domain.
 */
import { SERVICE_FREQUENCIES, SERVICE_FREQUENCY_LABELS } from '@shared/domain/clients'
import { LETTER_LIMITS } from '@shared/domain/letters'
import { Field, MoneyInput, Select, TextArea, TextInput, Toggle } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { FeeDialogState } from './useFeeDialog'

const FREQUENCY_OPTIONS = SERVICE_FREQUENCIES.map((f) => ({ value: f, label: SERVICE_FREQUENCY_LABELS[f] }))

export function FeeDialogView({ isNew, form, services, chooseService, change, setFrequency, feeProblem, setFeeProblem, error, problem, save, saving, remove, onClose }: FeeDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={isNew ? 'Add a service to the fee table' : 'Change a service in the fee table'}
      what="change the fee table"
      saveLabel={isNew ? 'Add it' : 'Save'}
      saving={saving}
      onSave={save}
      problem={problem}
      {...(remove ? { onRemove: remove, removeLabel: 'Remove it' } : {})}
    >
      <Field label="Service" hint="Which of the app’s services it is. Deadlines follow it once it is on a client’s record." error={form.service === '' ? error : null}>
        <Select value={form.service} placeholder="Choose a service…" options={services} onChange={chooseService} data-autofocus data-testid="fee-service" />
      </Field>
      <Field label="What a letter calls it" error={form.service === '' ? null : error}>
        <TextInput value={form.label} maxLength={LETTER_LIMITS.lineLabel} autoComplete="off" onChange={(e) => change('label', e.target.value)} data-testid="fee-label" />
      </Field>
      <Field label="What it includes" optional>
        <TextArea value={form.about} rows={2} maxLength={LETTER_LIMITS.lineAbout} onChange={(e) => change('about', e.target.value)} />
      </Field>
      <Pair>
        <Field label="Usual fee" optional error={feeProblem}>
          <MoneyInput value={form.feePence} onChange={(feePence) => change('feePence', feePence)} onValidityChange={setFeeProblem} label="The fee" placeholder="To be agreed" data-testid="fee-amount" />
        </Field>
        <Field label="Charged">
          <Select value={form.frequency} options={FREQUENCY_OPTIONS} onChange={setFrequency} />
        </Field>
      </Pair>
      <Toggle checked={form.on} onChange={(on) => change('on', on)} label="Offered" description="Off, and it isn’t offered when a letter is written." />
    </FormDialog>
  )
}
