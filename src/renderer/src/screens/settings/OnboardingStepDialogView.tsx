/**
 * One step of the practice's onboarding checklist, drawn: what it is called
 * and asks for, whom it waits for and for how long, what it comes after, and
 * whether it holds the client. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything it shows and does comes from
 * useOnboardingStepDialog(). Owned by the intake domain.
 */
import { ONBOARDING_LIMITS } from '@shared/domain/onboarding'
import { Field, Select, TextArea, TextInput, Toggle } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { OnboardingStepDialogState } from './useOnboardingStepDialog'

export function OnboardingStepDialogView({ isNew, form, change, readOff, askedOptions, afterOptions, error, problem, save, saving, remove, onClose }: OnboardingStepDialogState): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={isNew ? 'Add a step' : 'Change a step'}
      description={readOff ? 'The app settles this one itself, from the client’s record.' : 'Somebody settles this one by hand, on the client’s Onboarding tab.'}
      what="change the onboarding checklist"
      saveLabel={isNew ? 'Add it' : 'Save'}
      saving={saving}
      onSave={save}
      problem={problem}
      {...(remove ? { onRemove: remove, removeLabel: 'Remove it' } : {})}
    >
      <Field label="Name" hint="As the client reads it in a reminder." error={error('label')}>
        <TextInput value={form.label} maxLength={ONBOARDING_LIMITS.label} autoComplete="off" data-autofocus onChange={(e) => change('label', e.target.value)} />
      </Field>
      <Field label="What to ask for, or how to check it" optional>
        <TextArea value={form.about} rows={2} maxLength={ONBOARDING_LIMITS.about} onChange={(e) => change('about', e.target.value)} />
      </Field>
      <Pair>
        <Field label="Who it waits for" hint={readOff ? 'Settled by what it is.' : 'A client is reminded; nobody else is.'}>
          <Select value={form.asked} options={askedOptions} disabled={readOff} onChange={(asked) => change('asked', asked)} />
        </Field>
        <Field label="Days it usually takes" hint="Half as long again, and it is stalled." error={error('days')}>
          <TextInput inputMode="numeric" className="tabular" value={form.days} trailing={<span className="text-xs">days</span>} onChange={(e) => change('days', e.target.value)} />
        </Field>
      </Pair>
      <Field label="Comes after">
        <Select value={form.waitsFor} options={afterOptions} onChange={(waitsFor) => change('waitsFor', waitsFor)} />
      </Field>
      <Toggle checked={form.required} onChange={(on) => change('required', on)} label="Required" description="The client isn’t made active until it is settled." />
      <Toggle checked={form.on} onChange={(on) => change('on', on)} label="On the checklist" description="Off, and clients who start from now on don’t get it." />
    </FormDialog>
  )
}
