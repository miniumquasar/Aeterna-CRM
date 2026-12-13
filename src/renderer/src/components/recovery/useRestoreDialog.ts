/**
 * Restoring from a backup file anywhere: state and actions for
 * RestoreDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the backup domain.
 *
 * The channels:
 *  - `backup.chooseFile`: the file chosen and what it holds; choosing one
 *    starts the key and the problems afresh, and a refusal is shown as the
 *    problem.
 *  - `backup.restoreFile`: restores it, with the key from its recovery sheet
 *    when this PC's own key doesn't open it (checked here first, so a slip
 *    names its group), invalidating through BACKUP_QUERIES. In Settings it
 *    asks for the password again first (withReauth); on a new PC nobody is
 *    signed in, so it doesn't.
 *
 * A refusal of the key marks the group it names; a file that can no longer be
 * read goes back to choosing one, with the reason; anything else is shown as
 * the problem. Closing starts the dialog afresh, except while the restore
 * runs or the app restarts.
 *
 * On a Mac only, a battery under 20 % and not charging (useBattery) puts a
 * note in the dialog before the restore; nothing is blocked (M-077, P9.72l).
 * Also on a Mac only, `backup.chooseFile` invalidates `backup.status`: a
 * backup opened from Finder is taken by the choose (P9.72g), so Settings →
 * Backups stops offering it by name (P9.72r).
 *
 *   const dialog = useRestoreDialog({ mode, onClose, onPrepared })
 *   <RestoreDialogView open={open} mode={mode} {...dialog} />
 */
import { useState } from 'react'
import type { ChosenBackupFile, RestorePrepared } from '@shared/contracts/backup'
import { parseRecoveryKey } from '@shared/domain/recovery'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { ApiCallError, errorMessage, useApiMutation } from '@renderer/lib/api'
import { isMac } from '@renderer/lib/platform'
import { useBattery } from '@renderer/lib/useBattery'
import { BACKUP_QUERIES } from '@renderer/screens/settings/useBackupsSection'
import { emptyRecoveryGroups, recoveryText } from './RecoveryKeyInput'

/** 'setup': a new PC, nobody signed in, restarts at once. 'settings': a partner, swapped in at the next start. */
export type RestoreMode = 'setup' | 'settings'

/** A slip in the key, or the main process's refusal of it, with the group (1 to 13) it names. */
export interface RestoreKeyError {
  group: number | null
  message: string
}

export interface RestoreDialogOptions {
  mode: RestoreMode
  onClose: () => void
  onPrepared?: (r: RestorePrepared) => void
}

export interface RestoreDialogState {
  /** The backup file chosen, with what it holds, or null until one is. */
  chosen: ChosenBackupFile | null
  /** This PC's own key doesn't open the chosen file, so the key from its recovery sheet is typed. */
  needsKey: boolean
  /** The key's 13 groups as typed. */
  groups: string[]
  /** Typing in the key's boxes; clears the key's error. */
  changeGroups: (groups: string[]) => void
  keyError: RestoreKeyError | null
  /** What went wrong choosing or restoring the file, shown under it. */
  problem: string | null
  /** The restore once it is prepared (Settings) or restarting the app (a new PC). */
  done: RestorePrepared | null
  /** A file is being chosen. */
  choosing: boolean
  /** The restore is under way. */
  restoring: boolean
  /** Choose a backup file… and Choose another. */
  chooseFile: () => void
  /** Restore and restart, or Prepare the restore (and Enter in the key's boxes). */
  submit: () => void
  /** Closes the dialog and starts it afresh; does nothing while the restore runs or the app restarts. */
  close: () => void
  /** On a Mac, the battery is under 20 % and not charging: a note says so before the restore; false everywhere else (P9.72l). */
  batteryLow: boolean
}

/** The group a refusal of the key names ('group4' → 4), or null. */
function groupOf(err: unknown): number | null {
  const m = err instanceof ApiCallError && err.field ? /^group(\d+)$/.exec(err.field) : null
  return m ? Number(m[1]) : null
}

export function useRestoreDialog({ mode, onClose, onPrepared }: RestoreDialogOptions): RestoreDialogState {
  const [chosen, setChosen] = useState<ChosenBackupFile | null>(null)
  const [groups, setGroups] = useState<string[]>(emptyRecoveryGroups)
  const [keyError, setKeyError] = useState<RestoreKeyError | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<RestorePrepared | null>(null)
  const choose = useApiMutation('backup.chooseFile', {
    // On a Mac the choose may take the backup opened from Finder, which the Backups banner offers by name (P9.72r).
    invalidates: isMac() ? ['backup.status'] : [],
    onSuccess: (r) => {
      if (!r) return
      setChosen(r)
      setGroups(emptyRecoveryGroups())
      setKeyError(null)
      setProblem(null)
    },
    onError: (err) => setProblem(err.message)
  })
  const restore = useApiMutation('backup.restoreFile', { invalidates: BACKUP_QUERIES })
  const battery = useBattery()

  const close = (): void => {
    if (restore.isPending || done?.restarting) return
    setChosen(null)
    setGroups(emptyRecoveryGroups())
    setKeyError(null)
    setProblem(null)
    setDone(null)
    onClose()
  }

  const needsKey = !!chosen && !chosen.summary.ownKey
  const submit = async (): Promise<void> => {
    if (!chosen) return
    setProblem(null)
    if (needsKey) {
      const check = parseRecoveryKey(recoveryText(groups))
      if (!check.ok) {
        setKeyError({ group: check.group, message: check.message })
        return
      }
    }
    setKeyError(null)
    const req = { token: chosen.token, recoveryKey: needsKey ? recoveryText(groups) : null }
    try {
      const r = mode === 'settings' ? await withReauth(() => restore.mutateAsync(req), { action: 'restore a backup' }) : await restore.mutateAsync(req)
      setDone(r)
      onPrepared?.(r)
    } catch (err) {
      if (err instanceof ReauthCancelled) return
      if (err instanceof ApiCallError && (err.field === 'recoveryKey' || groupOf(err))) setKeyError({ group: groupOf(err), message: err.message })
      else if (err instanceof ApiCallError && err.field === 'token') {
        setChosen(null)
        setProblem(err.message)
      } else setProblem(errorMessage(err))
    }
  }

  return {
    chosen,
    needsKey,
    groups,
    changeGroups: (g) => {
      setGroups(g)
      setKeyError(null)
    },
    keyError,
    problem,
    done,
    choosing: choose.isPending,
    restoring: restore.isPending,
    chooseFile: () => choose.mutate(undefined),
    submit: () => void submit(),
    close,
    batteryLow: battery.low
  }
}
