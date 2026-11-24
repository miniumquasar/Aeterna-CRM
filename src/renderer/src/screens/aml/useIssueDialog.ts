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
import type { DataIssue } from '@shared/contracts/aml'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatCount } from '@renderer/lib/format'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ISSUE_QUERIES } from './kit'
import { useIssueActions, type IssueActions } from './useIssuesTable'

export interface IssueDialogState {
  /** The issue shown: as the list last read it, or as it was when shown if the list no longer holds it. */
  issue: DataIssue
  /** The status changes, shared with the issues table. */
  actions: IssueActions
  /** The issue is still open or in progress, so it can be worked on. */
  isOpen: boolean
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
  return {
    issue,
    actions,
    isOpen: issue.status === 'open' || issue.status === 'in_progress',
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
