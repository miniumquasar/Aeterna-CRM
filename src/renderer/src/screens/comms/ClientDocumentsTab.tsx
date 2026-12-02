/**
 * The client file's Documents tab: the files stored for the client in the
 * data folder's documents folder (so backups carry them), by category, with
 * Add (the file dialog copies them in), Open, Show in folder, Change (name,
 * category, note) and, for partners, Delete. Owned by the comms domain.
 */
import { useState } from 'react'
import { ExternalLink, FileText, FolderOpen, FolderPlus, Image, FileSpreadsheet, FileArchive, Mail, Pencil, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ClientDocument, DocumentCategory } from '@shared/contracts/comms'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS } from '@shared/domain/comms'
import { Field, GlassBadge, GlassButton, GlassCard, GlassTable, Loading, Select, TextArea, TextInput, Tooltip, toast, useConfirm, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatBytes } from '@renderer/components/system/format'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate, plural } from '@renderer/lib/format'
import type { ClientFileTabProps } from '@renderer/screens/clients/clientFileTabs'
import { ClientProblem, PersonChip, QuietEmpty, refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, CommsFormDialog, Sub } from './kit'

const CATEGORY_OPTIONS = DOCUMENT_CATEGORIES.map((c) => ({ value: c, label: DOCUMENT_CATEGORY_LABELS[c] }))

function iconFor(ext: string): LucideIcon {
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'webp'].includes(ext)) return Image
  if (['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'].includes(ext)) return FileSpreadsheet
  if (ext === 'zip') return FileArchive
  if (ext === 'eml' || ext === 'msg') return Mail
  return FileText
}

export default function ClientDocumentsTab({ clientId }: ClientFileTabProps): JSX.Element {
  const q = useApiQuery('documents.list', { clientId })
  const confirm = useConfirm()
  const [category, setCategory] = useState<DocumentCategory>('general')
  const [editing, setEditing] = useState<ClientDocument | null>(null)
  const add = useApiMutation('documents.add', { invalidates: COMMS_QUERIES })
  const open = useApiMutation('documents.open')
  const show = useApiMutation('documents.showInFolder')
  const openFolder = useApiMutation('documents.openFolder')
  const remove = useApiMutation('documents.delete', { invalidates: COMMS_QUERIES })

  if (q.isError) return <ClientProblem error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} what="The documents" />
  if (!q.data) return <Loading label="Loading the documents…" />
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
  const openDoc = (doc: ClientDocument): void =>
    open.mutate(
      { id: doc.id },
      {
        onSuccess: (r) => {
          if (r.shownInFolder) toast.info(`${doc.fileName} is shown in its folder`, { description: 'Only document types open from here (PDFs, Office files, pictures…), so nothing is ever run by mistake.' })
        },
        onError: (err) => toast.error(`${doc.fileName} couldn’t be opened`, { description: err.message })
      }
    )
  const del = async (doc: ClientDocument): Promise<void> => {
    if (!(await confirm({ title: `Delete “${doc.fileName}”?`, body: 'The file goes from the documents folder as well as the record. Documents are records the practice must keep, so be sure. This can’t be undone.', confirmLabel: 'Delete document', tone: 'danger' }))) return
    remove.mutate({ id: doc.id }, { onSuccess: () => toast.success('Document deleted', { description: doc.fileName }), onError: (err) => toast.error('The document couldn’t be deleted', { description: err.message }) })
  }

  const columns: Array<Column<ClientDocument>> = [
    {
      id: 'name',
      header: 'Document',
      sortValue: (x) => x.fileName,
      cell: (x) => {
        const Icon = iconFor(x.extension)
        return (
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text" aria-hidden>
              <Icon size={15} strokeWidth={1.8} />
            </span>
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
          <Tooltip content="Show in its folder" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={ExternalLink} aria-label={`Show ${x.fileName} in its folder`} disabled={!x.present} onClick={(e) => (e.stopPropagation(), show.mutate({ id: x.id }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) }))} />
          </Tooltip>
          <Tooltip content="Change the name, category or note" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Change ${x.fileName}`} onClick={(e) => (e.stopPropagation(), setEditing(x))} />
          </Tooltip>
          {x.can.delete && (
            <Tooltip content="Delete (partners only)" describe={false}>
              <WriteButton size="sm" variant="ghost" iconOnly icon={Trash2} aria-label={`Delete ${x.fileName}`} onClick={(e) => (e.stopPropagation(), void del(x))} />
            </Tooltip>
          )}
        </span>
      )
    }
  ]

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      <GlassCard
        title="Documents"
        subtitle={d.documents.length ? `${plural(d.documents.length, 'document')} · ${formatBytes(d.totalBytes)} · kept in the documents folder and in every backup` : 'Kept in the documents folder, so every backup carries them'}
        padding="sm"
        actions={
          <>
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={openFolder.isPending} onClick={() => openFolder.mutate({ clientId }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) })}>
              Open folder
            </GlassButton>
            <Select size="sm" aria-label="Category for new documents" value={category} options={CATEGORY_OPTIONS} onChange={setCategory} className="w-40" />
            <WriteButton size="sm" variant="primary" icon={FolderPlus} loading={add.isPending} onClick={addFiles} data-testid="documents-add">
              Add documents
            </WriteButton>
          </>
        }
        footer={d.documents.length > 0 ? <p className="truncate text-xs text-fg-muted">Folder: {d.folder}</p> : undefined}
      >
        {d.documents.length === 0 ? (
          <div className="px-2 py-2">
            <QuietEmpty icon={FileText} title="No documents yet" body="Add the engagement letter, identity copies, signed accounts and anything else worth keeping. Files are copied into the client’s folder; the original stays where it was. Opening one uses its own app." />
          </div>
        ) : (
          <GlassTable caption="Documents" columns={columns} rows={d.documents} rowKey={(x) => x.id} onRowClick={openDoc} rowLabel={(x) => `Open ${x.fileName}`} initialSort={null} dense />
        )}
      </GlassCard>
      {editing && <DocumentDialog doc={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function DocumentDialog({ doc, onClose }: { doc: ClientDocument; onClose: () => void }): JSX.Element {
  const [fileName, setFileName] = useState(doc.fileName)
  const [category, setCategory] = useState<DocumentCategory>(doc.category)
  const [note, setNote] = useState(doc.note ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const save = useApiMutation('documents.update', { invalidates: COMMS_QUERIES })
  const submit = (): void => {
    setProblem(null)
    if (!fileName.trim()) return setErrors({ fileName: 'Give the document a name.' })
    save.mutate(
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
  return (
    <CommsFormDialog open onClose={onClose} title="Document" description={doc.client.name} saveLabel="Save" saving={save.isPending} onSave={submit} problem={problem} what="change documents" testId="document-save">
      <Field label="File name" required hint="The file is renamed in the documents folder too. Keep its ending (.pdf, .docx…) so it still opens." error={errors.fileName ?? null}>
        <TextInput value={fileName} onChange={(e) => setFileName(e.target.value)} autoFocus />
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
