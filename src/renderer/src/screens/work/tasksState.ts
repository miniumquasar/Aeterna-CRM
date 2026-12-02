/**
 * Where the Tasks list was left (open or done, whose, which client, which
 * priority, the search), kept while the app is open, so coming back from a
 * client file finds it as it was. Owned by the work domain.
 */
import { create } from 'zustand'
import type { TaskAssigneeFilter, TaskPriority, TaskRow } from '@shared/contracts/work'
import { TASK_PRIORITIES } from '@shared/domain/work'
import type { RouteParams } from '@renderer/navigation/routes'

/** The dialog a link asked for: a new task (for a client, about a deadline), a task to change, or one by id. */
export type TaskDialogRequest = { kind: 'new'; prefill?: { clientId?: number | null; deadlineId?: number | null } } | { kind: 'edit'; task: TaskRow } | { kind: 'id'; id: number }

export interface TasksState {
  view: 'open' | 'done'
  assignee: TaskAssigneeFilter | null
  clientId: number | null
  priority: TaskPriority | null
  search: string
  dialog: TaskDialogRequest | null
  set(patch: Partial<Omit<TasksState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { view: 'open' as const, assignee: null, clientId: null, priority: null, search: '', dialog: null }

export const useTasksState = create<TasksState>((set) => ({
  ...START,
  set: (patch) => set(patch),
  reset: () => set({ ...START })
}))

/**
 * What a link to Tasks asks for: { assignee: 'me' | 'unassigned' | id,
 * clientId, priority, search, view: 'done' }. Null when it names nothing
 * about the list (a link that only opens a dialog, say).
 */
export function stateFromParams(params: RouteParams): Partial<Omit<TasksState, 'set' | 'reset' | 'dialog'>> | null {
  const next: Partial<Omit<TasksState, 'set' | 'reset' | 'dialog'>> = {}
  if (params.view === 'done') next.view = 'done'
  if (params.assignee === 'me' || params.assignee === 'unassigned') next.assignee = params.assignee
  else if (typeof params.assignee === 'number' && params.assignee > 0) next.assignee = params.assignee
  if (typeof params.clientId === 'number' && params.clientId > 0 && params.new !== 'task') next.clientId = params.clientId
  if (typeof params.priority === 'string' && (TASK_PRIORITIES as readonly string[]).includes(params.priority)) next.priority = params.priority as TaskPriority
  if (typeof params.search === 'string') next.search = params.search
  const { dialog: _dialog, ...start } = START
  return Object.keys(next).length ? { ...start, ...next } : null
}
