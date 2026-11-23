/**
 * Activity → Today: state and actions for TodayTabView.tsx, which draws what
 * this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the insights domain.
 *
 * The four sections and their channels:
 *  - how things stand: `activity.health`, read every minute and again on
 *    `backup.changed`, `system.statusChanged` and `licence.changed`
 *    (invalidated through HEALTH_QUERIES);
 *  - needs attention: the top three open `notifications.list` and
 *    `notifications.count`, with `notifications.markDone` (invalidating
 *    through NOTIFICATION_QUERIES);
 *  - Companies House today: `companiesHouse.status` and the last day's
 *    `companiesHouse.changes`, red flags first, refreshed through
 *    COMPANIES_HOUSE_QUERIES on `companiesHouse.changed` and
 *    `companiesHouse.checkProgressed`; when a check seen running finishes, a
 *    toast with the status line's counts (C2.7), or a warning with why it
 *    stopped (07 §16.3 item 2); managers start `companiesHouse.checkNow`;
 *  - the day's changes: `activity.day` for the day and whose changes chosen,
 *    filtered by kind here.
 *
 *   const today = useTodayTab()
 *   <TodayTabView {...today} />
 */
import { useMemo, useRef, useState } from 'react'
import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { ACTIVITY_KIND_LABELS, type ActivityDay, type ActivityHealth, type ActivityItem, type ActivityKind, type AppNotification } from '@shared/contracts/insights'
import type { ChChange, ChWatchStatus } from '@shared/contracts/integrations'
import { addDays, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { NOTIFICATION_QUERIES, countWords, openNotification } from '@renderer/components/notifications/kit'
import { toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, formatDate, formatDateTime } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { COMPANIES_HOUSE_QUERIES } from '@renderer/screens/companies-house/kit'

/** What to read again when the backups, the start-up notices or the licence change. */
export const HEALTH_QUERIES: readonly Channel[] = ['activity.health']

/** A section that couldn't be read, with the way to try again. */
export interface TodayProblem {
  error: ApiCallError
  retry: () => void
  retrying: boolean
}

/** 'Next backup: due now' or 'Next backup: Tue 27 Oct 2026, 23:30'. */
export function nextBackupWords(nextDue: string | null, now = new Date()): string | null {
  if (!nextDue) return null
  const at = new Date(nextDue)
  if (Number.isNaN(at.getTime())) return null
  return at.getTime() <= now.getTime() ? 'Next backup: due now.' : `Next backup: ${formatDateTime(at)}.`
}

export type TodayHealth =
  | { state: 'loading' }
  | ({ state: 'error' } & TodayProblem)
  | {
      state: 'ready'
      health: ActivityHealth
      /** 'Next backup: …', for the Backups tile; null when there are no backups to show or no time is known. */
      nextBackup: string | null
      openLicence: () => void
      openBackups: () => void
    }

export interface TodayAttention {
  /** The line under the title: the counts, that nothing is waiting, or that they are being read. */
  summary: string
  /** The top three open notifications. */
  items: readonly AppNotification[]
  problem: TodayProblem | null
  openAll: () => void
  open: (n: AppNotification) => void
  markDone: (n: AppNotification) => void
  busy: boolean
}

export type TodayChanges<T> = { state: 'loading' } | ({ state: 'error' } & TodayProblem) | { state: 'ready'; items: T }

export interface TodayCompaniesHouse {
  /** The status line, or that it is being read. */
  summary: string
  /** Check every client now, for a manager when the firm's key is saved; null otherwise. */
  check: { label: string; disabled: boolean; run: () => void } | null
  /** Set up Companies House, for a manager when no key is saved; undefined otherwise. */
  openSetup: (() => void) | undefined
  /** The last day's changes, red flags first. */
  changes: TodayChanges<readonly ChChange[]>
  /** What to say when nothing changed. */
  emptyText: string
  /** See every change on the watch screen, for managers and partners (its route); undefined otherwise. */
  openWatch: (() => void) | undefined
}

export type DayChoice = 'today' | 'yesterday' | 'other'

export interface TodayDayChanges {
  title: string
  subtitle: string
  today: CivilDate
  day: CivilDate
  setDay: (day: CivilDate) => void
  dayChoice: DayChoice
  chooseDay: (choice: DayChoice) => void
  /** Whose changes, for managers and partners; staff see their own and their clients'. */
  who: { value: 'everyone' | 'me'; set: (who: 'everyone' | 'me') => void } | null
  /** The day as read, while it is (or was last) read. */
  data: ActivityDay | undefined
  /** The kinds of change that day, most first. */
  kinds: ReadonlyArray<[ActivityKind, number]>
  kind: ActivityKind | null
  setKind: (kind: ActivityKind | null) => void
  /** The day's changes of the kind chosen. */
  items: readonly ActivityItem[]
  problem: TodayProblem | null
  /** Another day is being read while the last one shows. */
  busy: boolean
  emptyTitle: string
  emptyBody: string
  openClient: (clientId: number) => void
}

export interface TodayTabState {
  manager: boolean
  health: TodayHealth
  attention: TodayAttention
  companiesHouse: TodayCompaniesHouse
  dayChanges: TodayDayChanges
}

function useHealth(): TodayHealth {
  const health = useApiQuery('activity.health', undefined, { staleTime: 30_000, refetchInterval: 60_000 })
  const qc = useQueryClient()
  const refresh = (): void => {
    for (const key of HEALTH_QUERIES) void qc.invalidateQueries({ queryKey: [key] })
  }
  useApiEvent('backup.changed', refresh)
  useApiEvent('system.statusChanged', refresh)
  useApiEvent('licence.changed', refresh)
  if (health.isError) return { state: 'error', error: health.error, retry: () => void health.refetch(), retrying: health.isFetching }
  const h = health.data
  if (!h) return { state: 'loading' }
  return {
    state: 'ready',
    health: h,
    nextBackup: h.backups ? nextBackupWords(h.backups.nextDue) : null,
    openLicence: () => navigate('licence'),
    openBackups: () => navigate('settings', { section: 'backups' })
  }
}

function useAttention(): TodayAttention {
  const top = useApiQuery('notifications.list', { view: 'open', limit: 3 }, { staleTime: 15_000 })
  const count = useApiQuery('notifications.count', undefined, { staleTime: 15_000 })
  const done = useApiMutation('notifications.markDone', { invalidates: NOTIFICATION_QUERIES, onError: (e) => toast.error('The notification couldn’t be marked done', { description: e.message }) })
  const c = count.data
  return {
    summary: c ? (c.open ? `${countWords(c)}.` : 'Nothing waiting. Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices appear here as they come up.') : 'Reading your notifications…',
    items: top.data ?? [],
    problem: top.isError ? { error: top.error, retry: () => void top.refetch(), retrying: top.isFetching } : null,
    openAll: () => navigate('activity', { tab: 'notifications' }),
    open: (n) => void openNotification(n),
    markDone: (n) => done.mutate({ ids: [n.id] }),
    busy: done.isPending
  }
}

function useCompaniesHouseToday(manager: boolean): TodayCompaniesHouse {
  const qc = useQueryClient()
  const status = useApiQuery('companiesHouse.status', undefined, { staleTime: 30_000 })
  const changes = useApiQuery('companiesHouse.changes', { days: 1, limit: 50 }, { staleTime: 30_000 })
  const refresh = (): void => {
    for (const key of COMPANIES_HOUSE_QUERIES) void qc.invalidateQueries({ queryKey: [key] })
  }
  useApiEvent('companiesHouse.changed', refresh)
  // When the check goes from running to finished, say so with the status line's counts (C2.7); never for a check that wasn't seen running.
  const wasRunning = useRef(false)
  useApiEvent('companiesHouse.checkProgressed', (progress) => {
    const finished = progress === null && (wasRunning.current || !!status.data?.running)
    wasRunning.current = progress !== null
    refresh()
    if (!finished) return
    // A run that stopped (read-only, the lease lost, an error) warns with why, never cheers (07 §16.3 item 2).
    void status.refetch().then((r) => {
      const stopped = r.data?.lastRun?.stoppedBecause
      if (stopped) toast.warning('The check stopped', { description: stopped })
      else if (r.data) toast.success('The check finished', { description: r.data.text })
    })
  })
  const check = useApiMutation('companiesHouse.checkNow', { invalidates: ['companiesHouse.status'], onError: (e) => toast.error('The check couldn’t start', { description: e.message }) })
  const s: ChWatchStatus | undefined = status.data
  const sorted = useMemo(() => [...(changes.data ?? [])].sort((a, b) => Number(b.redFlag) - Number(a.redFlag)), [changes.data])
  return {
    summary: s ? s.text : 'Reading the Companies House check…',
    check:
      manager && s?.apiKey
        ? { label: s.running ? `Checking ${formatCount(s.running.done)} of ${formatCount(s.running.total)}` : 'Check every client now', disabled: check.isPending || s.running !== null, run: () => check.mutate(undefined) }
        : null,
    openSetup: manager && s && !s.apiKey ? (): void => navigate('settings', { section: 'companiesHouse' }) : undefined,
    changes: changes.isError
      ? { state: 'error', error: changes.error, retry: () => void changes.refetch(), retrying: changes.isFetching }
      : changes.isLoading
        ? { state: 'loading' }
        : { state: 'ready', items: sorted },
    emptyText: s?.apiKey ? 'Nothing changed at Companies House for your clients in the last day.' : 'Once the firm’s Companies House key is added, changes to client companies show here each day.',
    openWatch: manager ? (): void => navigate('companiesHouseWatch') : undefined
  }
}

function useDayChanges(manager: boolean): TodayDayChanges {
  const today = todayInLondon()
  const yesterday = addDays(today, -1)
  const [day, setDay] = useState(today)
  const [who, setWho] = useState<'everyone' | 'me'>('everyone')
  const [kind, setKind] = useState<ActivityKind | null>(null)
  const changes = useApiQuery('activity.day', { day, who }, { placeholderData: keepPreviousData, refetchInterval: day === today ? 60_000 : false })
  const data = changes.data
  const items = useMemo(() => (data ? data.items.filter((i) => kind === null || i.kind === kind) : []), [data, kind])
  const kinds = useMemo(() => (data ? (Object.entries(data.counts) as Array<[ActivityKind, number]>).sort((a, b) => b[1] - a[1]) : []), [data])
  return {
    title: day === today ? 'Today’s changes' : day === yesterday ? 'Yesterday’s changes' : `Changes on ${formatDate(day, 'weekday')}`,
    subtitle: manager ? 'Everything recorded in the audit log, newest first.' : 'What you changed, and changes to your clients, newest first.',
    today,
    day,
    setDay,
    dayChoice: day === today ? 'today' : day === yesterday ? 'yesterday' : 'other',
    chooseDay: (v) => setDay(v === 'today' ? today : v === 'yesterday' ? yesterday : day),
    who: manager ? { value: who, set: setWho } : null,
    data,
    kinds,
    kind,
    setKind,
    items,
    problem: changes.isError && !data ? { error: changes.error, retry: () => void changes.refetch(), retrying: changes.isFetching } : null,
    busy: changes.isFetching && changes.data !== undefined && changes.isPlaceholderData,
    emptyTitle: day === today ? 'Nothing recorded yet today' : 'Nothing recorded that day',
    emptyBody: kind ? `No ${ACTIVITY_KIND_LABELS[kind].toLowerCase()} changes${day === today ? ' yet today' : ' on that day'}.` : 'Every change made in AETERNA CRM is listed here as it happens.',
    openClient: (clientId) => navigate('clientFile', { clientId })
  }
}

export function useTodayTab(): TodayTabState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  return {
    manager,
    health: useHealth(),
    attention: useAttention(),
    companiesHouse: useCompaniesHouseToday(manager),
    dayChanges: useDayChanges(manager)
  }
}
