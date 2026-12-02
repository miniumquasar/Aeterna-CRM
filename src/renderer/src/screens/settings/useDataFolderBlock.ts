/**
 * Settings → Backups → *The data folder* (07 §58.4, §60.3; OD-105): state and
 * actions for DataFolderBlock.tsx, which draws what this returns. Partners
 * only; managers, who also open Settings → Backups, get `hidden` and nothing
 * is read. BackupsSection.tsx mounts it only with the networkFolders switch
 * on (off until P9.59), so with the switch off none of this runs. Owned by
 * the backup domain.
 *
 * The channels:
 *  - `data.location`: the data folder's path, and whether it is on this PC or
 *    in a shared network folder (the badge);
 *  - `system.openDataFolder`: **Open the folder**, with a toast if it can't.
 *
 * **Move the practice…** opens a dialog that calls nothing: a practice
 * changes place or way through a backup and a restore, never a move of the
 * folder (OD-105), so the dialog explains the three steps. While AETERNA CRM
 * is read-only (the licence, useReadOnly) the block is shown with both
 * buttons off.
 *
 *   const folder = useDataFolderBlock()
 *   if (folder.state !== 'hidden') <DataFolderBlock {...folder} />
 */
import { useState } from 'react'
import type { DataFolderKind } from '@shared/contracts/system'
import { roleAtLeast } from '@shared/domain/roles'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useActor } from '@renderer/stores/session'

export interface DataFolderBlockReady {
  state: 'ready'
  /** The folder holding the database, documents and backups, as `data.location` names it. */
  root: string
  /** local: *This PC*; network: *Shared network folder, one PC at a time*. */
  kind: DataFolderKind
  /** AETERNA CRM is read-only: the block is shown, its buttons off. */
  readOnly: boolean
  /** Why, in a sentence; null while changes are allowed. */
  readOnlyReason: string | null
  /** **Open the folder** (`system.openDataFolder`). */
  openFolder: () => void
  openingFolder: boolean
  /** The **Move the practice…** dialog, which calls nothing. */
  moveOpen: boolean
  openMove: () => void
  closeMove: () => void
}

export type DataFolderBlockState =
  | { state: 'hidden' }
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | DataFolderBlockReady

export function useDataFolderBlock(): DataFolderBlockState {
  const partner = roleAtLeast(useActor()?.role, 'partner')
  const { readOnly, reason } = useReadOnly()
  const location = useApiQuery('data.location', undefined, { enabled: partner, staleTime: 60_000 })
  const open = useApiMutation('system.openDataFolder', {
    onError: (err) => toast.error('The data folder couldn’t be opened', { description: errorMessage(err) })
  })
  const [moveOpen, setMoveOpen] = useState(false)

  if (!partner) return { state: 'hidden' }
  if (location.isPending) return { state: 'loading' }
  if (location.isError) return { state: 'error', error: location.error, retry: () => void location.refetch(), retrying: location.isFetching }
  return {
    state: 'ready',
    root: location.data.root,
    kind: location.data.kind,
    readOnly,
    readOnlyReason: reason,
    openFolder: () => {
      if (!readOnly) open.mutate(undefined)
    },
    openingFolder: open.isPending,
    moveOpen: moveOpen && !readOnly,
    openMove: () => {
      if (!readOnly) setMoveOpen(true)
    },
    closeMove: () => setMoveOpen(false)
  }
}
