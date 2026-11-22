/**
 * Small pieces the Deadlines screen, the client file's Deadlines tab, the
 * HMRC tab and Onboarding gaps share: the status pill, the due date with
 * how far off it is, a filter chip with its count, the queries a change
 * makes stale, and the close / reopen actions with Undo. Owned by the
 * compliance domain.
 */
import { useMemo, type ReactNode } from 'react'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, doneWord, dueInWords, type DeadlineRow, type DeadlineUrgency } from '@shared/contracts/compliance'
import type { Channel } from '@shared/ipc/contract'
import { GlassBadge, GlassButton, toast, type BadgeTone } from '@renderer/components/ui'
import { errorMessage, useApiMutation } from '@renderer/lib/api'
import { cx } from '@renderer/lib/cx'
import { formatCount, formatDate } from '@renderer/lib/format'

/** Every query a change to a deadline or submission can affect. */
export const COMPLIANCE_QUERIES: readonly Channel[] = [
  'deadlines.list',
  'deadlines.summary',
  'deadlines.forClient',
  'deadlines.get',
  'hmrc.list',
  'hmrc.get',
  'onboarding.gaps',
  'onboarding.forClient',
  'clients.deleteCheck'
]

export const useToday = (): CivilDate => useMemo(() => todayInLondon(), [])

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

// ── Closing and reopening, with Undo ────────────────────────────────────────

export interface DeadlineActions {
  reopen: (d: Pick<DeadlineRow, 'id' | 'kindLabel'>, options?: { quiet?: boolean }) => void
  reopening: boolean
  /** A toast after closing a deadline, with Undo. */
  closed: (d: DeadlineRow, note: string | null) => void
}

export function useDeadlineActions(): DeadlineActions {
  const reopen = useApiMutation('deadlines.reopen', { invalidates: COMPLIANCE_QUERIES })
  const actions: DeadlineActions = {
    reopening: reopen.isPending,
    reopen(d, options = {}) {
      reopen.mutate(
        { id: d.id },
        {
          onSuccess: (r) => {
            if (!options.quiet || r.note) toast.success(`${d.kindLabel} reopened`, { description: r.note ?? undefined })
          },
          onError: (e) => toast.error(`The ${d.kindLabel} couldn’t be reopened`, { description: errorMessage(e) })
        }
      )
    },
    closed(d, note) {
      const word = d.status === 'not_needed' ? 'marked not needed' : `marked ${doneWord(d.kind)}`
      toast.success(`${d.kindLabel} ${word}`, {
        description: [`${d.client.name} · ${d.period}.`, note].filter(Boolean).join(' '),
        action: { label: 'Undo', onClick: () => actions.reopen(d, { quiet: true }) }
      })
    }
  }
  return actions
}
