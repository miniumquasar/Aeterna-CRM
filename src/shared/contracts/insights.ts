/**
 * Home, activity, notifications and the calendar.
 * Owned by the insights domain (docs/DOMAINS.md).
 *
 * Every figure Home shows comes from the domain that owns it (the
 * open-deadline list, the receivables rule, the task list, the AML and
 * onboarding summaries), so it agrees with the screen it links to.
 */
import type { CivilDate } from '../domain/dates'
import type { ChannelSpec, ChannelTable } from '../ipc/spec'
import type { DeadlineRow, DeadlineSummary } from './compliance'
import type { LicenceState } from './licence'
import type { DatabaseHealth, StatusNotice } from './system'
import type { TaskRow, TaskSummary } from './work'

// ── Notifications ───────────────────────────────────────────────────────────

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'danger'
export type NotificationAudience = 'everyone' | 'managers' | 'partners'
export type NotificationDoneReason = 'dealt_with' | 'dismissed' | 'expired'

/** The kinds the insights domain raises itself. Other domains raise their own ('aml.reviewDue', 'comms.followUpDue', 'backup.failed', 'licence.reminder', 'people.joined'). */
export const INSIGHTS_KINDS = {
  deadlineDue: 'deadlines.due',
  deadlineOverdue: 'deadlines.overdue',
  deadlineSummary: 'deadlines.summary',
  taskDue: 'tasks.due',
  taskOverdue: 'tasks.overdue',
  taskSummary: 'tasks.summary'
} as const

/** The groups the list filters by; each kind belongs to one. */
export const NOTIFICATION_GROUPS = ['deadlines', 'tasks', 'followUps', 'aml', 'practice', 'people', 'other'] as const
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number]

export const NOTIFICATION_GROUP_LABELS: Record<NotificationGroup, string> = {
  deadlines: 'Deadlines',
  tasks: 'Tasks',
  followUps: 'Follow-ups',
  aml: 'AML',
  practice: 'Backups and licence',
  people: 'People',
  other: 'Other'
}

/** Which group a kind falls in: 'deadlines.overdue' → deadlines, 'backup.failed' → practice. */
export function notificationGroup(kind: string): NotificationGroup {
  const area = kind.split('.')[0]
  switch (area) {
    case 'deadlines':
      return 'deadlines'
    case 'tasks':
      return 'tasks'
    case 'comms':
      return 'followUps'
    case 'aml':
      return 'aml'
    case 'backup':
    case 'licence':
    case 'system':
      return 'practice'
    case 'people':
      return 'people'
    default:
      return 'other'
  }
}

export interface AppNotification {
  id: number
  kind: string
  group: NotificationGroup
  severity: NotificationSeverity
  title: string
  body: string | null
  client: { id: number; name: string; code: string } | null
  /** Where Open goes: a route id and its params, or null. */
  route: string | null
  routeParams: Record<string, string | number> | null
  /** Sent to one person (null) or to an audience. */
  audience: NotificationAudience | null
  createdAt: string
  readAt: string | null
  doneAt: string | null
  doneReason: NotificationDoneReason | null
}

export interface NotificationCounts {
  /** Not yet done. */
  open: number
  /** Open and not yet seen on the bell. */
  unread: number
  /** Open and marked danger. */
  urgent: number
}

export interface NotificationListQuery {
  /** 'open' (default) or 'done' (the last 90 days, most recently done first). */
  view?: 'open' | 'done'
  group?: NotificationGroup | null
  /** 1 to 500; default 200. */
  limit?: number
}

export interface NotificationIdsInput {
  /** Some by id, or every open one. */
  ids: number[] | 'all'
}

export interface NotificationRefreshResult extends NotificationCounts {
  /** Raised just now for the person asking. */
  created: AppNotification[]
  /** Marked done by the app because what they were about was dealt with. */
  resolved: number
}

