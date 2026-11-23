/**
 * The compliance kit's state and actions: the queries a change to a deadline
 * or submission makes stale, today's date in London, and the close / reopen
 * actions with Undo (03_UI_Spec §7.1, OD-2 strict). The kit's drawn pieces
 * are in ComplianceKitView.tsx; kit.tsx re-exports both, so the Deadlines
 * screen, the client file's Deadlines tab, the HMRC tab and Onboarding gaps
 * import from it unchanged. Owned by the compliance domain.
 *
 * The channel: `deadlines.reopen`, invalidating through COMPLIANCE_QUERIES.
 *
 *   const actions = useDeadlineActions()
 *   actions.closed(deadline, note)   // the toast with Undo after closing
 */
import { useMemo } from 'react'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import type { DeadlineRow } from '@shared/contracts/compliance'
import { doneWord } from '@shared/domain/deadlines'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'

/** Every query a change to a deadline or submission can affect. */
export const COMPLIANCE_QUERIES: readonly Channel[] = [
  'deadlines.list',
  'deadlines.summary',
  'deadlines.forClient',
  'deadlines.get',
  'hmrc.list',
  'hmrc.get',
  'onboarding.gaps',
  'onboarding.forClient',
  'clients.deleteCheck'
]

export const useToday = (): CivilDate => useMemo(() => todayInLondon(), [])

// ── Closing and reopening, with Undo ────────────────────────────────────────

export interface DeadlineActions {
  reopen: (d: Pick<DeadlineRow, 'id' | 'kindLabel'>, options?: { quiet?: boolean }) => void
  reopening: boolean
  /** A toast after closing a deadline, with Undo. */
  closed: (d: DeadlineRow, note: string | null) => void
}

export function useDeadlineActions(): DeadlineActions {
  const reopen = useApiMutation('deadlines.reopen', { invalidates: COMPLIANCE_QUERIES })
  const actions: DeadlineActions = {
    reopening: reopen.isPending,
    reopen(d, options = {}) {
      reopen.mutate(
        { id: d.id },
        {
          onSuccess: (r) => {
            if (!options.quiet || r.note) toast.success(`${d.kindLabel} reopened`, { description: r.note ?? undefined })
          },
          onError: (e) => toast.error(`The ${d.kindLabel} couldn’t be reopened`, { description: errorMessage(e) })
        }
      )
    },
    closed(d, note) {
      const word = d.status === 'not_needed' ? 'marked not needed' : `marked ${doneWord(d.kind)}`
      toast.success(`${d.kindLabel} ${word}`, {
        description: [`${d.client.name} · ${d.period}.`, note].filter(Boolean).join(' '),
        action: { label: 'Undo', onClick: () => actions.reopen(d, { quiet: true }) }
      })
    }
  }
  return actions
}
