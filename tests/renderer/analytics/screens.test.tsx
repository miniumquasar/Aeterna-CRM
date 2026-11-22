// @vitest-environment jsdom
/**
 * The Risk and Forecast screens with a fake main process (P3.4, R-13): each
 * screen's loading, empty, problem and data states, and the channels its
 * controls call. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientRisk, Forecast, RiskReport } from '@shared/contracts/analytics'
import ForecastScreen from '@renderer/screens/forecast/ForecastScreen'
import RiskScreen from '@renderer/screens/risk/RiskScreen'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const SAM = { id: 3, name: 'Sam Staff' }

// jsdom has no ResizeObserver; the charts' containers need one.
window.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof window.ResizeObserver

/** An answer that never comes, so the screen stays loading. */
const never = (): Promise<never> => new Promise<never>(() => undefined)

function risk(over: Partial<ClientRisk> & { id: number; name: string }): ClientRisk {
  const { id, name, ...rest } = over
  return {
    client: { id, code: `CL${String(id).padStart(4, '0')}`, name, type: 'company' },
    assignee: SAM,
    score: 0,
    band: 'clear',
    reasons: [],
    ...rest
  }
}

const HIGH = risk({
  id: 1,
  name: 'Alder Bakeries Ltd',
  score: 72,
  band: 'high',
  reasons: [
    { code: 'deadlines', points: 35, label: '3 deadlines overdue, the oldest by 120 days', target: { route: 'clientFile', params: { clientId: 1, tab: 'deadlines' }, label: 'Open the deadlines' }, source: 'deadlines' },
    { code: 'fees_overdue', points: 16, label: 'Fees overdue', target: { route: 'billing', params: { tab: 'owed' }, label: 'Open Billing' }, source: 'fees' },
    { code: 'aml_missing', points: 8, label: 'No AML check recorded', target: null, source: 'aml' }
  ]
})
const MEDIUM = risk({ id: 2, name: 'Birch Joinery Ltd', score: 30, band: 'medium', assignee: null, reasons: [{ code: 'aml_missing', points: 8, label: 'No AML check recorded', target: null, source: 'aml' }] })
const CLEAR = risk({ id: 4, name: 'Cedar Florists', score: 0, band: 'clear' })

function report(over: Partial<RiskReport> = {}): RiskReport {
  return {
    rows: [HIGH, MEDIUM, CLEAR],
    counts: { high: 1, medium: 1, low: 0, clear: 1 },
    reasons: [
      { code: 'deadlines', label: 'Overdue deadlines', clients: 1 },
      { code: 'aml_missing', label: 'No AML check', clients: 2 }
    ],
    practiceGaps: [{ code: 'engagement_letter', clients: 3, text: 'No engagement letter recorded for 3 of 3 clients.', target: { route: 'clients', label: 'Open Clients' } }],
    people: [SAM],
    sources: ['deadlines', 'fees', 'aml'],
    scope: 'practice',
    today: TODAY,
    ...over
  }
}

const MONTHS = [
  { key: '2026-10', label: 'Oct 2026' },
  { key: '2026-11', label: 'Nov 2026' },
  { key: '2026-12', label: 'Dec 2026' }
]

function forecast(over: Partial<Forecast> = {}): Forecast {
  return {
    today: TODAY,
    scope: 'practice',
    whose: 'everyone',
    months: MONTHS,
    workload: {
      overdue: 2,
      oldestOverdueDays: 14,
      byMonth: [3, 1, 0],
      byKind: [{ kind: 'vat_return', label: 'VAT return', overdue: 2, byMonth: [3, 1, 0], total: 6 }],
      byPerson: [{ person: SAM, overdue: 2, byMonth: [3, 1, 0], total: 6 }],
      busiest: { key: '2026-10', label: 'Oct 2026', count: 3 },
      tasks: { open: 4, overdue: 1, byMonth: [2, 1, 0], undated: 1 },
      wip: { unbilledPence: 125000, entries: 3, clients: 2, oldest: '2026-09-01', byPerson: [{ person: SAM, entries: 3, pence: 125000, oldest: '2026-09-01' }] }
    },
    fees: { annualPence: 2400000, byMonth: [200000, 200000, 200000], oneOffPence: 0, clientsWithFees: 5, clientsWithout: 1, spreadEvenly: 0, unscheduled: 0 },
    cash: {
      owedPence: 500000,
      overduePence: 100000,
      creditPence: 0,
      expectedByMonth: [300000, 100000, 0],
      undatedPence: 0,
      received: [
        { key: '2026-08', label: 'Aug 2026', pence: 150000 },
        { key: '2026-09', label: 'Sep 2026', pence: 220000 },
        { key: '2026-10', label: 'Oct 2026', pence: 90000 }
      ],
      invoices: 4
    },
    people: [{ id: 1, name: 'Pat Partner' }, SAM],
    notes: [],
    ...over
  }
}

