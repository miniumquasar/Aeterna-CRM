/**
 * The data issues table's state and actions, for IssuesTableView.tsx, which
 * draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the aml
 * domain.
 *
 * The channel:
 *  - `issues.setStatus`: changes the status of one or many issues (in
 *    progress, resolved, waived with a reason, reopened), with its toasts,
 *    invalidating through ISSUE_QUERIES (useIssueActions()).
 *
 * Also here: the bulk bar's ticked ids and its Waive… dialog
 * (useIssuesBulkBar()), and the waive dialog's reason and its check
 * (useWaiveDialog()).
 *
 *   const actions = useIssueActions()
 *   const bar = useIssuesBulkBar(selected, onClear, actions)
 *   <BulkBarView {...bar} actions={actions} onClear={onClear} />
 */
import { useState, type FormEvent } from 'react'
import { issueStatusChangedMessage, type IssueStatus } from '@shared/domain/aml'
import { toast, type RowKey } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { ISSUE_QUERIES } from './kit'

export interface IssueActions {
  /** Changes the status of one or many issues, saying so. */
  setStatus: (ids: number[], status: IssueStatus, reason?: string | null, onDone?: () => void) => void
  pending: boolean
}

export function useIssueActions(): IssueActions {
  const change = useApiMutation('issues.setStatus', { invalidates: ISSUE_QUERIES })
  return {
    pending: change.isPending,
    setStatus(ids, status, reason, onDone) {
      change.mutate(
        { ids, status, reason: reason ?? null },
        {
          onSuccess: (r) => {
            toast.success(issueStatusChangedMessage(status, r.changed))
            onDone?.()
          },
          onError: (e) => toast.error('The issues couldn’t be changed', { description: errorMessage(e) })
        }
      )
    }
  }
}

export interface WaiveDialogState {
  reason: string
  /** Why the reason can't be taken yet, or null. */
  error: string | null
  setReason: (reason: string) => void
  submit: (e: FormEvent<HTMLFormElement>) => void
}

/** The waive dialog's reason, which it asks for before waiving. */
export function useWaiveDialog(onWaive: (reason: string) => void): WaiveDialogState {
  const [reason, setReasonState] = useState('')
  const [error, setError] = useState<string | null>(null)
  return {
    reason,
    error,
    setReason(next) {
      setReasonState(next)
      setError(null)
    },
    submit(e) {
      e.preventDefault()
      if (!reason.trim()) {
        setError('Say why it isn’t a problem, for whoever reads the register later.')
        return
      }
      onWaive(reason.trim())
    }
  }
}

export interface IssuesBulkBarState {
  /** How many issues are ticked; the bar shows only when some are. */
  count: number
  /** The ticked issues' ids. */
  ids: number[]
  /** The Waive… dialog is open. */
  waiving: boolean
  openWaive: () => void
  closeWaive: () => void
  markInProgress: () => void
  markResolved: () => void
  reopen: () => void
  /** Waives the ticked issues with the reason given, then closes the dialog and clears the ticks. */
  waive: (reason: string) => void
}

/** The bulk bar over the ticked issues: its four status changes, each clearing the ticks once done. */
export function useIssuesBulkBar(selected: ReadonlySet<RowKey>, onClear: () => void, actions: IssueActions): IssuesBulkBarState {
  const [waiving, setWaiving] = useState(false)
  const ids = [...selected].map(Number)
  const done = (): void => onClear()
  return {
    count: selected.size,
    ids,
    waiving,
    openWaive: () => setWaiving(true),
    closeWaive: () => setWaiving(false),
    markInProgress: () => actions.setStatus(ids, 'in_progress', null, done),
    markResolved: () => actions.setStatus(ids, 'resolved', null, done),
    reopen: () => actions.setStatus(ids, 'open', null, done),
    waive: (reason) =>
      actions.setStatus(ids, 'waived', reason, () => {
        setWaiving(false)
        done()
      })
  }
}
