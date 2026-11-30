/**
 * The database status banner's hook: state and actions for
 * DatabaseStatusBannerView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict; GAP-UI-15). Owned by the backup domain; the shell
 * renders the banner above every screen.
 *
 *  - `system.databaseStatus`: read every 60 s, and again whenever main says
 *    the status (`system.statusChanged`) or the backups (`backup.changed`)
 *    changed, invalidating through DATABASE_STATUS_QUERIES;
 *  - the start-up notices put away, kept in sessionStorage so each stays
 *    away until AETERNA CRM next starts;
 *  - the failed checks in a row: a status that can't be read says nothing at
 *    first, so the banner never stands in a screen's way, and only after
 *    three does a quiet line say so, with Check again (GAP-AF-13), since a
 *    failing check could otherwise hide "Changes can't be saved just now";
 *  - the backup line, left out on Settings → Backups, which shows it itself.
 *
 * It gives null when there is nothing to say, so the banner draws nothing.
 *
 *   const banner = useDatabaseStatusBanner()
 *   banner ? <DatabaseStatusBannerView {...banner} /> : null
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Channel } from '@shared/ipc/contract'
import type { DatabaseHealth, StatusNotice } from '@shared/contracts/system'
import { useApiEvent, useApiQuery } from '../../lib/api'
import { navigate, useRoute } from '../../stores/router'

/** What a change to the database's status or the backups makes stale: the banner's own read. */
export const DATABASE_STATUS_QUERIES: readonly Channel[] = ['system.databaseStatus']

const DISMISSED_KEY = 'aeterna.system.dismissedNotices'
/** Failed checks in a row before the banner says the status couldn't be checked. */
const FAILURES_BEFORE_SAYING = 3

function readDismissed(): string[] {
  try {
    const raw = window.sessionStorage.getItem(DISMISSED_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveDismissed(ids: string[]): void {
  try {
    window.sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(ids))
  } catch {
    // Storage can be off; the notice is then hidden until the window reloads.
  }
}

/** The database's health when it isn't ok, with main's sentence about it. */
export interface DatabaseHealthLine {
  health: Exclude<DatabaseHealth, 'ok'>
  message: string
}

/** What DatabaseStatusBannerView draws, and what it calls back. */
export interface DatabaseStatusBannerState {
  /** Three checks in a row have failed: the quiet line with Check again. */
  unchecked: boolean
  /** Locked, not saving or low on space, when main says why; null otherwise. */
  healthLine: DatabaseHealthLine | null
  /** This start's notices not yet put away. */
  notices: StatusNotice[]
  /** Puts a notice away until AETERNA CRM next starts. */
  dismiss: (notice: StatusNotice) => void
  /** For partners and managers, the backups' problem; null when there is none or on Settings → Backups. */
  backupProblem: string | null
  /** Check again: reads the status now. */
  checkAgain: () => void
  /** A check is under way. */
  checking: boolean
  /** Open Backups: Settings → Backups. */
  openBackups: () => void
}

export function useDatabaseStatusBanner(): DatabaseStatusBannerState | null {
  const queryClient = useQueryClient()
  const route = useRoute()
  const status = useApiQuery('system.databaseStatus', undefined, { staleTime: 30_000, refetchInterval: 60_000 })
  const [dismissed, setDismissed] = useState<string[]>(readDismissed)
  const refresh = (): void => {
    for (const c of DATABASE_STATUS_QUERIES) void queryClient.invalidateQueries({ queryKey: [c] })
  }
  useApiEvent('system.statusChanged', refresh)
  useApiEvent('backup.changed', refresh)

  // Each failed check counts once; a check that answers starts the count
  // again. Worked out while rendering, from when the query last failed and
  // last answered, so no effect has to set it afterwards.
  const [tally, setTally] = useState({ errorAt: 0, dataAt: 0, failedInRow: 0 })
  if (status.errorUpdatedAt !== tally.errorAt || status.dataUpdatedAt !== tally.dataAt) {
    const failedAgain = status.errorUpdatedAt !== tally.errorAt && status.errorUpdatedAt > status.dataUpdatedAt
    const answered = status.dataUpdatedAt !== tally.dataAt
    setTally({
      errorAt: status.errorUpdatedAt,
      dataAt: status.dataUpdatedAt,
      failedInRow: failedAgain ? (answered ? 1 : tally.failedInRow + 1) : answered ? 0 : tally.failedInRow
    })
  }
  const unchecked = tally.failedInRow >= FAILURES_BEFORE_SAYING

  const s = status.data
  const notices = s ? s.notices.filter((n) => !dismissed.includes(n.id)) : []
  const onBackups = route.id === 'settings' && route.params.section === 'backups'
  const backupProblem = onBackups ? null : (s?.backup?.problem ?? null)
  if (!unchecked && (!s || (s.health === 'ok' && !notices.length && !backupProblem))) return null

  const dismiss = (n: StatusNotice): void => {
    const next = [...dismissed, n.id]
    setDismissed(next)
    saveDismissed(next)
  }

  return {
    unchecked,
    healthLine: s && s.health !== 'ok' && s.healthMessage ? { health: s.health, message: s.healthMessage } : null,
    notices,
    dismiss,
    backupProblem,
    checkAgain: () => void status.refetch(),
    checking: status.isFetching,
    openBackups: () => navigate('settings', { section: 'backups' })
  }
}
