/**
 * Deadlines as a calm, scannable table: due date (with how far off), what
 * it is, the client, who has it and its status, with the badge *Period in
 * progress* under the status of an open row whose period has not ended (07
 * §36.3; not a warning); a row opens the deadline, and its button marks it
 * filed (or reopens a closed one). Used by the Deadlines screen and the
 * client file's Deadlines tab. Owned by the compliance domain.
 */
import type { ReactNode } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import type { DeadlineRow } from '@shared/contracts/compliance'
import { doneWord } from '@shared/domain/deadlines'
import type { CivilDate } from '@shared/domain/dates'
import { GlassBadge, GlassTable, Reference, VisuallyHidden, type Column } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import type { DeadlineDialogMode } from './DeadlineDialog'
import { DeadlineName, DeadlineStatusBadge, DueCell, statusWords, useDeadlineActions } from './kit'
import { periodBadge } from './deadlinesState'

export interface DeadlineTableProps {
  caption: string
  rows: readonly DeadlineRow[]
  today: CivilDate
  /** Show the client column (the Deadlines screen), or not (one client's file). */
  showClient?: boolean
  onOpen: (deadline: DeadlineRow, mode: DeadlineDialogMode) => void
  loading?: boolean
  empty?: ReactNode
  /** The table keeps the order given (newest closed first) instead of sorting by due date. */
  keepOrder?: boolean
}

const URGENCY_ORDER = { overdue: 0, today: 1, soon: 2, upcoming: 3 } as const

/**
 * The Due column's sort key: open rows by due date, then historic periods
 * (open, outcome unknown; 07 §6) by due date after them, so an old historic
 * row never sorts above live work.
 */
const dueSortKey = (r: DeadlineRow): string => `${r.status === 'open' && r.historic ? '1' : '0'}${r.dueDate}`

/** The *Period in progress* badge's words for an open row whose period has not ended (07 §36.3), or null: a closed row never carries it. */
const openPeriodBadge = (r: DeadlineRow): string | null => (r.status === 'open' ? periodBadge(r) : null)

export function DeadlineTable({ caption, rows, today, showClient = true, onOpen, loading, empty, keepOrder = false }: DeadlineTableProps): JSX.Element {
  const actions = useDeadlineActions()
  const columns: Array<Column<DeadlineRow>> = [
    { id: 'due', header: 'Due', width: '9.5rem', sortValue: dueSortKey, cell: (r) => <DueCell deadline={r} today={today} /> },
    { id: 'deadline', header: 'Deadline', sortValue: (r) => `${r.kindLabel} ${r.periodEnd}`, cell: (r) => <DeadlineName deadline={r} /> }
  ]
  if (showClient) {
    columns.push({
      id: 'client',
      header: 'Client',
      sortValue: (r) => r.client.name,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="block truncate text-fg">{r.client.name}</span>
          <Reference className="block text-xs text-fg-muted">{r.client.code}</Reference>
        </span>
      )
    })
  }
  columns.push(
    { id: 'assignee', header: 'Looked after by', width: '12rem', hideBelow: 'lg', sortValue: (r) => r.assignee?.name ?? null, cell: (r) => <PersonChip person={r.assignee} fallback="Nobody yet" /> },
    {
      id: 'status',
      header: 'Status',
      width: '8.5rem',
      sortValue: (r) => (r.status === 'open' ? (r.historic ? 5 : URGENCY_ORDER[r.urgency ?? 'upcoming']) : r.status === 'filed' ? 10 : 11),
      cell: (r) => {
        const period = openPeriodBadge(r)
        if (!period) return <DeadlineStatusBadge deadline={r} />
        return (
          <span className="flex flex-col items-start gap-1">
            <DeadlineStatusBadge deadline={r} />
            <GlassBadge size="sm" tone="neutral" dot>
              {period}
            </GlassBadge>
          </span>
        )
      }
    },
    {
      id: 'action',
      header: <VisuallyHidden>Actions</VisuallyHidden>,
      width: '8.5rem',
      align: 'end',
      cell: (r) =>
        r.status === 'open' ? (
          <WriteButton
            size="sm"
            icon={Check}
            data-print="hide"
            aria-label={`Mark ${r.kindLabel} for ${r.client.name} ${doneWord(r.kind)}`}
            onClick={(e) => {
              e.stopPropagation()
              onOpen(r, 'file')
            }}
          >
            Mark {doneWord(r.kind)}
          </WriteButton>
        ) : (
          <WriteButton
            size="sm"
            variant="ghost"
            icon={RotateCcw}
            data-print="hide"
            aria-label={`Reopen ${r.kindLabel} for ${r.client.name}`}
            onClick={(e) => {
              e.stopPropagation()
              actions.reopen(r)
            }}
          >
            Reopen
          </WriteButton>
        )
    }
  )
  return (
    <GlassTable
      caption={caption}
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      onRowClick={(r) => onOpen(r, 'details')}
      rowLabel={(r) => {
        const period = openPeriodBadge(r)
        return `Open ${r.kindLabel} for ${r.client.name}, due ${formatDate(r.dueDate)}, ${statusWords(r).label.toLowerCase()}${period ? `, ${period.toLowerCase()}` : ''}`
      }}
      initialSort={keepOrder ? null : { columnId: 'due', direction: 'asc' }}
      loading={loading}
      empty={empty}
    />
  )
}
