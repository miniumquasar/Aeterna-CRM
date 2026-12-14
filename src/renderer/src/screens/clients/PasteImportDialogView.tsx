/**
 * Paste a list of clients, drawn in three steps: the box for the cells with
 * what was read from them (and, for a partner, the way to Import for the
 * whole workbook); what each column holds, the type for rows that don't say
 * theirs and who looks after every client added; and what will be added,
 * row by row, with why any row is left out. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * usePasteImportDialog(). Owned by the clients domain.
 */
import { CircleCheck, ClipboardPaste, FileSpreadsheet, MinusCircle } from 'lucide-react'
import { MAX_IMPORT_ROWS, type ImportField, type ImportPreviewRow } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, IMPORT_FIELD_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import { Field, GlassBadge, GlassButton, GlassModal, GlassTable, Select, TextArea, type Column } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { plural } from '@renderer/lib/format'
import { PersonSelect } from './kit/fields'
import { IMPORT_FIELD_CHOICES } from './kit/paste'
import type { PasteImportDialogState } from './usePasteImportDialog'

const FIELD_OPTIONS = [{ value: 'skip', label: 'Leave out' }, ...IMPORT_FIELD_CHOICES.map((f) => ({ value: f, label: IMPORT_FIELD_LABELS[f] }))]
const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))

const PREVIEW_COLUMNS: readonly Column<ImportPreviewRow>[] = [
  { id: 'row', header: 'Row', width: '4rem', align: 'end', cell: (r) => <span className="tabular text-fg-muted">{r.index + 1}</span> },
  {
    id: 'name',
    header: 'Client',
    cell: (r) => (
      <span className="block min-w-0">
        <span className="block truncate font-medium">{r.name}</span>
        {(r.skipReason || r.notes.length > 0) && <span className={r.skipReason ? 'block text-xs text-fg-muted' : 'block text-xs text-warning'}>{r.skipReason ?? r.notes.join(' ')}</span>}
      </span>
    )
  },
  {
    id: 'type',
    header: 'Type',
    width: '11rem',
    cell: (r) => (
      <span>
        {CLIENT_TYPE_LABELS[r.type]}
        {r.typeFrom !== 'column' && <span className="block text-xs text-fg-subtle">{r.typeFrom === 'name' ? 'From the name' : 'The default'}</span>}
      </span>
    )
  },
  { id: 'status', header: 'Status', width: '8rem', cell: (r) => CLIENT_STATUS_LABELS[r.status] },
  {
    id: 'outcome',
    header: 'Will be',
    width: '8rem',
    cell: (r) =>
      r.ready ? (
        <GlassBadge tone="success" icon={CircleCheck}>
          Added
        </GlassBadge>
      ) : (
        <GlassBadge tone="neutral" icon={MinusCircle}>
          Left out
        </GlassBadge>
      )
  }
]

const DESCRIPTIONS = {
  paste: `Copy the rows from a spreadsheet (or type a name on each line) and paste them here. Up to ${MAX_IMPORT_ROWS} at a time.`,
  columns: 'Say what each column holds. A column left out isn’t added.',
  check: 'Here is what will happen. Nothing is added until you say so.'
} as const

export type PasteImportDialogViewProps = PasteImportDialogState & { onClose: () => void }

