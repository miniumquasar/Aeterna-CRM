/**
 * Tasks: what needs doing, soonest first — overdue, due today, the next
 * seven days, later and undated — with a quick add (type and press Enter),
 * chips for whose (Mine, Unassigned, a person), a client and a priority, a
 * search, tick boxes with Mark done and Give to, and the done and cancelled
 * ones, which can be reopened. Owned by the work domain.
 *
 * Links can open it: { clientId, new: 'task', deadlineId } opens a new task
 * for that client (the client file's quick action, Home); { task: id } opens
 * a task; { assignee: 'me' | 'unassigned' | id, clientId, priority, search,
 * view: 'done' } filters the list.
 *
 * The container (03_UI_Spec §7.1): useTasksScreen() holds the queries, the
 * quick add, Mark done and Give to, the filters, the link, the shortcuts,
 * the ticks and the dialog, including a task opened by its id;
 * TasksScreenView draws what it returns.
 */
import type { ScreenProps } from '@renderer/navigation/routes'
import { TasksScreenView } from './TasksScreenView'
import { useTasksScreen } from './useTasksScreen'

export default function TasksScreen({ params }: ScreenProps): JSX.Element {
  return <TasksScreenView {...useTasksScreen(params)} />
}
