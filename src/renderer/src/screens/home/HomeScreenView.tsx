/**
 * Home, drawn: a greeting with the date and what today holds; the
 * practice's real figures, each linking to the screen it comes from; today's
 * priorities (overdue and due this week, yours first, each opening its
 * record); open deadlines by month; your tasks; recent activity; and the
 * licence, backups, this PC and the data issues. On the first day, before
 * any client exists, it walks the practice through importing the workbook or
 * adding clients. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useHomeScreen(), and the
 * container fills the slots (the quick actions and the task dialog). Owned
 * by the insights domain.
 */
import { Suspense, lazy, type ReactNode } from 'react'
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
import type { ActivityItem, HomeSummary, MonthBucket, PriorityItem } from '@shared/contracts/insights'
import type { TaskRow } from '@shared/contracts/work'
import type { CivilDate } from '@shared/domain/dates'
import { Amount, Avatar, EmptyState, GlassBadge, GlassButton, GlassPanel, LoadProblem, PageHeader, Skeleton, StatTile } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatRelative, plural } from '@renderer/lib/format'
import { TaskTable } from '@renderer/screens/work/TaskTable'
import type { HomeChart, HomeLinks, HomePriority, HomeScreenState, HomeStatus, StatusTone } from './useHomeScreen'

// The shared chart kit (and recharts with it) loads only when the chart is first drawn, so Home's own chunk stays small (R-14).
const StackedColumns = lazy(() => import('@renderer/components/charts').then((m) => ({ default: m.StackedColumns })))

/** What the container draws inside the screen. */
export interface HomeScreenSlots {
  /** Add a client, New task, Log a call and Back up now: in the header, or in the first day's walk-through. */
  quickActions: ReactNode
  /** The task dialog while a task from Your tasks is open. */
  taskDialog?: ReactNode
}

export type HomeScreenViewProps = HomeScreenState & HomeScreenSlots

const PRIORITY_ICON: Record<PriorityItem['kind'], LucideIcon> = { deadline: CalendarClock, task: ListChecks }

