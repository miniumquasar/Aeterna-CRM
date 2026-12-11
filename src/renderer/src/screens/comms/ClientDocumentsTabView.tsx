/**
 * The client file's Documents tab, drawn: the files stored for the client in
 * the data folder's documents folder (so backups carry them), with Add (under
 * the category chosen for new documents), Open, Show in folder, Change (name,
 * category, note, in the Document dialog) and, for partners, Delete. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything the tab
 * shows and does comes from useClientDocumentsTab(), and the dialog's from
 * useDocumentDialog(). Owned by the comms domain.
 *
 * On a Mac (`mac`, from the hook; P9.73i) each row that is in its folder
 * gains a drag handle (a drag out to Finder or Mail) and the Mac's own icon
 * for its kind where the Mac gave one, and a line under the table says that
 * opened copies are read-only. Off a Mac the rows are drawn as before.
 *
 * After Cmd+V on the tab (a Mac only, P9.73j; `pasting`, from the hook) the
 * paste dialog asks for the name to file the clipboard's file or picture
 * under.
 *
 * On a Mac each row in its folder also gains Open to edit (P9.73k), and each
 * copy opened to edit shows a banner above the table: 'Edited copy of
 * <name>', with File as a new version (once it has been saved) and Discard.
 *
 * On a Mac the card also offers 'File from scan inbox (n)' (P9.73l), with the
 * oldest scan's age; its dialog lists the scans waiting, chooses the scan
 * inbox folder, and files a scan under the name asked for.
 */
import type { ReactNode } from 'react'
import { ExternalLink, FilePen, FileText, FolderOpen, FolderPlus, GripVertical, Image, FileSpreadsheet, FileArchive, Mail, Pencil, ScanLine, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ClientDocument, EditedCopyView } from '@shared/contracts/comms'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS } from '@shared/domain/comms'
import { Field, GlassBadge, GlassButton, GlassCard, GlassModal, GlassTable, Select, TextArea, TextInput, Tooltip, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Banner } from '@renderer/components/system/Banner'
import { formatBytes } from '@renderer/components/system/format'
import { formatDate, plural } from '@renderer/lib/format'
import { PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { CommsFormDialog, Sub } from './kit'
import type { ClientDocumentsTabReady, DocumentDialogState, ScanInboxView } from './useClientDocumentsTab'

const CATEGORY_OPTIONS = DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: DOCUMENT_CATEGORY_LABELS[c] }))

function iconFor(ext: string): LucideIcon {
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'webp'].includes(ext)) return Image
  if (['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'].includes(ext)) return FileSpreadsheet
  if (ext === 'zip') return FileArchive
  if (ext === 'eml' || ext === 'msg') return Mail
  return FileText
}

/** On a Mac, the line under the table: Open gives a read-only copy (documents.open), and Open to edit a writable one. */
const OPENED_COPIES_NOTE = 'Opened copies are read-only; use Open to edit to change one.'

/** On a Mac (P9.73k): a banner for a copy opened to edit, with File as a new version once it is saved, and Discard. */
function EditedCopyBanner({ copy, fileCopy, discardCopy, busy }: { copy: EditedCopyView; fileCopy: (copy: EditedCopyView) => void; discardCopy: (copy: EditedCopyView) => Promise<void>; busy: boolean }): JSX.Element {
  return (
    <Banner
      tone={copy.edited ? 'accent' : 'info'}
      icon={FilePen}
      label={`Edited copy of ${copy.fileName}`}
      title={`Edited copy of ${copy.fileName}`}
      body={copy.edited ? 'Saved since it was opened. File it as a new version beside the original, or discard it; the original stays as it was.' : 'Open in its own app. Save your changes there, then file it back here as a new version.'}
      testId="edited-copy"
      actions={
        <>
          <GlassButton size="sm" variant="ghost" disabled={busy} onClick={() => void discardCopy(copy)}>
            Discard
          </GlassButton>
          <WriteButton size="sm" variant="primary" loading={busy} disabled={!copy.edited} onClick={() => fileCopy(copy)}>
            File as a new version
          </WriteButton>
        </>
      }
    />
  )
}

