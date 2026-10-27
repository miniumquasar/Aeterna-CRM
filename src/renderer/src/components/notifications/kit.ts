/**
 * What the notification screens share: opening where a notification points,
 * the icon and words for each group, grouping a list by day, and the store
 * behind the bell (its counts and whether its panel is open).
 */
import { create } from 'zustand'
import { Bell, CalendarClock, DatabaseBackup, ListChecks, PhoneCall, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { NOTIFICATION_GROUP_LABELS, type AppNotification, type NotificationCounts, type NotificationGroup, type NotificationSeverity } from '@shared/contracts/insights'
import { formatInstant, instantToLondonDate, todayInLondon, daysBetween } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { isRouteId } from '../../navigation/routes'
import { navigate } from '../../stores/router'

export const NOTIFICATION_QUERIES: readonly Channel[] = ['notifications.list', 'notifications.count', 'home.summary', 'activity.health']

export const GROUP_ICONS: Record<NotificationGroup, LucideIcon> = {
  deadlines: CalendarClock,
  tasks: ListChecks,
  followUps: PhoneCall,
  aml: ShieldCheck,
  practice: DatabaseBackup,
  people: UserRound,
  other: Bell
}

export const groupLabel = (group: NotificationGroup): string => NOTIFICATION_GROUP_LABELS[group]

/** The words a screen reader hears before the title. */
export const SEVERITY_WORDS: Record<NotificationSeverity, string> = { danger: 'Urgent: ', warning: 'Soon: ', info: '', success: '' }

/** The thin bar down a notification's edge. */
export const SEVERITY_BAR: Record<NotificationSeverity, string> = { danger: 'bg-danger', warning: 'bg-warning', info: 'bg-info', success: 'bg-success' }

/** Goes where a notification points; false when it points nowhere. */
export function openNotification(n: Pick<AppNotification, 'route' | 'routeParams'>): boolean {
  if (!n.route || !isRouteId(n.route)) return false
  navigate(n.route, n.routeParams ?? {})
  return true
}

/** 'Today', 'Yesterday', or the date, for grouping by when something happened. */
export function dayLabel(instant: string, now: Date = new Date()): string {
  const day = instantToLondonDate(instant)
  const days = daysBetween(day, todayInLondon(now))
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : formatInstant(instant, { time: false })
}

/**
 * The list in groups, each heading once. Open: the urgent ones first, then
 * the rest by the day they came, newest first. Done: by the day they were done.
 */
export function groupNotifications(items: readonly AppNotification[], view: 'open' | 'done', now: Date = new Date()): Array<{ label: string; items: AppNotification[] }> {
  const out: Array<{ label: string; items: AppNotification[] }> = []
  const urgent = view === 'open' ? items.filter((n) => n.severity === 'danger') : []
  if (urgent.length) out.push({ label: 'Urgent', items: urgent })
  const byDay = new Map<string, AppNotification[]>()
  for (const n of items) {
    if (view === 'open' && n.severity === 'danger') continue
    const label = dayLabel(view === 'open' ? n.createdAt : (n.doneAt ?? n.createdAt), now)
    const list = byDay.get(label)
    if (list) list.push(n)
    else byDay.set(label, [n])
  }
  for (const [label, list] of byDay) out.push({ label, items: list })
  return out
}

/** 'Nothing needs your attention' / '3 need attention, 1 urgent'. */
export function countWords(c: NotificationCounts | null | undefined): string {
  if (!c || c.open === 0) return 'Nothing needs your attention'
  return `${c.open} need${c.open === 1 ? 's' : ''} attention${c.urgent ? `, ${c.urgent} urgent` : ''}`
}

interface BellState {
  counts: NotificationCounts | null
  panelOpen: boolean
  setCounts(counts: NotificationCounts): void
  setPanelOpen(open: boolean): void
}

export const useBellStore = create<BellState>((set) => ({
  counts: null,
  panelOpen: false,
  setCounts: (counts) => set({ counts }),
  setPanelOpen: (panelOpen) => set({ panelOpen })
}))
