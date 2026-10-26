/**
 * Where the client list was left — its view, search, filters, sort, page and
 * ticks — kept while the app is open, so coming back from a client file
 * finds the list as it was.
 */
import { create } from 'zustand'
import type { AssigneeFilter, ClientSort, ClientType } from '@shared/contracts/clients'
import type { ClientStatus, ClientView } from '@shared/domain/client-status'

export interface ListFilters {
  type: ClientType | null
  status: ClientStatus | null
  assignee: AssigneeFilter | null
  service: string | null
}

export interface ListState {
  view: ClientView
  search: string
  filters: ListFilters
  /** Null: relevance while searching, otherwise by name. */
  sort: ClientSort | null
  page: number
  pageSize: number
  ticked: ReadonlySet<number>
  set(patch: Partial<Omit<ListState, 'set' | 'reset'>>): void
  reset(): void
}

export const NO_FILTERS: ListFilters = { type: null, status: null, assignee: null, service: null }

const START = { view: 'current' as ClientView, search: '', filters: NO_FILTERS, sort: null, page: 1, pageSize: 50, ticked: new Set<number>() }

export const useClientList = create<ListState>((set) => ({
  ...START,
  set: (patch) => set(patch),
  reset: () => set({ ...START, ticked: new Set() })
}))

export const filtersActive = (f: ListFilters): number => [f.type, f.status, f.assignee, f.service].filter((v) => v !== null).length
