/**
 * The unlock page's hook: state and actions for UnlockAppView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * backup domain.
 *
 * Start-up opens the page when the database key is missing, damaged or wrong
 * (recoverDatabaseKey() in src/main/backup/startup.ts). The database isn't
 * open yet, so only the unlock channels answer:
 *  - `unlock.status`: whether this is the unlock window, why the key didn't
 *    open the database, and where the data folder is; read once, never
 *    retried on its own;
 *  - `unlock.submit`: the key as typed, sent only once it reads as a whole
 *    key (parseRecoveryKey()); a refusal naming a group (`group1` to
 *    `group13`) is shown against that group, any other under the boxes;
 *  - `unlock.quit`: Close AETERNA CRM, a refusal shown under the boxes.
 *
 * Neither change invalidates anything: there is no database to read yet, and
 * once the key opens it start-up carries on and the window closes.
 *
 *   const page = useUnlockApp()
 *   <UnlockAppView {...page} />
 */
import { useState } from 'react'
import type { UnlockProblem } from '@shared/contracts/backup'
import { parseRecoveryKey } from '@shared/domain/recovery'
import { ApiCallError, errorMessage, useApiMutation, useApiQuery } from '../../lib/api'
import { emptyRecoveryGroups, recoveryText } from './RecoveryKeyInput'

/** A slip in the key as typed, or main's refusal: against the group it names (1 to 13), or the whole key. */
export interface UnlockError {
  group: number | null
  message: string
}

/** The form, while there is a key to type. */
export interface UnlockFormState {
  stage: 'form'
  /** Why the key file didn't open the database. */
  problem: UnlockProblem
  /** Where the data folder is, so the person knows which practice this is. */
  dataFolder: string | null
  /** The 13 boxes as typed. */
  groups: string[]
  /** A box changed: takes the slip or refusal shown away. */
  onGroups: (groups: string[]) => void
  error: UnlockError | null
  /** Checks the key as typed and, once it reads, sends it. */
  submit: () => void
  unlocking: boolean
  /** Close AETERNA CRM. */
  quit: () => void
  quitting: boolean
}

/** What UnlockAppView draws, and what it calls back. */
export type UnlockAppState =
  | { stage: 'loading' }
  | { stage: 'loadProblem'; error: ApiCallError; onRetry: () => void; retrying: boolean }
  /** Not the unlock window, or the database is open: nothing to unlock. */
  | { stage: 'nothingToUnlock' }
  /** The key opened the database; start-up carries on. */
  | { stage: 'unlocked'; fingerprint: string }
  | UnlockFormState

/** The group a refusal names (`group1` to `group13`), or null for the whole key. */
function groupOf(err: unknown): number | null {
  const m = err instanceof ApiCallError && err.field ? /^group(\d+)$/.exec(err.field) : null
  return m ? Number(m[1]) : null
}

export function useUnlockApp(): UnlockAppState {
  const status = useApiQuery('unlock.status', undefined, { staleTime: Infinity, retry: false })
  const [groups, setGroups] = useState<string[]>(emptyRecoveryGroups)
  const [error, setError] = useState<UnlockError | null>(null)
  const unlock = useApiMutation('unlock.submit', {
    onError: (err) => setError({ group: groupOf(err), message: err.message })
  })
  const quit = useApiMutation('unlock.quit', {
    onError: (err) => setError({ group: null, message: errorMessage(err) })
  })

  if (status.isPending) return { stage: 'loading' }
  if (status.isError) return { stage: 'loadProblem', error: status.error, onRetry: () => void status.refetch(), retrying: status.isFetching }
  const s = status.data
  if (!s.active || !s.problem) return { stage: 'nothingToUnlock' }
  if (unlock.isSuccess) return { stage: 'unlocked', fingerprint: unlock.data.fingerprint }

  const submit = (): void => {
    const check = parseRecoveryKey(recoveryText(groups))
    if (!check.ok) {
      setError({ group: check.group, message: check.message })
      return
    }
    setError(null)
    unlock.mutate({ recoveryKey: recoveryText(groups) })
  }

  return {
    stage: 'form',
    problem: s.problem,
    dataFolder: s.dataFolder,
    groups,
    onGroups: (g) => {
      setGroups(g)
      setError(null)
    },
    error,
    submit,
    unlocking: unlock.isPending,
    quit: () => quit.mutate(undefined),
    quitting: quit.isPending
  }
}
