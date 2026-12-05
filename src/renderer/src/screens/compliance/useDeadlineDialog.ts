/**
 * One deadline, opened: state and actions for DeadlineDialogView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * compliance domain.
 *
 * The channels:
 *  - `deadlines.get`: the deadline as it is now, starting from the row given;
 *  - `people.directory`: who it can be given to, asked for only while the
 *    details are shown to a manager or partner (`can.assign`);
 *  - `deadlines.assign`, `deadlines.setHistoric` (after asking),
 *    `deadlines.markFiled` (optionally logging the HMRC submission; for a
 *    confirmation statement with the date it was made up to, 07 §36.4) and
 *    `deadlines.markNotNeeded`; Reopen and the toast with Undo after closing
 *    come from useDeadlineActions();
 *  - the actions by hand of 07 §36.6, offered as the row's `can` says (main
 *    still decides, and its refusals are shown as given): Edit and Change
 *    the due date open the deadline editor (useDeadlineEditor(), which calls
 *    `deadlines.edit`); `deadlines.revertToRules` (Undo the override) and
 *    `deadlines.remove` are sent after asking.
 *
 * Every mutation invalidates through COMPLIANCE_QUERIES. Each form starts
 * afresh whenever it is opened, as it did when it was its own component.
 *
 *   const s = useDeadlineDialog(deadline, mode, onClose)
 *   <DeadlineDialogView {...s} showClientLink={showClientLink} />
 */
import { useId, useState, type FormEvent } from 'react'
import type { DeadlineRow, SubmissionOutcome } from '@shared/contracts/compliance'
import { doneWord } from '@shared/domain/deadlines'
import { compareDates, type CivilDate } from '@shared/domain/dates'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, useDeadlineActions, useToday } from './kit'
import { useDeadlineEditor, type DeadlineEditorState } from './manual/useDeadlineEditor'

export type DeadlineDialogMode = 'details' | 'file' | 'notNeeded'

export interface AssignChoice {
  value: string
  options: { value: string; label: string }[]
  disabled: boolean
  onChange: (value: string) => void
}

export interface DeadlineDetailsState {
  /** Still open (not filed, paid or marked not needed). */
  open: boolean
  /** Open, but treated as history: off the worklist. */
  historic: boolean
  /** Who it is with, for a manager or partner; null for anyone else. */
  assign: AssignChoice | null
  historicPending: boolean
  /** Treat as history, or as live work again, after asking. */
  toggleHistoric: () => void
  reopening: boolean
  reopen: () => void
  showFile: () => void
  showNotNeeded: () => void
  /** Close the dialog and go to the client's deadlines. */
  openClientFile: () => void
  /** Change a deadline added by hand (its title, due date, period and why); null when not offered. */
  edit: (() => void) | null
  /** Change only the due date of a worked-out deadline or an override, with a reason (managers); null when not offered. */
  changeDate: (() => void) | null
  /** Undo the override, after asking (managers); null when not offered. */
  revert: (() => void) | null
  reverting: boolean
  /** Remove a deadline added by hand, after asking (its creator or a manager); null when not offered. */
  remove: (() => void) | null
  removing: boolean
}

export interface MarkFiledState {
  doneOn: CivilDate | null
  setDoneOn: (v: CivilDate | null) => void
  reference: string
  setReference: (v: string) => void
  note: string
  setNote: (v: string) => void
  /**
   * A confirmation statement's *Made up to* (07 §36.4), or null for any
   * other kind: the earlier of its period end and the filing date until it
   * is changed; after the one before and not after the filing date.
   */
  madeUpTo: { value: CivilDate | null; onChange: (v: CivilDate | null) => void; max: CivilDate | null } | null
  /** Log it in the HMRC submissions log too (offered only when the deadline has a submission kind). */
  log: boolean
  setLog: (v: boolean) => void
  outcome: SubmissionOutcome
  setOutcome: (v: SubmissionOutcome) => void
  amount: number | null
  setAmount: (v: number | null) => void
  amountError: string | null
  setAmountError: (v: string | null) => void
  /** A refusal on one field, by field name. */
  errors: Record<string, string>
  /** A refusal that belongs to no field. */
  problem: string | null
  problemId: string
  saving: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Close, unless it is saving. */
  dismiss: () => void
}