/** The practice's settings (managers and partners change them) and the person's own. */
export interface NotificationSettings {
  practice: {
    /** Days ahead deadlines are announced (0 to 3650). */
    deadlineDays: number
    /** More new notices of a kind than this at once come as one summary (1 to 100). */
    summariseAbove: number
    /** Desktop notifications on the practice's PCs at all. */
    desktop: boolean
  }
  personal: {
    /** A toast in the corner when a notification arrives. */
    toasts: boolean
    /** Desktop notifications when AETERNA CRM isn't in front. */
    desktop: boolean
    /** Deadlines announced to this person (their own, and their clients'). */
    deadlines: boolean
    /** Tasks announced to this person on their due date. */
    tasks: boolean
  }
  canChangePractice: boolean
}

export interface NotificationSettingsInput {
  practice?: Partial<NotificationSettings['practice']>
  personal?: Partial<NotificationSettings['personal']>
}

export const DEADLINE_DAYS_CHOICES: ReadonlyArray<{ value: number; label: string }> = [
  { value: 7, label: '7 days ahead' },
  { value: 14, label: '14 days ahead' },
  { value: 30, label: '30 days ahead' },
  { value: 60, label: '60 days ahead' },
  { value: 90, label: '90 days ahead' }
]

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  practice: { deadlineDays: 30, summariseAbove: 5, desktop: true },
  personal: { toasts: true, desktop: true, deadlines: true, tasks: true },
  canChangePractice: false
}

// ── Home ────────────────────────────────────────────────────────────────────

export type PriorityKind = 'deadline' | 'task'

/** One of today's priorities: an overdue or soon-due deadline or task, opening its record. */
export interface PriorityItem {
  key: string
  kind: PriorityKind
  id: number
  /** 'Annual accounts' or the task's title. */
  title: string
  /** 'Year ending 31 Mar 2026' or the task's notes, trimmed. */
  detail: string | null
  client: { id: number; name: string; code: string } | null
  dueDate: CivilDate
  /** Below zero when overdue. */
  daysLeft: number
  /** The signed-in person's own. */
  mine: boolean
  assignee: { id: number; name: string } | null
  route: string
  routeParams: Record<string, string | number>
}

export interface MonthBucket {
  /** 'YYYY-MM'. */
  month: string
  /** 'Nov', or 'Nov 2027' when the year changes. */
  label: string
  /** Open deadlines due in the month and already past their date (only this month can have any). */
  overdue: number
  /** Open deadlines due in the month, still to come. */
  due: number
  /** Of the month's open deadlines, how many are the person's own. */
  mine: number
}

export interface ActivityItem {
  id: number
  /** ISO instant. */
  at: string
  who: string
  /** The app itself did it (a check, an automatic backup). */
  byApp: boolean
  action: string
  entity: string
  summary: string
  kind: ActivityKind
  client: { id: number; name: string; code: string } | null
}

export interface HomeSummary {
  today: CivilDate
  /** Not one client yet: Home walks the practice through its first steps. */
  firstDay: boolean
  clients: { live: number; noLonger: number; mine: number }
  deadlines: DeadlineSummary
  tasks: TaskSummary
  money: {
    owedPence: number
    overduePence: number
    overdueInvoices: number
    clientsOwing: number
    unbilledWipPence: number
  }
  aml: { noCheck: number; overdue: number; dueSoon: number }
  /** Live clients with no engagement letter recorded. */
  engagementGaps: number
  issues: { open: number; needFixing: number }
  followUps: { open: number; dueToday: number; overdue: number; mine: { open: number; dueToday: number; overdue: number } }
  /** Overdue and due within 7 days, the person's own first, soonest first. */
  priorities: PriorityItem[]
  /** Open tasks assigned to the person, soonest first (the first 8). */
  myTasks: TaskRow[]
  /** The next twelve months, starting with this one. */
  deadlinesByMonth: MonthBucket[]
  /** The newest entries in the audit log the person may see. */
  recentActivity: ActivityItem[]
  notifications: NotificationCounts
  licence: { state: LicenceState; readOnly: boolean; validUntil: CivilDate | null; daysRemaining: number; licensedTo: string | null; remind: boolean } | null
  /** Partners and managers only; null for staff. */
  backup: { available: boolean; lastBackupAt: string | null; nextDue: string | null; problem: string | null; automatic: boolean } | null
  health: { health: DatabaseHealth; message: string | null }
}

