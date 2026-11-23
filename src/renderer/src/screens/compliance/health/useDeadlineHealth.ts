/**
 * Compliance → Deadlines → Health check: state and actions (C6.18b; 07 §24
 * item 15, §29.2, §29.3, §29.7). Managers and partners open it from the
 * Deadlines header; staff don't see the entry (main refuses them too). It
 * reads `deadlines.health` only while the panel is open, and turns what comes
 * back into lines the panel draws: each check under its section, its count in
 * words, its breakdown, and a link to the Deadlines list filtered as near to
 * the check as the list's filters reach (the kind of return, the due window).
 * The counts never name a client. Nothing here can change data: a link only
 * sets the list's filters and closes the panel. DeadlineHealthView.tsx draws
 * what this returns.
 *
 *   const health = useDeadlineHealth()
 *   if (health.available) health.show()
 */
import { useState } from 'react'
import {
  DEADLINE_HEALTH_SECTIONS,
  DEADLINE_HEALTH_SECTION_LABELS,
  type DeadlineHealth,
  type DeadlineHealthCheck,
  type DeadlineHealthCheckId,
  type DeadlineHealthPart,
  type DeadlineHealthSection,
  type DeadlineHealthUnit,
  type DueBucket,
  type DueWindow
} from '@shared/contracts/compliance'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { roleAtLeast } from '@shared/domain/roles'
import type { BadgeTone } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { formatCount, formatDate, formatDateTime } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { useDeadlinesState } from '../deadlinesState'

/** Where a link takes the Deadlines list: open deadlines, of a kind, in a due window. */
export interface HealthLink {
  kind: DeadlineKind | null
  due: DueWindow
  /** The link's words ("Open the VAT return deadlines"). */
  label: string
}

export interface HealthPartLine {
  label: string
  count: string
  link: HealthLink | null
}

export interface HealthCheckLine {
  id: DeadlineHealthCheckId
  title: string
  /** The count in words ("3 clients"). */
  count: string
  /** Nothing to put right ('success'), something to look at ('warning'), or a count that only describes ('neutral'). */
  tone: BadgeTone
  /** The badge's word for the tone. */
  status: string
  parts: HealthPartLine[]
  link: HealthLink | null
}

export interface HealthSectionLine {
  id: DeadlineHealthSection
  label: string
  checks: HealthCheckLine[]
}

export interface HealthCoverageLine {
  /** "312 live clients give deadlines". */
  clients: string
  /** Clients with a kind that has neither a latest nor a next period nor a reason: the pass is 0. */
  unexplained: number
  unexplainedText: string
  reasons: Array<{ text: string; count: string }>
}

export interface HealthBackgroundLine {
  text: string
  late: boolean
}

export type DeadlineHealthPanel =
  | { state: 'loading' }
  | { state: 'error'; error: unknown; retry: () => void; retrying: boolean }
  | {
      state: 'ready'
      /** "Counts for 22 Nov 2026". */
      asOf: string
      sections: HealthSectionLine[]
      coverage: HealthCoverageLine
      background: HealthBackgroundLine
      refresh: () => void
      refreshing: boolean
    }

export interface DeadlineHealthState {
  /** Managers and partners: staff don't see the entry. */
  available: boolean
  open: boolean
  show: () => void
  close: () => void
  panel: DeadlineHealthPanel
  /** Sets the Deadlines list's filters to the link's and closes the panel. */
  follow: (link: HealthLink) => void
}

const UNIT_WORDS: Record<DeadlineHealthUnit, [string, string]> = {
  clients: ['client', 'clients'],
  deadlines: ['deadline', 'deadlines'],
  pairs: ['pair', 'pairs'],
  schemes: ['PAYE scheme', 'PAYE schemes'],
  vat_numbers: ['VAT number', 'VAT numbers'],
  periods: ['period of account', 'periods of account'],
  hours: ['hour', 'hours']
}

const BUCKET_WORDS: Record<DueBucket, string> = { overdue: 'Overdue', next_30_days: 'Due in the next 30 days', next_90_days: 'Due in 31 to 90 days', later: 'Due later' }

/** The due window nearest each bucket; the list shows everything due up to its end. */
const BUCKET_WINDOW: Record<DueBucket, DueWindow> = { overdue: 'overdue', next_30_days: 'month', next_90_days: 'quarter', later: 'all' }

const ORIGIN_WORDS: Record<NonNullable<DeadlineHealthPart['origin']>, string> = { generated: 'Worked out by the rules', imported: 'From the workbook import', manual: 'Added by hand' }

/** The kind of return each check is about, where it is about one; the list can't filter by client, so the link opens that kind's deadlines. */
const CHECK_KIND: Partial<Record<DeadlineHealthCheckId, DeadlineKind>> = {
  H1: 'vat_return',
  H2: 'vat_return',
  H2b: 'vat_return',
  H3: 'vat_return',
  H4: 'vat_return',
  year_end_missing: 'accounts',
  cs_off_cycle: 'confirmation_statement',
  sa_no_route: 'self_assessment',
  paye_gives_nothing: 'payroll_year_end',
  ct_without_service: 'ct600',
  vat_period_month_out: 'vat_return',
  H14: 'accounts',
  vat_no_valid_vrn: 'vat_return',
  vat_number_shared: 'vat_return',
  mtd_no_nino: 'mtd_update',
  vat_no_registration_date: 'vat_return',
  mtd_no_postcode: 'mtd_update'
}

