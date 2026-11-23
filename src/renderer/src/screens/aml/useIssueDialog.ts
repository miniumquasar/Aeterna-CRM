/**
 * One data issue's dialog: its state and actions, for IssueDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * aml domain.
 *
 * The channels:
 *  - `issues.setStatus`: in progress, resolved, waived with a reason or
 *    reopened, through useIssueActions() (useIssuesTable.ts), closing the
 *    dialog once done.
 *  - `issues.setNote`: saves the note, with its toasts, invalidating through
 *    ISSUE_QUERIES.
 *
 * Also here: the note being written, the Waive… dialog's open state, and the
 * way to the record the issue concerns.
 *
 *   const dialog = useIssueDialog(issue, onClose)
 *   <IssueDialogView issue={issue} onClose={onClose} dialog={dialog} waiveDialog={…} />
 */
import { useState } from 'react'
import type { DataIssue } from '@shared/contracts/aml'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import type { RouteId } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { ISSUE_QUERIES } from './kit'
import { useIssueActions, type IssueActions } from './useIssuesTable'

export interface IssueDialogState {
  /** The status changes, shared with the issues table. */
  actions: IssueActions
  /** The issue is still open or in progress, so it can be worked on. */
  isOpen: boolean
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
  /** Waives the issue with the reason given, then closes the dialog. */
  waive: (reason: string) => void
  markInProgress: () => void
  markResolved: () => void
  reopen: () => void
  /** Closes the dialog and opens the record the issue concerns. */
  goToTarget: () => void
}

export function useIssueDialog(issue: DataIssue, onClose: () => void): IssueDialogState {
  const actions = useIssueActions()
  const [note, setNote] = useState(issue.note ?? '')
  const [waiving, setWaiving] = useState(false)
  const save = useApiMutation('issues.setNote', { invalidates: ISSUE_QUERIES })
  const set = (status: 'open' | 'in_progress' | 'resolved'): void => actions.setStatus([issue.id], status, null, onClose)
  return {
    actions,
    isOpen: issue.status === 'open' || issue.status === 'in_progress',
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
    waive: (reason) => actions.setStatus([issue.id], 'waived', reason, onClose),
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
