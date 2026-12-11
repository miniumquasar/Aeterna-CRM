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
 * Paste to file (P9.73j): on a Mac only, the tab listens for a paste (Cmd+V)
 * that lands outside a text box and outside a dialog, asks for a name, then
 * files what the clipboard holds with `documents.pasteFromClipboard` (main
 * reads the clipboard: a file copied in Finder, or a picture such as a
 * screenshot). Off a Mac no paste listener is added at all.
 *
 * Open to edit (P9.73k): on a Mac only, each row can be opened as a writable
 * copy (`documents.openToEdit`); the tab lists the client's copies
 * (`documents.editedCopies`, asked again when the window comes back to the
 * front, as it does after saving in Preview), and a banner for each offers
 * File as a new version (`documents.fileEditedCopy`, once it has been saved)
 * and Discard (`documents.discardEditedCopy`, after asking first when it has
 * been saved). Off a Mac none of the three is called and `editedCopies` is
 * empty.
 *
 * File from scan inbox (P9.73l): on a Mac only, the tab offers 'File from
 * scan inbox (n)', with the oldest scan's age (`scanInbox.get` and
 * `scanInbox.list`, asked again when the window comes back to the front);
 * its dialog lists the scans, chooses the folder (`scanInbox.chooseFolder`,
 * the Mac's own panel) and files a scan under the name asked for
 * (`scanInbox.file`, which moves the scan to the Bin). Off a Mac `scanInbox`
 * is null and none of the four is called.
 *
 *   const t = useClientDocumentsTab(clientId)
 *   if (t.state === 'ready') <ClientDocumentsTabView {...t} dialog={t.editing && <DocumentDialog doc={t.editing} onClose={t.closeEditing} />} />
 *   // where DocumentDialog draws <DocumentDialogView {...useDocumentDialog(doc, onClose)} />
 */
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import type { ClientDocument, EditedCopyView, FileIcons, InboxScan } from '@shared/contracts/comms'
import type { Channel } from '@shared/ipc/contract'
import type { DocumentCategory } from '@shared/domain/comms'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatRelative, plural } from '@renderer/lib/format'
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
  /** On a Mac, after Cmd+V on the tab (P9.73j): the name the pasted document is filed under; null when nothing is being pasted. */
  pasting: PasteState | null
  /** On a Mac (P9.73k): opens a writable copy of the document in its own app, to be filed back once saved. */
  openToEdit: (doc: ClientDocument) => void
  /** On a Mac: the client's copies opened to edit, newest first; empty off a Mac. */
  editedCopies: EditedCopyView[]
  /** Files a saved copy back as a new document beside the original; the copy goes. */
  fileCopy: (copy: EditedCopyView) => void
  /** Throws a copy away, asking first when it has been saved. */
  discardCopy: (copy: EditedCopyView) => Promise<void>
  /** The document whose copy is being filed or thrown away; null when none is. */
  copyBusy: number | null
  /** On a Mac (P9.73l): the scan inbox, its scans and filing one; null off a Mac. */
  scanInbox: ScanInboxView | null
}

/** A Mac's scan inbox on the Documents tab (P9.73l). */
export interface ScanInboxView {
  /** The folder the scanner saves into, or null before one is chosen. */
  folder: string | null
  /** Why the chosen folder is worth moving (a sync program keeps it); null when there's nothing to say. */
  warning: string | null
  /** The scans waiting, newest first. */
  scans: InboxScan[]
  /** How long ago the oldest scan was saved ('3 days ago'); null when none is waiting. */
  oldestAge: string | null
  /** The list of scans is open. */
  open: boolean
  show: () => void
  hide: () => void
  /** Asks for the folder in the Mac's own panel. */
  chooseFolder: () => void
  choosing: boolean
  /** A refusal of the list or the folder, said in the list. */
  problem: string | null
  /** Asks for the name to file a scan under. */
  startFiling: (scan: InboxScan) => void
  /** The name dialog while a scan is being filed; null otherwise. */
  filing: FilingScanState | null
}

