/**
 * Activity → Today: how things stand (this PC, the licence, and for partners
 * and managers the backups), the most pressing notifications, and the day's
 * changes from the audit log — the time, what was done, the client and who
 * did it, with chips for each kind of change. Yesterday or any date shows
 * another day. Staff see their own changes and their clients'.
 */
import { useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { keepPreviousData } from '@tanstack/react-query'
import { Bell, CalendarClock, Landmark, Database, HardDrive, KeyRound, Radar, type LucideIcon } from 'lucide-react'
import { ACTIVITY_KIND_LABELS, type ActivityItem, type ActivityKind, type HealthTone } from '@shared/contracts/insights'
import { addDays, formatInstant, todayInLondon } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import { NotificationItem } from '@renderer/components/notifications/NotificationItem'
import { NOTIFICATION_QUERIES, countWords, openNotification } from '@renderer/components/notifications/kit'
import { Banner } from '@renderer/components/system/Banner'
import { DateInput, EmptyState, GlassButton, GlassPanel, LoadProblem, Loading, Segmented, Skeleton, toast } from '@renderer/components/ui'
import { useApiEvent, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatDate, formatDateTime, formatCount, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { Chip } from '@renderer/screens/compliance/kit'
import { ChangesList, COMPANIES_HOUSE_QUERIES } from '@renderer/screens/companies-house/kit'

const TONE_DOT: Record<HealthTone, string> = { ok: 'bg-success', attention: 'bg-warning', problem: 'bg-danger', off: 'bg-fg-subtle' }
const TONE_WORDS: Record<HealthTone, string> = { ok: 'Working', attention: 'Needs a look', problem: 'Needs attention now', off: 'Not known' }

function HealthTile({ icon: Icon, title, tone, text, action, testId }: { icon: LucideIcon; title: string; tone: HealthTone; text: string; action?: JSX.Element; testId: string }): JSX.Element {
  return (
    <GlassPanel as="article" padding="sm" className="flex min-h-[7.5rem] flex-col" aria-label={`${title}: ${TONE_WORDS[tone]}`} data-testid={testId}>
      <div className="flex items-center gap-2 text-[13px] font-medium text-fg-muted">
        <Icon size={15} aria-hidden className="text-fg-subtle" />
        {title}
        <span className="ml-auto flex items-center gap-1.5 text-xs text-fg-subtle">
          <span className={cx('h-2 w-2 rounded-full', TONE_DOT[tone])} aria-hidden />
          {TONE_WORDS[tone]}
        </span>
      </div>
      <p className="mt-2 flex-1 text-sm leading-5 text-fg">{text}</p>
      {action && <div className="mt-2 -ml-2">{action}</div>}
    </GlassPanel>
  )
}

/** 'Next backup: due now' or 'Next backup: Tue 27 Oct 2026, 23:30'. */
export function nextBackupWords(nextDue: string | null, now = new Date()): string | null {
  if (!nextDue) return null
  const at = new Date(nextDue)
  if (Number.isNaN(at.getTime())) return null
  return at.getTime() <= now.getTime() ? 'Next backup: due now.' : `Next backup: ${formatDateTime(at)}.`
}

function Health({ manager }: { manager: boolean }): JSX.Element {
  const health = useApiQuery('activity.health', undefined, { staleTime: 30_000, refetchInterval: 60_000 })
  const queryClient = useQueryClient()
  useApiEvent('backup.changed', () => void queryClient.invalidateQueries({ queryKey: ['activity.health'] }))
  useApiEvent('system.statusChanged', () => void queryClient.invalidateQueries({ queryKey: ['activity.health'] }))
  useApiEvent('licence.changed', () => void queryClient.invalidateQueries({ queryKey: ['activity.health'] }))
  if (health.isError) return <LoadProblem size="sm" title="How things stand couldn’t be read" error={health.error} onRetry={() => void health.refetch()} retrying={health.isFetching} />
  const h = health.data
  if (!h) {
    return (
      <div className={cx('grid gap-3 sm:grid-cols-2', manager ? 'xl:grid-cols-3' : '')} aria-busy="true">
        {Array.from({ length: manager ? 3 : 2 }, (_, i) => (
          <GlassPanel key={i} padding="sm" className="min-h-[7.5rem]">
            <Skeleton lines={3} />
          </GlassPanel>
        ))}
      </div>
    )
  }
  const next = h.backups ? nextBackupWords(h.backups.nextDue) : null
  return (
    <section aria-label="How things stand" className="flex flex-col gap-3">
      {h.notices.map((n) => (
        <Banner key={n.id} tone={n.level === 'warning' ? 'warning' : 'info'} icon={Database} title={n.message} body={`Noted at ${formatDateTime(n.at)}.`} label="Start-up notice" />
      ))}
      <div className={cx('grid gap-3 sm:grid-cols-2', manager && 'xl:grid-cols-3')}>
        <HealthTile testId="health-database" icon={Database} title="This PC" tone={h.database.tone} text={h.database.text} />
        <HealthTile
          testId="health-licence"
          icon={KeyRound}
          title="Licence"
          tone={h.licence.tone}
          text={h.licence.text}
          action={
            <GlassButton size="sm" variant="ghost" onClick={() => navigate('licence')}>
              Licence
            </GlassButton>
          }
        />
        {h.backups && (
          <HealthTile
            testId="health-backups"
            icon={HardDrive}
            title="Backups"
            tone={h.backups.tone}
            text={`${h.backups.text}${next ? ` ${next}` : ''}`}
            action={
              <GlassButton size="sm" variant="ghost" onClick={() => navigate('settings', { section: 'backups' })}>
                Backups in Settings
              </GlassButton>
            }
          />
        )}
      </div>
    </section>
  )
}

function NeedsAttention(): JSX.Element {
  const top = useApiQuery('notifications.list', { view: 'open', limit: 3 }, { staleTime: 15_000 })
  const count = useApiQuery('notifications.count', undefined, { staleTime: 15_000 })
  const done = useApiMutation('notifications.markDone', { invalidates: NOTIFICATION_QUERIES, onError: (e) => toast.error('The notification couldn’t be marked done', { description: e.message }) })
  const c = count.data
  // Whether anything shows under the header: with nothing, the header keeps no room below it, as a GlassCard's.
  const body = top.isError || (top.data?.length ?? 0) > 0
  return (
    <GlassPanel as="section" aria-labelledby="needs-attention">
      {/* As a GlassCard's header: one row, the text wrapping beside the button while it keeps 16rem; narrower
          (a zoomed window), the button goes below, its 16px row gap less its 4px lift keeping it 12px down. */}
      <div className={cx('flex flex-wrap items-start justify-between gap-x-3 gap-y-4', body && 'mb-3')}>
        <div className="min-w-[16rem] flex-1">
          <h2 id="needs-attention" className="font-display text-[15px] font-semibold leading-6 text-fg">
            Needs attention
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{c ? (c.open ? `${countWords(c)}.` : 'Nothing waiting. Deadlines, tasks, follow-ups, AML reviews and the practice’s own notices appear here as they come up.') : 'Reading your notifications…'}</p>
        </div>
        {/* Lifted 4px, so the 32px button is centred on the title's 24px line, as a GlassCard's actions are. */}
        <GlassButton size="sm" icon={Bell} className="-mt-1 shrink-0" onClick={() => navigate('activity', { tab: 'notifications' })} data-testid="today-open-notifications">
          All notifications
        </GlassButton>
      </div>
      {top.isError ? (
        <LoadProblem size="sm" title="Your notifications couldn’t be read" error={top.error} onRetry={() => void top.refetch()} retrying={top.isFetching} />
      ) : top.data && top.data.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {top.data.map((n) => (
            <NotificationItem key={n.id} n={n} compact onOpen={(x) => void openNotification(x)} onDone={(x) => done.mutate({ ids: [x.id] })} busy={done.isPending} />
          ))}
        </ul>
      ) : null}
    </GlassPanel>
  )
}

/**
 * What the Companies House check and stream noticed in the last day, red
 * flags first, each line naming the client; a manager can run the check
 * from here, and open the watch screen with See every change. Says plainly
 * when the check isn't set up.
 */
function CompaniesHouseChanges({ manager }: { manager: boolean }): JSX.Element {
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
  const s = status.data
  const sorted = useMemo(() => [...(changes.data ?? [])].sort((a, b) => Number(b.redFlag) - Number(a.redFlag)), [changes.data])
  return (
    <GlassPanel as="section" aria-labelledby="today-companies-house" data-testid="today-companies-house">
      {/* As Needs attention's header: one row while the text keeps 16rem, the buttons below it when narrower. */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-4">
        <div className="min-w-[16rem] flex-1">
          <h2 id="today-companies-house" className="font-display text-[15px] font-semibold leading-6 text-fg">
            Companies House today
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{s ? s.text : 'Reading the Companies House check…'}</p>
        </div>
        {/* Lifted 4px, so a row of 32px buttons is centred on the title's 24px line. */}
        <div className="-mt-1 flex shrink-0 flex-wrap gap-2">
          {manager && s?.apiKey ? (
            <GlassButton size="sm" icon={Landmark} onClick={() => check.mutate(undefined)} disabled={check.isPending || s.running !== null} data-testid="today-ch-check">
              {s.running ? `Checking ${formatCount(s.running.done)} of ${formatCount(s.running.total)}` : 'Check every client now'}
            </GlassButton>
          ) : null}
          {manager && s && !s.apiKey ? (
            <GlassButton size="sm" onClick={() => navigate('settings', { section: 'companiesHouse' })}>
              Set up Companies House
            </GlassButton>
          ) : null}
        </div>
      </div>
      {changes.isError ? (
        <LoadProblem size="sm" title="The Companies House changes couldn’t be read" error={changes.error} onRetry={() => void changes.refetch()} retrying={changes.isFetching} />
      ) : changes.isLoading ? (
        <Skeleton className="h-16" />
      ) : sorted.length ? (
        <ChangesList changes={sorted} showClient limit={12} />
      ) : (
        <p className="text-[13px] text-fg-muted">{s?.apiKey ? 'Nothing changed at Companies House for your clients in the last day.' : 'Once the firm’s Companies House key is added, changes to client companies show here each day.'}</p>
      )}
      {/* The footer: the watch screen holds every change, not only the last day's (managers and partners, as its route). */}
      {manager && (
        <div className="mt-3 flex justify-end" data-print="hide">
          <GlassButton size="sm" variant="ghost" icon={Radar} onClick={() => navigate('companiesHouseWatch')} data-testid="today-ch-see-every-change">
            See every change
          </GlassButton>
        </div>
      )}
    </GlassPanel>
  )
}

/** '09:41' for an instant, in UK time. */
const clock = (iso: string): string => formatInstant(iso).split(', ')[1] ?? ''

function DayChanges({ manager }: { manager: boolean }): JSX.Element {
  const today = todayInLondon()
  const yesterday = addDays(today, -1)
  const [day, setDay] = useState(today)
  const [who, setWho] = useState<'everyone' | 'me'>('everyone')
  const [kind, setKind] = useState<ActivityKind | null>(null)
  const changes = useApiQuery('activity.day', { day, who }, { placeholderData: keepPreviousData, refetchInterval: day === today ? 60_000 : false })
  const data = changes.data
  const items = useMemo(() => (data ? data.items.filter((i) => kind === null || i.kind === kind) : []), [data, kind])
  const kinds = useMemo(() => (data ? (Object.entries(data.counts) as Array<[ActivityKind, number]>).sort((a, b) => b[1] - a[1]) : []), [data])
  const title = day === today ? 'Today’s changes' : day === yesterday ? 'Yesterday’s changes' : `Changes on ${formatDate(day, 'weekday')}`

  return (
    <GlassPanel as="section" aria-labelledby="day-changes">
      {/* The toolbar is too wide to sit beside the title in a narrow window, so this row wraps; its 18px row gap
          less the toolbar's 6px lift keeps the wrapped toolbar 12px below the text, as before. */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-[18px]">
        <div>
          <h2 id="day-changes" className="font-display text-[15px] font-semibold leading-6 text-fg">
            {title}
          </h2>
          <p className="mt-0.5 text-[13px] text-fg-muted">{manager ? 'Everything recorded in the audit log, newest first.' : 'What you changed, and changes to your clients, newest first.'}</p>
        </div>
        {/* Lifted 6px, so the first row of 36px controls is centred on the title's 24px line. */}
        <div className="-mt-1.5 flex flex-wrap items-center gap-2" data-print="hide">
          <Segmented
            size="sm"
            label="Which day"
            value={day === today ? 'today' : day === yesterday ? 'yesterday' : 'other'}
            onChange={(v) => setDay(v === 'today' ? today : v === 'yesterday' ? yesterday : day)}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'yesterday', label: 'Yesterday' },
              { value: 'other', label: 'A date' }
            ]}
          />
          <DateInput aria-label="Day" value={day} max={today} onChange={(v) => v && setDay(v)} className="w-40" />
          {manager && (
            <Segmented
              size="sm"
              label="Whose changes"
              value={who}
              onChange={setWho}
              options={[
                { value: 'everyone', label: 'Everyone’s' },
                { value: 'me', label: 'Mine' }
              ]}
            />
          )}
        </div>
      </div>
      {data && kinds.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Kind of change">
          <Chip label="Every kind" count={data.total} on={kind === null} onToggle={() => setKind(null)} />
          {kinds.map(([k, n]) => (
            <Chip key={k} label={ACTIVITY_KIND_LABELS[k]} count={n} on={kind === k} onToggle={() => setKind(kind === k ? null : k)} />
          ))}
        </div>
      )}
      {changes.isError && !data ? (
        <LoadProblem size="sm" title="The day’s changes couldn’t be read" error={changes.error} onRetry={() => void changes.refetch()} retrying={changes.isFetching} />
      ) : !data ? (
        <Loading label="Reading the day’s changes…" />
      ) : items.length === 0 ? (
        <EmptyState
          size="sm"
          icon={CalendarClock}
          title={day === today ? 'Nothing recorded yet today' : 'Nothing recorded that day'}
          body={kind ? `No ${ACTIVITY_KIND_LABELS[kind].toLowerCase()} changes${day === today ? ' yet today' : ' on that day'}.` : 'Every change made in AETERNA CRM is listed here as it happens.'}
        />
      ) : (
        <ol className="hairline divide-y" data-testid="day-changes" aria-busy={changes.isFetching && changes.data !== undefined && changes.isPlaceholderData}>
          {items.map((i) => (
            <ChangeRow key={i.id} item={i} />
          ))}
        </ol>
      )}
      {data?.truncated && (
        <p className="mt-3 text-xs text-fg-muted">
          The latest {formatCount(items.length)} of {plural(data.total, 'change')} are listed. Security → Audit log holds them all.
        </p>
      )}
    </GlassPanel>
  )
}

function ChangeRow({ item }: { item: ActivityItem }): JSX.Element {
  return (
    <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-sm">
      <span className="w-12 shrink-0 text-xs tabular-nums text-fg-muted">{clock(item.at)}</span>
      <span className="min-w-0 flex-1 text-fg">{item.summary}</span>
      {item.client && (
        <button
          type="button"
          className="max-w-[16rem] truncate text-xs text-accent-text underline-offset-2 hover:underline focus-visible:underline"
          onClick={() => navigate('clientFile', { clientId: item.client!.id })}
        >
          {item.client.name}
        </button>
      )}
      <span className="w-36 truncate text-right text-xs text-fg-muted">{item.byApp ? 'The app' : item.who}</span>
    </li>
  )
}

export default function TodayTab(): JSX.Element {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  return (
    <div className="flex flex-col gap-[var(--gap-section)]" data-testid="today-tab">
      <Health manager={manager} />
      <NeedsAttention />
      <CompaniesHouseChanges manager={manager} />
      <DayChanges manager={manager} />
    </div>
  )
}
