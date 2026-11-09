/**
 * The Companies House watch screen's state and actions (07 §16.2): how the
 * watch stands (`companiesHouse.status`: the status line, the four tiles,
 * the last check), the companies with a red flag as last seen
 * (`companiesHouse.flagged`), Check every client company now (the same
 * `companiesHouse.checkNow` as Settings → Companies House), the clients
 * whose record differs from the register as last seen
 * (`companiesHouse.differing`; OD-27 (a): the check brings in only the
 * company status), and the row actions: open the client's Companies House
 * tab, update the client from Companies House (the existing dialog), open
 * Risk. Every call is here;
 * WatchScreen.tsx only draws what this returns. Managers and partners see
 * every client, staff their own: main scopes the rows.
 *
 *   const w = useWatch()
 *   if (w.state === 'ready' && w.flagged.length) w.openClient(w.flagged[0].client.id)
 */
import { useState } from 'react'
import { roleAtLeast } from '@shared/domain/roles'
import type { ChDifferingClient, ChFlaggedCompany, ChWatchStatus } from '@shared/contracts/integrations'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** The screen's tabs; the Changes and Not found tabs come with P6.15. */
export type WatchTab = 'flags'

/** The client whose record is being brought in line with the register, for the Update dialog. */
export interface WatchUpdating {
  clientId: number
  clientName: string
}

/** The clients that differ from the register: read on its own, so a failure doesn't hide the rest of the screen. */
export type WatchDiffering = { state: 'loading' } | { state: 'error'; retry: () => void; retrying: boolean } | { state: 'ready'; rows: ChDifferingClient[] }

export interface WatchReady {
  state: 'ready'
  status: ChWatchStatus
  /** Every watched company with a red flag as last seen, in client order. */
  flagged: ChFlaggedCompany[]
  /** A manager or partner: may start a check and update a client from the register. */
  canChange: boolean
  /** Why Check now can't be pressed, or null. */
  checkBlocked: string | null
  checking: boolean
  checkNow: () => void
  refreshing: boolean
  refresh: () => void
  /** The client's Companies House tab. */
  openClient: (clientId: number) => void
  openRisk: () => void
  differing: WatchDiffering
  /** The differing clients are listed under their count. */
  differingShown: boolean
  toggleDiffering: () => void
  updating: WatchUpdating | null
  startUpdate: (client: { id: number; name: string }) => void
  closeUpdate: () => void
}

export type WatchState = { state: 'loading' } | { state: 'error'; error: unknown; retry: () => void; retrying: boolean } | WatchReady

export function useWatch(): WatchState {
  const actor = useActor()
  const canChange = roleAtLeast(actor?.role, 'manager')
  const status = useApiQuery('companiesHouse.status', undefined, { refetchInterval: (q) => (q.state.data?.running ? 2_000 : false) })
  const flagged = useApiQuery('companiesHouse.flagged', {})
  const differing = useApiQuery('companiesHouse.differing', undefined)
  const [updating, setUpdating] = useState<WatchUpdating | null>(null)
  const [differingShown, setDifferingShown] = useState(false)
  const refresh = (): void => {
    void status.refetch()
    void flagged.refetch()
    void differing.refetch()
  }
  useApiEvent('companiesHouse.changed', refresh)
  useApiEvent('companiesHouse.checkProgressed', () => void status.refetch())
  const check = useApiMutation('companiesHouse.checkNow', {
    invalidates: ['companiesHouse.status'],
    onSuccess: (r) => (r.started ? toast.info(`Checking ${plural(r.total, 'client company', 'client companies')}`, { description: 'Red flags found appear here and as notifications.' }) : toast.warning('The check didn’t start', { description: r.reason ?? undefined })),
    onError: (e) => toast.error('The check couldn’t start', { description: e.message })
  })

  if (status.isPending || flagged.isPending) return { state: 'loading' }
  if (status.isError || flagged.isError) {
    const failed = status.isError ? status : flagged
    return { state: 'error', error: failed.error, retry: refresh, retrying: status.isFetching || flagged.isFetching }
  }
  const s = status.data
  return {
    state: 'ready',
    status: s,
    flagged: flagged.data,
    canChange,
    checkBlocked: !s.apiKey ? 'Add the practice’s API key in Settings → Companies House first.' : s.running ? 'A check is running.' : null,
    checking: check.isPending,
    checkNow: () => check.mutate(undefined),
    refreshing: status.isFetching || flagged.isFetching,
    refresh,
    openClient: (clientId) => navigate('clientFile', { clientId, tab: 'companiesHouse' }),
    openRisk: () => navigate('risk'),
    differing: differing.isPending ? { state: 'loading' } : differing.isError ? { state: 'error', retry: () => void differing.refetch(), retrying: differing.isFetching } : { state: 'ready', rows: differing.data },
    differingShown,
    toggleDiffering: () => setDifferingShown((v) => !v),
    updating,
    startUpdate: (client) => setUpdating({ clientId: client.id, clientName: client.name }),
    closeUpdate: () => {
      setUpdating(null)
      void flagged.refetch()
      void differing.refetch()
    }
  }
}
