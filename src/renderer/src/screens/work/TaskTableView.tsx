/**
 * Tasks as a calm table, drawn: what needs doing (with the client and
 * deadline), when, its priority, who has it and its status; a row opens the
 * task, its button marks it done (or reopens it), and tick boxes gather
 * tasks for the bulk bar. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): what the buttons do comes from useTaskTable.ts through
 * TaskTable.tsx. Owned by the work domain.
 */
import type { ReactNode } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import type { TaskRow } from '@shared/contracts/work'
import { isOpenTaskStatus } from '@shared/domain/work'
import type { CivilDate } from '@shared/domain/dates'
import { GlassTable, VisuallyHidden, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { formatDate } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell, PriorityBadge, Sub, TaskDueCell, TaskStatusBadge } from './kit'
import type { TaskTableActions } from './useTaskTable'

export interface TaskTableProps {
  /** The table's caption, for screen readers and print. */
  caption: string
  rows: readonly TaskRow[]
  /** Today, for the Due column's days left or late. */
  today: CivilDate
  /** Whether the client is shown, beneath the task and in its own column (not in the client file). */
  showClient?: boolean
  /** Opens the task (a row's click). */
  onOpen: (task: TaskRow) => void
  /** The ticked tasks, for the bulk bar; no tick boxes without onSelectionChange. */
  selectedKeys?: ReadonlySet<RowKey>
  onSelectionChange?: (keys: Set<RowKey>) => void
  loading?: boolean
  /** What shows when there are no rows. */
  empty?: ReactNode
  dense?: boolean
}

export type TaskTableViewProps = TaskTableProps & TaskTableActions

export function TaskTableView({ caption, rows, today, showClient = true, onOpen, selectedKeys, onSelectionChange, loading, empty, dense, markDone, reopen }: TaskTableViewProps): JSX.Element {
  const columns: Array<Column<TaskRow>> = [
    {
      id: 'task',
      header: 'Task',
      sortValue: (r) => r.title,
      cell: (r) => (
        <span className="block min-w-0">
          <span className="flex items-center gap-2">
            <span className={isOpenTaskStatus(r.status) ? 'truncate font-medium text-fg' : 'truncate text-fg-muted line-through'}>{r.title}</span>
            <PriorityBadge priority={r.priority} />
          </span>
          {(r.deadline || (showClient && r.client)) && (
            <Sub>
              {[r.deadline ? `${r.deadline.kindLabel} · ${r.deadline.period}` : null, showClient && r.client ? r.client.name : null].filter(Boolean).join(' · ')}
            </Sub>
          )}
        </span>
      )
    },
    { id: 'due', header: 'Due', width: '10rem', sortValue: (r) => r.dueDate ?? '9999', cell: (r) => <TaskDueCell task={r} today={today} /> }
  ]
  if (showClient) columns.push({ id: 'client', header: 'Client', width: '13rem', hideBelow: 'xl', sortValue: (r) => r.client?.name ?? null, cell: (r) => <ClientCell client={r.client} /> })
  columns.push(
    { id: 'assignee', header: 'Who', width: '11rem', hideBelow: 'lg', sortValue: (r) => r.assignee?.name ?? null, cell: (r) => <PersonChip person={r.assignee} fallback="Nobody yet" /> },
    { id: 'status', header: 'Status', width: '8rem', hideBelow: 'md', sortValue: (r) => r.status, cell: (r) => <TaskStatusBadge status={r.status} /> },
    {
      id: 'action',
      header: <VisuallyHidden>Actions</VisuallyHidden>,
      width: '7rem',
      align: 'end',
      cell: (r) =>
        isOpenTaskStatus(r.status) ? (
          <WriteButton
            size="sm"
            icon={Check}
            data-print="hide"
            aria-label={`Mark “${r.title}” done`}
            onClick={(e) => {
              e.stopPropagation()
              markDone(r)
            }}
          >
            Done
          </WriteButton>
        ) : (
          <WriteButton
            size="sm"
            variant="ghost"
            icon={RotateCcw}
            data-print="hide"
            aria-label={`Reopen “${r.title}”`}
            onClick={(e) => {
              e.stopPropagation()
              reopen(r)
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
      onRowClick={onOpen}
      rowLabel={(r) => `Open the task “${r.title}”${r.client ? ` for ${r.client.name}` : ''}${r.dueDate ? `, due ${formatDate(r.dueDate)}` : ''}`}
      initialSort={null}
      selectedKeys={selectedKeys}
      onSelectionChange={onSelectionChange}
      loading={loading}
      empty={empty}
      dense={dense}
    />
  )
}
