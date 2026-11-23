/**
 * Small pieces the Deadlines screen, the client file's Deadlines tab, the
 * HMRC tab and Onboarding gaps share: the status pill, the due date with
 * how far off it is, a filter chip with its count, the queries a change
 * makes stale, and the close / reopen actions with Undo. Owned by the
 * compliance domain.
 *
 * The drawn pieces are in ComplianceKitView.tsx and re-exported here, so
 * importers do not change.
 */
import { useMemo } from 'react'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { doneWord, type DeadlineRow } from '@shared/contracts/compliance'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'

export { Chip, DeadlineName, DeadlineStatusBadge, DueCell, statusWords } from './ComplianceKitView'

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
