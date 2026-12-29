/**
 * The seal and unseal dialogs: state and actions for SealDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * files domain (block 11B, 08 §5.5; 02_AppFlow §13.12).
 *
 * For one file or many. Sealing takes files that are in the client's folder:
 * each is encrypted inside the app, as a stored document, and its plain file
 * is taken out of the folder. The category it is stored under is its
 * folder's own unless another is chosen. Unsealing (the tab offers it to
 * managers and partners) takes sealed files: each is put back as a plain
 * file in the sub-folder chosen. A file the action can't take (already
 * sealed, not sealed, missing) is said before anything is sent, with why,
 * and left out.
 *
 * An identity document is unsealed only after a second question, the app's
 * own: which stored documents are identity documents is read from the
 * client's documents (`documents.list`). Answered "leave it sealed", the
 * others are unsealed without it.
 *
 * Afterwards: when every file was taken, under its own name and with
 * nothing more to say, a toast says so and the dialog closes. Otherwise the
 * dialog stays open and says how many were taken, each file that was not
 * with the main process's reason, each that took a number, and each whose
 * plain copy is still in the folder.
 *
 * A screen never sends a path: files go by their records and a folder by its
 * name. Every change invalidates FILES_QUERIES.
 *
 *   <SealDialogView {...useSealDialog({ mode, files, clientId, subFolders, onClose })} />
 */
import { useState } from 'react'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type DocumentCategory } from '@shared/domain/comms'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { sortFiles } from './filesState'
import type { NamedFile } from './NamedFiles'
import { FILES_QUERIES, type FileRow } from './useClientFilesTab'

export interface SealDialogProps {
  mode: 'seal' | 'unseal'
  /** The files to act on: one, or the ticked ones, as the list has them. */
  files: readonly FileRow[]
  /** The client whose files they are. */
  clientId: number
  /** That client's sub-folders, as the tab's list has them: where an unsealed file can go. */
  subFolders: readonly string[]
  onClose: () => void
}

/** The category list's entry for "its folder's own". */
export const FOLDERS_OWN = ''

/** What the action came to, when there is something to say beyond "sealed" or "unsealed". */
export interface SealOutcome {
  /** "2 of 3 files sealed", or "No file was unsealed". */
  summary: string
  /** The files the action did not take, each with the main process's reason. */
  notTaken: NamedFile[]
  /** The files that took a number because their name was taken where they went. */
  renamed: NamedFile[]
  /** The sealed files whose plain copy could not be taken out of the folder after all, each with what to do. */
  warnings: NamedFile[]
}

export interface SealDialogState {
  mode: 'seal' | 'unseal'
  /** The file's name, or "3 files". */
  what: string
  onClose: () => void
  /** The files the action takes, in name order; `words` marks an identity document when unsealing. */
  taken: NamedFile[]
  /** The files it can't take, each with why in a few words. */
  leftOut: NamedFile[]
  /** Seal: the category chosen; FOLDERS_OWN for each file's own folder's. */
  category: DocumentCategory | typeof FOLDERS_OWN
  setCategory: (category: DocumentCategory | typeof FOLDERS_OWN) => void
  categories: Array<{ value: DocumentCategory | typeof FOLDERS_OWN; label: string }>
  /** Unseal: the sub-folder chosen; '' until one is. */
  folder: string
  setFolder: (folder: string) => void
  folders: readonly string[]
  /** Unseal: asked for a folder before anything is sent. */
  folderError: string | null
  /** A refusal, above the buttons, in the main process's words. */
  problem: string | null
  go: () => void
  going: boolean
  /** Null until the action left something to say; then the dialog shows it in place of its fields. */
  outcome: SealOutcome | null
}

export const SEAL_WHY = {
  sealed: 'Already sealed in the app.',
  missing: 'Missing from the client’s folder, so there is nothing to seal.'
} as const
export const UNSEAL_WHY = {
  present: 'In the client’s folder already: it isn’t sealed.',
  missing: 'Missing from the client’s folder: it isn’t sealed.'
} as const
export const IDENTITY_DOCUMENT = 'An identity document'

