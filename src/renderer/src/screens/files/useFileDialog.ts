/**
 * The file dialog: state and actions for FileDialogView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the files
 * domain (block 11B, 08 §5.4; 02_AppFlow §13.12).
 *
 * It starts afresh from the file it opens on and holds the name, the note,
 * where the file is to go (a sub-folder of its own client's folder, or of
 * another client's whom the person may also see) and the save:
 * `files.update` when the name or the note changed, then `files.move` when
 * the folder or the client did. A refusal is shown beside the field it
 * names, in the main process's words; a file that stayed where it was is
 * said beside the folder, with why. A missing file has only its note to
 * change, and a sealed one, which lies in no folder, its name and its note.
 *
 * A sealed file is a stored document (`documents.list`): what it is stored
 * under can be changed here too (`documents.update`), and a partner can
 * delete it, after being asked (`documents.delete`). The app deletes nothing
 * from a client's folder, so no other file has a Delete.
 *
 * A screen never sends a path: the file goes by its record, a folder by its
 * name and a client by its id. Every change invalidates FILES_QUERIES.
 *
 *   <FileDialogView {...useFileDialog({ file, clientId, subFolders, onClose })} />
 */
import { useState } from 'react'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type DocumentCategory } from '@shared/domain/comms'
import type { SelectOption } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { FILES_QUERIES, type FileRow } from './useClientFilesTab'

export interface FileDialogProps {
  file: FileRow
  /** The client whose file it is. */
  clientId: number
  /** That client's sub-folders, as the tab's list has them. */
  subFolders: readonly string[]
  onClose: () => void
}

/** The dialog's fields, as a refusal names them. */
export type FileDialogField = 'fileName' | 'note' | 'subFolder' | 'clientId' | 'category'

/** Another client to move the file to, as the client picker gives one. */
export interface OtherClient {
  id: number
  name: string
  code: string
}

/** The folder list's entry for leaving the file where it is. */
export const STAYS = ''

export interface FileDialogState {
  file: FileRow
  clientId: number
  onClose: () => void
  /** What of the file can be changed here: a missing file's note alone; a sealed file's name and note; a present file's place too. */
  can: { rename: boolean; move: boolean }
  fileName: string
  setFileName: (fileName: string) => void
  note: string
  setNote: (note: string) => void
  /** What a sealed file is stored under; null for a file in a folder, and until the stored document is read. */
  category: DocumentCategory | null
  setCategory: (category: DocumentCategory) => void
  categories: readonly SelectOption<DocumentCategory>[]
  /** True once the person has chosen to move the file to another client. */
  toAnother: boolean
  setToAnother: (toAnother: boolean) => void
  other: OtherClient | null
  setOther: (other: OtherClient | null) => void
  /** The sub-folders offered: the file's own client's, or the other client's once one is chosen. */
  folders: readonly string[]
  /** True while the other client's sub-folders are being read. */
  readingFolders: boolean
  /** The sub-folder chosen; STAYS to leave the file where it is (only while it stays with its client). */
  folder: string
  setFolder: (folder: string) => void
  /** The dialog's own check and a refusal's message, by the field it is about. */
  errors: Partial<Record<FileDialogField, string>>
  /** A refusal that names none of the dialog's fields. */
  problem: string | null
  /** Checks the name, then saves; the dialog closes once everything asked for is done. */
  save: () => void
  saving: boolean
  /** Deletes a sealed file for good, after asking: a partner's, and no other file's. */
  remove: (() => void) | undefined
  removing: boolean
}

const CATEGORIES: readonly SelectOption<DocumentCategory>[] = DOCUMENT_CATEGORIES.map((value) => ({ value, label: DOCUMENT_CATEGORY_LABELS[value] }))
const FIELDS: readonly string[] = ['fileName', 'note', 'subFolder', 'clientId', 'category']
const isField = (field: string | null): field is FileDialogField => field !== null && FIELDS.includes(field)

