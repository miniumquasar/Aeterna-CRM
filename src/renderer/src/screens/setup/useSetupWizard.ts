/**
 * The first-run wizard: state and actions for SetupWizardView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth
 * domain.
 *
 * The channels:
 *  - `setup.status`: which steps are done or left for later and where the
 *    wizard carries on (`resumeAt`), read afresh each time it opens;
 *  - `setup.progress`: the step the wizard moved to, once the first partner
 *    can sign in, so it carries on there after a restart; the status it
 *    returns is written straight into the `setup.status` query.
 *
 * Also here: the step chosen, the first-run question's answer and its
 * restore dialog (07 §41 and §56.1), the draft the steps before the first
 * partner collect, which steps can be reopened, and each step's place in the
 * list beside the wizard (done, left for later, this step, or to come).
 *
 * With the first-run question on, a PC where nobody can sign in and no firm
 * is saved is asked it before the steps; No starts the steps at Firm
 * details, either as they stand or with Import straight after the first
 * partner (IMPORT_FIRST). Once the firm is saved it doesn't return.
 *
 *   const w = useSetupWizard(status, firstRunChoice)
 *   // the container picks Loading, LoadProblem or SetupWizardView from w.state
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { AuthStatus, SetupStepState } from '@shared/contracts/auth'
import { apiQueryKey, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { SETUP_STEPS, type SetupDraft, type SetupStep, type SetupStepId, type SetupStepProps } from './steps'

const PARTNER = SETUP_STEPS.findIndex((s) => s.id === 'partner')

/** *Start a new practice and bring in our workbook* (07 §56.1): the same steps, with Import straight after the first partner. */
const IMPORT_FIRST: readonly SetupStep[] = [
  ...SETUP_STEPS.slice(0, PARTNER + 1),
  ...SETUP_STEPS.filter((s) => s.id === 'import'),
  ...SETUP_STEPS.slice(PARTNER + 1).filter((s) => s.id !== 'import')
]

/** How the person answered the first-run question's *No*. */
type NewPractice = 'new' | 'new-import'

/** One step in the list beside the wizard. */
export interface SetupStepRow {
  id: SetupStepId
  title: string
  description: string
  /** The step shown now. */
  active: boolean
  /** A step before the one shown. */
  passed: boolean
  /** Passed, and its work is done. */
  ticked: boolean
  /** Passed, but its domain says its work isn't done (or Import brought forward and skipped): left for later. */
  later: boolean
}

/** The first-run question (07 §41), asked before the steps while nobody can sign in and no firm is saved. */
export interface SetupChoiceState {
  state: 'choice'
  /** The firm's name for the heading, or null before it is saved. */
  firmName: string | null
  /** *No, start a new practice*: the steps as they stand. */
  startNew: () => void
  /** *No, start a new practice and bring in our workbook*: Import straight after the first partner. */
  startNewWithImport: () => void
  /** *Yes*: the restore dialog. */
  openRestore: () => void
  /** The restore dialog is open. */
  restoring: boolean
  closeRestore: () => void
}

/** The steps, one shown at a time. */
export interface SetupStepsState {
  state: 'steps'
  /** The firm's name for the heading, or null before it is saved. */
  firmName: string | null
  /** Every step, in the order shown (Import brought forward when chosen). */
  rows: SetupStepRow[]
  /** Where the step shown is, from 0. */
  at: number
  /** The step shown. */
  current: SetupStep
  /** What the step shown is given: the draft, Continue and Back, and whether Back is off. */
  stepProps: SetupStepProps
  /** Offer to restore from a backup under the steps: only while nobody can sign in. */
  restoreOffer: boolean
}

export type SetupWizardReady = SetupChoiceState | SetupStepsState

export type SetupWizardState =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | SetupWizardReady

export function useSetupWizard(status: AuthStatus, firstRunChoice: boolean): SetupWizardState {
  const setup = useApiQuery('setup.status', undefined, { staleTime: 0 })
  const queryClient = useQueryClient()
  const [chosen, setChosen] = useState<SetupStepId | null>(null)
  const [newPractice, setNewPractice] = useState<NewPractice | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [draft, setDraft] = useState<SetupDraft>({ firmName: status.firmName ?? '' })
  const progress = useApiMutation('setup.progress', {
    onSuccess: (data) => queryClient.setQueryData(apiQueryKey('setup.status', undefined), data)
  })

  if (setup.isPending) return { state: 'loading' }
  if (setup.isError) return { state: 'error', error: setup.error, retry: () => void setup.refetch(), retrying: setup.isFetching }

  const data = setup.data
  const stateOf = (id: SetupStepId): SetupStepState => data.steps.find((s) => s.id === id)?.state ?? 'todo'
  const firmName = status.firmName

  // The first-run question, before the steps: only while nobody can sign in and no firm is saved.
  if (firstRunChoice && status.setupNeeded && !newPractice && stateOf('firm') !== 'done') {
    return {
      state: 'choice',
      firmName,
      startNew: () => setNewPractice('new'),
      startNewWithImport: () => setNewPractice('new-import'),
      openRestore: () => setRestoring(true),
      restoring,
      closeRestore: () => setRestoring(false)
    }
  }

  const importFirst = newPractice === 'new-import'
  const steps = importFirst ? IMPORT_FIRST : SETUP_STEPS
  const indexOf = (id: SetupStepId): number => steps.findIndex((s) => s.id === id)
  // Once the partner exists, the steps before it are done and can't be reopened.
  const firstAvailable = status.setupNeeded ? 0 : PARTNER + 1
  const at = Math.max(firstAvailable, chosen ? indexOf(chosen) : indexOf(data.resumeAt))
  const current = steps[at]

  const go = (index: number): void => {
    const target = steps[Math.max(firstAvailable, Math.min(steps.length - 1, index))]
    setChosen(target.id)
    // Remembered once a partner can sign in, so the wizard carries on here after a restart. Import brought
    // forward isn't: a restart there carries on at the step after the partner, with Import in its usual place.
    if (!status.setupNeeded && indexOf(target.id) > PARTNER && !(importFirst && target.id === 'import')) progress.mutate({ at: target.id })
  }

  const rows = steps.map((s, i): SetupStepRow => {
    const state = stateOf(s.id)
    const passed = i < at
    // Only a step whose domain says its work isn't done counts as left for later. Import brought forward
    // and skipped reads as todo (it is after the furthest step recorded), so it counts too.
    const later = passed && (state === 'skipped' || (importFirst && state === 'todo'))
    return { id: s.id, title: s.title, description: s.description, active: i === at, passed, ticked: passed && !later, later }
  })

  return {
    state: 'steps',
    firmName,
    rows,
    at,
    current,
    stepProps: {
      status,
      draft,
      updateDraft: (patch) => setDraft((d) => ({ ...d, ...patch })),
      next: () => go(at + 1),
      back: () => go(at - 1),
      isFirst: at === firstAvailable
    },
    restoreOffer: status.setupNeeded
  }
}
