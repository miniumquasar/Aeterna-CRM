/**
 * One data issue's dialog: its state and actions, for IssueDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * aml domain.
 *
 * The channels:
 *  - `issues.setStatus`: in progress, resolved, waived with a reason or
 *    reopened, through useIssueActions() (useIssuesTable.ts), whose toast
 *    says the issue's new status; the dialog then stays open on the next
 *    issue down the list it was opened from, or closes after the last one
 *    (07_Onboarding_Corrections §9 row 4).
 *  - `issues.setNote`: saves the note, with its toasts, invalidating through
 *    ISSUE_QUERIES.
 *  - `issues.applyValue`: for a choose-a-value issue whose two values are on
 *    file, asks first (useConfirm), then uses the workbook's other value or
 *    the rule's date and resolves the issue, invalidating the issues, the
 *    client's records and the deadlines; the dialog then moves on as after a
 *    status change (07_Onboarding_Corrections §9 row 5).
 *
 * Also here: the issue shown, as the list last read it (so a saved note or a
 * new status shows), and its place in that list with **Previous** and
 * **Next**; the note being written; the Waive… dialog's open state; and the
 * way to the record the issue concerns.
 *
 *   const dialog = useIssueDialog(issue, rows, onClose)
 *   <IssueDialogView issue={dialog.issue} onClose={onClose} dialog={dialog} waiveDialog={…} />
 */
import { useState } from 'react'
import type { DataIssue, IssueValues } from '@shared/contracts/aml'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatCount, formatDate } from '@renderer/lib/format'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { CLIENT_QUERIES } from '@renderer/screens/clients/kit/ui'
import { COMPLIANCE_QUERIES } from '@renderer/screens/compliance/useComplianceKit'
import { ISSUE_QUERIES } from './kit'
import { useIssueActions, type IssueActions } from './useIssuesTable'

/** Every query using a value in one step can affect: the issues, the client's records, its deadlines. */
const VALUE_QUERIES: readonly Channel[] = [...ISSUE_QUERIES, ...CLIENT_QUERIES, ...COMPLIANCE_QUERIES]

/** One of a choose-a-value issue's two values, in words. */
export interface IssueValueShown {
  /** What it is: 'On file now', 'The workbook’s other value'. */
  label: string
  /** The value: a reference as the field holds it, or a date in words. */
  value: string
}

/**
 * A choose-a-value issue's two values with the way to use the other in one
 * step (07_Onboarding_Corrections §9 row 5), while the issue is open.
 */
export interface IssueValueFix {
  /** The value on file now: the one the import kept, or the workbook's due date. */
  kept: IssueValueShown
  /** The value it offers instead: the workbook's other value, or the statutory rule's date. */
  other: IssueValueShown
  /** The values are references (drawn as such), not dates. */
  references: boolean
  /** The button: **Use the workbook’s value** or **Use the rule’s date**. */
  label: string
  /** Asks first, then uses the other value and resolves the issue; the dialog moves on to the next issue, or closes after the last. */
  apply: () => void
  /** The value is being used. */
  applying: boolean
}

export interface IssueDialogState {
  /** The issue shown: as the list last read it, or as it was when shown if the list no longer holds it. */
  issue: DataIssue
  /** The status changes, shared with the issues table. */
  actions: IssueActions
  /** The issue is still open or in progress, so it can be worked on. */
  isOpen: boolean
  /** A change is on its way (a status change, or a value being used), so the other buttons wait. */
  busy: boolean
  /** A choose-a-value issue's two values with the one-step fix, while it is open; null for any other issue. */
  fix: IssueValueFix | null
  /** 'Issue 3 of 12': its place in the list it was opened from; null when the list holds only it, or no longer holds it. */
  positionLabel: string | null
  /** There is an issue above it in the list. */
  hasPrevious: boolean
  /** There is an issue below it in the list. */
  hasNext: boolean
  /** Shows the issue above it in the list (an unsaved note is let go, as closing lets it go). */
  goPrevious: () => void
  /** Shows the issue below it in the list. */
  goNext: () => void
  /** The note as written in the dialog. */
  note: string
  setNote: (note: string) => void
  /** The note differs from the one saved. */
  noteChanged: boolean
  /** Puts the saved note back. */
  undoNote: () => void
  saveNote: () => void
  savingNote: boolean
  /** The Waive… dialog is open. */
  waiving: boolean
  openWaive: () => void
  closeWaive: () => void
  /** Waives the issue with the reason given, then shows the next issue (or closes the dialog after the last). */
  waive: (reason: string) => void
  markInProgress: () => void
  markResolved: () => void
  reopen: () => void
  /** Closes the dialog and opens the record the issue concerns. */
  goToTarget: () => void
}

/**
 * The dialog on `first`, worked through `list` (the rows of the list it was
 * opened from, in their order, as last read): after a status change it stays
 * open on the issue below, and closes after the last. Without a list, the
 * dialog closes after a change, as it did before.
 */
