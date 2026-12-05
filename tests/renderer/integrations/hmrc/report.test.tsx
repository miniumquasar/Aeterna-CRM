// @vitest-environment jsdom
/**
 * Settings → HMRC → Sync's reconciliation report and coverage tile with a fake
 * main process (07 §29.5, §29.7, §29.8, §30.1): a look with flags and an
 * invariant finding, a client without coverage linked to its deadlines, a
 * fed VAT client HMRC doesn't confirm, "as at" on what HMRC gave, and the
 * loading, error and before-the-first-look states. The view is drawn from its
 * hook, as the HMRC section would draw it. Made-up data only, and never a
 * call to HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { HmrcSyncCoverage, HmrcSyncReportInfo, HmrcSyncRunInfo } from '@shared/contracts/hmrc'
import { Toaster } from '@renderer/components/layout/Toaster'
import { toast } from '@renderer/stores/toast'
import { ReportView } from '@renderer/screens/hmrc/settings/ReportView'
import { coverageMissing, useHmrcReport } from '@renderer/screens/hmrc/settings/useHmrcReport'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../../clients/kit'

function Report(): JSX.Element {
  return <ReportView {...useHmrcReport()} />
}

const BIRCH = { id: 12, code: 'CL0012', name: 'Birch Joinery Ltd' }
const CEDAR = { id: 14, code: 'CL0014', name: 'Cedar Bakery Ltd' }
const ASH = { id: 16, code: 'CL0016', name: 'Ash Florists Ltd' }

const COUNTS = { added: 14, closed: 9, moved: 2, reversioned: 0, superseded: 1, removed: 0, flagged: 3, held: 0 }

function report(over: Partial<HmrcSyncReportInfo> = {}): HmrcSyncReportInfo {
  return {
    runId: 41,
    environment: 'sandbox',
    trigger: 'schedule',
    startedAt: '2026-11-02T07:40:00.000Z',
    finishedAt: '2026-11-02T07:42:00.000Z',
    outcome: 'completed',
    stopReason: null,
    counts: COUNTS,
    clients: [],
    clientsDue: 318,
    clientsDone: 312,
    stillDue: 6,
    mismatched: [],
    clientsAddUp: true,
    invariant: {
      today: '2026-11-02',
      historyStart: '2024-04-01',
      clientsChecked: 300,
      obligationsChecked: 2400,
      violations: [{ client: CEDAR, periodStart: '2026-04-01', periodEnd: '2026-06-30', hmrcStatus: 'open', problem: 'missing', deadlineIds: [] }],
      explained: [{ client: BIRCH, periodStart: '2026-07-01', periodEnd: '2026-09-30', hmrcStatus: 'fulfilled', problem: 'status', deadlineIds: [88], because: 'filing_grace' }]
    },
    pass: false,
    statusLine: 'Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look',
    ...over
  }
}

function coverage(over: Partial<HmrcSyncCoverage> = {}): HmrcSyncCoverage {
  return {
    today: '2026-11-02',
    clients: 3,
    lines: [
      { client: BIRCH, kind: 'vat_return', latest: { deadlineId: 1, periodEnd: '2026-09-30', dueDate: '2026-11-07', status: 'open', from: 'hmrc' }, next: { deadlineId: 2, periodEnd: '2026-12-31', dueDate: '2027-02-07', status: 'open', from: 'hmrc' }, reason: null },
      { client: CEDAR, kind: 'vat_return', latest: null, next: null, reason: null },
      { client: ASH, kind: 'confirmation_statement', latest: { deadlineId: 3, periodEnd: '2026-05-01', dueDate: '2026-05-15', status: 'filed', from: 'rule' }, next: null, reason: 'The company’s next made-up date isn’t known.' }
    ],
    unexplained: [CEDAR],
    fedVat: [
      { client: BIRCH, latest: 'hmrc', next: 'hmrc', ok: true },
      { client: CEDAR, latest: null, next: null, ok: false }
    ],
    pass: false,
    ...over
  }
}

function bridge(table: Record<string, Answer> = {}): ReturnType<typeof installBridge> {
  return installBridge({
    'licence.status': () => ok({ readOnly: false, state: 'trial', holder: null }),
    'hmrcSync.report': () => ok({ report: report() }),
    'hmrcSync.coverage': () => ok(coverage()),
    ...table
  })
}

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the coverage helper', () => {
  it('groups the clients missing a latest or next period, marking those with no reason', () => {
    const missing = coverageMissing(coverage().lines, coverage().unexplained)
    expect(missing.map((m) => [m.client.id, m.unexplained, m.kinds.map((k) => [k.kind, k.latest, k.next])])).toEqual([
      [14, true, [['vat_return', true, true]]],
      [16, false, [['confirmation_statement', false, true]]]
    ])
    expect(missing[0].kinds[0].label).toBe('VAT return')
  })
})

describe('the HMRC report view', () => {
  it('says it is reading, then says when it couldn’t be read and tries again', async () => {
    let fail = true
    const fake = bridge({ 'hmrcSync.coverage': () => (fail ? refuse('unavailable', 'The database is busy.') : ok(coverage())) })
    const user = userEvent.setup()
    renderWithApp(<Report />)
    expect(screen.getByText('Reading HMRC’s report and coverage…')).toBeTruthy()
    const alert = within(await screen.findByRole('alert'))
    expect(alert.getByText('HMRC’s report and coverage couldn’t be read')).toBeTruthy()
    fail = false
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('hmrc-report')).toBeTruthy()
    expect(callsTo(fake, 'hmrcSync.coverage').length).toBe(2)
  })

  it('shows a run with flags: the status line, the counts, the checks and the invariant finding, as at the finish', async () => {
    bridge()
    renderWithApp(<Report />)
    const run = within(await screen.findByTestId('hmrc-report-run'))
    expect(run.getByTestId('hmrc-report-status-line').textContent).toBe('Synced 312 of 318 clients at 07:42; 14 added, 9 closed as received, 2 moved, 3 need a look')
    expect(run.getByText(/^HMRC as at /)).toBeTruthy()
    expect(run.getByText('Needs a look')).toBeTruthy()
    expect(within(run.getByTestId('hmrc-report-count-flagged')).getByText('3')).toBeTruthy()
    expect(within(run.getByTestId('hmrc-report-count-closed')).getByText('Closed as received')).toBeTruthy()
    expect(run.getByText(/The client rows add up to the run’s totals; 312 done and 6 still due of 318 clients due\./)).toBeTruthy()
    expect(run.getByText(/1 period disagrees\./)).toBeTruthy()
    const violations = within(run.getByTestId('hmrc-report-violations'))
    expect(violations.getByText('Cedar Bakery Ltd')).toBeTruthy()
    expect(violations.getByText(/No deadline in its slot/)).toBeTruthy()
    expect(within(run.getByTestId('hmrc-report-explained')).getByText(/inside the filing grace/)).toBeTruthy()
  })

  it('shows a client without coverage as a link to its deadlines, and the fed VAT client HMRC doesn’t confirm', async () => {
    bridge()
    const user = userEvent.setup()
    renderWithApp(<Report />)
    const tile = within(await screen.findByTestId('hmrc-coverage'))
    expect(tile.getByText(/^Every client’s latest and next period, or the reason one is missing\. As at /)).toBeTruthy()
    expect(tile.getByText('3 clients with deadlines; 2 clients missing a latest or next period, 1 with no reason given.')).toBeTruthy()
    expect(tile.getByText('1 of 2 fed VAT clients confirmed by HMRC or projected beyond HMRC’s latest period.')).toBeTruthy()
    const cedar = within(tile.getByTestId('hmrc-coverage-missing-14'))
    expect(cedar.getByText('No reason given')).toBeTruthy()
    expect(cedar.getByText('VAT return: no latest or next period')).toBeTruthy()
    const ash = within(tile.getByTestId('hmrc-coverage-missing-16'))
    expect(ash.getByText(/no next period — The company’s next made-up date isn’t known\./)).toBeTruthy()
    expect(ash.queryByText('No reason given')).toBeNull()
    expect(within(tile.getByTestId('hmrc-coverage-fed-vat')).getByText(/latest none, next none/)).toBeTruthy()
    await user.click(cedar.getByRole('button', { name: 'Open Cedar Bakery Ltd’s deadlines' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 14, tab: 'deadlines' } })
  })

  it('says when no sync has finished yet, and when every client is covered', async () => {
    bridge({ 'hmrcSync.report': () => ok({ report: null }), 'hmrcSync.coverage': () => ok(coverage({ lines: coverage().lines.slice(0, 1), unexplained: [], fedVat: coverage().fedVat.slice(0, 1), clients: 1, pass: true })) })
    renderWithApp(<Report />)
    const run = within(await screen.findByTestId('hmrc-report-run'))
    expect(run.getByText('No sync has finished yet')).toBeTruthy()
    const tile = within(screen.getByTestId('hmrc-coverage'))
    expect(tile.getByText('Covered')).toBeTruthy()
    expect(tile.getByText('1 client with deadlines; 0 clients missing a latest or next period, 0 with no reason given.')).toBeTruthy()
    expect(tile.queryByTestId('hmrc-coverage-fed-vat')).toBeNull()
  })

  it('reads the latest look once, with nothing asked of the look', async () => {
    const fake = bridge({ 'hmrcSync.report': () => ok({ report: report({ pass: true, invariant: { ...report().invariant, violations: [], explained: [] } }) }) })
    renderWithApp(<Report />)
    const run = within(await screen.findByTestId('hmrc-report-run'))
    expect(run.getByText('Reconciled')).toBeTruthy()
    expect(run.getByText(/every period agrees with HMRC\./)).toBeTruthy()
    expect(callsTo(fake, 'hmrcSync.report')).toEqual([undefined])
  })
})

function SyncScreen(): JSX.Element {
  return (
    <>
      <Report />
      <Toaster />
    </>
  )
}

/** Captures the listeners the hook registers, so a test can send `hmrcSync.progressed`. */
function withEvents(fake: ReturnType<typeof installBridge>): (event: string, payload: unknown) => void {
  const listeners = new Map<string, Array<(p: unknown) => void>>()
  fake.on = ((event: string, listener: (p: unknown) => void) => {
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
    return () => listeners.set(event, (listeners.get(event) ?? []).filter((l) => l !== listener))
  }) as typeof fake.on
  return (event, payload) => act(() => (listeners.get(event) ?? []).forEach((l) => l(payload)))
}

