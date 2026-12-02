/**
 * Adding a short list of clients pasted from a spreadsheet, in three steps:
 * paste the cells; say what each column holds (worked out from the
 * headings, or the cells); check what will be added and why any row is left
 * out; then add them. Managers and partners. The master workbook goes
 * through Import instead.
 */
import { useMemo, useState } from 'react'
import { CircleCheck, ClipboardPaste, FileSpreadsheet, MinusCircle } from 'lucide-react'
import { MAX_IMPORT_ROWS, type ClientType, type ImportField, type ImportPreview } from '@shared/contracts/clients'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, IMPORT_FIELD_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import { roleAtLeast } from '@shared/domain/roles'
import { Field, GlassBadge, GlassButton, GlassModal, GlassTable, Select, TextArea, toast, type Column } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { PersonSelect } from './kit/fields'
import { IMPORT_FIELD_CHOICES, guessColumns, parsePasted, toImportRows } from './kit/paste'
import { CLIENT_QUERIES } from './kit/ui'

type Step = 'paste' | 'columns' | 'check'

const FIELD_OPTIONS = [{ value: 'skip', label: 'Leave out' }, ...IMPORT_FIELD_CHOICES.map((f) => ({ value: f, label: IMPORT_FIELD_LABELS[f] }))]
const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))

type PreviewRow = ImportPreview['rows'][number]

const PREVIEW_COLUMNS: readonly Column<PreviewRow>[] = [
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

export function PasteImportDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const actor = useActor()
  const [step, setStep] = useState<Step>('paste')
  const [text, setText] = useState('')
  const [columns, setColumns] = useState<Array<ImportField | null>>([])
  const [defaultType, setDefaultType] = useState<ClientType>('company')
  const [assignedToId, setAssignedToId] = useState<number | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const table = useMemo(() => parsePasted(text), [text])
  const options = useApiQuery('clients.filterOptions', undefined)
  const check = useApiMutation('clients.importPreview')
  const add = useApiMutation('clients.importRows', { invalidates: CLIENT_QUERIES })
  const rows = useMemo(() => toImportRows(table, columns), [table, columns])
  const hasNames = columns.includes('name')

  const toColumns = (): void => {
    if (table.rows.length === 0) {
      setProblem('Paste at least one row: a name on each line, or cells copied from a spreadsheet.')
      return
    }
    if (table.rows.length > MAX_IMPORT_ROWS) {
      setProblem(`That’s ${table.rows.length.toLocaleString('en-GB')} rows. Paste at most ${MAX_IMPORT_ROWS} at a time, or bring the workbook in through Import.`)
      return
    }
    setProblem(null)
    setColumns(guessColumns(table))
    setStep('columns')
  }

  const toCheck = (): void => {
    setProblem(null)
    check.mutate(
      { rows, defaultType, assignedToId },
      {
        onSuccess: (p) => {
          setPreview(p)
          setStep('check')
        },
        onError: (e) => setProblem(e.message)
      }
    )
  }

  const addThem = (): void => {
    add.mutate(
      { rows, defaultType, assignedToId },
      {
        onSuccess: (r) => {
          toast.success(r.added.length === 1 ? `${r.added[0].name} added as ${r.added[0].code}` : `${plural(r.added.length, 'client')} added`, {
            description: r.skipped.length ? `${plural(r.skipped.length, 'row')} left out.` : undefined
          })
          onClose()
        },
        onError: (e) => setProblem(e.message)
      }
    )
  }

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
        <GlassButton variant="ghost" className="mr-auto" onClick={() => setStep('paste')}>
          Back
        </GlassButton>
        <GlassButton variant="ghost" onClick={onClose}>
          Cancel
        </GlassButton>
        <GlassButton variant="primary" onClick={toCheck} loading={check.isPending} disabled={!hasNames}>
          Check the list
        </GlassButton>
      </>
    ) : (
      <>
        <GlassButton variant="ghost" className="mr-auto" onClick={() => setStep('columns')} disabled={add.isPending}>
          Back
        </GlassButton>
        <GlassButton variant="ghost" onClick={onClose} disabled={add.isPending}>
          Cancel
        </GlassButton>
        <WriteButton variant="primary" onClick={addThem} loading={add.isPending} disabled={!preview?.ready} data-testid="paste-add">
          {preview?.ready ? `Add ${plural(preview.ready, 'client')}` : 'Nothing to add'}
        </WriteButton>
      </>
    )

  return (
    <GlassModal
      open
      onClose={add.isPending ? () => undefined : onClose}
      closeOnBackdrop={false}
      size="xl"
      title="Paste a list of clients"
      description={
        step === 'paste'
          ? `Copy the rows from a spreadsheet (or type a name on each line) and paste them here. Up to ${MAX_IMPORT_ROWS} at a time.`
          : step === 'columns'
            ? 'Say what each column holds. A column left out isn’t added.'
            : 'Here is what will happen. Nothing is added until you say so.'
      }
      footer={footer}
    >
      <ReadOnlyNote what="add clients" className="mb-3" />
      {step === 'paste' && (
        <div className="flex flex-col gap-3 pt-1">
          <Field label="The rows" hint="Headings on the first row help (Client name, Type, Email, Company number…), but aren’t needed. A name with a comma in it stays whole.">
            <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={10} className="font-mono text-[13px]" autoFocus data-testid="paste-text" spellCheck={false} />
          </Field>
          {table.rows.length > 0 && (
            <p className="text-[13px] text-fg-muted">
              {plural(table.rows.length, 'row')}
              {table.headings ? ' under a row of headings' : ''}, {plural(Math.max(1, table.width), 'column')}.
            </p>
          )}
          {roleAtLeast(actor?.role, 'partner') && (
            <p className="flex items-center gap-2 text-[13px] text-fg-muted">
              <FileSpreadsheet size={15} aria-hidden />
              Bringing in the practice’s whole workbook?
              <GlassButton
                size="sm"
                variant="ghost"
                onClick={() => {
                  onClose()
                  navigate('import')
                }}
              >
                Open Import
              </GlassButton>
            </p>
          )}
        </div>
      )}

      {step === 'columns' && (
        <div className="flex flex-col gap-5 pt-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {columns.map((field, i) => {
              const sample = table.rows.slice(0, 3).map((r) => r[i] ?? '').filter(Boolean)
              return (
                <div key={i} className="glass-sunken rounded-xl p-3">
                  <Field label={table.headings?.[i] ? `Column ${i + 1}: “${table.headings[i]}”` : `Column ${i + 1}`} hint={sample.length ? sample.join(' · ') : 'Empty in the first rows'}>
                    <Select
                      value={field ?? 'skip'}
                      options={FIELD_OPTIONS}
                      onChange={(v) =>
                        setColumns((cols) => cols.map((c, j) => (j === i ? (v === 'skip' ? null : (v as ImportField)) : c === v ? null : c)))
                      }
                    />
                  </Field>
                </div>
              )
            })}
          </div>
          {!hasNames && <p role="alert" className="text-[13px] text-danger">Choose the column that holds the clients’ names.</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Rows that don’t say their type" hint="A name ending Ltd, LLP or Trust decides it first">
              <Select value={defaultType} onChange={setDefaultType} options={TYPE_OPTIONS} />
            </Field>
            <PersonSelect label="Looked after by" value={assignedToId} onChange={setAssignedToId} people={options.data?.people ?? []} hint="For every client added" />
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
