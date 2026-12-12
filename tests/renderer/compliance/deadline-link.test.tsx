// @vitest-environment jsdom
/**
 * P9.72fb: on a Mac a link aeterna-crm://deadline/<n> (P9.72f, P9.72fa) arrives at Deadlines as
 * { deadlineId: n }. The screen keeps its filters, reads that deadline with 'deadlines.get' and opens its
 * details; a refused or missing one opens nothing; the route is then replaced with none, as for any link.
 * Off a Mac the params go to the filters exactly as today and 'deadlines.get' is never asked. Made-up
 * records only.
 */
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { DeadlineList, DeadlineRow } from '@shared/contracts/compliance'
import { useDeadlinesState } from '@renderer/screens/compliance/deadlinesState'
import { useDeadlinesScreen } from '@renderer/screens/compliance/useDeadlinesScreen'
import { useRouter } from '@renderer/stores/router'
import { installBridge, ok, refuse } from '../clients/kit'

const TODAY = '2026-12-12'
const emptyList: DeadlineList = {
  rows: [],
  total: 0,
  facets: { due: { overdue: 0, week: 0, month: 0, quarter: 0, later: 0, all: 0 }, kinds: [], people: [], mine: 0, unassigned: 0 },
  today: TODAY,
  canAssign: true
}
const summary = { overdue: 0, dueToday: 0, dueThisWeek: 0, dueIn30Days: 0, mine: { overdue: 0, dueThisWeek: 0, dueIn30Days: 0 }, next: null, today: TODAY }
/** A made-up deadline: only what the hook passes on is read. */
const deadline = { id: 34, kindLabel: 'Annual accounts', period: 'Year ending 31 Mar 2026', dueDate: '2026-12-31' } as unknown as DeadlineRow

function bridge(get: (req: unknown) => unknown = () => ok(deadline)): ReturnType<typeof installBridge> {
  return installBridge({
    'deadlines.list': () => ok(emptyList),
    'deadlines.summary': () => ok(summary),
    'deadlines.health': () => refuse('forbidden', 'not in this test'),
    'deadlines.get': get
  })
}

function render(params: Record<string, string | number>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook(() => useDeadlinesScreen(params), { wrapper })
}

/** The filters as the screen holds them. */
const filters = () => {
  const { view, due, kind, assignee, search } = useDeadlinesState.getState()
  return { view, due, kind, assignee, search }
}

const gets = (b: ReturnType<typeof installBridge>) => b.calls.filter((c) => c.channel === 'deadlines.get')
const flush = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(() => {
  useRouter.getState().reset()
  useDeadlinesState.getState().reset()
  useDeadlinesState.getState().set({ due: 'month', search: 'Alder' })
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  delete document.documentElement.dataset.platform
})

describe('a deadline link on a Mac (P9.72fb)', () => {
  it('opens that deadline’s details and keeps the filters as they are', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const b = bridge()
    useRouter.getState().navigate('deadlines', { deadlineId: 34 })
    const hook = render({ deadlineId: 34 })
    await waitFor(() => expect(hook.result.current.open).toEqual({ deadline, mode: 'details' }))
    expect(gets(b).map((c) => c.req)).toEqual([{ id: 34 }])
    expect(filters()).toMatchObject({ view: 'open', due: 'month', kind: null, assignee: null, search: 'Alder' })
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: {} })
  })

  it('a refused or missing deadline opens nothing, and the list shows as it is', async () => {
    document.documentElement.dataset.platform = 'darwin'
    for (const answer of [refuse('forbidden', 'Not one of your clients.'), refuse('not_found', 'No such deadline.')]) {
      const b = bridge(() => answer)
      useRouter.getState().navigate('deadlines', { deadlineId: 99 })
      const hook = render({ deadlineId: 99 })
      await waitFor(() => expect(gets(b)).toHaveLength(1))
      await flush()
      expect(hook.result.current.open).toBeNull()
      expect(filters()).toMatchObject({ due: 'month', search: 'Alder' })
      expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: {} })
      cleanup()
    }
  })

  it('reads the filters from the rest of a link that names a deadline and filters too', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const b = bridge()
    const hook = render({ deadlineId: 34, due: 'overdue' })
    await waitFor(() => expect(hook.result.current.open).toEqual({ deadline, mode: 'details' }))
    expect(gets(b)).toHaveLength(1)
    expect(filters()).toMatchObject({ due: 'overdue', search: '' })
  })

  it('asks for no deadline that is not a positive whole number, and params without one behave as today', async () => {
    document.documentElement.dataset.platform = 'darwin'
    for (const deadlineId of [0, -3, 1.5, '34']) {
      const b = bridge()
      useDeadlinesState.getState().set({ due: 'month', search: 'Alder' })
      const hook = render({ deadlineId })
      await flush()
      expect(gets(b)).toEqual([])
      expect(hook.result.current.open).toBeNull()
      cleanup()
    }
    const b = bridge()
    render({ due: 'week' })
    await flush()
    expect(gets(b)).toEqual([])
    expect(filters()).toMatchObject({ due: 'week', search: '' })
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: {} })
  })
})

describe('Windows unchanged (P9.72fb)', () => {
  it('passes the params to the filters exactly as today, deadlineId included, and never asks for the deadline', async () => {
    for (const platform of ['win32', 'linux', undefined] as const) {
      if (platform) document.documentElement.dataset.platform = platform
      else delete document.documentElement.dataset.platform
      useDeadlinesState.getState().set({ due: 'month', search: 'Alder' })
      useRouter.getState().navigate('deadlines', { deadlineId: 34 })
      const b = bridge()
      const hook = render({ deadlineId: 34 })
      await flush()
      expect(gets(b)).toEqual([])
      expect(hook.result.current.open).toBeNull()
      // As today: a link that names anything starts the filters from the defaults, then the route is replaced.
      expect(filters()).toMatchObject({ view: 'open', due: 'quarter', kind: null, assignee: null, search: '' })
      expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: {} })
      cleanup()
    }
  })
})
