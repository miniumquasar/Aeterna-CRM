/**
 * The move dialog for many files: state and actions for MoveDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * files domain (block 11B, 08 §5.4; 02_AppFlow §13.12).
 *
 * For the files handed to it (the ticked ones). Only a file that is in the
 * client's folder can be moved: a sealed file is in the app's encrypted
 * store and a missing one is nowhere, so those are said before anything is
 * sent, with why, and left out. The rest go to a sub-folder of their own
 * client's folder, or of another client's whom the person may also see,
 * with one `files.move`.
 *
 * Afterwards: when every file moved under its own name, a toast says so and
 * the dialog closes. When a file stayed where it was (it is already there,
 * it is open in a program…) or took a number because its name was taken
 * where it went, the dialog stays open and says which, in the main
 * process's words.
 *
 * A screen never sends a path: files go by their records, a folder by its
 * name and a client by its id. Every change invalidates FILES_QUERIES.
 *
 *   <MoveDialogView {...useMoveDialog({ files, clientId, subFolders, onClose })} />
 */
import { useState } from 'react'
import type { FileNotMoved } from '@shared/contracts/files'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { toast } from '@renderer/stores/toast'
import { sortFiles } from './filesState'
import { FILES_QUERIES, type FileRow } from './useClientFilesTab'
import type { OtherClient } from './useFileDialog'

export interface MoveDialogProps {
  /** The files to move: the ticked ones, as the list has them. */
  files: readonly FileRow[]
  /** The client whose files they are. */
  clientId: number
  /** That client's sub-folders, as the tab's list has them. */
  subFolders: readonly string[]
  onClose: () => void
}

/** The dialog's fields, as a refusal names them. */
export type MoveDialogField = 'subFolder' | 'clientId'

/** A file that is not sent, with why in a few words. */
export interface LeftOut {
  id: number
  name: string
  why: string
}

/** What a move came to, when there is something to say beyond "moved". */
export interface MoveOutcome {
  /** "3 of 5 files moved to Tax", or "No file was moved". */
  summary: string
  /** The files that stayed where they were, each with the main process's reason. */
  stayed: FileNotMoved[]
  /** The files that took a number because their name was taken where they went. */
  renamed: Array<{ id: number; was: string; now: string }>
}

export interface MoveDialogState {
  /** The file's name, or "3 files". */
  what: string
  clientId: number
  onClose: () => void
  /** How many of the files can be moved: those that are in the client's folder. */
  movable: number
  /** The files that lie in no folder, so are not sent. */
  leftOut: LeftOut[]
  /** True once the person has chosen to move the files to another client. */
  toAnother: boolean
  setToAnother: (toAnother: boolean) => void
  other: OtherClient | null
  setOther: (other: OtherClient | null) => void
  /** The sub-folders offered: the files' own client's, or the other client's once one is chosen. */
  folders: readonly string[]
  /** True while the other client's sub-folders are being read. */
  readingFolders: boolean
  /** The sub-folder chosen; '' until one is, while the files stay with their client. */
  folder: string
  setFolder: (folder: string) => void
  errors: Partial<Record<MoveDialogField, string>>
  /** A refusal that names none of the dialog's fields. */
  problem: string | null
  move: () => void
  moving: boolean
  /** Null until a move left something to say; then the dialog shows it in place of its fields. */
  outcome: MoveOutcome | null
}

export const WHY_SEALED = 'Sealed in the app, so it lies in no folder. Unseal it to move it.'
export const WHY_MISSING = 'Missing from the client’s folder, so there is nothing to move until it is found again.'

export function useMoveDialog({ files, clientId, subFolders, onClose }: MoveDialogProps): MoveDialogState {
  const [toAnother, setToAnother] = useState(false)
  const [other, setOther] = useState<OtherClient | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [errors, setErrors] = useState<Partial<Record<MoveDialogField, string>>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<MoveOutcome | null>(null)
  const moveFiles = useApiMutation('files.move', { invalidates: FILES_QUERIES })
  // The other client's own sub-folders, once one is chosen: a folder made outside the app differs from client to client.
  const theirs = useApiQuery('files.list', { clientId: other?.id ?? 0 }, { enabled: toAnother && other !== null })

  // In name order, as the list shows them, whatever order they were ticked in.
  const named = sortFiles(files)
  const movable = named.filter((file) => file.state === 'present')
  const leftOut: LeftOut[] = named.filter((file) => file.state !== 'present').map((file) => ({ id: file.id, name: file.fileName, why: file.state === 'sealed' ? WHY_SEALED : WHY_MISSING }))
  const folders = toAnother ? (other ? (theirs.data?.subFolders ?? []) : []) : subFolders
  // Staying with their client, the files go nowhere until a folder is chosen; going to another, they go to General unless one is.
  const fallback = toAnother ? (folders.includes('General') ? 'General' : (folders[0] ?? '')) : ''
  const folder = chosen !== null && folders.includes(chosen) ? chosen : fallback

  const move = (): void => {
    setProblem(null)
    setErrors({})
    if (toAnother && !other) return setErrors({ clientId: 'Choose the client to move them to.' })
    if (!folder) return setErrors({ subFolder: 'Choose the folder they go in.' })
    const where = toAnother && other ? `${other.name}’s ${folder} folder` : folder
    moveFiles.mutate(
      { ids: movable.map((file) => file.id), subFolder: folder, ...(toAnother && other ? { clientId: other.id } : {}) },
      {
        onSuccess: (r) => {
          const renamed = r.moved.flatMap((now) => {
            const was = movable.find((file) => file.id === now.id)?.fileName
            return was !== undefined && was !== now.fileName ? [{ id: now.id, was, now: now.fileName }] : []
          })
          if (r.notMoved.length === 0 && renamed.length === 0) {
            toast.success(r.moved.length === 1 ? 'File moved' : `${r.moved.length} files moved`, { description: `To ${where}` })
            return onClose()
          }
          const summary = r.moved.length === 0 ? 'No file was moved' : `${r.moved.length} of ${plural(movable.length, 'file')} moved to ${where}`
          setOutcome({ summary, stayed: r.notMoved, renamed })
        },
        onError: (err) => {
          const refused = refusedField(err)
          if (refused.field === 'subFolder' || refused.field === 'clientId') setErrors({ [refused.field]: refused.message })
          else setProblem(refused.message)
        }
      }
    )
  }

  return {
    what: files.length === 1 ? files[0].fileName : plural(files.length, 'file'),
    clientId,
    onClose,
    movable: movable.length,
    leftOut,
    toAnother,
    setToAnother: (on) => {
      setToAnother(on)
      setChosen(null)
      setErrors({})
    },
    other,
    setOther: (client) => {
      setOther(client)
      setChosen(null)
      setErrors({})
    },
    folders,
    readingFolders: toAnother && other !== null && theirs.isLoading,
    folder,
    setFolder: (name) => {
      setChosen(name)
      setErrors({})
    },
    errors,
    problem,
    move,
    moving: moveFiles.isPending,
    outcome
  }
}
