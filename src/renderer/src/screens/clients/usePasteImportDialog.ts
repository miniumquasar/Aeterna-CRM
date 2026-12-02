/**
 * Paste a list of clients: state and actions for PasteImportDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * Three steps: the cells pasted (read by kit/paste.ts), what each column
 * holds (guessed from the headings or the cells, each field in one column
 * only), and the check of what will be added. The channels:
 *  - `clients.filterOptions`: the people to choose from for Looked after by;
 *  - `clients.importPreview`: what will be added and why any row is left
 *    out, from the rows, the type for rows that give none and who looks
 *    after every client added; it opens the check;
 *  - `clients.importRows`: the same rows added, with the toast, and the
 *    dialog closed.
 * A refusal from either shows above the buttons. The add invalidates
 * through CLIENT_QUERIES. A partner is also offered the way to Import for
 * the practice's whole workbook.
 *
 *   const s = usePasteImportDialog(onClose)
 *   <PasteImportDialogView onClose={onClose} {...s} />
 */
import { useMemo, useState } from 'react'
import { MAX_IMPORT_ROWS, type ClientType, type ImportField, type ImportPreview, type PersonRef } from '@shared/contracts/clients'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { guessColumns, parsePasted, toImportRows } from './kit/paste'
import { CLIENT_QUERIES } from './kit/ui'

export type PasteImportStep = 'paste' | 'columns' | 'check'

/** One pasted column, as the columns step shows it. */
export interface PastedColumn {
  /** What it holds, or null when it is left out. */
  field: ImportField | null
  /** Its heading on the first row, when the paste had one. */
  heading: string | null
  /** Its cells in the first three rows, the empty ones left out. */
  sample: string[]
}

/** What PasteImportDialogView draws, and what it calls back. */
export interface PasteImportDialogState {
  step: PasteImportStep
  /** The cells as pasted or typed. */
  text: string
  onText: (value: string) => void
  /** What was pasted, read: how many rows, whether under a row of headings, and how many columns (at least one). */
  pasted: { rows: number; headings: boolean; columns: number }
  /** A partner is offered the way to Import for the practice's whole workbook. */
  partner: boolean
  /** Close the dialog and open Import. */
  openImport: () => void
  /** Each column, with what it holds. */
  columns: PastedColumn[]
  /** Say what one column holds (null: leave it out); a field already given to another column moves here. */
  onColumn: (index: number, field: ImportField | null) => void
  /** A column holds the clients' names, so the list can be checked. */
  hasNames: boolean
  /** The type for rows that don't say theirs. */
  defaultType: ClientType
  onDefaultType: (value: ClientType) => void
  /** Who looks after every client added. */
  assignedToId: number | null
  onAssignedTo: (id: number | null) => void
  /** The people to choose from. */
  people: PersonRef[]
  /** What will be added and why any row is left out, once checked. */
  preview: ImportPreview | null
  /** Why the step can't go on: too few or too many rows, or main's refusal. */
  problem: string | null
  /** The list is being checked; the clients are being added. */
  checking: boolean
  adding: boolean
  /** Read the paste and go on to the columns, or say why not. */
  toColumns: () => void
  /** Check the list with main and go on to what will happen. */
  toCheck: () => void
  /** Back to the paste; back to the columns. */
  backToPaste: () => void
  backToColumns: () => void
  /** Add the clients checked, then close. */
  add: () => void
  /** Close, unless the clients are being added. */
  dismiss: () => void
}

export function usePasteImportDialog(onClose: () => void): PasteImportDialogState {
  const actor = useActor()
  const [step, setStep] = useState<PasteImportStep>('paste')
  const [text, setText] = useState('')
  const [fields, setFields] = useState<Array<ImportField | null>>([])
  const [defaultType, setDefaultType] = useState<ClientType>('company')
  const [assignedToId, setAssignedToId] = useState<number | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const table = useMemo(() => parsePasted(text), [text])
  const options = useApiQuery('clients.filterOptions', undefined)
  const check = useApiMutation('clients.importPreview')
  const importRows = useApiMutation('clients.importRows', { invalidates: CLIENT_QUERIES })
  const rows = useMemo(() => toImportRows(table, fields), [table, fields])
  const columns = useMemo(
    () => fields.map((field, i) => ({ field, heading: table.headings?.[i] || null, sample: table.rows.slice(0, 3).map((r) => r[i] ?? '').filter(Boolean) })),
    [fields, table]
  )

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
    setFields(guessColumns(table))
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

  const add = (): void => {
    importRows.mutate(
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

  return {
    step,
    text,
    onText: setText,
    pasted: { rows: table.rows.length, headings: table.headings !== null, columns: Math.max(1, table.width) },
    partner: roleAtLeast(actor?.role, 'partner'),
    openImport: () => {
      onClose()
      navigate('import')
    },
    columns,
    onColumn: (index, field) => setFields((cols) => cols.map((c, j) => (j === index ? field : field !== null && c === field ? null : c))),
    hasNames: fields.includes('name'),
    defaultType,
    onDefaultType: setDefaultType,
    assignedToId,
    onAssignedTo: setAssignedToId,
    people: options.data?.people ?? [],
    preview,
    problem,
    checking: check.isPending,
    adding: importRows.isPending,
    toColumns,
    toCheck,
    backToPaste: () => setStep('paste'),
    backToColumns: () => setStep('columns'),
    add,
    dismiss: () => {
      if (!importRows.isPending) onClose()
    }
  }
}
