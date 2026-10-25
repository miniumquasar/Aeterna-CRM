/**
 * Compliance → Deadlines, the parts that are plain data: which deadlines a
 * choice of filters shows, grouped by person, the figures above the list and
 * the CSV. No React, so tests/renderer/deadlines.test.ts checks them.
 */
import type { FilingStatus, ObligationType, OpenDeadline } from '@shared/types'
import { OBLIGATION_LABELS } from '@shared/types'
import type { DeadlineWindow } from '../data/target'

/** Whose deadlines: everyone's, nobody's, or one person's (by name). */
export type Whose = { kind: 'everyone' } | { kind: 'nobody' } | { kind: 'person'; name: string }

export interface DeadlineFilters {
  window: DeadlineWindow
  whose: Whose
  obligation: ObligationType | 'all'
}

export const WINDOWS: ReadonlyArray<{ value: DeadlineWindow; label: string }> = [
  { value: 'overdue', label: 'Overdue only' },
  { value: '7', label: 'Overdue and the next 7 days' },
  { value: '30', label: 'Overdue and the next 30 days' },
  { value: '90', label: 'Overdue and the next 90 days' },
  { value: '365', label: 'Overdue and the next 12 months' }
]

export const STATUS_LABELS: Record<FilingStatus, string> = {
  not_started: 'Not started',
  information_requested: 'Information requested',
  records_received: 'Records received',
  in_progress: 'In progress',
  awaiting_approval: 'Awaiting approval',
  filed: 'Filed',
  not_applicable: 'Not applicable',
  unknown: 'Status not known'
}

const sameName = (a: string | null, b: string): boolean => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase()

/** The deadlines the filters show (the list arrives with every open deadline in the next 12 months). */
export function filterDeadlines(rows: readonly OpenDeadline[], f: DeadlineFilters): OpenDeadline[] {
  const limit = f.window === 'overdue' ? -1 : Number(f.window)
  return rows.filter(
    (d) =>
      d.days <= limit &&
      (f.obligation === 'all' || d.obligation === f.obligation) &&
      (f.whose.kind === 'everyone' || (f.whose.kind === 'nobody' ? d.person === null : sameName(d.person, f.whose.name)))
  )
}

/** The figures above the list, for whoever and whatever kind is chosen. */
export function summary(rows: readonly OpenDeadline[]): { overdue: number; week: number; month: number } {
  return {
    overdue: rows.filter((d) => d.days < 0).length,
    week: rows.filter((d) => d.days >= 0 && d.days <= 7).length,
    month: rows.filter((d) => d.days >= 0 && d.days <= 30).length
  }
}

export interface PersonGroup {
  /** The person's name; null for nobody. */
  person: string | null
  rows: OpenDeadline[]
  overdue: number
}

/** One group per person, in name order; you first, nobody last. */
export function groupByPerson(rows: readonly OpenDeadline[], me: string | null): PersonGroup[] {
  const groups = new Map<string, PersonGroup>()
  for (const d of rows) {
    const key = (d.person ?? '').trim().toLowerCase()
    const g = groups.get(key) ?? { person: d.person, rows: [], overdue: 0 }
    g.rows.push(d)
    if (d.days < 0) g.overdue += 1
    groups.set(key, g)
  }
  const rank = (g: PersonGroup): number => (g.person === null ? 2 : me && sameName(g.person, me) ? 0 : 1)
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || (a.person ?? '').localeCompare(b.person ?? '', 'en-GB'))
}

/** Everyone the list mentions, for the "Whose" choice: each name once, as first written. */
export function peopleIn(rows: readonly OpenDeadline[]): string[] {
  const names = new Map<string, string>()
  for (const d of rows) {
    const name = d.person?.trim()
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name)
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'en-GB'))
}

/** "Annual accounts · period to 31 Dec 2025", "Self assessment · 2025-26". */
export function whatText(d: OpenDeadline, day: (iso: string) => string): string {
  const label = OBLIGATION_LABELS[d.obligation] ?? d.obligation
  if (d.period_end && /^\d{4}-\d{2}-\d{2}/.test(d.period_end)) return `${label} · period to ${day(d.period_end.slice(0, 10))}`
  if (d.tax_year) return `${label} · ${d.tax_year}`
  return label
}

/** "12 days overdue", "Due today", "In 5 days". */
export function dueText(days: number): { text: string; tone: 'late' | 'soon' | 'quiet' } {
  if (days < 0) return { text: `${-days} day${days === -1 ? '' : 's'} overdue`, tone: 'late' }
  if (days === 0) return { text: 'Due today', tone: 'soon' }
  return { text: `In ${days} day${days === 1 ? '' : 's'}`, tone: days <= 7 ? 'soon' : 'quiet' }
}

/** The rows for the CSV, in the order shown. */
export function csvRows(rows: readonly OpenDeadline[]): { header: string[]; rows: unknown[][] } {
  return {
    header: ['Due date', 'Days', 'Client code', 'Client', 'Deadline', 'Period end', 'Tax year', 'Status', 'With'],
    rows: rows.map((d) => [
      d.due_date, d.days, d.client_ref ?? '', d.client_name, OBLIGATION_LABELS[d.obligation] ?? d.obligation,
      d.period_end ?? '', d.tax_year ?? '', d.status ? STATUS_LABELS[d.status] : 'Date from the client record', d.person ?? 'Nobody'
    ])
  }
}
