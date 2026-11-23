/**
 * Home: the first thing the practice sees every morning. A greeting with
 * the date; today's priorities (overdue and due this week, yours first,
 * each opening its record); the practice's real figures, each linking to
 * the screen it comes from; open deadlines by month; your tasks; recent
 * activity; the licence, backups, this PC and the data issues; and quick
 * actions. On the first day, before any client exists, it walks the
 * practice through importing the workbook or adding clients. Staff see their own clients'
 * figures; partners and managers the whole practice.
 *
 * Every figure comes from the domain that owns it, through home.summary,
 * so it agrees with the screen it links to. Owned by the insights domain.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  ChartColumn,
  CircleCheck,
  ClipboardList,
  Database,
  FileSpreadsheet,
  HardDrive,
  Hourglass,
  House,
  KeyRound,
  ListChecks,
  Receipt,
  ShieldCheck,
  Sparkles,
  Table2,
  TriangleAlert,
  Users,
  type LucideIcon
} from 'lucide-react'
import type { HomeSummary, MonthBucket, PriorityItem, ActivityItem } from '@shared/contracts/insights'
import { MONTHS_LONG, dayOfWeek, daysBetween, formatCivilDate, instantToLondonDate, londonDateTime, parseCivilDate, type CivilDate } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import type { TaskRow } from '@shared/contracts/work'
import { Amount, Avatar, EmptyState, GlassBadge, GlassButton, GlassPanel, LoadProblem, PageHeader, Skeleton, StatTile, type BadgeTone } from '@renderer/components/ui'
import { useApiEvent, useApiQuery } from '@renderer/lib/api'
import { ROUTE_BY_ID } from '@renderer/navigation/routes'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatRelative, plural } from '@renderer/lib/format'
import { navigate } from '@renderer/stores/router'
import { useActor, useAuthStatus } from '@renderer/stores/session'
import { useTheme } from '@renderer/theme'
import { TaskDialog } from '@renderer/screens/work/TaskDialog'
import { TaskTable } from '@renderer/screens/work/TaskTable'
import { QuickActions } from './QuickActions'

// The shared chart kit (and recharts with it) loads only when the chart is first drawn, so Home's own chunk stays small (R-14).
const StackedColumns = lazy(() => import('@renderer/screens/forecast/charts/Charts').then((m) => ({ default: m.StackedColumns })))

const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

/** 'Good morning', by the hour in the UK. */
export function greetingFor(now: Date = new Date()): string {
  const { hour } = londonDateTime(now)
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
}

/** 'Tuesday 27 October 2026'. */
export function longDate(date: CivilDate): string {
  const p = parseCivilDate(date)
  if (!p) return formatCivilDate(date)
  return `${WEEKDAYS_LONG[dayOfWeek(date)]} ${p.day} ${MONTHS_LONG[p.month - 1]} ${p.year}`
}

/** The one line under the greeting: what today holds. */
export function dayWords(s: HomeSummary): string {
  const parts: string[] = []
  const overdue = s.deadlines.overdue + s.tasks.overdue
  if (overdue) parts.push(`${formatCount(overdue)} overdue`)
  const today = s.deadlines.dueToday + s.tasks.dueToday
  if (today) parts.push(`${formatCount(today)} due today`)
  const week = s.deadlines.dueThisWeek + s.tasks.dueThisWeek - today
  if (week > 0) parts.push(`${formatCount(week)} more due this week`)
  if (s.followUps.dueToday + s.followUps.overdue) parts.push(`${plural(s.followUps.dueToday + s.followUps.overdue, 'follow-up')} waiting`)
  if (parts.length === 0) return s.firstDay ? 'Let’s set the practice up.' : 'Nothing is overdue and nothing falls due today. A quiet day for catching up.'
  return `${parts.join(', ')}.`
}

function dueWords(daysLeft: number): { label: string; tone: BadgeTone } {
  if (daysLeft < 0) return { label: daysLeft === -1 ? '1 day overdue' : `${formatCount(-daysLeft)} days overdue`, tone: 'danger' }
  if (daysLeft === 0) return { label: 'Due today', tone: 'warning' }
  if (daysLeft === 1) return { label: 'Due tomorrow', tone: 'warning' }
  return { label: `Due in ${daysLeft} days`, tone: 'info' }
}

