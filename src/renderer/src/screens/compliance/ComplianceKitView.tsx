/**
 * The compliance kit's drawn pieces: the status pill, the due date with how
 * far off it is, the deadline's name, and a filter chip with its count.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): each takes what
 * it shows as props; the kit's state and actions are in useComplianceKit.ts,
 * and kit.tsx re-exports both. Owned by the compliance domain.
 */
import type { ReactNode } from 'react'
import type { CivilDate } from '@shared/domain/dates'
import type { DeadlineRow, DeadlineUrgency } from '@shared/contracts/compliance'
import { DEADLINE_KIND_INFO, doneWord, dueInWords } from '@shared/domain/deadlines'
import { GlassBadge, GlassButton, type BadgeTone } from '@renderer/components/ui'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDate } from '@renderer/lib/format'

// ── Status ──────────────────────────────────────────────────────────────────

const URGENCY: Record<DeadlineUrgency, { label: string; tone: BadgeTone }> = {
  overdue: { label: 'Overdue', tone: 'danger' },
  today: { label: 'Due today', tone: 'warning' },
  soon: { label: 'Due soon', tone: 'warning' },
  upcoming: { label: 'Upcoming', tone: 'neutral' }
}

/** What the status pill needs; `historic` is left out by callers that never see a historic row (the calendar). */
type StatusFields = Pick<DeadlineRow, 'status' | 'urgency' | 'kind'> & { historic?: boolean }

/**
 * The status pill's word and tone. A historic period (open, outcome unknown,
 * kept off the worklist; 07 §6) reads "Historic" in the neutral tone, never
 * "Overdue" however old its due date.
 */
export function statusWords(d: StatusFields): { label: string; tone: BadgeTone } {
  if (d.status === 'open' && d.historic === true) return { label: 'Historic', tone: 'neutral' }
  if (d.status === 'filed') return { label: DEADLINE_KIND_INFO[d.kind].payment ? 'Paid' : 'Filed', tone: 'success' }
  if (d.status === 'not_needed') return { label: 'Not needed', tone: 'neutral' }
  return URGENCY[d.urgency ?? 'upcoming']
}

export function DeadlineStatusBadge({ deadline, size = 'sm' }: { deadline: StatusFields; size?: 'sm' | 'md' }): JSX.Element {
  const s = statusWords(deadline)
  return (
    <GlassBadge tone={s.tone} dot size={size}>
      {s.label}
    </GlassBadge>
  )
}

/**
 * The due date, with how far off it is underneath ('12 days overdue', 'In 5
 * days'). A historic period says "No filing date recorded" instead, and is
 * never in the overdue tone.
 */
export function DueCell({ deadline, today }: { deadline: Pick<DeadlineRow, 'dueDate' | 'status' | 'daysLeft' | 'doneOn' | 'kind'> & { historic?: boolean }; today: CivilDate }): JSX.Element {
  const historic = deadline.status === 'open' && deadline.historic === true
  const open = deadline.status === 'open' && !historic
  const overdue = open && deadline.daysLeft < 0
  return (
    <span className="block min-w-0">
      <span className="tabular block font-medium text-fg">{formatDate(deadline.dueDate)}</span>
      <span className={cx('tabular block text-xs', overdue ? 'font-medium text-danger' : 'text-fg-muted')}>
        {historic ? 'No filing date recorded' : open ? dueInWords(deadline.dueDate, today) : deadline.status === 'filed' ? `${doneWord(deadline.kind) === 'paid' ? 'Paid' : 'Filed'} ${formatDate(deadline.doneOn)}` : 'Not needed'}
      </span>
    </span>
  )
}

/** The deadline's kind, with what it is for underneath. */
export function DeadlineName({ deadline, client }: { deadline: Pick<DeadlineRow, 'kindLabel' | 'period'>; client?: { name: string; code: string } }): JSX.Element {
  return (
    <span className="block min-w-0">
      <span className="block truncate font-medium text-fg">{deadline.kindLabel}</span>
      <span className="block truncate text-xs text-fg-muted">
        {deadline.period}
        {client ? ` · ${client.name}` : ''}
      </span>
    </span>
  )
}

// ── Filter chips ────────────────────────────────────────────────────────────

/** A filter that is on or off, with its count. */
export function Chip({ label, count, on, onToggle, disabled }: { label: ReactNode; count?: number; on: boolean; onToggle: () => void; disabled?: boolean }): JSX.Element {
  return (
    <GlassButton size="sm" variant="secondary" aria-pressed={on} onClick={onToggle} disabled={disabled} className={cx(on && 'bg-accent-soft ring-1 ring-accent/45')}>
      <span>{label}</span>
      {count !== undefined && (
        <>
          {' '}
          <span className="tabular text-fg-muted">{formatCount(count)}</span>
        </>
      )}
    </GlassButton>
  )
}
