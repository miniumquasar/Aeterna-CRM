/**
 * Home: state and actions for HomeScreenView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the insights domain.
 *
 * The channel: `home.summary`, kept for ten seconds and read again on every
 * opening and every five minutes, and again on `notifications.changed`,
 * `backup.changed` and `system.statusChanged` and when a task opened from
 * Your tasks is closed (each invalidating through HOME_SUMMARY_QUERIES).
 * Every figure comes from the domain that owns it, through home.summary, so
 * it agrees with the screen it links to.
 *
 * It also holds the greeting, which follows the clock while the screen stays
 * open, the date above it and the line under it; what the person's role
 * opens (the whole practice's figures for managers and partners, the
 * workbook import for partners, Security on the Database line for the roles
 * its route admits, OD-3); the priorities' due words; the status lines'
 * tones and words; whether the deadlines by month show as the chart or the
 * table, with the chart's colours from the theme; the task open from Your
 * tasks; and where every figure, line and button goes, so the view never
 * reaches the router.
 *
 *   const home = useHomeScreen()
 *   <HomeScreenView {...home} quickActions={<QuickActions />} taskDialog={home.task && <TaskDialog task={home.task} onClose={home.closeTask} showClientLink />} />
 */
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { HomeSummary, MonthBucket, PriorityItem } from '@shared/contracts/insights'
import type { TaskRow } from '@shared/contracts/work'
import { MONTHS_LONG, dayOfWeek, daysBetween, formatCivilDate, instantToLondonDate, londonDateTime, parseCivilDate, type CivilDate } from '@shared/domain/dates'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import type { StackedSeries } from '@renderer/components/charts'
import type { BadgeTone } from '@renderer/components/ui'
import { useApiEvent, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { formatCount, formatRelative, plural } from '@renderer/lib/format'
import { ROUTE_BY_ID } from '@renderer/navigation/routes'
import { navigate } from '@renderer/stores/router'
import { useActor, useAuthStatus } from '@renderer/stores/session'
import { useTheme } from '@renderer/theme'

/** What to read again when the notifications, the backups or the start-up notices change, or a task from Your tasks closes. */
export const HOME_SUMMARY_QUERIES: readonly Channel[] = ['home.summary']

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

/** A priority's badge: how far off it falls due, and its tone. */
export interface DueWords {
  label: string
  tone: BadgeTone
}

function dueWords(daysLeft: number): DueWords {
  if (daysLeft < 0) return { label: daysLeft === -1 ? '1 day overdue' : `${formatCount(-daysLeft)} days overdue`, tone: 'danger' }
  if (daysLeft === 0) return { label: 'Due today', tone: 'warning' }
  if (daysLeft === 1) return { label: 'Due tomorrow', tone: 'warning' }
  return { label: `Due in ${daysLeft} days`, tone: 'info' }
}

/** One of today's priorities, with its badge and the words its button is read by. */
export interface HomePriority {
  item: PriorityItem
  due: DueWords
  /** 'VAT return for Alder Bakeries Ltd, 3 days overdue' (the button reads 'Open: …'). */
  label: string
}

/** A status line's state: working, needs a look, or needs attention now. */
export type StatusTone = 'ok' | 'attention' | 'problem'

export interface StatusWords {
  tone: StatusTone
  text: string
}

/** This PC and the practice: the licence, the backups (partners and managers only), the database and the data issues. */
export interface HomeStatus {
  licence: StatusWords
  /** Null for staff, who aren't shown the backups. */
  backup: StatusWords | null
  database: StatusWords
  issues: StatusWords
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

function homeStatus(s: HomeSummary): HomeStatus {
  const l = s.licence
  const licence: StatusWords = !l
    ? { tone: 'attention', text: 'The licence couldn’t be read.' }
    : {
        tone: l.readOnly || l.state === 'grace' ? 'problem' : l.remind ? 'attention' : 'ok',
        text: l.readOnly
          ? `Read-only: ${l.state === 'trial_expired' ? 'the free trial has ended' : 'the licence has ended'}. Enter a key to make changes.`
          : l.state === 'grace'
            ? `The licence ended on ${formatCivilDate(l.validUntil)}. Enter a renewal key soon.`
            : l.state === 'trial'
              ? `Free trial, ${plural(l.daysRemaining, 'day')} left (until ${formatCivilDate(l.validUntil)}).`
              : `Licensed${l.licensedTo ? ` to ${l.licensedTo}` : ''} until ${formatCivilDate(l.validUntil)}${l.remind ? ` (${plural(l.daysRemaining, 'day')} left)` : ''}.`
      }
  const b = s.backup
  const backup: StatusWords | null = !b
    ? null
    : {
        tone: b.problem ? 'problem' : !b.lastBackupAt ? 'attention' : daysBetween(instantToLondonDate(b.lastBackupAt), s.today) > 7 ? 'attention' : 'ok',
        text: b.problem ? b.problem : b.lastBackupAt ? `Last backup ${formatRelative(b.lastBackupAt)}.${b.automatic ? '' : ' Automatic backups are off.'}` : 'No backup has been made yet.'
      }
  const h = s.health
  return {
    licence,
    backup,
    database: { tone: h.health === 'ok' ? 'ok' : h.health === 'low_space' ? 'attention' : 'problem', text: h.message ?? 'Encrypted and saved on this PC.' },
    issues: { tone: s.issues.needFixing ? 'attention' : 'ok', text: issuesText(s.issues) }
  }
}

/** The summary: being read, the problem with Try again (only while there is no summary to show), or as read. */
export type HomeRead =
  | { state: 'loading' }
  | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean }
  | {
      state: 'ready'
      summary: HomeSummary
      /** Overdue and due this week, yours first, as home.summary ordered them. */
      priorities: HomePriority[]
      /** How many of the priorities are the person's own. */
      minePriorities: number
      status: HomeStatus
    }

/** The page header's words. */
export interface HomeHeader {
  /** 'Good morning, Pat'. */
  title: string
  /** Today's date, written out. */
  eyebrow: string
  /** What today holds, or the practice's day at a glance while the summary is read. */
  subtitle: string
}

/** Open deadlines by month: the chart or, for anyone who prefers them written down, the same figures as a table. */
export interface HomeChart {
  asTable: boolean
  toggle: () => void
  /** Overdue (the danger token, counted against this month) under due (the theme's first chart colour). */
  series: StackedSeries[]
}

/** Where each figure, line and button goes. */
export interface HomeLinks {
  /** Today's priorities' All deadlines: those due this week. */
  allDeadlines: () => void
  /** A priority's own record. */
  priority: (p: PriorityItem) => void
  /** The figures, each to the screen it comes from. Live clients for managers and partners; staff's own clients otherwise. */
  clients: () => void
  overdueDeadlines: () => void
  deadlinesIn30Days: () => void
  /** Your open tasks, from its figure and Your tasks' All tasks. */
  myTasks: () => void
  unbilledWork: () => void
  owed: () => void
  aml: () => void
  engagementGaps: () => void
  /** A month of the deadlines by month, on the calendar. */
  month: (bucket: MonthBucket) => void
  /** Recent activity's Activity, and the client a change was about. */
  activity: () => void
  client: (clientId: number) => void
  /** The status lines' buttons. */
  licence: () => void
  backups: () => void
  /** Null when the person's role can't open Security (OD-3: managers and partners only), so the Database line offers nothing. */
  security: (() => void) | null
  issues: () => void
  /** The first day's Import the master workbook (partners). */
  importWorkbook: () => void
}

export interface HomeScreenState {
  header: HomeHeader
  /** Not one client yet: Home walks the practice through its first steps, and the quick actions move from the header into the walk-through. */
  firstDay: boolean
  read: HomeRead
  /** Partners and managers see the whole practice's figures; staff their own clients'. */
  manager: boolean
  /** Partners import the master workbook. */
  partner: boolean
  chart: HomeChart
  /** The task opened from Your tasks, or null. */
  task: TaskRow | null
  openTask: (task: TaskRow) => void
  /** Closes the task and reads the summary again. */
  closeTask: () => void
  links: HomeLinks
}

export function useHomeScreen(): HomeScreenState {
  const actor = useActor()
  const auth = useAuthStatus()
  const manager = roleAtLeast(actor?.role, 'manager')
  const partner = roleAtLeast(actor?.role, 'partner')
  const security = roleAtLeast(actor?.role, ROUTE_BY_ID.security.minRole)
  const qc = useQueryClient()
  const summary = useApiQuery('home.summary', undefined, { staleTime: 10_000, refetchOnMount: 'always', refetchInterval: 5 * 60_000 })
  const invalidate = (): void => {
    for (const key of HOME_SUMMARY_QUERIES) void qc.invalidateQueries({ queryKey: [key] })
  }
  useApiEvent('notifications.changed', invalidate)
  useApiEvent('backup.changed', invalidate)
  useApiEvent('system.statusChanged', invalidate)
  // The greeting follows the clock while the screen stays open.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(tick)
  }, [])
  const [asTable, setAsTable] = useState(false)
  const [task, setTask] = useState<TaskRow | null>(null)
  const { tokens } = useTheme()

  const s = summary.data
  const firstName = actor?.name.trim().split(/\s+/)[0] ?? ''
  const firm = auth.data?.firmName
  const read: HomeRead = s
    ? {
        state: 'ready',
        summary: s,
        priorities: s.priorities.map((p) => {
          const due = dueWords(p.daysLeft)
          return { item: p, due, label: `${p.title}${p.client ? ` for ${p.client.name}` : ''}, ${due.label.toLowerCase()}` }
        }),
        minePriorities: s.priorities.filter((p) => p.mine).length,
        status: homeStatus(s)
      }
    : summary.isError
      ? { state: 'error', error: summary.error, retry: () => void summary.refetch(), retrying: summary.isFetching }
      : { state: 'loading' }

  return {
    header: {
      title: `${greetingFor(now)}${firstName ? `, ${firstName}` : ''}`,
      eyebrow: s ? longDate(s.today) : longDate(londonDateTime(now).date),
      subtitle: s ? dayWords(s) : firm ? `${firm}’s day at a glance.` : 'Your day at a glance.'
    },
    firstDay: s?.firstDay === true,
    read,
    manager,
    partner,
    chart: {
      asTable,
      toggle: () => setAsTable((v) => !v),
      series: [
        { key: 'overdue', label: 'Overdue (counted against this month)', colour: tokens.danger },
        { key: 'due', label: 'Due in the month', colour: tokens.chart[0] }
      ]
    },
    task,
    openTask: setTask,
    closeTask: () => {
      setTask(null)
      invalidate()
    },
    links: {
      allDeadlines: () => navigate('deadlines', { due: 'week' }),
      priority: (p) => navigate(p.route as never, p.routeParams),
      clients: () => navigate('clients', manager ? {} : { assignee: 'me' }),
      overdueDeadlines: () => navigate('deadlines', { due: 'overdue' }),
      deadlinesIn30Days: () => navigate('deadlines', { due: 'month' }),
      myTasks: () => navigate('tasks', { assignee: 'me' }),
      unbilledWork: () => navigate('wip'),
      owed: () => navigate('billing', { tab: 'owed' }),
      aml: () => navigate('aml'),
      engagementGaps: () => navigate('onboardingGaps'),
      month: (bucket) => navigate('calendar', { month: bucket.month }),
      activity: () => navigate('activity'),
      client: (clientId) => navigate('clientFile', { clientId }),
      licence: () => navigate('licence'),
      backups: () => navigate('settings', { section: 'backups' }),
      security: security ? () => navigate('security') : null,
      issues: () => navigate('issues'),
      importWorkbook: () => navigate('import')
    }
  }
}