/** Checks whose count describes the deadlines rather than a fault (H5). */
const DESCRIPTIVE: ReadonlySet<DeadlineHealthCheckId> = new Set(['H5'])

/** Checks with nothing in the list to open (the background check's hours). */
const NO_LINK: ReadonlySet<DeadlineHealthCheckId> = new Set(['deadline_check_late'])

export function countWords(n: number, unit: DeadlineHealthUnit): string {
  const [one, many] = UNIT_WORDS[unit]
  return `${formatCount(n)} ${n === 1 ? one : many}`
}

function kindLink(kind: DeadlineKind | null, due: DueWindow = 'all'): HealthLink {
  const what = kind ? `${DEADLINE_KIND_INFO[kind].label} deadlines` : 'deadlines'
  return { kind, due, label: due === 'overdue' ? `Open the overdue ${what}` : `Open the ${what}` }
}

function partLine(part: DeadlineHealthPart, unit: DeadlineHealthUnit): HealthPartLine {
  const words = [
    part.kind ? DEADLINE_KIND_INFO[part.kind].label : null,
    part.origin ? ORIGIN_WORDS[part.origin] : null,
    part.bucket ? BUCKET_WORDS[part.bucket] : null,
    part.text !== undefined ? `Written as “${part.text}”` : null
  ].filter((w): w is string => w !== null)
  const filterable = part.count > 0 && (part.kind !== undefined || part.bucket !== undefined) && part.origin === undefined
  return {
    label: words.join(' · ') || 'Other',
    count: countWords(part.count, unit),
    link: filterable ? kindLink(part.kind ?? null, part.bucket ? BUCKET_WINDOW[part.bucket] : 'all') : null
  }
}

export function checkLine(check: DeadlineHealthCheck): HealthCheckLine {
  const descriptive = DESCRIPTIVE.has(check.id)
  const clear = check.count === 0
  return {
    id: check.id,
    title: check.title,
    count: countWords(check.count, check.unit),
    tone: descriptive ? 'neutral' : clear ? 'success' : 'warning',
    status: descriptive ? 'Count' : clear ? 'None' : 'Look at',
    parts: check.parts.map((p) => partLine(p, check.unit)),
    link: clear || NO_LINK.has(check.id) ? null : kindLink(CHECK_KIND[check.id] ?? null)
  }
}

export function healthSections(health: DeadlineHealth): HealthSectionLine[] {
  return DEADLINE_HEALTH_SECTIONS.map((id) => ({
    id,
    label: DEADLINE_HEALTH_SECTION_LABELS[id],
    checks: health.checks.filter((c) => c.section === id).map(checkLine)
  })).filter((s) => s.checks.length > 0)
}

export function coverageLine(health: DeadlineHealth): HealthCoverageLine {
  const c = health.coverage
  return {
    clients: `${countWords(c.clients, 'clients')} ${c.clients === 1 ? 'gives' : 'give'} deadlines`,
    unexplained: c.unexplained,
    unexplainedText:
      c.unexplained === 0
        ? 'Every one has its latest and next period of each kind, or a stated reason'
        : `${countWords(c.unexplained, 'clients')} with a kind that has neither a latest nor a next period, and no reason`,
    reasons: c.reasons.map((r) => ({ text: r.text, count: countWords(r.count, 'clients') }))
  }
}

export function backgroundLine(health: DeadlineHealth): HealthBackgroundLine {
  const run = health.backgroundCheck
  return {
    text: run.lastRunAt ? `The background deadline check last finished ${formatDateTime(run.lastRunAt)}` : 'The background deadline check hasn’t finished yet',
    late: run.late
  }
}

export function useDeadlineHealth(): DeadlineHealthState {
  const actor = useActor()
  const available = roleAtLeast(actor?.role, 'manager')
  const [open, setOpen] = useState(false)
  const health = useApiQuery('deadlines.health', undefined, { enabled: available && open })
  const close = (): void => setOpen(false)

  let panel: DeadlineHealthPanel
  if (health.data) {
    const data = health.data
    panel = {
      state: 'ready',
      asOf: `Counts for ${formatDate(data.today)}`,
      sections: healthSections(data),
      coverage: coverageLine(data),
      background: backgroundLine(data),
      refresh: () => void health.refetch(),
      refreshing: health.isFetching
    }
  } else if (health.isError) {
    panel = { state: 'error', error: health.error, retry: () => void health.refetch(), retrying: health.isFetching }
  } else {
    panel = { state: 'loading' }
  }

  return {
    available,
    open: available && open,
    show: () => setOpen(true),
    close,
    panel,
    follow: (link) => {
      useDeadlinesState.getState().set({ view: 'open', due: link.due, kind: link.kind, assignee: null, search: '' })
      close()
    }
  }
}
