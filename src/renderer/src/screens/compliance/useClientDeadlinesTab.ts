/**
 * The client file's Deadlines tab: state and actions for
 * ClientDeadlinesTabView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the compliance domain.
 *
 * The channels:
 *  - `deadlines.forClient`: the client's open deadlines, what can't be
 *    worked out yet, the periods kept as history (07 §6), and the filed and
 *    not-needed ones;
 *  - `deadlines.recheck`: Work out again, with its toasts, invalidating
 *    through COMPLIANCE_QUERIES.
 *
 * Also here: the deadline dialog's open state, and where the "can't be
 * worked out yet" and Add services buttons go (another tab of the same
 * client file); and what the result says for the view to draw (07 §36.3,
 * §36.5): the open deadlines' two groups with an empty one left out, the
 * banner "Add the date it stopped (Stop deadlines…)" for a winding-down
 * client with no day the business ceased, and a former client's hidden
 * open deadlines. The banner "Deadlines stopped from {date}" is
 * useStopDeadlines()'s, with its Undo.
 *
 *   const s = useClientDeadlinesTab(clientId)
 *   <ClientDeadlinesTabView {...s} />
 */
import { useState } from 'react'
import type { ClientDeadlineGroup, ClientDeadlines, DeadlinePlanNote, DeadlineRow } from '@shared/contracts/compliance'
import { toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import type { DeadlineDialogMode } from './useDeadlineDialog'
import { COMPLIANCE_QUERIES } from './kit'

/** The deadline the dialog is open on, and which of its forms. */
export interface OpenClientDeadline {
  deadline: DeadlineRow
  mode: DeadlineDialogMode
}

export interface ClientDeadlinesTabState {
  /** The deadlines couldn't be loaded. */
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** The client's deadlines, once they have come. */
  data: ClientDeadlines | undefined
  /**
   * The open deadlines in their headed groups, in order: Due within 12 months
   * (overdue included), then Later: periods under way (07 §36.3). A group with
   * nothing in it is left out, so none at all means nothing is open.
   */
  openGroups: ClientDeadlineGroup[]
  /**
   * A winding-down client (Ceased or Dissolved, or dissolved at Companies
   * House) with no day the business ceased recorded: no new deadline opening
   * after today is worked out until it is, so the tab says "Add the date it
   * stopped (Stop deadlines…)" (07 §36.5). Null for any other client.
   */
  stopDateMissing: { client: string; status: string } | null
  /**
   * A former client's open deadlines, hidden from every list, for "{n} open
   * deadlines are hidden because {client} is a former client" (07 §36.5).
   * Null when none are hidden.
   */
  hiddenOpen: { count: number; client: string } | null
  /** The deadline the dialog is open on, or null. */
  open: OpenClientDeadline | null
  openDeadline: (deadline: DeadlineRow, mode: DeadlineDialogMode) => void
  closeDeadline: () => void
  /** Go to where a service's missing fact is put right (Registers, or the record and services on Overview). */
  openFix: (fix: DeadlinePlanNote['fix']) => void
  /** Go to the client's services, to add some. */
  openServices: () => void
  /** Work out again is running. */
  rechecking: boolean
  /** Work out the client's deadlines again, saying what changed. */
  recheck: () => void
}

export function useClientDeadlinesTab(clientId: number): ClientDeadlinesTabState {
  const q = useApiQuery('deadlines.forClient', { clientId })
  const recheck = useApiMutation('deadlines.recheck', { invalidates: COMPLIANCE_QUERIES })
  const [open, setOpen] = useState<OpenClientDeadline | null>(null)

  const toTab = (tab: string): void => navigate('clientFile', { clientId, tab }, { replace: true })

  const d = q.data
  // Main hides only a former client's deadlines (noLonger); a client it still
  // lists but names Ceased or Dissolved is winding down (C15.21).
  const windingDownAs = d && !d.noLonger ? d.client.noLonger : null

  return {
    problem: q.isError ? { error: q.error, retry: () => void q.refetch(), retrying: q.isFetching } : null,
    data: d,
    openGroups: d ? d.openGroups.filter((g) => g.count > 0) : [],
    stopDateMissing: d && windingDownAs && !d.stoppedOn ? { client: d.client.name, status: windingDownAs } : null,
    hiddenOpen: d && d.noLonger && d.hiddenOpen > 0 ? { count: d.hiddenOpen, client: d.client.name } : null,
    open,
    openDeadline: (deadline, mode) => setOpen({ deadline, mode }),
    closeDeadline: () => setOpen(null),
    openFix: (fix) => toTab(fix === 'registers' ? 'registers' : 'overview'),
    openServices: () => toTab('overview'),
    rechecking: recheck.isPending,
    recheck: () =>
      recheck.mutate(
        { clientId },
        {
          onSuccess: (r) => toast.success(r.added || r.removed || r.updated ? `Deadlines worked out again: ${r.added} added, ${r.removed} removed, ${r.updated} changed` : 'The deadlines are already up to date'),
          onError: (e) => toast.error('The deadlines couldn’t be worked out again', { description: e.message })
        }
      )
  }
}
