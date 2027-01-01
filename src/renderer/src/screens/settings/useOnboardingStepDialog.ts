/**
 * One step of the practice's onboarding checklist: state and actions for
 * OnboardingStepDialogView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the intake domain.
 *
 * What is typed is held here. Saving hands the whole list back with this
 * step in it, a new one last; Remove hands it back without. A step that the
 * app reads off the client's record is never removed: it can be switched off.
 */
import { useState } from 'react'
import { ONBOARDING_LIMITS, STEP_ASKED, STEP_ASKED_LABELS, type StepAsked, type StepDefinition } from '@shared/domain/onboarding'
import type { SelectOption } from '@renderer/components/ui'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useConfirm } from '@renderer/stores/confirm'

export interface OnboardingStepDialogProps {
  /** The step to change; null for a new one. */
  step: StepDefinition | null
  steps: readonly StepDefinition[]
  /** Saves the list. Throws the refusal. */
  save: (steps: StepDefinition[]) => Promise<void>
  saving: boolean
  onClose: () => void
}

/** The fields as typed. */
export interface StepForm {
  label: string
  about: string
  asked: StepAsked
  days: string
  /** '' for one whose turn comes at once. */
  waitsFor: string
  required: boolean
  on: boolean
}

export interface OnboardingStepDialogState {
  isNew: boolean
  form: StepForm
  change: <K extends keyof StepForm>(field: K, value: StepForm[K]) => void
  /** The app reads it off the record, so whom it waits for is settled. */
  readOff: boolean
  askedOptions: readonly SelectOption<StepAsked>[]
  /** The steps it can come after: those above it. */
  afterOptions: readonly SelectOption<string>[]
  error: (field: 'label' | 'days') => string | null
  problem: string | null
  save: () => void
  saving: boolean
  /** Null for a step that can't be removed. */
  remove: (() => void) | null
  onClose: () => void
}

const ASKED: readonly SelectOption<StepAsked>[] = STEP_ASKED.map((value) => ({ value, label: STEP_ASKED_LABELS[value] }))

export function useOnboardingStepDialog({ step, steps, save, saving, onClose }: OnboardingStepDialogProps): OnboardingStepDialogState {
  const [form, setForm] = useState<StepForm>(() => ({
    label: step?.label ?? '',
    about: step?.about ?? '',
    asked: step?.asked ?? 'client',
    days: String(step?.expectedDays ?? 3),
    waitsFor: step?.waitsFor ?? '',
    required: step?.required ?? true,
    on: step?.on ?? true
  }))
  const [wrong, setWrong] = useState<{ label?: string; days?: string }>({})
  const refusals = useFormErrors()
  const confirm = useConfirm()
  const { min, max } = ONBOARDING_LIMITS.days
  const above = step ? steps.slice(0, steps.findIndex((s) => s.key === step.key)) : steps
  const readOff = step !== null && step.kind !== 'hand'

  const send = async (list: StepDefinition[]): Promise<void> => {
    refusals.reset()
    try {
      await save(list)
    } catch (err) {
      refusals.fail(err)
    }
  }

  return {
    isNew: step === null,
    form,
    change: (field, value) => {
      setForm((before) => ({ ...before, [field]: value }))
      setWrong({})
    },
    readOff,
    askedOptions: ASKED,
    afterOptions: [{ value: '', label: 'Nothing: it starts at once' }, ...above.map((s) => ({ value: s.key, label: s.label }))],
    error: (field) => wrong[field] ?? null,
    problem: refusals.problem,
    save: () => {
      const label = form.label.trim()
      const expectedDays = /^\d{1,3}$/.test(form.days.trim()) ? Number(form.days) : NaN
      const bad = { ...(label ? {} : { label: 'Give the step a name.' }), ...(expectedDays >= min && expectedDays <= max ? {} : { days: `Enter a number of days from ${min} to ${max}.` }) }
      setWrong(bad)
      if (Object.keys(bad).length > 0) return
      const next: StepDefinition = {
        key: step?.key ?? `own-${crypto.randomUUID()}`,
        kind: step?.kind ?? 'hand',
        label,
        about: form.about.trim(),
        asked: form.asked,
        expectedDays,
        waitsFor: form.waitsFor || null,
        required: form.required,
        on: form.on
      }
      void send(step ? steps.map((s) => (s.key === step.key ? next : s)) : [...steps, next])
    },
    saving,
    remove:
      step === null || readOff
        ? null
        : () => {
            void confirm({ title: `Remove “${step.label}”?`, body: 'Clients who start from now on don’t get it. Those under way keep it.', confirmLabel: 'Remove it', tone: 'danger' }).then((yes) => {
              if (yes) void send(steps.filter((s) => s.key !== step.key))
            })
          },
    onClose
  }
}
