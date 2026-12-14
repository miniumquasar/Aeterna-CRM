/**
 * The data issues table's state and actions, for IssuesTableView.tsx, which
 * draws what these return (03_UI_Spec §7.1, OD-2 strict). Owned by the aml
 * domain.
 *
 * The channel:
 *  - `issues.setStatus`: changes the status of one or many issues (in
 *    progress, resolved, waived with a reason, reopened), with its toasts,
 *    invalidating through ISSUE_QUERIES (useIssueActions()); given the
 *    list's filters, also every issue they match, counted first with
 *    `preview: true` (which changes nothing and invalidates nothing).
 *
 * Also here: the bulk bar's ticked ids and its Waive… dialog, and, with
 * nothing ticked, its All N matching… dialog: the status chosen, the count,
 * the reason for waiving and the confirm (useIssuesBulkBar()); and the
 * waive dialog's reason and its check (useWaiveDialog()).
 *
 *   const actions = useIssueActions({ query, total })
 *   const bar = useIssuesBulkBar(selected, onClear, actions)
 *   <BulkBarView {...bar} actions={actions} onClear={onClear} />
 */
import { useState, type FormEvent } from 'react'
import type { IssueListQuery } from '@shared/contracts/aml'
import { issueStatusChangedMessage, type IssueStatus } from '@shared/domain/aml'
import type { RowKey } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { formatCount, plural } from '@renderer/lib/format'
import { ISSUE_QUERIES } from './kit'

/** Every issue a list's filters match, for a change to all of them at once. */
export interface IssueMatchingScope {
  /** The list's filters, as issues.list was asked them (its limit is not used). */
  query: IssueListQuery
  /** How many issues the list says match. */
  total: number
}

export interface IssueActions {
  /** Changes the status of one or many issues, saying so. */
  setStatus: (ids: number[], status: IssueStatus, reason?: string | null, onDone?: () => void) => void
  /** Changes the status of every issue the filters match, saying so. */
  setStatusMatching: (query: IssueListQuery, status: IssueStatus, reason: string | null, onDone?: () => void) => void
  /** Counts the issues the filters match, and how many the change would change; nothing is changed. */
  countMatching: (query: IssueListQuery, status: IssueStatus, onCounted: (count: { matched: number; changed: number }) => void, onProblem: (message: string) => void) => void
  /** The list's filters and total, where every matching issue can be changed at once (the Data issues screen); null elsewhere. */
  matching: IssueMatchingScope | null
  pending: boolean
}