// ── Activity → Today ────────────────────────────────────────────────────────

export const ACTIVITY_KINDS = ['clients', 'compliance', 'aml', 'work', 'money', 'communications', 'documents', 'people', 'settings', 'system', 'imports', 'other'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  clients: 'Clients',
  compliance: 'Deadlines and filings',
  aml: 'AML and issues',
  work: 'Tasks and work',
  money: 'Billing',
  communications: 'Communications',
  documents: 'Documents',
  people: 'People',
  settings: 'Settings',
  system: 'Backups and security',
  imports: 'Imports',
  other: 'Other'
}

export interface ActivityDayQuery {
  /** Default today. */
  day?: CivilDate
  /** 'everyone' (default; staff see their own and their clients') or 'me'. */
  who?: 'everyone' | 'me'
}

export interface ActivityDay {
  day: CivilDate
  /** Newest first; the latest 500. */
  items: ActivityItem[]
  /** Every entry of the day, by kind (the list may be cut short; these never are). */
  counts: Partial<Record<ActivityKind, number>>
  total: number
  truncated: boolean
}

export type HealthTone = 'ok' | 'attention' | 'problem' | 'off'

export interface HealthTile {
  tone: HealthTone
  /** A whole sentence. */
  text: string
}

export interface ActivityHealth {
  database: HealthTile & { health: DatabaseHealth; freeBytes: number | null }
  licence: HealthTile & { state: LicenceState | null }
  /** Partners and managers only. */
  backups: (HealthTile & { lastAt: string | null; nextDue: string | null }) | null
  notices: StatusNotice[]
  notifications: NotificationCounts
  checkedAt: string
}

// ── Calendar ────────────────────────────────────────────────────────────────

export interface CalendarRangeQuery {
  /** Inclusive, 'YYYY-MM-DD'; at most 62 days apart. */
  from: CivilDate
  to: CivilDate
}

export interface CalendarRange {
  from: CivilDate
  to: CivilDate
  today: CivilDate
  /** Open deadlines due in the range (from the open-deadline list). */
  deadlines: DeadlineRow[]
  /** Open tasks due in the range (from the task list). */
  tasks: TaskRow[]
}

// ── The contract ────────────────────────────────────────────────────────────

export interface InsightsContract {
  'home.summary': ChannelSpec<void, HomeSummary>

  'activity.day': ChannelSpec<ActivityDayQuery | undefined, ActivityDay>
  'activity.health': ChannelSpec<void, ActivityHealth>

  'notifications.list': ChannelSpec<NotificationListQuery | undefined, AppNotification[]>
  'notifications.count': ChannelSpec<void, NotificationCounts>
  /** Brings the list up to date now (opening the bell), rather than at the next check. */
  'notifications.refresh': ChannelSpec<void, NotificationRefreshResult>
  /** Every open notification counts as seen on the bell. */
  'notifications.markRead': ChannelSpec<void, NotificationCounts>
  'notifications.markDone': ChannelSpec<NotificationIdsInput, { done: number } & NotificationCounts>
  'notifications.reopen': ChannelSpec<{ id: number }, AppNotification>
  'notifications.settings': ChannelSpec<void, NotificationSettings>
  'notifications.saveSettings': ChannelSpec<NotificationSettingsInput, NotificationSettings>

  'calendar.range': ChannelSpec<CalendarRangeQuery, CalendarRange>
}

export const insightsChannels = {
  'home.summary': { kind: 'read' },

  'activity.day': { kind: 'read' },
  'activity.health': { kind: 'read' },

  'notifications.list': { kind: 'read' },
  'notifications.count': { kind: 'read' },
  // Working through one's own notifications changes no practice record: it stays open while
  // read-only and out of the audit log, like this PC's preferences.
  'notifications.refresh': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'notifications.markRead': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'notifications.markDone': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'notifications.reopen': { kind: 'write', allowWhenReadOnly: true, audited: false },
  'notifications.settings': { kind: 'read' },
  'notifications.saveSettings': { kind: 'write', allowWhenReadOnly: true },

  'calendar.range': { kind: 'read' }
} as const satisfies ChannelTable<InsightsContract>
