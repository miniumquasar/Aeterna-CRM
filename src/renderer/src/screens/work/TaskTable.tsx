/**
 * Tasks as a calm table: what needs doing (with the client and deadline),
 * when, its priority, who has it and its status; a row opens the task, its
 * button marks it done (or reopens it), and tick boxes gather tasks for the
 * bulk bar. Used by the Tasks screen and the client file. Owned by the work
 * domain.
 *
 * The container: the actions come from useTaskTable.ts, and
 * TaskTableView.tsx draws the table (03_UI_Spec §7.1, OD-2 strict).
 */
import { TaskTableView, type TaskTableProps } from './TaskTableView'
import { useTaskTable } from './useTaskTable'

export { useTaskStatus } from './useTaskTable'
export type { TaskTableProps } from './TaskTableView'

export function TaskTable(props: TaskTableProps): JSX.Element {
  const actions = useTaskTable()
  return <TaskTableView {...props} {...actions} />
}
