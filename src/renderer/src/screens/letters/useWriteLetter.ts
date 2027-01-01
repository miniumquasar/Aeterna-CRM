/**
 * Writing a proposal or a letter: state and actions for
 * WriteLetterDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the intake domain.
 *
 * The channels:
 *  - `letters.start`: what a new one starts with, or `letters.get`: the draft
 *    that is being changed;
 *  - `letters.settings`: the fee table its services are chosen from;
 *  - `letters.preview`: how it would read, asked for when somebody looks;
 *  - `letters.save`: stores the draft.
 *
 * What is typed is held here; nothing is stored until Save.
 */
import { useRef, useState } from 'react'
import type { LetterPreview, LetterValues } from '@shared/contracts/letters'
import { SERVICE_KINDS, serviceLabel, type ServiceFrequency } from '@shared/domain/clients'
import { LETTER_KIND_LABELS, feeWords, hasFees, type LetterKind, type LetterLine } from '@shared/domain/letters'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import type { SelectOption } from '@renderer/components/ui'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { toast } from '@renderer/stores/toast'
import { LETTER_QUERIES } from './lettersKit'
import { useLetterText, type LetterText } from './useLetterText'
import { partyInput, type LettersProps } from './useLetters'

export interface WriteLetterDialogProps {
  party: LettersProps['party']
  kind: LetterKind
  /** The draft to change; null for a new one. */
  id: number | null
  onClose: () => void
}

/** A line as it is typed, known by a number of its own while the dialog is open. */
export type TypedLine = LetterLine & { row: number }
type Form = Omit<LetterValues, 'lines'> & { lines: TypedLine[] }
export type LetterView = 'write' | 'read'

