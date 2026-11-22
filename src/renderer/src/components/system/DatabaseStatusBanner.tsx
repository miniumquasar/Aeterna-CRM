/**
 * The database status banner at the top of every screen:
 *
 *   health    locked (another program holds the database) or not saving (the
 *             data folder can't take a file, or its drive is full) — urgent;
 *             low on space — a warning
 *   notices   from this start: a damaged database set aside, a restore swapped
 *             in, data from an earlier build left in place; each can be put
 *             away until AETERNA CRM next starts
 *   backups   for partners and managers: the last automatic backup failed, none
 *             for days, or the backup folder's drive unplugged
 *
 * Nothing at all when there is nothing to say. A status that can't be read
 * says nothing either, at first: the banner never stands in a screen's way.
 * Only after three checks in a row have failed does a quiet line say the
 * status couldn't be checked, with Check again (GAP-AF-13), since a failing
 * check could otherwise hide "Changes can't be saved just now". Owned by the
 * backup domain; the shell renders it.
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DatabaseBackup, DatabaseZap, HardDrive, Info, RefreshCw, TriangleAlert } from 'lucide-react'
import type { StatusNotice } from '@shared/contracts/system'
import { useApiEvent, useApiQuery } from '../../lib/api'
import { navigate, useRoute } from '../../stores/router'
import { GlassButton } from '../ui'
import { Banner } from './Banner'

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

export function DatabaseStatusBanner(): JSX.Element | null {
  const queryClient = useQueryClient()
  const route = useRoute()
  const status = useApiQuery('system.databaseStatus', undefined, { staleTime: 30_000, refetchInterval: 60_000 })
  const [dismissed, setDismissed] = useState<string[]>(readDismissed)
  const refresh = (): void => void queryClient.invalidateQueries({ queryKey: ['system.databaseStatus'] })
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
  const backupProblem = onBackups ? null : s?.backup?.problem
  if (!unchecked && (!s || (s.health === 'ok' && !notices.length && !backupProblem))) return null

  const dismiss = (n: StatusNotice): void => {
    const next = [...dismissed, n.id]
    setDismissed(next)
    saveDismissed(next)
  }

  return (
    <div className="flex flex-col gap-3" data-database-status>
      {unchecked && (
        <Banner
          tone="info"
          icon={RefreshCw}
          label="Database status"
          title="The database’s status couldn’t be checked"
          actions={
            <GlassButton size="sm" onClick={() => void status.refetch()} loading={status.isFetching}>
              Check again
            </GlassButton>
          }
        />
      )}
      {s && s.health !== 'ok' && s.healthMessage && (
        <Banner
          tone={s.health === 'low_space' ? 'warning' : 'danger'}
          icon={s.health === 'locked' ? DatabaseZap : HardDrive}
          label="Database status"
          urgent={s.health !== 'low_space'}
          title={s.health === 'locked' ? 'Changes can’t be saved just now' : s.health === 'not_saving' ? 'Changes may not be saved' : 'Space is running low'}
          body={s.healthMessage}
          actions={
            <GlassButton size="sm" onClick={() => void status.refetch()} loading={status.isFetching}>
              Check again
            </GlassButton>
          }
        />
      )}
      {notices.map((n) => (
        <Banner
          key={n.id}
          tone={n.level === 'warning' ? 'warning' : 'info'}
          icon={n.level === 'warning' ? TriangleAlert : Info}
          label="Notice from start-up"
          title={n.level === 'warning' ? 'Something needed a look when AETERNA CRM started' : 'When AETERNA CRM started'}
          body={n.message}
          onDismiss={() => dismiss(n)}
          dismissLabel="Hide until AETERNA CRM next starts"
        />
      ))}
      {backupProblem && (
        <Banner
          tone="warning"
          icon={DatabaseBackup}
          label="Backups"
          title="The backups need a look"
          body={backupProblem}
          actions={
            <GlassButton size="sm" onClick={() => navigate('settings', { section: 'backups' })}>
              Open Backups
            </GlassButton>
          }
        />
      )}
    </div>
  )
}