function Section({ id, title, description, action, children, className }: { id: string; title: string; description?: string; action?: JSX.Element; children: ReactNode; className?: string }): JSX.Element {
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

function Priorities({ priorities, mine, links }: { priorities: HomePriority[]; mine: number; links: HomeLinks }): JSX.Element {
  return (
    <Section
      id="home-priorities"
      title="Today’s priorities"
      description={priorities.length ? `Overdue and due this week${mine ? `, yours first (${mine})` : ''}. Each opens its record.` : 'Overdue deadlines and tasks, and those due this week, appear here.'}
      action={
        <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={links.allDeadlines}>
          All deadlines
        </GlassButton>
      }
    >
      {priorities.length === 0 ? (
        <EmptyState size="sm" icon={CircleCheck} tone="success" title="Nothing pressing" body="Nothing is overdue and nothing falls due this week." />
      ) : (
        <ol className="flex flex-col gap-1.5" data-testid="home-priorities">
          {priorities.map(({ item: p, due, label }) => {
            const Icon = PRIORITY_ICON[p.kind]
            return (
              <li key={p.key}>
                <button type="button" onClick={() => links.priority(p)} aria-label={`Open: ${label}`} className="glass-sunken lift flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left">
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

function Figures({ s, manager, links }: { s: HomeSummary; manager: boolean; links: HomeLinks }): JSX.Element {
  const amlGaps = s.aml.noCheck + s.aml.overdue
  return (
    <section aria-label="The practice’s figures" className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="home-figures">
      <StatTile
        label={manager ? 'Live clients' : 'Your clients'}
        value={formatCount(s.clients.live)}
        hint={s.clients.noLonger ? `${formatCount(s.clients.noLonger)} no longer ${s.clients.noLonger === 1 ? 'a client' : 'clients'}` : 'Every one a current client'}
        icon={Users}
        onClick={links.clients}
      />
      <StatTile
        label="Overdue deadlines"
        value={formatCount(s.deadlines.overdue)}
        hint={s.deadlines.overdue ? (s.deadlines.mine.overdue ? `${formatCount(s.deadlines.mine.overdue)} of them yours` : 'None of them yours') : s.deadlines.dueToday ? `${formatCount(s.deadlines.dueToday)} due today` : 'Nothing overdue'}
        icon={CalendarClock}
        tone={s.deadlines.overdue ? 'danger' : 'success'}
        onClick={links.overdueDeadlines}
      />
      <StatTile
        label="Due in 30 days"
        value={formatCount(s.deadlines.dueIn30Days)}
        hint={`${formatCount(s.deadlines.dueThisWeek)} this week · ${formatCount(s.deadlines.mine.dueIn30Days)} yours`}
        icon={CalendarDays}
        tone={s.deadlines.dueThisWeek ? 'warning' : 'neutral'}
        onClick={links.deadlinesIn30Days}
      />
      <StatTile
        label="Your open tasks"
        value={formatCount(s.tasks.mine.open)}
        hint={s.tasks.mine.overdue ? `${formatCount(s.tasks.mine.overdue)} overdue · ${formatCount(s.tasks.mine.dueThisWeek)} due this week` : `${formatCount(s.tasks.mine.dueThisWeek)} due this week · ${formatCount(s.tasks.open)} in the practice`}
        icon={ListChecks}
        tone={s.tasks.mine.overdue ? 'danger' : 'neutral'}
        onClick={links.myTasks}
      />
      <StatTile label="Unbilled work" value={<Amount pence={s.money.unbilledWipPence} whole />} hint="Time and fees not yet on an invoice" icon={Hourglass} onClick={links.unbilledWork} />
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
        onClick={links.owed}
      />
      <StatTile
        label="AML gaps"
        value={formatCount(amlGaps)}
        hint={amlGaps ? `${formatCount(s.aml.noCheck)} no check · ${formatCount(s.aml.overdue)} review overdue${s.aml.dueSoon ? ` · ${formatCount(s.aml.dueSoon)} due soon` : ''}` : s.aml.dueSoon ? `${formatCount(s.aml.dueSoon)} reviews due soon` : 'Every live client checked'}
        icon={ShieldCheck}
        tone={amlGaps ? 'warning' : 'success'}
        onClick={links.aml}
      />
      <StatTile
        label="Engagement letters missing"
        value={formatCount(s.engagementGaps)}
        hint={s.engagementGaps ? `${plural(s.engagementGaps, 'live client')} with none on file` : 'Every live client has one on file'}
        icon={ClipboardList}
        tone={s.engagementGaps ? 'warning' : 'success'}
        onClick={links.engagementGaps}
      />
    </section>
  )
}

function MyTasks({ s, today, onOpen, links, taskDialog }: { s: HomeSummary; today: CivilDate; onOpen: (task: TaskRow) => void; links: HomeLinks; taskDialog: ReactNode }): JSX.Element {
  return (
    <Section
      id="home-tasks"
      title="Your tasks"
      description={s.tasks.mine.open ? `${plural(s.tasks.mine.open, 'open task')}${s.tasks.mine.overdue ? `, ${formatCount(s.tasks.mine.overdue)} overdue` : ''}. Tick one to mark it done.` : 'Tasks assigned to you, soonest first.'}
      action={
        <GlassButton size="sm" variant="ghost" icon={ArrowRight} iconPosition="end" onClick={links.myTasks}>
          All tasks
        </GlassButton>
      }
    >
      {s.myTasks.length === 0 ? (
        <EmptyState size="sm" icon={ListChecks} title="No open tasks for you" body="Tasks assigned to you appear here as they are added." />
      ) : (
        <TaskTable caption="Your open tasks" rows={s.myTasks} today={today} onOpen={onOpen} dense />
      )}
      {taskDialog}
    </Section>
  )
}

function RecentActivity({ items, links }: { items: ActivityItem[]; links: HomeLinks }): JSX.Element {
  return (
    <Section
      id="home-activity"
      title="Recent activity"
      description="The latest changes, by anyone."
      action={
        <GlassButton size="sm" variant="ghost" icon={Activity} onClick={links.activity}>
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
                      <button type="button" className="text-accent-text underline-offset-2 hover:underline focus-visible:underline" onClick={() => links.client(i.client!.id)}>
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
function StatusLine({ icon: Icon, tone, title, text, action, onAction }: { icon: LucideIcon; tone: StatusTone; title: string; text: string; action?: string; onAction?: () => void }): JSX.Element {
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

/** The Database line offers Security only when `links.security` is given (OD-3: managers and partners only). */
function Status({ status, links }: { status: HomeStatus; links: HomeLinks }): JSX.Element {
  const { licence, backup, database, issues } = status
  return (
    <Section id="home-status" title="This PC and the practice" description="The licence, backups, the database and the data issues.">
      <ul className="hairline divide-y">
        <StatusLine icon={KeyRound} tone={licence.tone} title="Licence" text={licence.text} action="Licence" onAction={links.licence} />
        {backup && <StatusLine icon={HardDrive} tone={backup.tone} title="Backups" text={backup.text} action="Backups" onAction={links.backups} />}
        <StatusLine icon={Database} tone={database.tone} title="Database" text={database.text} action={links.security ? 'Security' : undefined} onAction={links.security ?? undefined} />
        <StatusLine icon={TriangleAlert} tone={issues.tone} title="Data issues" text={issues.text} action="Data issues" onAction={links.issues} />
      </ul>
    </Section>
  )
}

function FirstDay({ partner, links, quickActions }: { partner: boolean; links: HomeLinks; quickActions: ReactNode }): JSX.Element {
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
            <GlassButton variant="primary" icon={FileSpreadsheet} onClick={links.importWorkbook}>
              Import the master workbook
            </GlassButton>
          )}
          {quickActions}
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
function DeadlinesByMonth({ months, chart, onOpenMonth }: { months: MonthBucket[]; chart: HomeChart; onOpenMonth: (bucket: MonthBucket) => void }): JSX.Element {
  const rows = months.map((m) => ({ key: m.month, label: m.label, overdue: m.overdue, due: m.due }))
  return (
    <div>
      <div className="mb-1 flex justify-end">
        <GlassButton size="sm" variant="ghost" icon={chart.asTable ? ChartColumn : Table2} onClick={chart.toggle} aria-pressed={chart.asTable} data-print="hide">
          {chart.asTable ? 'Show the chart' : 'Show as a table'}
        </GlassButton>
      </div>
      {chart.asTable ? (
        <table className="w-full text-[13px]">
          <caption className="sr-only">Open deadlines by month</caption>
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
            series={chart.series}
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

export function HomeScreenView({ header, firstDay, read, manager, partner, chart, openTask, links, quickActions, taskDialog }: HomeScreenViewProps): JSX.Element {
  return (
    <>
      <PageHeader title={header.title} eyebrow={header.eyebrow} subtitle={header.subtitle} icon={House} actions={!firstDay && quickActions} />
      {read.state === 'error' ? (
        <LoadProblem title="Home couldn’t be loaded" error={read.error} onRetry={read.retry} retrying={read.retrying} />
      ) : read.state === 'loading' ? (
        <HomeSkeleton />
      ) : read.summary.firstDay ? (
        <div className="flex flex-col gap-[var(--gap-section)]">
          <FirstDay partner={partner} links={links} quickActions={quickActions} />
          <Status status={read.status} links={links} />
        </div>
      ) : (
        <div className="flex flex-col gap-[var(--gap-section)]" data-testid="home">
          <Figures s={read.summary} manager={manager} links={links} />
          <div className="grid gap-[var(--gap-section)] xl:grid-cols-[3fr_2fr]">
            <Priorities priorities={read.priorities} mine={read.minePriorities} links={links} />
            <Section id="home-months" title="Deadlines by month" description="Open deadlines due in the next 12 months, by month. Choose a month to open it.">
              <DeadlinesByMonth months={read.summary.deadlinesByMonth} chart={chart} onOpenMonth={links.month} />
            </Section>
          </div>
          <div className="grid gap-[var(--gap-section)] xl:grid-cols-[3fr_2fr]">
            <MyTasks s={read.summary} today={read.summary.today} onOpen={openTask} links={links} taskDialog={taskDialog} />
            <div className="flex flex-col gap-[var(--gap-section)]">
              <RecentActivity items={read.summary.recentActivity} links={links} />
              <Status status={read.status} links={links} />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
