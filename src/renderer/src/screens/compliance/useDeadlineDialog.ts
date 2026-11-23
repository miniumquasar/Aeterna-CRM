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
 *    `deadlines.markFiled` (optionally logging the HMRC submission) and
 *    `deadlines.markNotNeeded`; Reopen and the toast with Undo after closing
 *    come from useDeadlineActions().
 *
 * Every mutation invalidates through COMPLIANCE_QUERIES. Each form starts
 * afresh whenever it is opened, as it did when it was its own component.
 *
 *   const s = useDeadlineDialog(deadline, mode, onClose)
 *   <DeadlineDialogView {...s} showClientLink={showClientLink} />
 */
import { useId, useState, type FormEvent } from 'react'
import { doneWord, type DeadlineRow, type SubmissionOutcome } from '@shared/contracts/compliance'
import type { CivilDate } from '@shared/domain/dates'
import { toast, useConfirm } from '@renderer/components/ui'
import { errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES, useDeadlineActions, useToday } from './kit'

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
}

export interface MarkFiledState {
  doneOn: CivilDate | null
  setDoneOn: (v: CivilDate | null) => void
  reference: string
  setReference: (v: string) => void
  note: string
  setNote: (v: string) => void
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
}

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

  // ── Mark filed ──
  const [doneOn, setDoneOnRaw] = useState<CivilDate | null>(today)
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
    if (amountError) return
    markFiled.mutate(
      { id: d.id, doneOn, reference: reference.trim() || null, note: fileNote.trim() || null, submission: log && d.submissionKind ? { outcome, amountPence: amount } : null },
      {
        onSuccess: (r) => {
          actions.closed(r.deadline, r.note)
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field && ['doneOn', 'reference', 'note', 'amountPence'].includes(f.field)) setFileErrors({ [f.field]: f.message })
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
      }
    },
    file: {
      doneOn,
      setDoneOn: (v) => {
        setDoneOnRaw(v)
        setFileErrors({})
      },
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
    }
  }
}