export function useFileDialog({ file, clientId, subFolders, onClose }: FileDialogProps): FileDialogState {
  const can = { rename: file.state !== 'missing', move: file.state === 'present' }
  const [fileName, setFileName] = useState(file.fileName)
  const [note, setNote] = useState(file.note ?? '')
  const [toAnother, setToAnother] = useState(false)
  const [other, setOther] = useState<OtherClient | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [errors, setErrors] = useState<Partial<Record<FileDialogField, string>>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const update = useApiMutation('files.update', { invalidates: FILES_QUERIES })
  const move = useApiMutation('files.move', { invalidates: FILES_QUERIES })
  // The other client's own sub-folders, once one is chosen: a folder made outside the app differs from client to client.
  const theirs = useApiQuery('files.list', { clientId: other?.id ?? 0 }, { enabled: toAnother && other !== null })

  // A sealed file is a document of the encrypted store, whose own channels change what it is stored under and delete it.
  const [storedUnder, setStoredUnder] = useState<DocumentCategory | null>(null)
  const stored = useApiQuery('documents.list', { clientId }, { enabled: file.state === 'sealed' })
  const storedDocument = file.state === 'sealed' ? stored.data?.documents.find((doc) => doc.id === file.documentId) : undefined
  const refile = useApiMutation('documents.update', { invalidates: FILES_QUERIES })
  const drop = useApiMutation('documents.delete', { invalidates: FILES_QUERIES })
  const confirm = useConfirm()

  const away = toAnother && can.move
  const folders = away ? (other ? (theirs.data?.subFolders ?? []) : []) : subFolders
  // Staying with its client, the file stays where it is unless a folder is chosen; going to another, it goes to General unless one is.
  const fallback = away ? (folders.includes('General') ? 'General' : (folders[0] ?? STAYS)) : STAYS
  const folder = chosen !== null && folders.includes(chosen) ? chosen : fallback

  const refused = (err: unknown): void => {
    const f = refusedField(err)
    if (isField(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  const done = (title: string, description: string): void => {
    toast.success(title, { description })
    onClose()
  }

  /**
   * The move, once the name and the note are as asked: the file by its record, the folder by its name, the client by
   * its id. With nothing to move, the dialog closes: saying so when something was saved, and silently when nothing was asked.
   */
  const moveIt = (name: string, saved: boolean): void => {
    const moving = can.move && (away ? other !== null : folder !== STAYS && folder !== file.folder)
    if (!moving) return saved ? done('File saved', name) : onClose()
    move.mutate(
      { ids: [file.id], subFolder: folder, ...(away && other ? { clientId: other.id } : {}) },
      {
        onSuccess: (r) => {
          const stayed = r.notMoved[0]
          if (stayed) return setErrors({ subFolder: stayed.reason })
          const moved = r.moved[0]
          done('File moved', away && other ? `${moved?.fileName ?? name} is now in ${other.name}’s ${folder} folder` : `${moved?.fileName ?? name} is now in ${folder}`)
        },
        onError: refused
      }
    )
  }

  /** What a sealed file is stored under, once its name and note are as asked; any other file goes on to its move. */
  const refileIt = (name: string, saved: boolean): void => {
    if (!storedDocument || storedUnder === null || storedUnder === storedDocument.category) return moveIt(name, saved)
    refile.mutate({ id: storedDocument.id, values: { category: storedUnder } }, { onSuccess: () => moveIt(name, true), onError: refused })
  }

  const remove = async (doc: { id: number; fileName: string }): Promise<void> => {
    setProblem(null)
    const yes = await confirm({
      title: `Delete “${doc.fileName}”?`,
      body: 'The encrypted file goes as well as its record and tags. Documents are records the practice must keep, so be sure. This can’t be undone.',
      confirmLabel: 'Delete it',
      tone: 'danger'
    })
    if (yes) drop.mutate({ id: doc.id }, { onSuccess: () => done('File deleted', doc.fileName), onError: refused })
  }

  const save = (): void => {
    setProblem(null)
    setErrors({})
    const name = fileName.trim()
    if (can.rename && !name) return setErrors({ fileName: 'Give the file a name.' })
    if (away && !other) return setErrors({ clientId: 'Choose the client to move it to.' })
    if (away && !folder) return setErrors({ subFolder: 'Choose the folder it goes in.' })
    const text = note.trim() || null
    const values = { ...(can.rename && name !== file.fileName ? { fileName: name } : {}), ...(text !== (file.note ?? null) ? { note: text } : {}) }
    if (!Object.keys(values).length) return refileIt(file.fileName, false)
    update.mutate({ id: file.id, values }, { onSuccess: (x) => refileIt(x.fileName, true), onError: refused })
  }

  return {
    file,
    clientId,
    onClose,
    can,
    fileName,
    setFileName,
    note,
    setNote,
    category: storedDocument ? (storedUnder ?? storedDocument.category) : null,
    setCategory: setStoredUnder,
    categories: CATEGORIES,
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
    },
    folders,
    readingFolders: away && other !== null && theirs.isLoading,
    folder,
    setFolder: setChosen,
    errors,
    problem,
    save,
    saving: update.isPending || refile.isPending || move.isPending,
    remove: storedDocument?.can.delete ? () => void remove(storedDocument) : undefined,
    removing: drop.isPending
  }
}
