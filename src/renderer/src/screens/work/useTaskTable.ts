/**
 * The task table's actions, for TaskTableView.tsx, which draws what these
 * return (03_UI_Spec §7.1, OD-2 strict). Owned by the work domain.
 *
 * The channel:
 *  - `tasks.setStatus`: marks a task done or reopens it, invalidating
 *    through WORK_QUERIES (useTaskStatus()). Done says Task done with the
 *    task's title and an Undo that reopens it without a second toast;
 *    Reopen says Task reopened; a refusal says the task couldn't be marked
 *    done or couldn't be reopened, with the reason.
 *
 * Whether a task is open comes from the shared isOpenTaskStatus(), so the
 * table re-derives no rule of its own.
 *
 *   const actions = useTaskTable()
 *   <TaskTableView {...props} {...actions} />
 */
import type { TaskRow } from '@shared/contracts/work'
import { toast } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { WORK_QUERIES } from './kit'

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

/** What the table's rows do, beyond opening the task. */
export interface TaskTableActions {
  /** Marks the task done, saying so with Undo (the row's Done). */
  markDone: (task: TaskRow) => void
  /** Reopens the task, saying so (the row's Reopen). */
  reopen: (task: TaskRow) => void
}

export function useTaskTable(): TaskTableActions {
  const { setStatus } = useTaskStatus()
  return {
    markDone: (task) => setStatus(task, 'done'),
    reopen: (task) => setStatus(task, 'open')
  }
}