export function useIssueDialog(first: DataIssue, list: readonly DataIssue[] | undefined, onClose: () => void): IssueDialogState {
  const actions = useIssueActions()
  const [shown, setShown] = useState(first)
  const [note, setNote] = useState(first.note ?? '')
  const [waiving, setWaiving] = useState(false)
  const save = useApiMutation('issues.setNote', { invalidates: ISSUE_QUERIES })
  const valueSave = useApiMutation('issues.applyValue', { invalidates: VALUE_QUERIES })
  const confirm = useConfirm()
  const rows = list && list.length > 0 ? list : [first]
  const at = rows.findIndex((r) => r.id === shown.id)
  const issue = at >= 0 ? rows[at] : shown
  const previous = at > 0 ? rows[at - 1] : null
  // The issue below, as the list stood when the change was asked for: the changed one may leave the list once it is read again.
  const next = at >= 0 && at < rows.length - 1 ? rows[at + 1] : null
  const show = (to: DataIssue): void => {
    setShown(to)
    setNote(to.note ?? '')
    setWaiving(false)
  }
  const moveOn = (): void => (next ? show(next) : onClose())
  const set = (status: 'open' | 'in_progress' | 'resolved'): void => actions.setStatus([issue.id], status, null, moveOn)
  const isOpen = issue.status === 'open' || issue.status === 'in_progress'
  const applyValue = async (values: IssueValues): Promise<void> => {
    const ask = valueQuestion(issue, values)
    if (!(await confirm(ask))) return
    valueSave.mutate(
      { id: issue.id, choice: values.choice },
      {
        onSuccess: () => {
          toast.success(values.choice === 'rule' ? 'Used the rule’s date' : 'Used the workbook’s value', { description: `“${issue.title}” is marked resolved.` })
          moveOn()
        },
        onError: (e) => toast.error(values.choice === 'rule' ? 'The rule’s date wasn’t used' : 'The workbook’s value wasn’t used', { description: errorMessage(e) })
      }
    )
  }
  const values = isOpen ? (issue.values ?? null) : null
  return {
    issue,
    actions,
    isOpen,
    busy: actions.pending || valueSave.isPending,
    fix: values
      ? {
          ...shownValues(values),
          references: values.choice === 'other',
          label: values.choice === 'rule' ? 'Use the rule’s date' : 'Use the workbook’s value',
          apply: () => void applyValue(values),
          applying: valueSave.isPending
        }
      : null,
    positionLabel: at >= 0 && rows.length > 1 ? `Issue ${formatCount(at + 1)} of ${formatCount(rows.length)}` : null,
    hasPrevious: previous !== null,
    hasNext: next !== null,
    goPrevious: () => {
      if (previous) show(previous)
    },
    goNext: () => {
      if (next) show(next)
    },
    note,
    setNote,
    noteChanged: (note.trim() || null) !== (issue.note ?? null),
    undoNote: () => setNote(issue.note ?? ''),
    saveNote: () =>
      save.mutate(
        { id: issue.id, note: note.trim() || null },
        { onSuccess: () => toast.success('Note saved'), onError: (e) => toast.error('The note couldn’t be saved', { description: errorMessage(e) }) }
      ),
    savingNote: save.isPending,
    waiving,
    openWaive: () => setWaiving(true),
    closeWaive: () => setWaiving(false),
    waive: (reason) => actions.setStatus([issue.id], 'waived', reason, moveOn),
    markInProgress: () => set('in_progress'),
    markResolved: () => set('resolved'),
    reopen: () => set('open'),
    goToTarget: () => {
      if (!issue.target) return
      onClose()
      navigate(issue.target.route as RouteId, issue.target.params)
    }
  }
}

/** The two values in words: the one on file now, and the one offered instead. */
function shownValues(values: IssueValues): { kept: IssueValueShown; other: IssueValueShown } {
  if (values.choice === 'rule') {
    return { kept: { label: 'The workbook’s due date', value: formatDate(values.workbook, 'long') }, other: { label: 'The statutory rule’s date', value: formatDate(values.rule, 'long') } }
  }
  return { kept: { label: 'On file now', value: values.kept }, other: { label: 'The workbook’s other value', value: values.other } }
}

/** The question asked before a value is used: what changes, on which record, and that the issue is resolved. */
function valueQuestion(issue: DataIssue, values: IssueValues): { title: string; body: string; confirmLabel: string } {
  const client = issue.client ? ` for ${issue.client.name}` : ''
  if (values.choice === 'rule') {
    return {
      title: 'Use the rule’s date?',
      body: `The deadline${client} becomes due on ${formatDate(values.rule, 'long')}, the statutory rule’s date, in place of ${formatDate(values.workbook, 'long')}, the workbook’s. Its basis keeps the workbook’s date, and the issue is marked resolved.`,
      confirmLabel: 'Use the rule’s date'
    }
  }
  const field = issue.fieldLabel ?? 'The value'
  return {
    title: 'Use the workbook’s other value?',
    body: `${field}${client} becomes ${values.other} in place of ${values.kept}, and the issue is marked resolved. The change is in the audit log.`,
    confirmLabel: 'Use the workbook’s value'
  }
}