export interface WriteLetterState {
  kind: LetterKind
  name: string
  isNew: boolean
  /** Null until it has been read. */
  form: Form | null
  readProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  change: <K extends 'title' | 'plusVat' | 'validUntil'>(field: K, value: Form[K]) => void
  changeTo: (field: 'name' | 'email' | 'address', value: string) => void
  /** Whether it lists services. */
  withFees: boolean
  /** What can be added: the fee table's services, then every other. */
  addable: readonly SelectOption<string>[]
  addLine: (value: string) => void
  changeLine: (row: number, change: Partial<Pick<LetterLine, 'label' | 'about' | 'feePence'>> & { frequency?: ServiceFrequency }) => void
  removeLine: (row: number) => void
  /** A fee that can't be read as typed. */
  setFeeProblem: (row: number, problem: string | null) => void
  feeProblems: ReadonlyMap<number, string>
  /** The box its text is written in. */
  text: LetterText
  view: LetterView
  setView: (view: LetterView) => void
  preview: LetterPreview | null
  previewProblem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  errors: Readonly<Record<string, string>>
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

const typed = (values: LetterValues): Form => ({ title: values.title, body: values.body, plusVat: values.plusVat, validUntil: values.validUntil, to: values.to, lines: values.lines.map((l, row) => ({ ...l, row })) })

export function useWriteLetter({ party, kind, id, onClose }: WriteLetterDialogProps): WriteLetterState {
  // Read afresh each time the dialog opens: the record and the practice's wording may have changed since.
  const start = useApiQuery('letters.start', { kind, ...partyInput(party) }, { enabled: id === null, staleTime: 0 })
  const draft = useApiQuery('letters.get', { id: id ?? 0 }, { enabled: id !== null, staleTime: 0 })
  const settings = useApiQuery('letters.settings', undefined, { enabled: hasFees(kind) })
  const saving = useApiMutation('letters.save', { invalidates: LETTER_QUERIES })
  const refusals = useFormErrors()
  const [edited, setEdited] = useState<Form | null>(null)
  const [view, setView] = useState<LetterView>('write')
  const [feeProblems, setFeeProblems] = useState<ReadonlyMap<number, string>>(new Map())
  const nextRow = useRef(1000)

  const read = id === null ? start : draft
  // Only what was read for this opening is the start: an older answer is shown while it is read again, and never typed over.
  const form = edited ?? (read.data && !read.isFetching ? typed(read.data) : null)
  const values: LetterValues | null = form && { ...form, lines: form.lines.map(({ row: _row, ...l }) => l) }
  const shown = useApiQuery('letters.preview', { kind, ...partyInput(party), values: values as LetterValues }, { enabled: view === 'read' && values !== null, staleTime: 0 })

  const set = (change: (now: Form) => Form): void => {
    if (form) setEdited(change(form))
  }
  const text = useLetterText(kind, form?.body ?? '', (body) => {
    set((now) => ({ ...now, body }))
    refusals.clear('body')
  })
  const inTable = (settings.data?.fees ?? []).filter((f) => f.on)
  const others = SERVICE_KINDS.filter((s) => !inTable.some((f) => f.service === s.key))

  return {
    kind,
    name: party.name,
    isNew: id === null,
    form,
    readProblem: read.isError && !form ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    change: (field, value) => {
      set((now) => ({ ...now, [field]: value }))
      refusals.clear(field)
    },
    changeTo: (field, value) => {
      set((now) => ({ ...now, to: { ...(now.to ?? { name: '', email: null, address: null }), [field]: value } }))
      refusals.clear(`to${field.charAt(0).toUpperCase()}${field.slice(1)}`)
    },
    withFees: hasFees(kind),
    addable: [...inTable.map((f) => ({ value: `fee:${f.key}`, label: `${f.label}, ${feeWords(f)}` })), ...others.map((s) => ({ value: `service:${s.key}`, label: inTable.length > 0 ? `${s.label} (not in the fee table)` : s.label }))],
    addLine: (value) => {
      const [from, key] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)]
      const item = from === 'fee' ? inTable.find((f) => f.key === key) : undefined
      const known = SERVICE_KINDS.find((s) => s.key === key)
      const line: LetterLine | null = item
        ? { service: item.service, label: item.label, about: item.about, frequency: item.frequency, feePence: item.feePence }
        : known
          ? { service: known.key, label: serviceLabel(known.key), about: '', frequency: known.frequency, feePence: null }
          : null
      if (!line) return
      const row = nextRow.current++
      set((now) => ({ ...now, lines: [...now.lines, { ...line, row }] }))
      refusals.clear('lines')
    },
    changeLine: (row, change) => {
      set((now) => ({ ...now, lines: now.lines.map((l) => (l.row === row ? { ...l, ...change } : l)) }))
      refusals.clear('lines')
    },
    removeLine: (row) => {
      set((now) => ({ ...now, lines: now.lines.filter((l) => l.row !== row) }))
      setFeeProblems((now) => new Map([...now].filter(([r]) => r !== row)))
      refusals.clear('lines')
    },
    setFeeProblem: (row, problem) =>
      setFeeProblems((now) => {
        if ((now.get(row) ?? null) === problem) return now
        const next = new Map(now)
        if (problem === null) next.delete(row)
        else next.set(row, problem)
        return next
      }),
    feeProblems,
    text,
    view,
    setView,
    preview: shown.data ?? null,
    previewProblem: shown.isError ? { error: shown.error, retry: () => void shown.refetch(), retrying: shown.isFetching } : null,
    errors: refusals.errors,
    problem: refusals.problem,
    saving: saving.isPending,
    save: () => {
      if (!values || feeProblems.size > 0) return
      refusals.reset()
      saving.mutate(id === null ? { kind, ...partyInput(party), values } : { id, values }, {
        onSuccess: () => {
          toast.success(id === null ? `${LETTER_KIND_LABELS[kind]} saved as a draft` : 'Saved', { description: 'Look at it, then make the PDF.' })
          onClose()
        },
        // What is refused is somewhere in what is written, so that is shown.
        onError: (err) => (setView('write'), void refusals.fail(err))
      })
    },
    onClose
  }
}
