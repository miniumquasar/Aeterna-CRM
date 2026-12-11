/**
 * The client file's Documents tab: state and actions for
 * ClientDocumentsTabView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the comms domain.
 *
 * Two hooks, because the Document dialog starts afresh from the document it
 * opens on:
 *  - useClientDocumentsTab() holds the tab: `documents.list` (the client's
 *    documents, their folder and total size), the category new documents
 *    are added under, the document the dialog is open on, and the five
 *    actions: `documents.add` (the file dialog copies the chosen files in,
 *    with a toast for those added and a warning for each one skipped),
 *    `documents.open` (in its own app, or shown in its folder, with a toast
 *    saying why), `documents.showInFolder`, `documents.openFolder` and
 *    `documents.delete` (partners only, after asking first);
 *  - useDocumentDialog() holds the Document dialog: the name, category and
 *    note, the dialog's own check and the fields a refusal sends the person
 *    to, and `documents.update`.
 *
 * Every action that changes what the tab shows (add, delete, the dialog's
 * save) invalidates through COMMS_QUERIES.
 *
 * On a Mac (block 9I, P9.73i; isMac(), asked here each time the hook runs,
 * never at module scope) the tab also gives each row the Mac's icon for its
 * kind of file (`documents.fileIcons`, by extension only) and a drag out to
 * Finder or Mail (`documents.startDrag`, the read-only copy Open makes), and
 * says that opened copies are read-only. Off a Mac `mac` is false, `icons`
 * is empty and neither channel is called, so the tab is as it was.
 *
 *   const t = useClientDocumentsTab(clientId)
 *   if (t.state === 'ready') <ClientDocumentsTabView {...t} dialog={t.editing && <DocumentDialog doc={t.editing} onClose={t.closeEditing} />} />
 *   // where DocumentDialog draws <DocumentDialogView {...useDocumentDialog(doc, onClose)} />
 */
import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { ClientDocument, FileIcons } from '@shared/contracts/comms'
import type { DocumentCategory } from '@shared/domain/comms'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { isMac } from '@renderer/lib/platform'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES } from './kit'

export interface ClientDocumentsTabReady {
  state: 'ready'
  /** Newest first. */
  documents: ClientDocument[]
  /** The client's folder inside the documents folder, for display. */
  folder: string
  totalBytes: number
  /** The category new documents are added under. */
  category: DocumentCategory
  setCategory: (category: DocumentCategory) => void
  /** Opens the file dialog and copies the chosen files in, under `category`. */
  addFiles: () => void
  adding: boolean
  /** Opens a document in its own app, or shows it in its folder when it isn't a type that opens from here. */
  openDocument: (doc: ClientDocument) => void
  showInFolder: (doc: ClientDocument) => void
  /** Opens the client's folder inside the documents folder. */
  openFolder: () => void
  openingFolder: boolean
  /** The document the Document dialog is open on; null when it is shut. */
  editing: ClientDocument | null
  edit: (doc: ClientDocument) => void
  closeEditing: () => void
  /** Asks first, then deletes the document: the file as well as the record. */
  remove: (doc: ClientDocument) => Promise<void>
  /** On a Mac (P9.73i): rows can be dragged out, show the Mac's icon for their kind, and a line says opened copies are read-only. False elsewhere. */
  mac: boolean
  /** The Mac's icon for each kind of file, by extension, as a data URL; empty off a Mac, until it comes, or where the Mac gives none. */
  icons: FileIcons
  /** On a Mac: hands the document's read-only copy to a drag out of the window, to Finder or Mail. */
  startDrag: (doc: ClientDocument) => void
}

/** At most this many kinds of file are asked for at once (documents.fileIcons' own limit). */
const MAX_ICON_KINDS = 50

/** Each kind of file in a list once, by extension, sorted: what a Mac asks documents.fileIcons for. */
function kindsOf(documents: readonly ClientDocument[] | undefined): string[] {
  const kinds = new Set<string>()
  for (const d of documents ?? []) if (/^[a-z0-9]{1,10}$/.test(d.extension)) kinds.add(d.extension)
  return [...kinds].sort().slice(0, MAX_ICON_KINDS)
}

const NO_ICONS: FileIcons = {}

export type ClientDocumentsTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientDocumentsTabReady

export function useClientDocumentsTab(clientId: number): ClientDocumentsTabState {
  const q = useApiQuery('documents.list', { clientId })
  const confirm = useConfirm()
  const [category, setCategory] = useState<DocumentCategory>('general')
  const [editing, setEditing] = useState<ClientDocument | null>(null)
  const add = useApiMutation('documents.add', { invalidates: COMMS_QUERIES })
  const open = useApiMutation('documents.open')
  const show = useApiMutation('documents.showInFolder')
  const folder = useApiMutation('documents.openFolder')
  const del = useApiMutation('documents.delete', { invalidates: COMMS_QUERIES })
  // A Mac only (P9.73i): asked for only there, and kept for the run, as main keeps them; a new kind keeps the icons shown meanwhile.
  const mac = isMac()
  const kinds = kindsOf(q.data?.documents)
  const icons = useApiQuery('documents.fileIcons', { exts: kinds }, { enabled: mac && kinds.length > 0, staleTime: Infinity, placeholderData: keepPreviousData })
  const drag = useApiMutation('documents.startDrag')

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const d = q.data

  const addFiles = (): void =>
    add.mutate(
      { clientId, category },
      {
        onSuccess: (r) => {
          if (r.cancelled) return
          if (r.added.length) toast.success(plural(r.added.length, 'document') + ' added', { description: r.added.map((x) => x.fileName).join(', ') })
          for (const s of r.skipped) toast.warning(`${s.name} wasn’t added`, { description: s.reason })
        },
        onError: (err) => toast.error('The documents couldn’t be added', { description: err.message })
      }
    )
  const openDocument = (doc: ClientDocument): void =>
    open.mutate(
      { id: doc.id },
      {
        onSuccess: (r) => {
          if (r.shownInFolder) toast.info(`${doc.fileName} is shown in its folder`, { description: 'Only document types open from here (PDFs, Office files, pictures…), so nothing is ever run by mistake.' })
        },
        onError: (err) => toast.error(`${doc.fileName} couldn’t be opened`, { description: err.message })
      }
    )
  const remove = async (doc: ClientDocument): Promise<void> => {
    if (!(await confirm({ title: `Delete “${doc.fileName}”?`, body: 'The file goes from the documents folder as well as the record. Documents are records the practice must keep, so be sure. This can’t be undone.', confirmLabel: 'Delete document', tone: 'danger' }))) return
    del.mutate({ id: doc.id }, { onSuccess: () => toast.success('Document deleted', { description: doc.fileName }), onError: (err) => toast.error('The document couldn’t be deleted', { description: err.message }) })
  }

  return {
    state: 'ready',
    documents: d.documents,
    folder: d.folder,
    totalBytes: d.totalBytes,
    category,
    setCategory,
    addFiles,
    adding: add.isPending,
    openDocument,
    showInFolder: (doc) => show.mutate({ id: doc.id }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) }),
    openFolder: () => folder.mutate({ clientId }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) }),
    openingFolder: folder.isPending,
    editing,
    edit: setEditing,
    closeEditing: () => setEditing(null),
    remove,
    mac,
    icons: (mac && icons.data) || NO_ICONS,
    startDrag: (doc) => drag.mutate({ id: doc.id }, { onError: (err) => toast.error(`${doc.fileName} couldn’t be dragged out`, { description: err.message }) })
  }
}

/** The Document dialog's fields, as a refusal names them. */
export type DocumentField = 'fileName' | 'category' | 'note'

export interface DocumentDialogState {
  /** The client the document belongs to, for the dialog's description. */
  clientName: string
  onClose: () => void
  fileName: string
  setFileName: (fileName: string) => void
  category: DocumentCategory
  setCategory: (category: DocumentCategory) => void
  note: string
  setNote: (note: string) => void
  /** The dialog's own check and a refusal's message, by the field it is about. */
  errors: Partial<Record<DocumentField, string>>
  /** A refusal that names none of the dialog's fields. */
  problem: string | null
  /** Checks the name, then saves; the dialog closes once it is saved. */
  save: () => void
  saving: boolean
}

export function useDocumentDialog(doc: ClientDocument, onClose: () => void): DocumentDialogState {
  const [fileName, setFileName] = useState(doc.fileName)
  const [category, setCategory] = useState<DocumentCategory>(doc.category)
  const [note, setNote] = useState(doc.note ?? '')
  const [errors, setErrors] = useState<Partial<Record<DocumentField, string>>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const update = useApiMutation('documents.update', { invalidates: COMMS_QUERIES })

  const save = (): void => {
    setProblem(null)
    if (!fileName.trim()) return setErrors({ fileName: 'Give the document a name.' })
    update.mutate(
      { id: doc.id, values: { fileName: fileName.trim(), category, note: note.trim() || null } },
      {
        onSuccess: (x) => {
          toast.success('Document saved', { description: x.fileName })
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'fileName' || f.field === 'category' || f.field === 'note') setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }

  return { clientName: doc.client.name, onClose, fileName, setFileName, category, setCategory, note, setNote, errors, problem, save, saving: update.isPending }
}