/** On a Mac (P9.73l): the button that opens the scan inbox, with how many scans wait and, on hover, the oldest one's age. */
function ScanInboxButton({ inbox }: { inbox: ScanInboxView }): JSX.Element {
  const label = inbox.folder === null ? 'File from scan inbox' : `File from scan inbox (${inbox.scans.length})`
  return (
    <Tooltip content={inbox.oldestAge ? `Oldest scan saved ${inbox.oldestAge}` : inbox.folder === null ? 'Choose the folder your scanner saves into' : 'No scans waiting'} describe={false}>
      <GlassButton size="sm" variant="ghost" icon={ScanLine} onClick={inbox.show} data-testid="scan-inbox-open">
        {label}
      </GlassButton>
    </Tooltip>
  )
}

/** On a Mac (P9.73l): the scans waiting in the scan inbox, each with File, and the folder, chosen in the Mac's own panel. */
function ScanInboxDialog({ inbox }: { inbox: ScanInboxView }): JSX.Element {
  return (
    <GlassModal
      open={inbox.open}
      onClose={inbox.hide}
      title="File from scan inbox"
      description={inbox.folder === null ? 'Choose the folder your scanner or Image Capture saves into.' : inbox.oldestAge ? `${plural(inbox.scans.length, 'scan')} waiting; the oldest was saved ${inbox.oldestAge}.` : 'No scans are waiting.'}
      footer={
        <>
          <GlassButton variant="ghost" icon={FolderOpen} loading={inbox.choosing} onClick={inbox.chooseFolder} className="mr-auto" data-testid="scan-inbox-choose">
            {inbox.folder === null ? 'Choose folder…' : 'Change folder…'}
          </GlassButton>
          <GlassButton variant="ghost" onClick={inbox.hide}>
            Close
          </GlassButton>
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        {inbox.folder !== null && <p className="truncate text-xs text-fg-muted">Folder: {inbox.folder}</p>}
        {inbox.warning && <p className="text-xs text-warning">{inbox.warning}</p>}
        {inbox.problem && <p className="text-xs text-danger">{inbox.problem}</p>}
        {inbox.scans.length > 0 && (
          <ul className="flex flex-col" aria-label="Scans waiting">
            {inbox.scans.map((scan) => (
              <li key={scan.name} className="flex items-center gap-3 border-b hairline py-2 last:border-b-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-fg">{scan.name}</span>
                  <span className="tabular block text-xs text-fg-muted">
                    {formatBytes(scan.sizeBytes)} · {formatDate(scan.modifiedAt.slice(0, 10))}
                  </span>
                </span>
                <WriteButton size="sm" variant="ghost" onClick={() => inbox.startFiling(scan)} aria-label={`File ${scan.name}`}>
                  File
                </WriteButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </GlassModal>
  )
}

/** The table's columns, with each row's Show in folder, Change and (for partners) Delete, and on a Mac its drag handle, icon and Open to edit. */
function documentColumns({ showInFolder, edit, remove, mac, icons, startDrag, openToEdit }: Pick<ClientDocumentsTabReady, 'showInFolder' | 'edit' | 'remove' | 'mac' | 'icons' | 'startDrag' | 'openToEdit'>): Array<Column<ClientDocument>> {
  return [
    {
      id: 'name',
      header: 'Document',
      sortValue: (x) => x.fileName,
      cell: (x) => {
        const Icon = iconFor(x.extension)
        const macIcon = mac ? icons[x.extension] : undefined
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            {mac && x.present && (
              <span
                // A mouse's way to Finder or Mail, so hidden from screen readers: the keyboard's is Show in folder.
                aria-hidden
                draggable
                title={`Drag ${x.fileName} to Finder or Mail`}
                data-testid="document-drag"
                className="-mr-1.5 flex h-8 w-4 shrink-0 cursor-grab items-center justify-center text-fg-muted active:cursor-grabbing"
                onDragStart={(e) => {
                  // The Mac's own drag (webContents.startDrag) carries the file, not the page's.
                  e.preventDefault()
                  startDrag(x)
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <GripVertical size={14} strokeWidth={1.8} aria-hidden />
              </span>
            )}
            {macIcon ? (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center" aria-hidden>
                <img src={macIcon} alt="" width={28} height={28} draggable={false} />
              </span>
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text" aria-hidden>
                <Icon size={15} strokeWidth={1.8} />
              </span>
            )}
            <span className="min-w-0">
              <span className="flex items-center gap-2">
                <span className="truncate font-medium text-fg">{x.fileName}</span>
                {!x.present && (
                  <GlassBadge tone="warning" size="sm" icon={TriangleAlert}>
                    Missing
                  </GlassBadge>
                )}
              </span>
              {x.note && <Sub>{x.note}</Sub>}
            </span>
          </span>
        )
      }
    },
    { id: 'category', header: 'Category', width: '11rem', sortValue: (x) => x.categoryLabel, cell: (x) => <GlassBadge size="sm">{x.categoryLabel}</GlassBadge> },
    { id: 'size', header: 'Size', width: '6rem', align: 'end', hideBelow: 'md', sortValue: (x) => x.sizeBytes, cell: (x) => <span className="tabular text-fg-muted">{formatBytes(x.sizeBytes)}</span> },
    {
      id: 'added',
      header: 'Added',
      width: '12rem',
      hideBelow: 'lg',
      sortValue: (x) => x.addedAt,
      cell: (x) => (
        <span className="block min-w-0">
          <span className="tabular block text-fg">{formatDate(x.addedAt.slice(0, 10))}</span>
          <PersonChip person={x.addedBy} fallback="—" />
        </span>
      )
    },
    {
      id: 'actions',
      header: '',
      width: '11rem',
      align: 'end',
      cell: (x) => (
        <span className="flex justify-end gap-0.5" data-print="hide">
          {mac && x.present && (
            <Tooltip content="Open a copy to edit, then file it back" describe={false}>
              <WriteButton size="sm" variant="ghost" iconOnly icon={FilePen} aria-label={`Open ${x.fileName} to edit`} onClick={(e) => (e.stopPropagation(), openToEdit(x))} />
            </Tooltip>
          )}
          <Tooltip content="Show in its folder" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={ExternalLink} aria-label={`Show ${x.fileName} in its folder`} disabled={!x.present} onClick={(e) => (e.stopPropagation(), showInFolder(x))} />
          </Tooltip>
          <Tooltip content="Change the name, category or note" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Change ${x.fileName}`} onClick={(e) => (e.stopPropagation(), edit(x))} />
          </Tooltip>
          {x.can.delete && (
            <Tooltip content="Delete (partners only)" describe={false}>
              <WriteButton size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete ${x.fileName}`} onClick={(e) => (e.stopPropagation(), void remove(x))} />
            </Tooltip>
          )}
        </span>
      )
    }
  ]
}

export interface ClientDocumentsTabViewProps extends ClientDocumentsTabReady {
  /** The Document dialog while it is open on a document (the container draws it from useDocumentDialog()). */
  dialog?: ReactNode
}

export function ClientDocumentsTabView({
  documents,
  folder,
  totalBytes,
  category,
  setCategory,
  addFiles,
  adding,
  openDocument,
  showInFolder,
  openFolder,
  openingFolder,
  edit,
  remove,
  mac,
  icons,
  startDrag,
  pasting,
  openToEdit,
  editedCopies,
  fileCopy,
  discardCopy,
  copyBusy,
  scanInbox,
  dialog
}: ClientDocumentsTabViewProps): JSX.Element {
  const columns = documentColumns({ showInFolder, edit, remove, mac, icons, startDrag, openToEdit })
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {mac && editedCopies.map((copy) => <EditedCopyBanner key={copy.documentId} copy={copy} fileCopy={fileCopy} discardCopy={discardCopy} busy={copyBusy === copy.documentId} />)}
      <GlassCard
        title="Documents"
        subtitle={documents.length ? `${plural(documents.length, 'document')} · ${formatBytes(totalBytes)} · kept in the documents folder and in every backup` : 'Kept in the documents folder, so every backup carries them'}
        padding="sm"
        actions={
          <>
            {mac && scanInbox && <ScanInboxButton inbox={scanInbox} />}
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={openingFolder} onClick={openFolder}>
              Open folder
            </GlassButton>
            <Select size="sm" aria-label="Category for new documents" value={category} options={CATEGORY_OPTIONS} onChange={setCategory} className="w-40" />
            <WriteButton size="sm" variant="primary" icon={FolderPlus} loading={adding} onClick={addFiles} data-testid="documents-add">
              Add documents
            </WriteButton>
          </>
        }
        footer={
          documents.length > 0 ? (
            <>
              {mac && (
                <p className="text-xs text-fg-muted" data-testid="documents-read-only-note">
                  {OPENED_COPIES_NOTE}
                </p>
              )}
              <p className="truncate text-xs text-fg-muted">Folder: {folder}</p>
            </>
          ) : undefined
        }
      >
        {documents.length === 0 ? (
          <div className="px-2 py-2">
            <QuietEmpty icon={FileText} title="No documents yet" body="Add the engagement letter, identity copies, signed accounts and anything else worth keeping. Files are copied into the client’s folder; the original stays where it was. Opening one uses its own app." />
          </div>
        ) : (
          <GlassTable caption="Documents" columns={columns} rows={documents} rowKey={(x) => x.id} onRowClick={openDocument} rowLabel={(x) => `Open ${x.fileName}`} initialSort={null} dense />
        )}
      </GlassCard>
      {dialog}
      {mac && scanInbox && <ScanInboxDialog inbox={scanInbox} />}
      {mac && scanInbox?.filing && (
        <CommsFormDialog
          open
          onClose={scanInbox.filing.cancel}
          title="File a scan"
          description={scanInbox.filing.scan.name}
          saveLabel="File it"
          saving={scanInbox.filing.saving}
          onSave={scanInbox.filing.save}
          problem={scanInbox.filing.problem}
          what="add documents"
          testId="scan-file-save"
        >
          <Field label="Name" required hint="The scan’s ending (.pdf, .jpg…) is added for you. The scan goes to the Bin once it is filed." error={scanInbox.filing.error}>
            <TextInput value={scanInbox.filing.title} onChange={(e) => scanInbox.filing?.setTitle(e.target.value)} data-autofocus data-testid="scan-file-name" />
          </Field>
        </CommsFormDialog>
      )}
      {pasting && (
        <CommsFormDialog
          open
          onClose={pasting.cancel}
          title="Paste into the documents"
          description="What you copied (a file in Finder, or a picture such as a screenshot) is filed as a new document."
          saveLabel="File it"
          saving={pasting.saving}
          onSave={pasting.save}
          problem={pasting.problem}
          what="add documents"
          testId="documents-paste-save"
        >
          <Field label="Name" required hint="The file’s ending (.pdf, .png…) is added for you." error={pasting.error}>
            <TextInput value={pasting.name} onChange={(e) => pasting.setName(e.target.value)} data-autofocus data-testid="documents-paste-name" />
          </Field>
        </CommsFormDialog>
      )}
    </div>
  )
}

/** The Document dialog, drawn: the file name, category and note. */
export function DocumentDialogView({ clientName, onClose, fileName, setFileName, category, setCategory, note, setNote, errors, problem, save, saving }: DocumentDialogState): JSX.Element {
  return (
    <CommsFormDialog open onClose={onClose} title="Document" description={clientName} saveLabel="Save" saving={saving} onSave={save} problem={problem} what="change documents" testId="document-save">
      <Field label="File name" required hint="The file is renamed in the documents folder too. Keep its ending (.pdf, .docx…) so it still opens." error={errors.fileName ?? null}>
        <TextInput value={fileName} onChange={(e) => setFileName(e.target.value)} data-autofocus />
      </Field>
      <Field label="Category" error={errors.category ?? null}>
        <Select value={category} options={CATEGORY_OPTIONS} onChange={setCategory} />
      </Field>
      <Field label="Note" optional error={errors.note ?? null}>
        <TextArea value={note} rows={3} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </CommsFormDialog>
  )
}