const PRIORITY_ICON: Record<PriorityItem['kind'], LucideIcon> = { deadline: CalendarClock, task: ListChecks }

function Section({ id, title, description, action, children, className }: { id: string; title: string; description?: string; action?: JSX.Element; children: React.ReactNode; className?: string }): JSX.Element {
  return (
    <GlassPanel as="section" aria-labelledby={id} className={cx('flex min-w-0 flex-col', className)}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 id={id} className="font-display text-[15px] font-semibold text-fg">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-[13px] leading-5 text-fg-muted">{description}</p>}
        </div>
        {action && <div className="-mr-1 -mt-1">{action}</div>}
      </div>
      {children}
    </GlassPanel>
  )
}

function Priorities({ s }: { s: HomeSummary }): JSX.Element {
  const mine = s.priorities.filter((p) => p.mine).length
  return (
    <Section
      id="home-priorities"
      title="Today’s priorities"
      description={s.priorities.length ? `Overdue and due this week${mine ? `, yours first (${mine})` : ''}. Each opens its record.` : 'Overdue deadlines and tasks, and those due this week, appear here.'}
      action={
        <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={() => navigate('deadlines', { due: 'week' })}>
          All deadlines
        </GlassButton>
      }
    >
      {s.priorities.length === 0 ? (
        <EmptyState size="sm" icon={CircleCheck} tone="success" title="Nothing pressing" body="Nothing is overdue and nothing falls due this week." />
      ) : (
        <ol className="flex flex-col gap-1.5" data-testid="home-priorities">
          {s.priorities.map((p) => {
            const Icon = PRIORITY_ICON[p.kind]
            const due = dueWords(p.daysLeft)
            const label = `${p.title}${p.client ? ` for ${p.client.name}` : ''}, ${due.label.toLowerCase()}`
            return (
              <li key={p.key}>
                <button
                  type="button"
                  onClick={() => navigate(p.route as never, p.routeParams)}
                  aria-label={`Open: ${label}`}
                  className="glass-sunken lift flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none ring-focus focus-visible:ring-2"
                >
                  <span className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', p.daysLeft < 0 ? 'bg-danger-soft text-danger' : 'bg-fg/[0.05] text-fg-muted')} aria-hidden>
                    <Icon size={15} strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">
                      {p.title}
                      {p.client && <span className="font-normal text-fg-muted"> · {p.client.name}</span>}
                    </span>
                    <span className="block truncate text-xs text-fg-muted">
                      {p.detail ?? (p.kind === 'task' ? 'Task' : 'Deadline')}
                      {p.assignee ? ` · ${p.mine ? 'Yours' : p.assignee.name}` : ' · Nobody yet'}
                    </span>
                  </span>
                  <GlassBadge tone={due.tone} dot size="sm">
                    {due.label}
                  </GlassBadge>
                </button>
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )
}

function Figures({ s, manager }: { s: HomeSummary; manager: boolean }): JSX.Element {
  const amlGaps = s.aml.noCheck + s.aml.overdue
  return (
    <section aria-label="The practice’s figures" className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="home-figures">
      <StatTile
        label={manager ? 'Live clients' : 'Your clients'}
        value={formatCount(s.clients.live)}
        hint={s.clients.noLonger ? `${formatCount(s.clients.noLonger)} no longer ${s.clients.noLonger === 1 ? 'a client' : 'clients'}` : 'Every one a current client'}
        icon={Users}
        onClick={() => navigate('clients', manager ? {} : { assignee: 'me' })}
      />
      <StatTile
        label="Overdue deadlines"
        value={formatCount(s.deadlines.overdue)}
        hint={s.deadlines.overdue ? (s.deadlines.mine.overdue ? `${formatCount(s.deadlines.mine.overdue)} of them yours` : 'None of them yours') : s.deadlines.dueToday ? `${formatCount(s.deadlines.dueToday)} due today` : 'Nothing overdue'}
        icon={CalendarClock}
        tone={s.deadlines.overdue ? 'danger' : 'success'}
        onClick={() => navigate('deadlines', { due: 'overdue' })}
      />
      <StatTile
        label="Due in 30 days"
        value={formatCount(s.deadlines.dueIn30Days)}
        hint={`${formatCount(s.deadlines.dueThisWeek)} this week · ${formatCount(s.deadlines.mine.dueIn30Days)} yours`}
        icon={CalendarDays}
        tone={s.deadlines.dueThisWeek ? 'warning' : 'neutral'}
        onClick={() => navigate('deadlines', { due: 'month' })}
      />
      <StatTile
        label="Your open tasks"
        value={formatCount(s.tasks.mine.open)}
        hint={s.tasks.mine.overdue ? `${formatCount(s.tasks.mine.overdue)} overdue · ${formatCount(s.tasks.mine.dueThisWeek)} due this week` : `${formatCount(s.tasks.mine.dueThisWeek)} due this week · ${formatCount(s.tasks.open)} in the practice`}
        icon={ListChecks}
        tone={s.tasks.mine.overdue ? 'danger' : 'neutral'}
        onClick={() => navigate('tasks', { assignee: 'me' })}
      />
      <StatTile
        label="Unbilled work"
        value={<Amount pence={s.money.unbilledWipPence} whole />}
        hint="Time and fees not yet on an invoice"
        icon={Hourglass}
        onClick={() => navigate('wip')}
      />
      <StatTile
        label="Owed to the practice"
        value={<Amount pence={s.money.owedPence} whole />}
        hint={
          s.money.overduePence ? (
            <>
              <Amount pence={s.money.overduePence} whole /> overdue on {plural(s.money.overdueInvoices, 'invoice')}
            </>
          ) : s.money.clientsOwing ? (
            `${plural(s.money.clientsOwing, 'client')} owing, nothing overdue`
          ) : (
            'Nothing outstanding'
          )
        }
        icon={Receipt}
        tone={s.money.overduePence ? 'warning' : 'neutral'}
        onClick={() => navigate('billing', { tab: 'owed' })}
      />
      <StatTile
        label="AML gaps"
        value={formatCount(amlGaps)}
        hint={amlGaps ? `${formatCount(s.aml.noCheck)} no check · ${formatCount(s.aml.overdue)} review overdue${s.aml.dueSoon ? ` · ${formatCount(s.aml.dueSoon)} due soon` : ''}` : s.aml.dueSoon ? `${formatCount(s.aml.dueSoon)} reviews due soon` : 'Every live client checked'}
        icon={ShieldCheck}
        tone={amlGaps ? 'warning' : 'success'}
        onClick={() => navigate('aml')}
      />
      <StatTile
        label="Engagement letters missing"
        value={formatCount(s.engagementGaps)}
        hint={s.engagementGaps ? `${plural(s.engagementGaps, 'live client')} with none on file` : 'Every live client has one on file'}
        icon={ClipboardList}
        tone={s.engagementGaps ? 'warning' : 'success'}
        onClick={() => navigate('onboardingGaps')}
      />
    </section>
  )
}

function MyTasks({ s, today }: { s: HomeSummary; today: CivilDate }): JSX.Element {
  const [open, setOpen] = useState<TaskRow | null>(null)
  const queryClient = useQueryClient()
  return (
    <Section
      id="home-tasks"
      title="Your tasks"
      description={s.tasks.mine.open ? `${plural(s.tasks.mine.open, 'open task')}${s.tasks.mine.overdue ? `, ${formatCount(s.tasks.mine.overdue)} overdue` : ''}. Tick one to mark it done.` : 'Tasks assigned to you, soonest first.'}
      action={
        <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={() => navigate('tasks', { assignee: 'me' })}>
          All tasks
        </GlassButton>
      }
    >
      {s.myTasks.length === 0 ? (
        <EmptyState size="sm" icon={ListChecks} title="No open tasks for you" body="Tasks assigned to you appear here as they are added." />
      ) : (
        <TaskTable caption="Your open tasks" rows={s.myTasks} today={today} onOpen={setOpen} dense />
      )}
      {open && (
        <TaskDialog
          task={open}
          onClose={() => {
            setOpen(null)
            void queryClient.invalidateQueries({ queryKey: ['home.summary'] })
          }}
          showClientLink
        />
      )}
    </Section>
  )
}

function RecentActivity({ items }: { items: ActivityItem[] }): JSX.Element {
  return (
    <Section
      id="home-activity"
      title="Recent activity"
      description="The latest changes, by anyone."
      action={
        <GlassButton size="sm" variant="ghost" icon={Activity} onClick={() => navigate('activity')}>
          Activity
        </GlassButton>
      }
    >
      {items.length === 0 ? (
        <EmptyState size="sm" icon={Activity} title="Nothing recorded yet" body="Every change made in AETERNA CRM shows here as it happens." />
      ) : (
        <ol className="hairline divide-y">
          {items.map((i) => (
            <li key={i.id} className="flex items-start gap-3 py-2">
              <Avatar name={i.byApp ? 'AETERNA CRM' : i.who} size="xs" decorative className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] leading-5 text-fg">{i.summary}</p>
                <p className="truncate text-xs text-fg-muted">
                  {i.byApp ? 'The app' : i.who} · {formatRelative(i.at)}
                  {i.client && (
                    <>
                      {' · '}
                      <button type="button" className="text-accent-text underline-offset-2 hover:underline focus-visible:underline" onClick={() => navigate('clientFile', { clientId: i.client!.id })}>
                        {i.client.name}
                      </button>
                    </>
                  )}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}

/** A status line; `action` and `onAction` are left out when the person can't open the screen it would lead to. */
function StatusLine({ icon: Icon, tone, title, text, action, onAction }: { icon: LucideIcon; tone: 'ok' | 'attention' | 'problem'; title: string; text: string; action?: string; onAction?: () => void }): JSX.Element {
  const dot = { ok: 'bg-success', attention: 'bg-warning', problem: 'bg-danger' }[tone]
  const words = { ok: 'Working', attention: 'Needs a look', problem: 'Needs attention now' }[tone]
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-fg/[0.05] text-fg-muted" aria-hidden>
        <Icon size={14} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-[13px] font-medium text-fg">
          {title}
          <span className="flex items-center gap-1.5 text-xs font-normal text-fg-subtle">
            <span className={cx('h-2 w-2 rounded-full', dot)} aria-hidden />
            {words}
          </span>
        </p>
        <p className="text-[13px] leading-5 text-fg-muted">{text}</p>
      </div>
      {action && onAction && (
        <GlassButton size="sm" variant="ghost" onClick={onAction} className="-mr-1">
          {action}
        </GlassButton>
      )}
    </li>
  )
}

/** `security`: whether the person's role can open Security, so the Database line offers it (OD-3: managers and partners only). */
function Status({ s, security }: { s: HomeSummary; security: boolean }): JSX.Element {
  const l = s.licence
  const licenceTone = !l ? 'attention' : l.readOnly || l.state === 'grace' ? 'problem' : l.remind ? 'attention' : 'ok'
  const licenceText = !l
    ? 'The licence couldn’t be read.'
    : l.readOnly
      ? `Read-only: ${l.state === 'trial_expired' ? 'the free trial has ended' : 'the licence has ended'}. Enter a key to make changes.`
      : l.state === 'grace'
        ? `The licence ended on ${formatCivilDate(l.validUntil)}. Enter a renewal key soon.`
        : l.state === 'trial'
          ? `Free trial, ${plural(l.daysRemaining, 'day')} left (until ${formatCivilDate(l.validUntil)}).`
          : `Licensed${l.licensedTo ? ` to ${l.licensedTo}` : ''} until ${formatCivilDate(l.validUntil)}${l.remind ? ` (${plural(l.daysRemaining, 'day')} left)` : ''}.`
  const b = s.backup
  const backupTone = !b ? 'attention' : b.problem ? 'problem' : !b.lastBackupAt ? 'attention' : daysBetween(instantToLondonDate(b.lastBackupAt), s.today) > 7 ? 'attention' : 'ok'
  const backupText = !b ? '' : b.problem ? b.problem : b.lastBackupAt ? `Last backup ${formatRelative(b.lastBackupAt)}.${b.automatic ? '' : ' Automatic backups are off.'}` : 'No backup has been made yet.'
  const h = s.health
  return (
    <Section id="home-status" title="This PC and the practice" description="The licence, backups, the database and the data issues.">
      <ul className="hairline divide-y">
        <StatusLine icon={KeyRound} tone={licenceTone} title="Licence" text={licenceText} action="Licence" onAction={() => navigate('licence')} />
        {b && <StatusLine icon={HardDrive} tone={backupTone} title="Backups" text={backupText} action="Backups" onAction={() => navigate('settings', { section: 'backups' })} />}
        <StatusLine
          icon={Database}
          tone={h.health === 'ok' ? 'ok' : h.health === 'low_space' ? 'attention' : 'problem'}
          title="Database"
          text={h.message ?? 'Encrypted and saved on this PC.'}
          action={security ? 'Security' : undefined}
          onAction={security ? () => navigate('security') : undefined}
        />
        <StatusLine
          icon={TriangleAlert}
          tone={s.issues.needFixing ? 'attention' : 'ok'}
          title="Data issues"
          text={issuesText(s.issues)}
          action="Data issues"
          onAction={() => navigate('issues')}
        />
      </ul>
    </Section>
  )
}

/**
 * The Data issues line: the open issues (not yet picked up) and how many
 * need fixing (open or in-progress errors), the counts of the Data issues
 * screen's Open and Need fixing tiles. The to-fix count shows whenever
 * there is one, even with nothing open; the all-clear only when neither.
 */
function issuesText({ open, needFixing }: HomeSummary['issues']): string {
  if (open) return `${plural(open, 'open data issue')}${needFixing ? `, ${formatCount(needFixing)} to fix` : ''}.`
  if (needFixing) return `${plural(needFixing, 'data issue')} to fix, all in progress.`
  return 'No open data issues.'
}

function FirstDay({ partner }: { partner: boolean }): JSX.Element {
  return (
    <EmptyState
      icon={Sparkles}
      title="Welcome to AETERNA CRM"
      body={
        <div className="flex flex-col gap-3 text-left">
          <p>Home fills itself in as the practice’s records arrive: every client, deadline, task, invoice and AML check shows here with the screen it belongs to.</p>
          <ol className="flex flex-col gap-2 text-[13px] leading-5">
            <li className="flex gap-2">
              <span className="font-semibold text-accent-text">1.</span>
              <span>
                <span className="font-medium text-fg">Bring the clients in.</span> {partner ? 'Import the master workbook and every client, service and reference comes in at once, with the deadlines worked out.' : 'A partner imports the master workbook, or anyone adds clients one at a time.'}
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-semibold text-accent-text">2.</span>
              <span>
                <span className="font-medium text-fg">Check the deadlines.</span> They are worked out from each client’s services and dates, and announced here and on the bell as they come near.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="font-semibold text-accent-text">3.</span>
              <span>
                <span className="font-medium text-fg">Set the practice up.</span> People, email, backups and the vault are in Settings.
              </span>
            </li>
          </ol>
        </div>
      }
      action={
        <>
          {partner && (
            <GlassButton variant="primary" icon={FileSpreadsheet} onClick={() => navigate('import')}>
              Import the master workbook
            </GlassButton>
          )}
          <QuickActions />
        </>
      }
    />
  )
}

/**
 * Open deadlines by month: the next twelve months as stacked columns, overdue
 * (the danger token, counted against this month) under due (the theme's
 * first chart colour), drawn with the shared chart kit; or the same figures
 * as a table, for anyone who prefers them written down.
 */
function DeadlinesByMonth({ months, onOpenMonth }: { months: MonthBucket[]; onOpenMonth: (bucket: MonthBucket) => void }): JSX.Element {
  const { tokens } = useTheme()
  const [asTable, setAsTable] = useState(false)
  const rows = months.map((m) => ({ key: m.month, label: m.label, overdue: m.overdue, due: m.due }))
  const series = [
    { key: 'overdue', label: 'Overdue (counted against this month)', colour: tokens.danger },
    { key: 'due', label: 'Due in the month', colour: tokens.chart[0] }
  ]
  return (
    <div>
      <div className="mb-1 flex justify-end">
        <GlassButton size="sm" variant="ghost" icon={asTable ? ChartColumn : Table2} onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} data-print="hide">
          {asTable ? 'Show the chart' : 'Show as a table'}
        </GlassButton>
      </div>
      {asTable ? (
        <table className="w-full text-[13px]" aria-label="Open deadlines by month">
          <thead>
            <tr className="text-left text-xs text-fg-muted">
              {['Month', 'Due', 'Overdue', 'Yours'].map((h, i) => (
                <th key={h} scope="col" className={cx('py-1 font-medium', i > 0 && 'text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular">
            {months.map((m) => (
              <tr key={m.month} className="hairline border-t">
                <th scope="row" className="py-1 text-left font-normal text-fg">
                  {m.label}
                </th>
                <td className="py-1 text-right text-fg">{formatCount(m.due)}</td>
                <td className="py-1 text-right text-fg">{formatCount(m.overdue)}</td>
                <td className="py-1 text-right text-fg">{formatCount(m.mine)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Suspense fallback={<Skeleton lines={5} />}>
          <StackedColumns
            data={rows}
            series={series}
            format={formatCount}
            label={`Open deadlines by month: ${months.map((m) => `${m.label} ${m.due + m.overdue}`).join(', ')}`}
            onSelect={(key) => {
              const bucket = months.find((m) => m.month === key)
              if (bucket) onOpenMonth(bucket)
            }}
            testId="home-deadlines-chart"
          />
        </Suspense>
      )}
    </div>
  )
}

function HomeSkeleton(): JSX.Element {
  return (
    <div className="flex flex-col gap-[var(--gap-section)]" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <StatTile key={i} label=" " value="" loading />
        ))}
      </div>
      <GlassPanel>
        <Skeleton lines={4} />
      </GlassPanel>
    </div>
  )
}

export default function HomeScreen(): JSX.Element {
  const actor = useActor()
  const auth = useAuthStatus()
  const manager = roleAtLeast(actor?.role, 'manager')
  const partner = roleAtLeast(actor?.role, 'partner')
  const security = roleAtLeast(actor?.role, ROUTE_BY_ID.security.minRole)
  const queryClient = useQueryClient()
  const summary = useApiQuery('home.summary', undefined, { staleTime: 10_000, refetchOnMount: 'always', refetchInterval: 5 * 60_000 })
  const invalidate = (): void => void queryClient.invalidateQueries({ queryKey: ['home.summary'] })
  useApiEvent('notifications.changed', invalidate)
  useApiEvent('backup.changed', invalidate)
  useApiEvent('system.statusChanged', invalidate)
  // The greeting follows the clock while the screen stays open.
  const [now, setNow] = useState(() => new Date())
  const tick = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    tick.current = setInterval(() => setNow(new Date()), 60_000)
    return () => {
      if (tick.current) clearInterval(tick.current)
    }
  }, [])

  const s = summary.data
  const firstName = actor?.name.trim().split(/\s+/)[0] ?? ''
  const firm = auth.data?.firmName
  return (
    <>
      <PageHeader
        title={`${greetingFor(now)}${firstName ? `, ${firstName}` : ''}`}
        eyebrow={s ? longDate(s.today) : longDate(londonDateTime(now).date)}
        subtitle={s ? dayWords(s) : firm ? `${firm}’s day at a glance.` : 'Your day at a glance.'}
        icon={House}
        actions={!s?.firstDay && <QuickActions />}
      />
      {summary.isError && !s ? (
        <LoadProblem title="Home couldn’t be loaded" error={summary.error} onRetry={() => void summary.refetch()} retrying={summary.isFetching} />
      ) : !s ? (
        <HomeSkeleton />
      ) : s.firstDay ? (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <FirstDay partner={partner} />
          <Status s={s} security={security} />
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]" data-testid="home">
          <Figures s={s} manager={manager} />
          <div className="grid gap-[var(--gap-section)] xl:grid-cols-[3fr_2fr]">
            <Priorities s={s} />
            <Section id="home-months" title="Deadlines by month" description="Open deadlines due in the next 12 months, by month. Choose a month to open it.">
              <DeadlinesByMonth months={s.deadlinesByMonth} onOpenMonth={(m) => navigate('calendar', { month: m.month })} />
            </Section>
          </div>
          <div className="grid gap-[var(--gap-section)] xl:grid-cols-[3fr_2fr]">
            <MyTasks s={s} today={s.today} />
            <div className="flex flex-col gap-[var(--gap-section)]">
              <RecentActivity items={s.recentActivity} />
              <Status s={s} security={security} />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