/** Forecast with nothing in it: no deadlines, no tasks, no fees, no invoices. */
function emptyForecast(): Forecast {
  const f = forecast()
  return {
    ...f,
    workload: { ...f.workload, overdue: 0, oldestOverdueDays: 0, byMonth: [0, 0, 0], byKind: [], byPerson: [], busiest: null, tasks: { open: 0, overdue: 0, byMonth: [0, 0, 0], undated: 0 }, wip: { unbilledPence: 0, entries: 0, clients: 0, oldest: null, byPerson: [] } },
    fees: { ...f.fees, annualPence: 0, byMonth: [0, 0, 0], clientsWithFees: 0, clientsWithout: 3 },
    cash: { ...f.cash, owedPence: 0, overduePence: 0, expectedByMonth: [0, 0, 0], received: f.cash.received.map((r) => ({ ...r, pence: 0 })), invoices: 0 },
    notes: [
      { code: 'no_fees', text: 'No fees are recorded on any client yet.' },
      { code: 'no_invoices', text: 'No invoices have been raised yet.' }
    ]
  }
}

beforeEach(() => {
  useRouter.getState().reset()
})
afterEach(() => {
  cleanup()
})

describe('Risk', () => {
  it('shows placeholders while the list loads', async () => {
    installBridge({ 'risk.report': never })
    renderWithApp(<RiskScreen />)
    expect(await screen.findByRole('status', { name: 'Loading High risk' })).toBeTruthy()
    expect(screen.getByTestId('risk-list').querySelector('[aria-busy="true"]')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Save as CSV…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says when there are no clients yet, with the way to Clients', async () => {
    installBridge({ 'risk.report': () => ok(report({ rows: [], counts: { high: 0, medium: 0, low: 0, clear: 0 }, reasons: [], practiceGaps: [], people: [] })) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('No clients yet')
    expect((screen.getByRole('button', { name: 'Save as CSV…' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Open Clients' }))
    expect(useRouter.getState().location.id).toBe('clients')
  })

  it('says when the list can’t be worked out, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'risk.report': () => (fail ? refuse('internal', 'Something went wrong.') : ok(report())) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('The risk list couldn’t be worked out')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Alder Bakeries Ltd')
    expect(callsTo(bridge, 'risk.report').length).toBeGreaterThanOrEqual(2)
  })

  it('lists the clients by score, opens a reason where it is dealt with, and filters', async () => {
    installBridge({ 'risk.report': () => ok(report()) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('Alder Bakeries Ltd')
    expect(screen.getByText('3 clients scored · 1 high, 1 medium')).toBeTruthy()
    // Clients with nothing found are hidden until asked for.
    expect(screen.getAllByTestId('risk-row')).toHaveLength(2)
    expect(screen.queryByText('Cedar Florists')).toBeNull()
    expect(within(screen.getByTestId('risk-practice-gaps')).getByText('No engagement letter recorded for 3 of 3 clients.')).toBeTruthy()

    // The top two reasons show; the rest are counted, and every one shows when expanded.
    const first = screen.getAllByTestId('risk-row')[0]
    expect(within(first).getByText('+1 more')).toBeTruthy()
    await userEvent.click(within(first).getByRole('button', { name: 'Show every reason for Alder Bakeries Ltd' }))
    await userEvent.click(within(first).getByRole('button', { name: 'Open the deadlines' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines' } })

    await userEvent.click(within(first).getByRole('button', { name: /^Alder Bakeries Ltd/ }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1 } })

    await userEvent.click(screen.getByRole('checkbox', { name: /Show clients with nothing found/ }))
    expect(screen.getAllByTestId('risk-row')).toHaveLength(3)

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Whose clients' }), 'unassigned')
    expect(screen.getAllByTestId('risk-row')).toHaveLength(1)
    expect(within(screen.getByTestId('risk-row')).getByText('Birch Joinery Ltd')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reason' }), 'deadlines')
    expect(screen.getAllByTestId('risk-row')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search clients' }), 'zzz')
    await screen.findByText('Nothing matches')
    await userEvent.click(screen.getByRole('button', { name: 'Clear the search and filters' }))
    await waitFor(() => expect(screen.getAllByTestId('risk-row')).toHaveLength(3))
  })

  it('narrows by band from a tile', async () => {
    installBridge({ 'risk.report': () => ok(report()) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('Alder Bakeries Ltd')
    await userEvent.click(screen.getByRole('button', { name: /Medium risk/ }))
    expect(screen.getAllByTestId('risk-row')).toHaveLength(1)
    expect(within(screen.getByTestId('risk-row')).getByText('Birch Joinery Ltd')).toBeTruthy()
  })

  it('says when no reason applies to anyone', async () => {
    installBridge({ 'risk.report': () => ok(report({ rows: [CLEAR], counts: { high: 0, medium: 0, low: 0, clear: 1 }, reasons: [], practiceGaps: [] })) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('Nothing found for any client')
    await userEvent.click(screen.getByRole('button', { name: 'Show every client' }))
    expect(screen.getAllByTestId('risk-row')).toHaveLength(1)
  })

  it('saves the list as CSV through risk.exportCsv', async () => {
    const bridge = installBridge({ 'risk.report': () => ok(report()), 'risk.exportCsv': () => ok({ saved: true, path: 'C:\\risk.csv', clients: 3 }) })
    renderWithApp(<RiskScreen />)
    await screen.findByText('Alder Bakeries Ltd')
    await userEvent.click(screen.getByRole('button', { name: 'Save as CSV…' }))
    await waitFor(() => expect(callsTo(bridge, 'risk.exportCsv')).toHaveLength(1))
  })
})

describe('Forecast', () => {
  it('shows placeholder figures while it loads', async () => {
    installBridge({ 'forecast.get': never })
    renderWithApp(<ForecastScreen />)
    expect(await screen.findByRole('status', { name: 'Loading Overdue now' })).toBeTruthy()
    expect(screen.getByRole('status', { name: 'Loading Owed to the practice' })).toBeTruthy()
  })

  it('says when the forecast can’t be worked out, and Try again asks again', async () => {
    let fail = true
    const bridge = installBridge({ 'forecast.get': () => (fail ? refuse('internal', 'Something went wrong.') : ok(forecast())) })
    renderWithApp(<ForecastScreen />)
    await screen.findByText('The forecast couldn’t be worked out')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByTestId('forecast-headline')
    expect(callsTo(bridge, 'forecast.get').length).toBeGreaterThanOrEqual(2)
  })

  it('shows the gaps, with the way to fill each, when nothing is recorded', async () => {
    installBridge({ 'forecast.get': () => ok(emptyForecast()) })
    renderWithApp(<ForecastScreen />)
    await screen.findByText('Nothing falls due in these months')
    expect(screen.queryByTestId('forecast-kinds')).toBeNull()
    expect(within(screen.getByTestId('forecast-tasks')).getByText('No open tasks.')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-wip')).getByText('Nothing is waiting to be billed.')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-fees')).getByText('No fees are recorded on any client yet.')).toBeTruthy()
    expect(within(screen.getByTestId('forecast-cash')).getByText('No invoices have been raised yet.')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Open Deadlines' }))
    expect(useRouter.getState().location.id).toBe('deadlines')
    await userEvent.click(within(screen.getByTestId('forecast-cash')).getAllByRole('button', { name: 'Open Billing' })[1])
    expect(useRouter.getState().location).toEqual({ id: 'billing', params: {} })
  })

  it('shows the figures, the charts and the tables, each card opening its screen', async () => {
    installBridge({ 'forecast.get': () => ok(forecast()) })
    renderWithApp(<ForecastScreen />)
    const head = await screen.findByTestId('forecast-headline')
    expect(within(head).getByText('Due in the next 3 months')).toBeTruthy()
    expect(within(head).getByText('The oldest is 14 days late.')).toBeTruthy()
    expect(screen.getByTestId('forecast-deadlines-chart')).toBeTruthy()
    expect(screen.getByTestId('forecast-kinds-table')).toBeTruthy()
    expect(screen.getByTestId('forecast-people-table')).toBeTruthy()
    expect(screen.getByTestId('forecast-fees-chart')).toBeTruthy()
    expect(screen.getByTestId('forecast-received-chart')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Unbilled work by person' })).getByText('Sam Staff')).toBeTruthy()

    const deadlines = screen.getByTestId('forecast-deadlines')
    await userEvent.click(within(deadlines).getByRole('button', { name: 'Show the figures' }))
    expect(within(deadlines).getByText('Nov 2026')).toBeTruthy()

    await userEvent.click(within(screen.getByTestId('forecast-tasks')).getByRole('button', { name: 'Open Tasks' }))
    expect(useRouter.getState().location.id).toBe('tasks')
    await userEvent.click(within(screen.getByTestId('forecast-wip')).getByRole('button', { name: 'Open Work in progress' }))
    expect(useRouter.getState().location.id).toBe('wip')
    await userEvent.click(within(screen.getByTestId('forecast-cash')).getByRole('button', { name: 'Open Billing' }))
    expect(useRouter.getState().location).toEqual({ id: 'billing', params: { tab: 'owed' } })
  })

  it('asks forecast.get again for whose work and how many months', async () => {
    const bridge = installBridge({ 'forecast.get': (req) => ok(forecast({ whose: (req as { whose: Forecast['whose'] }).whose })) })
    renderWithApp(<ForecastScreen />)
    await screen.findByTestId('forecast-headline')
    expect(callsTo(bridge, 'forecast.get')[0]).toEqual({ whose: 'everyone', months: 12 })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Whose work' }), 'person:3')
    await waitFor(() => expect(callsTo(bridge, 'forecast.get')).toContainEqual({ whose: 'person:3', months: 12 }))
    await userEvent.click(screen.getByRole('radio', { name: '6 months' }))
    await waitFor(() => expect(callsTo(bridge, 'forecast.get')).toContainEqual({ whose: 'person:3', months: 6 }))
  })
})