export function useSealDialog({ mode, files, clientId, subFolders, onClose }: SealDialogProps): SealDialogState {
  const sealing = mode === 'seal'
  const [category, setCategory] = useState<DocumentCategory | typeof FOLDERS_OWN>(FOLDERS_OWN)
  const [chosen, setChosen] = useState('')
  const [folderError, setFolderError] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<SealOutcome | null>(null)
  const confirm = useConfirm()
  const seal = useApiMutation('files.seal', { invalidates: FILES_QUERIES })
  const unseal = useApiMutation('files.unseal', { invalidates: FILES_QUERIES })
  // Which of the client's stored documents are identity documents: read only to unseal, which asks a second time for those.
  const documents = useApiQuery('documents.list', { clientId }, { enabled: !sealing })

  const named = sortFiles(files)
  const takes = named.filter((file) => file.state === (sealing ? 'present' : 'sealed'))
  const identity = new Set((documents.data?.documents ?? []).filter((doc) => doc.category === 'identity').map((doc) => doc.id))
  const isIdentity = (file: FileRow): boolean => !sealing && file.documentId !== null && identity.has(file.documentId)
  const leftOut: NamedFile[] = named
    .filter((file) => !takes.includes(file))
    .map((file) => ({ id: file.id, name: file.fileName, words: sealing ? (file.state === 'sealed' ? SEAL_WHY.sealed : SEAL_WHY.missing) : file.state === 'present' ? UNSEAL_WHY.present : UNSEAL_WHY.missing }))
  const folder = subFolders.includes(chosen) ? chosen : ''
  const done = sealing ? 'sealed' : 'unsealed'

  /** Says what the action came to: a toast and the dialog shut when there is nothing more to say, and the lists otherwise. */
  const finish = (asked: readonly FileRow[], took: ReadonlyArray<{ id: number; fileName: string; warning?: string }>, notTaken: ReadonlyArray<{ id: number; name: string; reason: string }>): void => {
    const nameOf = (id: number): string => asked.find((file) => file.id === id)?.fileName ?? ''
    const renamed = took.filter((file) => file.fileName !== nameOf(file.id)).map((file) => ({ id: file.id, name: nameOf(file.id), words: `Now ${file.fileName}` }))
    const warnings = took.flatMap((file) => (file.warning ? [{ id: file.id, name: file.fileName, words: file.warning }] : []))
    if (notTaken.length === 0 && renamed.length === 0 && warnings.length === 0) {
      toast.success(took.length === 1 ? `File ${done}` : `${took.length} files ${done}`, { description: took.length === 1 ? took[0].fileName : undefined })
      return onClose()
    }
    setOutcome({
      summary: took.length === 0 ? `No file was ${done}` : `${took.length} of ${plural(asked.length, 'file')} ${done}`,
      notTaken: notTaken.map((file) => ({ id: file.id, name: file.name, words: file.reason })),
      renamed,
      warnings
    })
  }
  const refused = (err: unknown): void => setProblem(refusedField(err).message)

  const go = async (): Promise<void> => {
    setProblem(null)
    setFolderError(null)
    if (sealing) {
      return seal.mutate({ ids: takes.map((file) => file.id), ...(category === FOLDERS_OWN ? {} : { category }) }, { onSuccess: (r) => finish(takes, r.sealed, r.notSealed), onError: refused })
    }
    if (!folder) return setFolderError('Choose the folder they go in.')
    const papers = takes.filter(isIdentity)
    let withIdentity = false
    if (papers.length) {
      withIdentity = await confirm({
        title: papers.length === 1 ? `Unseal the identity document “${papers[0].fileName}” too?` : `Unseal the ${papers.length} identity documents too?`,
        body: `A plain copy of ${papers.length === 1 ? 'it' : 'each'} is put in the client’s folder, where anyone who can open the folder can read it.`,
        confirmLabel: papers.length === 1 ? 'Unseal it too' : 'Unseal them too',
        cancelLabel: papers.length === 1 ? 'Leave it sealed' : 'Leave them sealed',
        tone: 'danger'
      })
    }
    // Left sealed, the identity documents are not sent; with nothing else to unseal, nothing is.
    const asked = withIdentity ? takes : takes.filter((file) => !isIdentity(file))
    if (!asked.length) return
    unseal.mutate({ ids: asked.map((file) => file.id), subFolder: folder, ...(withIdentity ? { confirmIdentity: true } : {}) }, { onSuccess: (r) => finish(asked, r.unsealed, r.notUnsealed), onError: refused })
  }

  return {
    mode,
    what: files.length === 1 ? files[0].fileName : plural(files.length, 'file'),
    onClose,
    taken: takes.map((file) => ({ id: file.id, name: file.fileName, words: isIdentity(file) ? IDENTITY_DOCUMENT : '' })),
    leftOut,
    category,
    setCategory,
    categories: [{ value: FOLDERS_OWN, label: takes.length === 1 ? 'Its folder’s own' : 'Each file’s own folder’s' }, ...DOCUMENT_CATEGORIES.map((value) => ({ value, label: DOCUMENT_CATEGORY_LABELS[value] }))],
    folder,
    setFolder: (name) => {
      setChosen(name)
      setFolderError(null)
    },
    folders: subFolders,
    folderError,
    problem,
    go: () => void go(),
    going: seal.isPending || unseal.isPending,
    outcome
  }
}
