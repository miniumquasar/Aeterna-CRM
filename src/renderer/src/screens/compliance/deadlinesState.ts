/**
 * Where the Deadlines worklist was left (open or done, due window, kind,
 * whose, search), kept while the app is open, so coming back from a client
 * file finds it as it was. Owned by the compliance domain.
 */
import { create } from 'zustand'
import { DEFAULT_DUE_WINDOW, DUE_WINDOWS, type DeadlineAssigneeFilter, type DeadlineKind, type DeadlineRow, type DueWindow } from '@shared/contracts/compliance'
import { isDeadlineKind } from '@shared/domain/deadlines'
import type { RouteParams } from '@renderer/navigation/routes'

export interface DeadlinesState {
  view: 'open' | 'done'
  due: DueWindow
  kind: DeadlineKind | null
  assignee: DeadlineAssigneeFilter | null
  search: string
  set(patch: Partial<Omit<DeadlinesState, 'set' | 'reset'>>): void
  reset(): void
}

/** The badge on a row whose period has not ended (`periodInProgress`, 07 §36.3); not a warning. */
export const PERIOD_IN_PROGRESS_LABEL = 'Period in progress'

/** The badge's words for a row, or null when its period has ended. */
export function periodBadge(row: Pick<DeadlineRow, 'periodInProgress'>): string | null {
  return row.periodInProgress ? PERIOD_IN_PROGRESS_LABEL : null
}

const START = { view: 'open' as const, due: DEFAULT_DUE_WINDOW, kind: null, assignee: null, search: '' }

export const useDeadlinesState = create<DeadlinesState>((set) => ({
  ...START,
  set: (patch) => set(patch),
  reset: () => set({ ...START })
}))

/**
 * What a link to Deadlines asks for: { due: 'overdue' | 'week' | 'month' |
 * 'quarter' | 'all', kind, assignee: 'me' | 'unassigned' | id, search, view: 'done' }.
 * Anything left out starts from the defaults; null when the link names nothing.
 */
export function stateFromParams(params: RouteParams): Partial<Omit<DeadlinesState, 'set' | 'reset'>> | null {
  if (Object.keys(params).length === 0) return null
  const next: Partial<Omit<DeadlinesState, 'set' | 'reset'>> = { ...START }
  if (params.view === 'done') next.view = 'done'
  if (typeof params.due === 'string' && (DUE_WINDOWS as readonly string[]).includes(params.due)) next.due = params.due as DueWindow
  if (isDeadlineKind(params.kind)) next.kind = params.kind
  if (params.assignee === 'me' || params.assignee === 'unassigned') next.assignee = params.assignee
  else if (typeof params.assignee === 'number' && params.assignee > 0) next.assignee = params.assignee
  if (typeof params.search === 'string') next.search = params.search
  return next
}