function runInfo(over: Partial<HmrcSyncRunInfo> = {}): HmrcSyncRunInfo {
  return { runId: 42, outcome: 'completed', message: null, warning: null, counts: COUNTS, clientsDue: 318, clientsDone: 318, putOff: 0, status: {} as HmrcSyncRunInfo['status'], ...over }
}

describe('Sync every client now', () => {
  afterEach(() => {
    const last = toast.info('')
    for (let id = 1; id <= last; id++) toast.dismiss(id)
  })

  it('asks HMRC about every client, is off while the look runs and shows its progress, then re-reads the report', async () => {
    let finish: (v: unknown) => void = () => undefined
    const fake = bridge({ 'hmrcSync.syncNow': () => new Promise((resolve) => (finish = resolve)) })
    const send = withEvents(fake)
    const user = userEvent.setup()
    renderWithApp(<SyncScreen />)
    const box = within(await screen.findByTestId('hmrc-sync-now'))
    await user.click(box.getByRole('button', { name: /Sync every client now/ }))
    expect(callsTo(fake, 'hmrcSync.syncNow').length).toBe(1)
    await waitFor(() => expect((box.getByRole('button', { name: /Sync every client now/ }) as HTMLButtonElement).disabled).toBe(true))
    send('hmrcSync.progressed', { done: 40, total: 318 })
    expect(box.getByTestId('hmrc-sync-now-progress').textContent).toBe('Asking HMRC: 40 of 318 clients…')
    await user.click(box.getByRole('button', { name: /Sync every client now/ }))
    expect(callsTo(fake, 'hmrcSync.syncNow').length).toBe(1)
    send('hmrcSync.progressed', null)
    finish(ok(runInfo()))
    await waitFor(() => expect(callsTo(fake, 'hmrcSync.report').length).toBe(2))
    expect(callsTo(fake, 'hmrcSync.coverage').length).toBe(2)
    await waitFor(() => expect((box.getByRole('button', { name: /Sync every client now/ }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('says a refusal in a toast', async () => {
    bridge({ 'hmrcSync.syncNow': () => refuse('conflict', 'A look is already running.') })
    const user = userEvent.setup()
    renderWithApp(<SyncScreen />)
    await user.click(within(await screen.findByTestId('hmrc-sync-now')).getByRole('button', { name: /Sync every client now/ }))
    expect(await screen.findByText('HMRC wasn’t asked')).toBeTruthy()
    expect(screen.getByText('A look is already running.')).toBeTruthy()
  })

  it('is not there for staff', async () => {
    bridge({ 'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 3, username: 'sam', name: 'Sam Staff', role: 'staff' }, firmName: 'Alder & Birch LLP' }) })
    renderWithApp(<SyncScreen />)
    await screen.findByTestId('hmrc-report-run')
    await waitFor(() => expect(screen.queryByTestId('hmrc-sync-now')).toBeNull())
  })
})
