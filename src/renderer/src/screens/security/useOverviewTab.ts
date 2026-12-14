/**
 * Security → Overview: state and actions for OverviewTabView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the analytics
 * domain.
 *
 * The channel and events:
 *  - `security.overview`, kept for a minute: being read, the problem with Try
 *    again while nothing was read yet, or the overview as read, with Check
 *    again reading it once more;
 *  - read again on `backup.changed`, `recovery.changed`,
 *    `system.statusChanged` and `licence.changed` (invalidated through
 *    SECURITY_QUERIES).
 *
 * Who is looking decides what the view offers: managers and partners get the
 * way to Settings → Backups from the Database tile, partners the recovery
 * sheet's actions, the vault's settings and People. Each button's place in
 * the app is here, so the view never reaches the router.
 *
 *   const overview = useOverviewTab()
 *   <OverviewTabView {...overview} recoveryActions={…} signInHistory={…} />
 */
import { useQueryClient } from '@tanstack/react-query'
import type { SecurityOverview } from '@shared/contracts/analytics'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'

/** What to read again when the backups, the recovery sheet, the start-up notices or the licence change. */
export const SECURITY_QUERIES: readonly Channel[] = ['security.overview']

export type OverviewRead =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: ApiCallError; retry: () => void; retrying: boolean }
  | {
      state: 'ready'
      overview: SecurityOverview
      /** The overview is being read again (Check again, or an event); the last one still shows. */
      checking: boolean
      checkAgain: () => void
    }

/** Where each button goes. */
export interface OverviewLinks {
  /** Settings → Backups, from the Database and Backups tiles. */
  openBackups: () => void
  openLicence: () => void
  /** Settings → Vault, for partners. */
  openVault: () => void
  /** Security → Audit log. */
  openAuditLog: () => void
  /** Settings → Your sign-in. */
  openAccount: () => void
  /** Settings → People, for partners. */
  openPeople: () => void
}

export interface OverviewTabState {
  /** Managers and partners: the sign-in history shows everyone's, and the Database tile offers Backups. */
  manager: boolean
  /** Partners: the recovery sheet's actions, Vault in Settings and People. */
  partner: boolean
  read: OverviewRead
  links: OverviewLinks
}

const LINKS: OverviewLinks = {
  openBackups: () => navigate('settings', { section: 'backups' }),
  openLicence: () => navigate('licence'),
  openVault: () => navigate('settings', { section: 'vault' }),
  openAuditLog: () => navigate('security', { tab: 'audit' }),
  openAccount: () => navigate('settings', { section: 'account' }),
  openPeople: () => navigate('settings', { section: 'people' })
}

export function useOverviewTab(): OverviewTabState {
  const actor = useActor()
  const qc = useQueryClient()
  const q = useApiQuery('security.overview', undefined, { staleTime: 60_000 })
  const refresh = (): void => {
    for (const key of SECURITY_QUERIES) void qc.invalidateQueries({ queryKey: [key] })
  }
  useApiEvent('backup.changed', refresh)
  useApiEvent('recovery.changed', refresh)
  useApiEvent('system.statusChanged', refresh)
  useApiEvent('licence.changed', refresh)

  const o = q.data
  const read: OverviewRead =
    q.isError && !o
      ? { state: 'error', title: 'The overview couldn’t be read', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
      : !o
        ? { state: 'loading' }
        : { state: 'ready', overview: o, checking: q.isFetching, checkAgain: () => void q.refetch() }

  return { manager: roleAtLeast(actor?.role, 'manager'), partner: actor?.role === 'partner', read, links: LINKS }
}
