/**
 * Settings → Onboarding: state and actions for OnboardingSectionView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * intake domain.
 *
 * The channels: `clientOnboarding.settings`, the practice's list of steps and
 * how often a client is asked again; and `clientOnboarding.saveSettings`
 * (partners), which takes the whole list: moving a step saves it in its new
 * place, and the step dialog saves it with that step changed, added or gone.
 */
import { useState } from 'react'
import type { OnboardingSettings } from '@shared/contracts/onboarding'
import { CHASE_DAYS, type StepDefinition } from '@shared/domain/onboarding'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'

/** What a changed list or number makes stale: itself, and whom to ask again. */
const SETTINGS_QUERIES: readonly Channel[] = ['clientOnboarding.settings', 'clientOnboarding.chasers']

export interface OnboardingSectionReady {
  state: 'ready'
  /** Whether this person may change them: a partner. */
  mayChange: boolean
  steps: StepDefinition[]
  /** Moves a step one place up (-1) or down (1). */
  move: (step: StepDefinition, by: -1 | 1) => void
  /** The step whose dialog is open; 'new' for one that is being added. */
  editing: StepDefinition | 'new' | null
  edit: (step: StepDefinition | 'new') => void
  closeEdit: () => void
  /** Saves the list as the dialog gives it. Throws the refusal. */
  saveSteps: (steps: StepDefinition[]) => Promise<void>
  /** The box, as typed. */
  days: string
  setDays: (text: string) => void
  limits: typeof CHASE_DAYS
  daysError: string | null
  changed: boolean
  saveDays: () => void
  saving: boolean
}

export type OnboardingSectionState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | OnboardingSectionReady

export function useOnboardingSection(): OnboardingSectionState {
  const mayChange = roleAtLeast(useActor()?.role, 'partner')
  const found = useApiQuery('clientOnboarding.settings', undefined)
  const saving = useApiMutation('clientOnboarding.saveSettings', { invalidates: SETTINGS_QUERIES })
  const [editing, setEditing] = useState<StepDefinition | 'new' | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const [daysError, setDaysError] = useState<string | null>(null)

  if (found.isError && !found.data) return { state: 'error', error: found.error, retry: () => void found.refetch(), retrying: found.isFetching }
  if (!found.data) return { state: 'loading' }
  const now: OnboardingSettings = found.data
  const days = typed ?? String(now.chaseDays)

  return {
    state: 'ready',
    mayChange,
    steps: now.steps,
    move: (step, by) => {
      const from = now.steps.findIndex((s) => s.key === step.key)
      const steps = now.steps.filter((s) => s.key !== step.key)
      steps.splice(from + by, 0, step)
      saving.mutate({ steps, chaseDays: now.chaseDays }, { onError: (err) => toast.error(`“${step.label}” wasn’t moved`, { description: errorMessage(err) }) })
    },
    editing,
    edit: setEditing,
    closeEdit: () => setEditing(null),
    saveSteps: async (steps) => {
      await saving.mutateAsync({ steps, chaseDays: now.chaseDays })
      setEditing(null)
    },
    days,
    setDays: (text) => {
      setTyped(text)
      setDaysError(null)
    },
    limits: CHASE_DAYS,
    daysError,
    changed: days.trim() !== String(now.chaseDays),
    saveDays: () => {
      const chaseDays = /^\d{1,3}$/.test(days.trim()) ? Number(days) : NaN
      if (!(chaseDays >= CHASE_DAYS.min && chaseDays <= CHASE_DAYS.max)) return setDaysError(`Enter a number of days from ${CHASE_DAYS.min} to ${CHASE_DAYS.max}.`)
      saving.mutate(
        { steps: now.steps, chaseDays },
        {
          onSuccess: () => {
            setTyped(null)
            toast.success('Saved')
          },
          onError: (err) => setDaysError(errorMessage(err))
        }
      )
    },
    saving: saving.isPending
  }
}