/** Filing one scan (P9.73l): the name it goes under. */
export interface FilingScanState {
  scan: InboxScan
  title: string
  setTitle: (title: string) => void
  /** The dialog's own check, or a refusal about the name. */
  error: string | null
  /** A refusal that isn't about the name. */
  problem: string | null
  /** Checks the name, then files the scan; the dialog closes once it is filed. */
  save: () => void
  saving: boolean
  cancel: () => void
}

/** A scan's own name without its ending, as the name offered for filing it. */
function scanTitle(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** The paste dialog (P9.73j): the name to file what the clipboard holds under. */
export interface PasteState {
  name: string
  setName: (name: string) => void
  /** The dialog's own check, or a refusal about the name. */
  error: string | null
  /** A refusal that isn't about the name (nothing on the clipboard, read-only…). */
  problem: string | null
  /** Checks the name, then files it; the dialog closes once it is filed. */
  save: () => void
  saving: boolean
  cancel: () => void
}

/** Where a paste is the place's own (a text box, or any dialog), so the tab leaves it alone. */
const OWN_PASTE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"]'

/** True when a paste landed in a text box or a dialog, not on the tab itself. */
function pasteBelongsElsewhere(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_PASTE) !== null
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
const NO_COPIES: EditedCopyView[] = []

/** Filing a copy back adds a document, so the tab's own lists refresh with the copies. */
const COPY_QUERIES: readonly Channel[] = [...COMMS_QUERIES, 'documents.editedCopies']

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
  // Paste to file, a Mac only (P9.73j).
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteName, setPasteName] = useState('')
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [pasteProblem, setPasteProblem] = useState<string | null>(null)
  const paste = useApiMutation('documents.pasteFromClipboard', { invalidates: COMMS_QUERIES })
  // What the listener needs to know when Cmd+V comes, kept in a ref so the listener is added once.
  const pasteGate = useRef({ ready: false, busy: false })
  // Open to edit, a Mac only (P9.73k). The copies are asked for again when the window comes back from Preview.
  const copies = useApiQuery('documents.editedCopies', { clientId }, { enabled: mac, refetchOnWindowFocus: 'always' })
  const toEdit = useApiMutation('documents.openToEdit', { invalidates: ['documents.editedCopies'] })
  const fileBack = useApiMutation('documents.fileEditedCopy', { invalidates: COPY_QUERIES })
  const discard = useApiMutation('documents.discardEditedCopy', { invalidates: ['documents.editedCopies'] })
  // The scan inbox, a Mac only (P9.73l). The scans are asked for again when the window comes back from the scanner's app.
  const inbox = useApiQuery('scanInbox.get', undefined, { enabled: mac })
  const inboxFolder = inbox.data?.folder ?? null
  const scans = useApiQuery('scanInbox.list', undefined, { enabled: mac && inboxFolder !== null, refetchOnWindowFocus: 'always' })
  const choose = useApiMutation('scanInbox.chooseFolder', { invalidates: ['scanInbox.get', 'scanInbox.list'] })
  const fileScan = useApiMutation('scanInbox.file', { invalidates: [...COMMS_QUERIES, 'scanInbox.list'] })
  const [inboxOpen, setInboxOpen] = useState(false)
  const [filingScan, setFilingScan] = useState<InboxScan | null>(null)
  const [scanName, setScanName] = useState('')
  const [scanError, setScanError] = useState<string | null>(null)
  const [scanProblem, setScanProblem] = useState<string | null>(null)
  useEffect(() => {
    pasteGate.current = { ready: q.data !== undefined, busy: pasteOpen || editing !== null || inboxOpen || filingScan !== null }
  })
  useEffect(() => {
    if (!mac) return
    const onPaste = (e: ClipboardEvent): void => {
      const gate = pasteGate.current
      if (!gate.ready || gate.busy || e.defaultPrevented || pasteBelongsElsewhere(e.target)) return
      e.preventDefault()
      setPasteName('')
      setPasteError(null)
      setPasteProblem(null)
      setPasteOpen(true)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [mac])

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
  const savePaste = (): void => {
    setPasteProblem(null)
    const name = pasteName.trim()
    if (!name) return setPasteError('Give the document a name.')
    setPasteError(null)
    paste.mutate(
      { clientId, name },
      {
        onSuccess: (doc) => {
          toast.success('Document added', { description: doc.fileName })
          setPasteOpen(false)
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'name') setPasteError(f.message)
          else setPasteProblem(f.message)
        }
      }
    )
  }
  const fileCopy = (copy: EditedCopyView): void =>
    fileBack.mutate(
      { id: copy.documentId },
      {
        onSuccess: (doc) => toast.success('Filed as a new version', { description: doc.fileName }),
        onError: (err) => toast.error(`The edited copy of ${copy.fileName} couldn’t be filed`, { description: err.message })
      }
    )
  const discardCopy = async (copy: EditedCopyView): Promise<void> => {
    if (copy.edited && !(await confirm({ title: `Discard the edited copy of “${copy.fileName}”?`, body: 'The changes saved in the copy are lost. The stored document stays as it was.', confirmLabel: 'Discard copy', tone: 'danger' }))) return
    discard.mutate({ id: copy.documentId }, { onError: (err) => toast.error(`The edited copy of ${copy.fileName} couldn’t be discarded`, { description: err.message }) })
  }
  const saveScan = (): void => {
    if (!filingScan) return
    setScanProblem(null)
    const title = scanName.trim()
    if (!title) return setScanError('Give the document a name.')
    setScanError(null)
    fileScan.mutate(
      { name: filingScan.name, clientId, title },
      {
        onSuccess: (r) => {
          if (r.movedToBin) toast.success('Scan filed', { description: `${r.document.fileName}. The scan went to the Bin.` })
          else toast.warning('Scan filed, but it is still in the scan inbox', { description: `${r.document.fileName} was added; move the scan to the Bin yourself.` })
          setFilingScan(null)
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'title') setScanError(f.message)
          else setScanProblem(f.message)
        }
      }
    )
  }
  const waiting = scans.data ?? []
  const oldest = waiting.reduce<InboxScan | null>((a, x) => (a === null || x.ageMs > a.ageMs ? x : a), null)
  const scanInbox: ScanInboxView | null = mac
    ? {
        folder: inboxFolder,
        warning: inbox.data?.warning ?? null,
        scans: waiting,
        oldestAge: oldest ? formatRelative(oldest.modifiedAt) : null,
        open: inboxOpen && filingScan === null,
        show: () => setInboxOpen(true),
        hide: () => setInboxOpen(false),
        chooseFolder: () =>
          choose.mutate(undefined, {
            onSuccess: (r) => {
              if (r.cancelled) return
              if (r.warning) toast.warning('Scan inbox folder chosen', { description: r.warning })
              else toast.success('Scan inbox folder chosen', { description: r.folder ?? undefined })
            },
            onError: (err) => toast.error('The scan inbox folder wasn’t chosen', { description: err.message })
          }),
        choosing: choose.isPending,
        problem: inbox.error?.message ?? scans.error?.message ?? null,
        startFiling: (scan) => {
          setScanName(scanTitle(scan.name))
          setScanError(null)
          setScanProblem(null)
          setFilingScan(scan)
        },
        filing: filingScan
          ? {
              scan: filingScan,
              title: scanName,
              setTitle: (title) => {
                setScanName(title)
                setScanError(null)
              },
              error: scanError,
              problem: scanProblem,
              save: saveScan,
              saving: fileScan.isPending,
              cancel: () => setFilingScan(null)
            }
          : null
      }
    : null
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
    startDrag: (doc) => drag.mutate({ id: doc.id }, { onError: (err) => toast.error(`${doc.fileName} couldn’t be dragged out`, { description: err.message }) }),
    pasting:
      mac && pasteOpen
        ? {
            name: pasteName,
            setName: (name) => {
              setPasteName(name)
              setPasteError(null)
            },
            error: pasteError,
            problem: pasteProblem,
            save: savePaste,
            saving: paste.isPending,
            cancel: () => setPasteOpen(false)
          }
        : null,
    openToEdit: (doc) => toEdit.mutate({ id: doc.id }, { onError: (err) => toast.error(`${doc.fileName} couldn’t be opened to edit`, { description: err.message }) }),
    editedCopies: (mac && copies.data) || NO_COPIES,
    fileCopy,
    discardCopy,
    copyBusy: fileBack.isPending ? (fileBack.variables?.id ?? null) : discard.isPending ? (discard.variables?.id ?? null) : null,
    scanInbox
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