export interface NotNeededState {
  reason: string
  setReason: (v: string) => void
  error: string | null
  problem: string | null
  problemId: string
  saving: boolean
  submit: (e: FormEvent<HTMLFormElement>) => void
  dismiss: () => void
}

export interface DeadlineDialogState {
  /** The deadline as it is now. */
  deadline: DeadlineRow
  /** What is shown: a form only while the deadline is open. */
  view: DeadlineDialogMode
  today: CivilDate
  /** "filed", "paid" or "submitted", for the deadline's kind. */
  word: string
  onClose: () => void
  /** Back to the details, or Cancel when the dialog was opened straight onto the form. */
  back: () => void
  backLabel: 'Back' | 'Cancel'
  details: DeadlineDetailsState
  file: MarkFiledState
  notNeeded: NotNeededState
  /** The deadline editor (P7.36), opened from the details by Edit or Change the due date; drawn over the dialog while open. */
  editor: DeadlineEditorState
}

/** The earlier of two dates. */
const earlier = (a: CivilDate, b: CivilDate): CivilDate => (compareDates(a, b) <= 0 ? a : b)

export function useDeadlineDialog(initial: DeadlineRow, startMode: DeadlineDialogMode, onClose: () => void): DeadlineDialogState {
  const [mode, setMode] = useState<DeadlineDialogMode>(startMode)
  const fresh = useApiQuery('deadlines.get', { id: initial.id }, { initialData: initial })
  const d = fresh.data ?? initial
  const today = useToday()
  const word = doneWord(d.kind)
  const confirm = useConfirm()
  const actions = useDeadlineActions()
  const open = d.status === 'open'
  const view: DeadlineDialogMode = open ? mode : 'details'
  const back = (): void => (startMode === 'details' ? setMode('details') : onClose())

  // ── The details ──
  const historic = open && d.historic
  const people = useApiQuery('people.directory', undefined, { enabled: view === 'details' && d.can.assign })
  const assignSave = useApiMutation('deadlines.assign', { invalidates: COMPLIANCE_QUERIES })
  const historicSave = useApiMutation('deadlines.setHistoric', { invalidates: COMPLIANCE_QUERIES })

  const options = [{ value: 'none', label: 'Nobody' }, ...(people.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))]
  if (d.assignee && !options.some((o) => o.value === String(d.assignee?.id))) options.push({ value: String(d.assignee.id), label: d.assignee.name })
  const assign: AssignChoice | null = d.can.assign
    ? {
        value: d.assignee ? String(d.assignee.id) : 'none',
        options,
        disabled: assignSave.isPending || people.isPending,
        onChange: (v) => {
          const userId = v === 'none' ? null : Number(v)
          assignSave.mutate(
            { ids: [d.id], userId },
            {
              onSuccess: () => toast.success(userId === null ? 'Now with nobody' : `Given to ${options.find((o) => o.value === v)?.label ?? 'them'}`),
              onError: (e) => toast.error('It wasn’t given to them', { description: e.message })
            }
          )
        }
      }
    : null

  /** Treat an open period as history (off the worklist) or as live work again, after asking; main checks `can.assign` too. */
  const setHistoric = async (toHistoric: boolean): Promise<void> => {
    const what = `${d.kindLabel}, ${d.period}`
    const yes = await confirm(
      toHistoric
        ? { title: 'Treat it as history?', body: `${what} leaves the worklist and the overdue count, and stays on ${d.client.name}’s file as history. It can be treated as live work again at any time.`, confirmLabel: 'Treat as history' }
        : { title: 'Treat it as live work?', body: `${what} goes back on the worklist${d.daysLeft < 0 ? ', as overdue' : ''}, so it can be marked filed or not needed there.`, confirmLabel: 'Treat as live work' }
    )
    if (!yes) return
    historicSave.mutate(
      { id: d.id, historic: toHistoric },
      {
        onSuccess: () => toast.success(toHistoric ? `${d.kindLabel} treated as history` : `${d.kindLabel} back on the worklist`, { description: `${d.client.name} · ${d.period}.` }),
        onError: (e) => toast.error(toHistoric ? 'It wasn’t treated as history' : 'It wasn’t put back on the worklist', { description: errorMessage(e) })
      }
    )
  }

  // ── By hand (07 §36.6) ──
  const editor = useDeadlineEditor(d.client.id, { available: false })
  const revertSave = useApiMutation('deadlines.revertToRules', { invalidates: COMPLIANCE_QUERIES })
  const removeSave = useApiMutation('deadlines.remove', { invalidates: COMPLIANCE_QUERIES })
  // An override is changed as the date it replaced was: only the date, with a reason (the editor keys that on the origin).
  const asWorkedOut = (): DeadlineRow => (d.origin === 'manual' ? { ...d, origin: 'generated' } : d)

  const revert = async (): Promise<void> => {
    const yes = await confirm({
      title: 'Undo the override?',
      body: `${d.kindLabel}, ${d.period} goes back to the due date worked out for it, by the rules or as the workbook gave it, in place of ${formatDate(d.dueDate)}.`,
      confirmLabel: 'Undo the override'
    })
    if (!yes) return
    revertSave.mutate(
      { id: d.id },
      {
        onSuccess: (r) => toast.success('Override undone', { description: `${r.deadline.kindLabel} is due ${formatDate(r.deadline.dueDate)} again.${r.note ? ` ${r.note}` : ''}` }),
        onError: (e) => toast.error('The override wasn’t undone', { description: errorMessage(e) })
      }
    )
  }

  const remove = async (): Promise<void> => {
    const yes = await confirm({
      title: 'Remove this deadline?',
      body: `${d.kindLabel}, ${d.period} was added by hand. It is removed from ${d.client.name}’s deadlines; the audit log keeps what it was.`,
      confirmLabel: 'Remove',
      tone: 'danger'
    })
    if (!yes) return
    removeSave.mutate(
      { id: d.id },
      {
        onSuccess: () => {
          onClose()
          toast.success(`${d.kindLabel} removed`, { description: `${d.client.name} · ${d.period}.` })
        },
        onError: (e) => toast.error('It wasn’t removed', { description: errorMessage(e) })
      }
    )
  }

  // ── Mark filed ──
  const [doneOn, setDoneOnRaw] = useState<CivilDate | null>(today)
  const statement = d.kind === 'confirmation_statement'
  // Left alone, Made up to follows the filing date (the earlier of it and the period end); null until changed.
  const [madeUpToSet, setMadeUpToSet] = useState<{ value: CivilDate | null } | null>(null)
  const madeUpTo = madeUpToSet ? madeUpToSet.value : doneOn ? earlier(d.periodEnd, doneOn) : null
  const [reference, setReference] = useState('')
  const [fileNote, setFileNote] = useState('')
  const [log, setLog] = useState(d.submissionKind !== null)
  const [outcome, setOutcome] = useState<SubmissionOutcome>('accepted')
  const [amount, setAmount] = useState<number | null>(null)
  const [amountError, setAmountError] = useState<string | null>(null)
  const [fileErrors, setFileErrors] = useState<Record<string, string>>({})
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const fileProblemId = useId()
  const markFiled = useApiMutation('deadlines.markFiled', { invalidates: COMPLIANCE_QUERIES })

  const resetFile = (): void => {
    setDoneOnRaw(today)
    setMadeUpToSet(null)
    setReference('')
    setFileNote('')
    setLog(d.submissionKind !== null)
    setOutcome('accepted')
    setAmount(null)
    setAmountError(null)
    setFileErrors({})
    setFileProblem(null)
  }

  const submitFiled = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!doneOn) {
      setFileErrors({ doneOn: `Enter the date it was ${word}.` })
      return
    }
    if (statement && !madeUpTo) {
      setFileErrors({ madeUpTo: 'Enter the date it was made up to.' })
      return
    }
    if (amountError) return
    markFiled.mutate(
      {
        id: d.id,
        doneOn,
        reference: reference.trim() || null,
        note: fileNote.trim() || null,
        submission: log && d.submissionKind ? { outcome, amountPence: amount } : null,
        ...(statement ? { madeUpTo } : {})
      },
      {
        onSuccess: (r) => {
          actions.closed(r.deadline, r.note)
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && ['doneOn', 'madeUpTo', 'reference', 'note', 'amountPence'].includes(f.field)) setFileErrors({ [f.field]: f.message })
          else setFileProblem(f.message)
        }
      }
    )
  }

  // ── Not needed ──
  const [reason, setReasonRaw] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [notNeededProblem, setNotNeededProblem] = useState<string | null>(null)
  const notNeededProblemId = useId()
  const markNotNeeded = useApiMutation('deadlines.markNotNeeded', { invalidates: COMPLIANCE_QUERIES })

  const resetNotNeeded = (): void => {
    setReasonRaw('')
    setReasonError(null)
    setNotNeededProblem(null)
  }

  const submitNotNeeded = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!reason.trim()) {
      setReasonError('Say why it isn’t needed, so the rest of the practice knows.')
      return
    }
    markNotNeeded.mutate(
      { id: d.id, reason: reason.trim() },
      {
        onSuccess: (r) => {
          actions.closed(r.deadline, r.note)
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field === 'reason') setReasonError(f.message)
          else setNotNeededProblem(f.message)
        }
      }
    )
  }

  return {
    deadline: d,
    view,
    today,
    word,
    onClose,
    back,
    backLabel: startMode === 'details' ? 'Back' : 'Cancel',
    details: {
      open,
      historic,
      assign,
      historicPending: historicSave.isPending,
      toggleHistoric: () => {
        void setHistoric(!historic)
      },
      reopening: actions.reopening,
      reopen: () => actions.reopen(d),
      showFile: () => {
        resetFile()
        setMode('file')
      },
      showNotNeeded: () => {
        resetNotNeeded()
        setMode('notNeeded')
      },
      openClientFile: () => {
        onClose()
        navigate('clientFile', { clientId: d.client.id, tab: 'deadlines' })
      },
      edit: open && d.can.edit ? () => editor.startEdit(d) : null,
      changeDate: open && d.can.changeDate ? () => editor.startEdit(asWorkedOut()) : null,
      revert: open && d.can.revert
        ? () => {
            void revert()
          }
        : null,
      reverting: revertSave.isPending,
      remove: open && d.can.remove
        ? () => {
            void remove()
          }
        : null,
      removing: removeSave.isPending
    },
    file: {
      doneOn,
      setDoneOn: (v) => {
        setDoneOnRaw(v)
        setFileErrors({})
      },
      madeUpTo: statement
        ? {
            value: madeUpTo,
            onChange: (v) => {
              setMadeUpToSet({ value: v })
              setFileErrors({})
            },
            max: doneOn
          }
        : null,
      reference,
      setReference,
      note: fileNote,
      setNote: setFileNote,
      log,
      setLog,
      outcome,
      setOutcome,
      amount,
      setAmount,
      amountError,
      setAmountError,
      errors: fileErrors,
      problem: fileProblem,
      problemId: fileProblemId,
      saving: markFiled.isPending,
      submit: submitFiled,
      dismiss: () => {
        if (!markFiled.isPending) onClose()
      }
    },
    notNeeded: {
      reason,
      setReason: (v) => {
        setReasonRaw(v)
        setReasonError(null)
      },
      error: reasonError,
      problem: notNeededProblem,
      problemId: notNeededProblemId,
      saving: markNotNeeded.isPending,
      submit: submitNotNeeded,
      dismiss: () => {
        if (!markNotNeeded.isPending) onClose()
      }
    },
    editor
  }
}
