/**
 * The first-run wizard's last step: state and actions for DoneStepView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * auth domain.
 *
 * The channels:
 *  - `setup.status`: which steps were done or left for later, for the
 *    summary of what setup covered (shown once it has come);
 *  - `setup.finish`: Open AETERNA CRM, invalidating through SETUP_QUERIES so
 *    the gate reads again that setup is complete and shows the shell; a
 *    refusal is kept as the step's alert line.
 *
 * Also here: the heading with the firm's name, each summary line's words
 * (Done., Left for later. You’ll find it in …, or Any time in …), and Back.
 *
 *   const s = useDoneStep({ status, back })
 *   <DoneStepView {...s} />
 */
import { useState } from 'react'
import type { SetupStepState } from '@shared/contracts/auth'
import type { Channel } from '@shared/ipc/contract'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { SETUP_STEPS, type SetupStepId, type SetupStepProps } from './steps'

/** What finishing the wizard reads again: who is signed in, and how far setup is. */
export const SETUP_QUERIES: readonly Channel[] = ['auth.status', 'setup.status']

/** How the summary shows a step: done, left for later, or passed without the app being able to tell. */
export type DoneStepLineKind = 'done' | 'later' | 'any-time'

/** One line of the summary of what setup covered. */
export interface DoneStepLine {
  id: SetupStepId
  title: string
  kind: DoneStepLineKind
  /** "Done.", "Left for later. You’ll find it in Settings → Vault." or "Any time in Settings → Vault." */
  note: string
}

export interface DoneStepState {
  /** "Alder & Birch LLP is ready", or "The practice is ready" before the firm has a name. */
  heading: string
  /** The summary's lines, once setup.status has come; null until then. */
  lines: DoneStepLine[] | null
  /** Why the wizard couldn't finish, or null. */
  error: string | null
  /** Open AETERNA CRM is being sent. */
  finishing: boolean
  /** Open AETERNA CRM: finish the wizard. */
  finish: () => void
  back: () => void
}

/** The summary's line for a step in the state given, its work to be found later where given (else Settings). */
function lineFor(id: SetupStepId, title: string, state: SetupStepState, later?: string): DoneStepLine {
  const where = later ?? 'Settings'
  if (state === 'done') return { id, title, kind: 'done', note: 'Done.' }
  if (state === 'skipped' || state === 'todo') return { id, title, kind: 'later', note: `Left for later. You’ll find it in ${where}.` }
  return { id, title, kind: 'any-time', note: `Any time in ${where}.` }
}

export function useDoneStep({ status, back }: Pick<SetupStepProps, 'status' | 'back'>): DoneStepState {
  const [error, setError] = useState<string | null>(null)
  const setup = useApiQuery('setup.status', undefined)
  const finish = useApiMutation('setup.finish', { invalidates: SETUP_QUERIES, onError: (err) => setError(err.message) })
  const states = new Map(setup.data?.steps.map((s) => [s.id, s.state]) ?? [])
  return {
    heading: status.firmName ? `${status.firmName} is ready` : 'The practice is ready',
    lines: setup.data ? SETUP_STEPS.filter((s) => s.later).map((s) => lineFor(s.id, s.title, states.get(s.id) ?? 'passed', s.later)) : null,
    error,
    finishing: finish.isPending,
    finish: () => finish.mutate(),
    back
  }
}