export function useIssueActions(matching: IssueMatchingScope | null = null): IssueActions {
  const change = useApiMutation('issues.setStatus', { invalidates: ISSUE_QUERIES })
  const count = useApiMutation('issues.setStatus')
  const said = (status: IssueStatus, onDone?: () => void) => ({
    onSuccess: (r: { changed: number }) => {
      toast.success(issueStatusChangedMessage(status, r.changed))
      onDone?.()
    },
    onError: (e: unknown) => toast.error('The issues couldn’t be changed', { description: errorMessage(e) })
  })
  return {
    pending: change.isPending,
    matching,
    setStatus(ids, status, reason, onDone) {
      change.mutate({ ids, status, reason: reason ?? null }, said(status, onDone))
    },
    setStatusMatching(query, status, reason, onDone) {
      change.mutate({ query, status, reason }, said(status, onDone))
    },
    countMatching(query, status, onCounted, onProblem) {
      count.mutate(
        { query, status, preview: true },
        {
          onSuccess: (r) => onCounted({ matched: r.matched, changed: r.changed }),
          onError: (e) => onProblem(errorMessage(e))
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

/** The All N matching… dialog: one status for every issue the filters match, counted before it is confirmed. */
export interface MatchingDialogState {
  /** The status every matching issue is to take. */
  status: IssueStatus
  /** Chooses another status, and counts again. */
  choose: (status: IssueStatus) => void
  /** The count is being taken. */
  counting: boolean
  /** The count for the status chosen, once taken: how many match, and how many would change. */
  count: { matched: number; changed: number } | null
  /** Why the count couldn't be taken (more than 5,000 match, say), or null. */
  problem: string | null
  /** 'Waive 110 issues of this kind?' */
  title: string
  /** How many match, and how many are already so and stay as they are. */
  countLine: string
  /** 'Waive 110 issues' */
  confirmLabel: string
  /** Counted, with something to change. */
  canConfirm: boolean
  /** Why they aren't a problem, when waiving. */
  reason: string
  /** Why the reason can't be taken yet, or null. */
  reasonError: string | null
  setReason: (reason: string) => void
  /** Sends the filters with the status (and the reason), then closes the dialog. */
  submit: (e: FormEvent<HTMLFormElement>) => void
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
  /** With nothing ticked, how many issues the filters match, offered as All N matching…; 0 when not offered. */
  matchingTotal: number
  openMatching: () => void
  closeMatching: () => void
  /** The All N matching… dialog, while it is open. */
  matchingDialog: MatchingDialogState | null
}

const STATUS_WORDS: Record<IssueStatus, string> = { open: 'open', in_progress: 'in progress', resolved: 'resolved', waived: 'waived' }

/** 'Waive 110 issues of this kind?', 'Resolve 3 matching issues?'. */
function matchingTitle(status: IssueStatus, n: number, ofKind: boolean): string {
  const issues = ofKind ? `${plural(n, 'issue')} of this kind` : `${formatCount(n)} matching ${n === 1 ? 'issue' : 'issues'}`
  if (status === 'waived') return `Waive ${issues}?`
  if (status === 'resolved') return `Resolve ${issues}?`
  if (status === 'open') return `Reopen ${issues}?`
  return `Mark ${issues} in progress?`
}

/** 'Waive 110 issues', 'Mark 3 issues in progress'. */
function matchingConfirmLabel(status: IssueStatus, n: number | null): string {
  const issues = n === null ? '' : ` ${plural(n, 'issue')}`
  if (status === 'waived') return `Waive${issues}`
  if (status === 'resolved') return `Resolve${issues}`
  if (status === 'open') return `Reopen${issues}`
  return `Mark${issues} in progress`
}

/** How many match, and how many of them are already so. */
function matchingCountLine(status: IssueStatus, count: { matched: number; changed: number }): string {
  const { matched, changed } = count
  const already = matched - changed
  if (matched === 0) return 'No issue matches the filters now.'
  if (changed === 0) return matched === 1 ? `The matching issue is already ${STATUS_WORDS[status]}.` : `All ${formatCount(matched)} matching issues are already ${STATUS_WORDS[status]}.`
  const match = `${plural(matched, 'issue')} ${matched === 1 ? 'matches' : 'match'} the view, search and filters`
  if (already === 0) return `${match}, counted just now.`
  return `${match}; ${formatCount(already)} ${already === 1 ? 'is' : 'are'} already ${STATUS_WORDS[status]} and stay${already === 1 ? 's' : ''} as ${already === 1 ? 'it is' : 'they are'}.`
}

/**
 * The bulk bar over the ticked issues: its four status changes, each
 * clearing the ticks once done. With nothing ticked and the list's filters
 * given (actions.matching), All N matching…: a status for every issue they
 * match, counted first, with a reason when waiving, then sent as the filters.
 */
export function useIssuesBulkBar(selected: ReadonlySet<RowKey>, onClear: () => void, actions: IssueActions): IssuesBulkBarState {
  const [waiving, setWaiving] = useState(false)
  const [matchingOpen, setMatchingOpen] = useState(false)
  const [status, setStatus] = useState<IssueStatus>('resolved')
  const [counted, setCounted] = useState<{ status: IssueStatus; matched: number; changed: number } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [counting, setCounting] = useState(false)
  const [reason, setReasonState] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const ids = [...selected].map(Number)
  const done = (): void => onClear()
  const scope = actions.matching
  const matchingTotal = selected.size === 0 && scope && scope.total > 1 ? scope.total : 0

  const countFor = (next: IssueStatus): void => {
    if (!scope) return
    setCounted(null)
    setProblem(null)
    setCounting(true)
    actions.countMatching(
      scope.query,
      next,
      (c) => {
        setCounted({ status: next, ...c })
        setCounting(false)
      },
      (message) => {
        setProblem(message)
        setCounting(false)
      }
    )
  }

  let matchingDialog: MatchingDialogState | null = null
  if (matchingOpen && scope) {
    const count = counted && counted.status === status ? { matched: counted.matched, changed: counted.changed } : null
    const ofKind = !!scope.query.kind
    const canConfirm = !counting && !problem && !!count && count.changed > 0
    matchingDialog = {
      status,
      choose(next) {
        setStatus(next)
        setReasonError(null)
        countFor(next)
      },
      counting,
      count,
      problem,
      title: count && count.changed === 0 ? 'Nothing to change' : matchingTitle(status, count ? count.changed : scope.total, ofKind),
      countLine: count ? matchingCountLine(status, count) : 'Counting the matching issues…',
      confirmLabel: matchingConfirmLabel(status, count && count.changed > 0 ? count.changed : null),
      canConfirm,
      reason,
      reasonError,
      setReason(next) {
        setReasonState(next)
        setReasonError(null)
      },
      submit(e) {
        e.preventDefault()
        if (!canConfirm) return
        if (status === 'waived' && !reason.trim()) {
          setReasonError('Say why they aren’t a problem, for whoever reads the register later.')
          return
        }
        actions.setStatusMatching(scope.query, status, status === 'waived' ? reason.trim() : null, () => {
          setMatchingOpen(false)
          done()
        })
      }
    }
  }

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
      }),
    matchingTotal,
    openMatching() {
      if (!scope) return
      // Resolved and waived issues are mostly reopened; open ones mostly resolved.
      const first: IssueStatus = scope.query.view === 'resolved' || scope.query.view === 'waived' ? 'open' : 'resolved'
      setStatus(first)
      setReasonState('')
      setReasonError(null)
      setMatchingOpen(true)
      countFor(first)
    },
    closeMatching: () => setMatchingOpen(false),
    matchingDialog
  }
}
