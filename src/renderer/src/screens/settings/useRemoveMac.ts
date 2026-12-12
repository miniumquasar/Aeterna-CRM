/**
 * Settings → Backups → *Remove AETERNA from this Mac* (block 9I, P9.73s;
 * M-187): state and actions for RemoveMacBlockView.tsx, which draws what
 * this returns. BackupsSection.tsx mounts it (P9.73t).
 *
 * A Mac has no uninstaller, so a partner can remove the practice's data from
 * this Mac here: the block lists what is deleted, what stays (the backups)
 * and what only the person can remove (the app and its Keychain item); the
 * dialog asks for the password and a typed REMOVE, then:
 *  - `auth.reauth` with the password (main asks for it again in the last few
 *    minutes before the removal);
 *  - `system.removeThisMac`, which main refuses without a backup from the
 *    last hour, for a network data folder, or while another computer has the
 *    folder open; its sentence shows in the dialog. On success it answers
 *    with the paths it is deleting, the backup folders it keeps and what is
 *    left for the person, and the app closes itself a moment later.
 *
 * Partners on a Mac only: anyone else, and every partner off a Mac
 * (lib/platform.ts), gets `hidden`, and nothing is called. While AETERNA CRM
 * is read-only (the licence) the block shows with its button off, as main
 * refuses the write.
 *
 *   const remove = useRemoveMac()
 *   if (remove.state !== 'hidden') <RemoveMacBlockView {...remove} />
 */
import { useState } from 'react'
import type { RemoveThisMacResult } from '@shared/contracts/system'
import { roleAtLeast } from '@shared/domain/roles'
import { PRODUCT_NAME } from '@shared/product'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { isMac } from '@renderer/lib/platform'
import { useActor } from '@renderer/stores/session'

/** What the person types to confirm. */
export const REMOVE_WORD = 'REMOVE'

/** What goes, in the block's words (main's plan, ../../../../main/app/remove-data.ts, names each path). */
export const REMOVED_ITEMS: readonly string[] = [
  'The practice’s data folder on this Mac: the database, the documents and the settings',
  'The logs and the crash reports',
  `${PRODUCT_NAME}’s hidden files: its browser profile, the licence’s spare copy and the HMRC device ID`
]

/** What stays. */
export const KEPT_ITEMS: readonly string[] = ['Every backup, wherever its folder is: keep the latest one, with the recovery sheet, somewhere safe']

/** What only the person can remove, as main's LEFT_FOR_YOU says it. */
export const LEFT_FOR_YOU_ITEMS: readonly string[] = [
  `The app itself: drag ${PRODUCT_NAME} from Applications to the Bin.`,
  `The Keychain item “${PRODUCT_NAME} Safe Storage”: open Keychain Access, find it under login, and delete it.`
]

export interface RemoveMacReady {
  state: 'ready'
  removedItems: readonly string[]
  keptItems: readonly string[]
  leftForYouItems: readonly string[]
  /** AETERNA CRM is read-only: the block shows, its button off. */
  readOnly: boolean
  readOnlyReason: string | null
  /** The dialog that asks for the password and REMOVE. */
  open: boolean
  openDialog: () => void
  closeDialog: () => void
  password: string
  setPassword: (value: string) => void
  confirmText: string
  setConfirmText: (value: string) => void
  /** A password is typed and REMOVE is typed exactly. */
  canRemove: boolean
  remove: () => void
  removing: boolean
  /** Why the last try was refused, in main's words; null when there is none. */
  error: string | null
  /** Main's answer once it has started: what is going, what stays, what is left. */
  result: RemoveThisMacResult | null
}

export type RemoveMacState = { state: 'hidden' } | RemoveMacReady

export function useRemoveMac(): RemoveMacState {
  // Read in the hook's body, never at module scope (lib/platform.ts).
  const mac = isMac()
  const partner = roleAtLeast(useActor()?.role, 'partner')
  const { readOnly, reason } = useReadOnly()
  const reauth = useApiMutation('auth.reauth')
  const removal = useApiMutation('system.removeThisMac')
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RemoveThisMacResult | null>(null)

  if (!mac || !partner) return { state: 'hidden' }

  const removing = reauth.isPending || removal.isPending
  const canRemove = password.length > 0 && confirmText === REMOVE_WORD && !readOnly && !removing && result === null
  const reset = (): void => {
    setPassword('')
    setConfirmText('')
    setError(null)
  }

  return {
    state: 'ready',
    removedItems: REMOVED_ITEMS,
    keptItems: KEPT_ITEMS,
    leftForYouItems: LEFT_FOR_YOU_ITEMS,
    readOnly,
    readOnlyReason: reason,
    open,
    openDialog: () => {
      if (readOnly) return
      reset()
      setOpen(true)
    },
    closeDialog: () => {
      // Once main has started, the app is closing: the dialog stays with its answer.
      if (removing || result) return
      reset()
      setOpen(false)
    },
    password,
    setPassword: (v) => {
      setPassword(v)
      setError(null)
    },
    confirmText,
    setConfirmText: (v) => {
      setConfirmText(v)
      setError(null)
    },
    canRemove,
    remove: () => {
      if (!canRemove) return
      setError(null)
      void (async () => {
        try {
          await reauth.mutateAsync({ password })
          setPassword('')
          setResult(await removal.mutateAsync(undefined))
        } catch (err) {
          setError(errorMessage(err))
        }
      })()
    },
    removing,
    error,
    result
  }
}
