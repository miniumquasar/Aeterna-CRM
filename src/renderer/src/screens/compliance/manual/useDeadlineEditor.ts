/**
 * The deadline editor: a deadline added or changed by hand (07 §36.6; OD-46
 * part 4), state and actions for DeadlineEditorView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the compliance
 * domain.
 *
 * The channels:
 *  - `deadlines.add`: kind, title (an *other* deadline's), the tax year or
 *    the period end, the period start, the due date, why, and, for a
 *    manager or partner, who it is with (left out: the client's person). A
 *    near duplicate (another of its kind ending within 10 days) comes back
 *    refused on `confirmNearDuplicate`; it is asked about, and sent again
 *    with the confirmation when the person says yes;
 *  - `deadlines.edit`: a manual deadline's title, due date, period and why;
 *    a deadline the rules or the workbook worked out, only its due date with
 *    a reason (main allows it to managers and partners; it becomes an
 *    override);
 *  - `people.directory`: who it can be given to, asked for only while a
 *    manager or partner is adding one.
 *
 * Main decides; a refusal is shown as main gives it, on its field when it
 * names one. Every save invalidates through COMPLIANCE_QUERIES.
 *
 *   const e = useDeadlineEditor(clientId, { available: true })
 *   <DeadlineEditorView {...e} />
 */
import { useId, useState, type FormEvent } from 'react'
import type { DeadlineChangeResult, DeadlineRow, EditDeadlineInput } from '@shared/contracts/compliance'
import { compareDates, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, DUE_DATE_WHY_MISSING, SUBMISSION_BY_TAX_YEAR, type DeadlineKind } from '@shared/domain/deadlines'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, useToday } from '../kit'

/** The assignee choice that leaves it with the client's person (assigneeId left out). */
export const CLIENTS_PERSON = 'client'

/** Whether a kind of deadline is for a tax year ('2025-26') rather than a period ending on a date. */
export function byTaxYear(kind: DeadlineKind): boolean {
  const submission = DEADLINE_KIND_INFO[kind].submission
  return submission !== null && kind !== 'other' && SUBMISSION_BY_TAX_YEAR.has(submission)
}

export interface EditorAssignChoice {
  value: string
  options: { value: string; label: string }[]
  disabled: boolean
  onChange: (value: string) => void
}

export interface DeadlineEditorState {
  /** Adding is offered (the deadlines have loaded and the practice acts for the client). */
  available: boolean
  /** The editor is open. */
  open: boolean
  /** Adding a deadline, or changing one. */
  mode: 'add' | 'edit'
  /** The deadline being changed, or null while adding. */
  editing: DeadlineRow | null
  /** Changing a deadline the rules or the workbook worked out: only its due date, with a reason. */
  dateOnly: boolean
  today: CivilDate
  kind: DeadlineKind
  setKind: (v: DeadlineKind) => void
  /** The kind is for a tax year rather than a period end. */
  taxYearKind: boolean
  /** An *other* deadline's title. */
  title: string
  setTitle: (v: string) => void
  taxYear: string
  setTaxYear: (v: string) => void
  periodEnd: CivilDate | null
  setPeriodEnd: (v: CivilDate | null) => void
  periodStart: CivilDate | null
  setPeriodStart: (v: CivilDate | null) => void
  dueDate: CivilDate | null
  setDueDate: (v: CivilDate | null) => void
  /** Said under the due date when it has passed: it is allowed, and shows as overdue. */
  dueWarning: string | null
  why: string
  setWhy: (v: string) => void
  /** Who it is with, for a manager or partner adding one; null otherwise. */
  assign: EditorAssignChoice | null
  /** A refusal on one field, by field name. */
  errors: Record<string, string>
  /** A refusal that belongs to no field, as main gave it. */
  problem: string | null
  problemId: string
  saving: boolean
  /** Open the editor to add a deadline. */
  startAdd: () => void
  /** Open the editor on a deadline, to change it. */
  startEdit: (deadline: DeadlineRow) => void
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Close, unless it is saving. */
  dismiss: () => void
}

const FIELDS = ['kind', 'title', 'taxYear', 'periodEnd', 'periodStart', 'dueDate', 'why', 'assigneeId'] as const

