/**
 * Tasks as a calm table: what needs doing (with the client and deadline),
 * when, its priority, who has it and its status; a row opens the task, its
 * button marks it done (or reopens it), and tick boxes gather tasks for the
 * bulk bar. Used by the Tasks screen and the client file. Owned by the work
 * domain.
 */
import type { ReactNode } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import type { TaskRow } from '@shared/contracts/work'
import { isOpenTaskStatus } from '@shared/domain/work'
import type { CivilDate } from '@shared/domain/dates'
import { GlassTable, VisuallyHidden, toast, type Column, type RowKey } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import { ClientCell, PriorityBadge, Sub, TaskDueCell, TaskStatusBadge, WORK_QUERIES } from './kit'

export interface TaskTableProps {
  caption: string
  rows: readonly TaskRow[]
  today: CivilDate
  showClient?: boolean
  onOpen: (task: TaskRow) => void
  selectedKeys?: ReadonlySet<RowKey>
  onSelectionChange?: (keys: Set<RowKey>) => void
  loading?: boolean
  empty?: ReactNode
  dense?: boolean
}

/** Marks a task done (with Undo) or reopens it. */
export function useTaskStatus(): { setStatus: (task: TaskRow, status: 'done' | 'open', quiet?: boolean) => void; pending: boolean } {
  const mutation = useApiMutation('tasks.setStatus', { invalidates: WORK_QUERIES })
  const setStatus = (task: TaskRow, status: 'done' | 'open', quiet = false): void => {
    mutation.mutate(
      { id: task.id, status },
      {
        onSuccess: () => {
          if (quiet) return
          if (status === 'done') toast.success('Task done', { description: task.title, action: { label: 'Undo', onClick: () => setStatus(task, 'open', true) } })
          else toast.success('Task reopened', { description: task.title })
        },
        onError: (e) => toast.error(status === 'done' ? 'The task couldn’t be marked done' : 'The task couldn’t be reopened', { description: e.message })
      }
    )
  }
  return { setStatus, pending: mutation.isPending }
}

export function TaskTable({ caption, rows, today, showClient = true, onOpen, selectedKeys, onSelectionChange, loading, empty, dense }: TaskTableProps): JSX.Element {
  const { setStatus } = useTaskStatus()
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
              setStatus(r, 'done')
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
              setStatus(r, 'open')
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
