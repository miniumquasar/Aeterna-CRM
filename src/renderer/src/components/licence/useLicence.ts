/**
 * The licence, for any screen:
 *
 *   const status = useLicenceStatus()          // the query (Loading / LoadProblem as usual)
 *   const { readOnly, reason } = useReadOnly()  // before offering anything that saves
 *   const canEnter = useCanEnterKeys()          // partners and managers
 *
 * App.tsx re-reads every query when the licence changes (read-only begins
 * or ends, a key is entered, a new day), so these stay current without a
 * restart. For a button that saves, <WriteButton> (WriteButton.tsx) does the
 * explaining; for a form or panel, <ReadOnlyNote /> (ReadOnlyNote.tsx).
 */
import type { LicenceStatus } from '@shared/contracts/licence'
import { roleAtLeast } from '@shared/domain/roles'
import { useApiQuery } from '../../lib/api'
import { useActor } from '../../stores/session'
import { readOnlyReason } from './words'

/** The licence's status (public: it works before sign-in too). */
export function useLicenceStatus(): ReturnType<typeof useApiQuery<'licence.status'>> {
  return useApiQuery('licence.status', undefined, { staleTime: 60_000 })
}

export interface ReadOnlyState {
  /** True once the trial, or the licence and its grace, has ended: every save is refused. */
  readOnly: boolean
  /** Why, in a sentence a person can act on; null while changes are allowed. */
  reason: string | null
  /** The status, once read (null while loading, or when it couldn't be read: then nothing is held back). */
  status: LicenceStatus | null
}

/**
 * Whether AETERNA CRM is read-only, for screens that offer to save. While
 * the status is loading (or can't be read) it says not read-only: the main
 * process refuses a save anyway, with the same sentence.
 */
export function useReadOnly(): ReadOnlyState {
  const status = useLicenceStatus()
  const s = status.data ?? null
  return { readOnly: !!s?.readOnly, reason: readOnlyReason(s), status: s }
}

/** Partners and managers enter licence keys; everyone sees the licence. */
export function useCanEnterKeys(): boolean {
  return roleAtLeast(useActor()?.role, 'manager')
}