export function PasteImportDialogView({
  onClose,
  step,
  text,
  onText,
  pasted,
  partner,
  openImport,
  columns,
  onColumn,
  hasNames,
  defaultType,
  onDefaultType,
  assignedToId,
  onAssignedTo,
  people,
  preview,
  problem,
  checking,
  adding,
  toColumns,
  toCheck,
  backToPaste,
  backToColumns,
  add,
  dismiss
}: PasteImportDialogViewProps): JSX.Element {
  const footer =
    step === 'paste' ? (
      <>
        <GlassButton variant="ghost" onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton variant="primary" onClick={toColumns} disabled={!text.trim()}>
          Next: the columns
        </GlassButton>
      </>
    ) : step === 'columns' ? (
      <>
        <GlassButton variant="ghost" className="mr-auto" onClick={backToPaste}>
          Back
        </GlassButton>
        <GlassButton variant="ghost" onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton variant="primary" onClick={toCheck} loading={checking} disabled={!hasNames}>
          Check the list
        </GlassButton>
      </>
    ) : (
      <>
        <GlassButton variant="ghost" className="mr-auto" onClick={backToColumns} disabled={adding}>
          Back
        </GlassButton>
        <GlassButton variant="ghost" onClick={onClose} disabled={adding}>
          Cancel
        </GlassButton>
        <WriteButton variant="primary" onClick={add} loading={adding} disabled={!preview?.ready} data-testid="paste-add">
          {preview?.ready ? `Add ${plural(preview.ready, 'client')}` : 'Nothing to add'}
        </WriteButton>
      </>
    )

  return (
    <GlassModal open onClose={dismiss} closeOnBackdrop={false} size="xl" title="Paste a list of clients" description={DESCRIPTIONS[step]} footer={footer}>
      <ReadOnlyNote what="add clients" className="mb-3" />
      {step === 'paste' && (
        <div className="flex flex-col gap-3 pt-1">
          <Field label="The rows" hint="Headings on the first row help (Client name, Type, Email, Company number…), but aren’t needed. A name with a comma in it stays whole.">
            <TextArea value={text} onChange={(e) => onText(e.target.value)} rows={10} className="font-mono text-[13px]" data-autofocus data-testid="paste-text" spellCheck={false} />
          </Field>
          {pasted.rows > 0 && (
            <p className="text-[13px] text-fg-muted">
              {plural(pasted.rows, 'row')}
              {pasted.headings ? ' under a row of headings' : ''}, {plural(pasted.columns, 'column')}.
            </p>
          )}
          {partner && (
            <p className="flex items-center gap-2 text-[13px] text-fg-muted">
              <FileSpreadsheet size={15} aria-hidden />
              Bringing in the practice’s whole workbook?
              <GlassButton size="sm" variant="ghost" onClick={openImport}>
                Open Import
              </GlassButton>
            </p>
          )}
        </div>
      )}

      {step === 'columns' && (
        <div className="flex flex-col gap-5 pt-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {columns.map((column, i) => (
              <div key={i} className="glass-sunken rounded-xl p-3">
                <Field label={column.heading ? `Column ${i + 1}: “${column.heading}”` : `Column ${i + 1}`} hint={column.sample.length ? column.sample.join(' · ') : 'Empty in the first rows'}>
                  <Select value={column.field ?? 'skip'} options={FIELD_OPTIONS} onChange={(v) => onColumn(i, v === 'skip' ? null : (v as ImportField))} />
                </Field>
              </div>
            ))}
          </div>
          {!hasNames && <p role="alert" className="text-[13px] text-danger">Choose the column that holds the clients’ names.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Rows that don’t say their type" hint="A name ending Ltd, LLP or Trust decides it first">
              <Select value={defaultType} onChange={onDefaultType} options={TYPE_OPTIONS} />
            </Field>
            <PersonSelect label="Looked after by" value={assignedToId} onChange={onAssignedTo} people={people} hint="For every client added" />
          </div>
        </div>
      )}

      {step === 'check' && preview && (
        <div className="flex flex-col gap-3 pt-1">
          <p className="text-sm text-fg">
            <span className="font-semibold">{plural(preview.ready, 'client')}</span> will be added
            {preview.skipped ? `, ${plural(preview.skipped, 'row')} left out` : ''}. Each gets the next client code.
          </p>
          <GlassTable caption="What will be added" columns={PREVIEW_COLUMNS} rows={preview.rows} rowKey={(r) => r.index} maxHeight="22rem" dense />
        </div>
      )}

      {problem && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
          <ClipboardPaste size={15} className="mt-0.5 shrink-0" aria-hidden />
          {problem}
        </p>
      )}
    </GlassModal>
  )
}