export function useDeadlineEditor(clientId: number, { available }: { available: boolean }): DeadlineEditorState {
  const today = useToday()
  const confirm = useConfirm()
  const manager = roleAtLeast(useActor()?.role, 'manager')
  const problemId = useId()

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<DeadlineRow | null>(null)
  const [kind, setKindRaw] = useState<DeadlineKind>('accounts')
  const [title, setTitle] = useState('')
  const [taxYear, setTaxYear] = useState('')
  const [periodEnd, setPeriodEnd] = useState<CivilDate | null>(null)
  const [periodStart, setPeriodStart] = useState<CivilDate | null>(null)
  const [dueDate, setDueDate] = useState<CivilDate | null>(null)
  const [why, setWhy] = useState('')
  const [assignee, setAssignee] = useState(CLIENTS_PERSON)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)

  const mode = editing ? 'edit' : 'add'
  const dateOnly = editing !== null && editing.origin !== 'manual'
  const add = useApiMutation('deadlines.add', { invalidates: COMPLIANCE_QUERIES })
  const edit = useApiMutation('deadlines.edit', { invalidates: COMPLIANCE_QUERIES })
  const people = useApiQuery('people.directory', undefined, { enabled: open && mode === 'add' && manager })
  const saving = add.isPending || edit.isPending

  const clear = (field: string): void => {
    setErrors((e) => {
      if (!(field in e)) return e
      const { [field]: _gone, ...rest } = e
      return rest
    })
    setProblem(null)
  }
  const setter =
    <T>(field: string, set: (v: T) => void) =>
    (v: T): void => {
      set(v)
      clear(field)
    }

  const reset = (row: DeadlineRow | null): void => {
    setEditing(row)
    setKindRaw(row?.kind ?? 'accounts')
    setTitle(row?.kind === 'other' ? row.kindLabel : '')
    setTaxYear(row?.taxYear ?? '')
    setPeriodEnd(row?.periodEnd ?? null)
    setPeriodStart(row?.periodStart ?? null)
    setDueDate(row?.dueDate ?? null)
    setWhy('')
    setAssignee(CLIENTS_PERSON)
    setErrors({})
    setProblem(null)
    setOpen(true)
  }

  const close = (): void => {
    setOpen(false)
    setEditing(null)
  }

  const saved = (r: DeadlineChangeResult): void => {
    const d = r.deadline
    toast.success(mode === 'add' ? `${d.kindLabel} added` : `${d.kindLabel} changed`, { description: r.note ?? `${d.period}, due ${formatDate(d.dueDate)}.` })
    close()
  }

  const refused = (err: ApiCallError, again: () => void): void => {
    const f = refusedField(err)
    if (f.field === 'confirmNearDuplicate') {
      void confirm({ title: 'Add it as well?', body: f.message, confirmLabel: 'Add it anyway' }).then((yes) => {
        if (yes) again()
      })
      return
    }
    if (f.field && (FIELDS as readonly string[]).includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  /** What the form says before anything is sent: only the fields left empty. */
  const missing = (): Record<string, string> => {
    const e: Record<string, string> = {}
    if (!dueDate) e.dueDate = 'Enter the due date.'
    if (dateOnly) {
      if (!why.trim()) e.why = DUE_DATE_WHY_MISSING
      return e
    }
    if (kind === 'other' && !title.trim()) e.title = 'Say what the deadline is for.'
    if (kind !== 'other' && !byTaxYear(kind) && !periodEnd) e.periodEnd = 'Enter the period end.'
    if (kind !== 'other' && byTaxYear(kind) && !taxYear.trim() && !periodEnd) e.taxYear = 'Enter the tax year, for example 2025-26.'
    return e
  }

  const sendAdd = (confirmNearDuplicate: boolean): void => {
    if (!dueDate) return
    const taxYearKind = byTaxYear(kind)
    add.mutate(
      {
        clientId,
        kind,
        title: kind === 'other' ? title.trim() : null,
        taxYear: taxYearKind && taxYear.trim() ? taxYear.trim() : null,
        periodEnd: kind === 'other' || (taxYearKind && taxYear.trim()) ? null : periodEnd,
        periodStart: kind === 'other' || taxYearKind ? null : periodStart,
        dueDate,
        why: why.trim() || null,
        ...(assignee === CLIENTS_PERSON ? {} : { assigneeId: assignee === 'none' ? null : Number(assignee) }),
        ...(confirmNearDuplicate ? { confirmNearDuplicate: true } : {})
      },
      { onSuccess: saved, onError: (err) => refused(err, () => sendAdd(true)) }
    )
  }

  const sendEdit = (row: DeadlineRow): void => {
    if (!dueDate) return
    const req: EditDeadlineInput = { id: row.id, dueDate, why: why.trim() || null }
    if (!dateOnly) {
      if (row.kind === 'other' && title.trim() !== row.kindLabel) req.title = title.trim()
      if (byTaxYear(row.kind) && taxYear.trim() && taxYear.trim() !== (row.taxYear ?? '')) req.taxYear = taxYear.trim()
      else if (row.kind !== 'other' && periodEnd && periodEnd !== row.periodEnd) req.periodEnd = periodEnd
      if (row.kind !== 'other' && !byTaxYear(row.kind) && periodStart !== row.periodStart) req.periodStart = periodStart
    }
    edit.mutate(req, { onSuccess: saved, onError: (err) => refused(err, () => sendEdit(row)) })
  }

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (saving) return
    const empty = missing()
    if (Object.keys(empty).length > 0) {
      setErrors(empty)
      return
    }
    if (editing) sendEdit(editing)
    else sendAdd(false)
  }

  const options = [
    { value: CLIENTS_PERSON, label: 'The client’s person' },
    { value: 'none', label: 'Nobody' },
    ...(people.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))
  ]

  return {
    available,
    open,
    mode,
    editing,
    dateOnly,
    today,
    kind,
    setKind: (v) => {
      setKindRaw(v)
      setErrors({})
      setProblem(null)
    },
    taxYearKind: byTaxYear(kind),
    title,
    setTitle: setter('title', setTitle),
    taxYear,
    setTaxYear: setter('taxYear', setTaxYear),
    periodEnd,
    setPeriodEnd: setter('periodEnd', setPeriodEnd),
    periodStart,
    setPeriodStart: setter('periodStart', setPeriodStart),
    dueDate,
    setDueDate: setter('dueDate', setDueDate),
    dueWarning: dueDate && compareDates(dueDate, today) < 0 ? 'This date has passed: it can be kept, and shows as overdue.' : null,
    why,
    setWhy: setter('why', setWhy),
    assign:
      mode === 'add' && manager
        ? { value: assignee, options, disabled: people.isPending || saving, onChange: setter('assigneeId', setAssignee) }
        : null,
    errors,
    problem,
    problemId,
    saving,
    startAdd: () => reset(null),
    startEdit: (deadline) => reset(deadline),
    submit,
    dismiss: () => {
      if (!saving) close()
    }
  }
}
