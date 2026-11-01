// @vitest-environment jsdom
/**
 * The compliance screens with a fake main process: the Deadlines worklist
 * (overdue first, chips with counts, Mark filed with the HMRC log, Not
 * needed with a reason, the done view), the HMRC log, Onboarding gaps
 * (chips, Provided and Waived) and the client file's Deadlines tab. Made-up
 * data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientDeadlines, DeadlineList, DeadlineRow, DeadlineSummary, GapsWorklist, HmrcList, HmrcSubmission } from '@shared/contracts/compliance'
import ClientDeadlinesTab from '@renderer/screens/compliance/ClientDeadlinesTab'
import DeadlinesScreen from '@renderer/screens/compliance/DeadlinesScreen'
import HmrcTab from '@renderer/screens/compliance/HmrcTab'
import OnboardingGapsScreen from '@renderer/screens/compliance/OnboardingGapsScreen'
import { useDeadlinesState } from '@renderer/screens/compliance/deadlinesState'
import { complianceSearchProvider } from '@renderer/screens/compliance/searchProvider'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/ui'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' as const, noLonger: null }

function deadline(over: Partial<DeadlineRow>): DeadlineRow {
  return {
    id: 10,
    client: CLIENT,
    kind: 'vat_return',
    kindLabel: 'VAT return',
    period: 'Period ending 30 Sep 2026',
    periodEnd: '2026-09-30',
    periodStart: null,
    taxYear: null,
    dueDate: '2026-11-07',
    daysLeft: 11,
    status: 'open',
    urgency: 'soon',
    basis: 'VAT return for the quarter ending 30 Sep 2026: 1 month and 7 days after the quarter end',
    origin: 'generated',
    assignee: { id: 3, name: 'Sam Staff' },
    doneOn: null,
    reference: null,
    notNeededReason: null,
    doneBy: null,
    doneAt: null,
    note: null,
    submission: null,
    submissionKind: 'vat_return',
    can: { change: true, assign: true },
    ...over
  }
}

const accounts = deadline({ id: 11, kind: 'accounts', kindLabel: 'Annual accounts', period: 'Year ending 31 Mar 2026', periodEnd: '2026-03-31', dueDate: '2026-10-20', daysLeft: -7, urgency: 'overdue', submissionKind: null, assignee: null, basis: 'Accounts for the year ending 31 Mar 2026: 9 months after the year end (private company, Companies House)' })
const vat = deadline({})

function list(rows: DeadlineRow[], over: Partial<DeadlineList> = {}): DeadlineList {
  return {
    rows,
    total: rows.length,
    facets: {
      due: { overdue: 1, week: 1, month: 2, quarter: 2, all: 2 },
      kinds: [
        { kind: 'accounts', label: 'Annual accounts', count: 1 },
        { kind: 'vat_return', label: 'VAT return', count: 1 }
      ],
      people: [{ id: 3, name: 'Sam Staff', count: 1 }],
      mine: 0,
      unassigned: 1
    },
    today: TODAY,
    canAssign: true,
    ...over
  }
}

const summary: DeadlineSummary = { overdue: 1, dueToday: 0, dueThisWeek: 0, dueIn30Days: 1, mine: { overdue: 0, dueThisWeek: 0, dueIn30Days: 0 }, next: vat, today: TODAY }

beforeEach(() => {
  useRouter.getState().reset()
  useDeadlinesState.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  vi.useRealTimers()
})

describe('the Deadlines screen', () => {
  it('lists open deadlines overdue first, with chips and their counts, and the subtitle from the summary', async () => {
    installBridge({ 'deadlines.list': () => ok(list([accounts, vat])), 'deadlines.summary': () => ok(summary) })
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByText('1 overdue · 1 due in the next 30 days')).toBeTruthy()
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows[0].textContent).toContain('Annual accounts')
    expect(rows[0].textContent).toContain('7 days overdue')
    expect(rows[0].textContent).toContain('Overdue')
    expect(rows[1].textContent).toContain('In 11 days')
    expect(screen.getByRole('radio', { name: 'Overdue · 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'VAT return 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unassigned 1' })).toBeTruthy()
  })

  it('marks a deadline filed with a date and reference, logging the HMRC submission, and offers Undo', async () => {
    // The dialog fills in today's date in London, so the clock (Date only) is set to noon on TODAY, a GMT day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
    const bridge = installBridge({
      'deadlines.list': () => ok(list([vat])),
      'deadlines.summary': () => ok(summary),
      'deadlines.get': () => ok(vat),
      'deadlines.markFiled': () => ok({ deadline: { ...vat, status: 'filed', doneOn: TODAY, urgency: null }, note: 'It’s in the HMRC submissions log too.' }),
      'deadlines.reopen': () => ok({ deadline: vat, note: null })
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <DeadlinesScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Mark VAT return for Alder Bakeries Ltd filed' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Mark filed: VAT return' })).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Reference/), '012-345678-901')
    expect((within(dialog).getByRole('checkbox', { name: 'Log it in the HMRC submissions log' }) as HTMLInputElement).checked).toBe(true)
    await user.click(within(dialog).getByTestId('deadline-save-filed'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.markFiled')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.markFiled')[0]).toEqual({ id: 10, doneOn: TODAY, reference: '012-345678-901', note: null, submission: { outcome: 'accepted', amountPence: null } })
    expect(await screen.findByText('VAT return marked filed')).toBeTruthy()
    expect(screen.getByText(/It’s in the HMRC submissions log too/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.reopen')).toEqual([{ id: 10 }]))
  })

  it('needs a reason for Not needed and shows the basis in the details', async () => {
    const bridge = installBridge({
      'deadlines.list': () => ok(list([accounts])),
      'deadlines.summary': () => ok(summary),
      'deadlines.get': () => ok(accounts),
      'deadlines.markNotNeeded': (req) => ok({ deadline: { ...accounts, status: 'not_needed', notNeededReason: (req as { reason: string }).reason, urgency: null }, note: null }),
      'people.directory': () => ok([{ id: 3, name: 'Sam Staff', role: 'staff' }])
    })
    const user = userEvent.setup()
    renderWithApp(<DeadlinesScreen params={{}} />)
    await user.click(await screen.findByRole('row', { name: /Open Annual accounts for Alder Bakeries Ltd/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(accounts.basis)).toBeTruthy()
    expect(within(dialog).getByText('Companies House')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Not needed…' }))
    await user.click(screen.getByRole('button', { name: 'Mark not needed' }))
    expect(await screen.findByText('Say why it isn’t needed, so the rest of the practice knows.')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.markNotNeeded')).toHaveLength(0)
    await user.type(screen.getByLabelText(/Why it isn’t needed/), 'Dormant this year')
    await user.click(screen.getByRole('button', { name: 'Mark not needed' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.markNotNeeded')).toEqual([{ id: 11, reason: 'Dormant this year' }]))
  })

  it('opens filtered from a link and shows a problem with Try again', async () => {
    installBridge({ 'deadlines.list': () => refuse('internal', 'Something went wrong.'), 'deadlines.summary': () => ok(summary) })
    renderWithApp(<DeadlinesScreen params={{ assignee: 'me', due: 'overdue' }} />)
    expect(await screen.findByText('The deadlines couldn’t be loaded')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(useDeadlinesState.getState()).toMatchObject({ assignee: 'me', due: 'overdue' })
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: {} })
  })

  it('says when there is nothing open', async () => {
    installBridge({ 'deadlines.list': () => ok(list([], { facets: { ...list([]).facets, due: { overdue: 0, week: 0, month: 0, quarter: 0, all: 0 } } })), 'deadlines.summary': () => ok({ ...summary, overdue: 0, dueIn30Days: 0, next: null }) })
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByRole('heading', { name: 'No open deadlines' })).toBeTruthy()
  })
})

describe('the HMRC log', () => {
  const submission: HmrcSubmission = {
    id: 5,
    client: CLIENT,
    kind: 'vat_return',
    kindLabel: 'VAT return',
    periodEnd: '2026-06-30',
    taxYear: null,
    period: 'Period ending 30 Jun 2026',
    submittedOn: '2026-08-04',
    reference: '012-345678-901',
    outcome: 'accepted',
    amountPence: 1_245_600,
    notes: null,
    submittedBy: { id: 3, name: 'Sam Staff' },
    deadline: null,
    createdAt: '2026-08-04T10:00:00.000Z',
    updatedAt: '2026-08-04T10:00:00.000Z',
    updatedBy: 'Sam Staff',
    can: { edit: true, delete: true }
  }
  const hmrc: HmrcList = { rows: [submission], total: 1, people: [{ id: 3, name: 'Sam Staff' }], canDelete: true }

  it('lists submissions and edits one, sending only the values', async () => {
    const bridge = installBridge({ 'hmrc.list': () => ok(hmrc), 'hmrc.save': () => ok({ submission: { ...submission, outcome: 'rejected' }, note: null }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <HmrcTab />
        <Toaster />
      </>
    )
    expect(await screen.findByText('Period ending 30 Jun 2026')).toBeTruthy()
    expect(screen.getByText('£12,456.00')).toBeTruthy()
    await user.click(screen.getByRole('row', { name: /Open VAT return for Alder Bakeries Ltd/ }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'VAT return for Alder Bakeries Ltd' })).toBeTruthy()
    await user.selectOptions(within(dialog).getByLabelText('What HMRC said'), 'rejected')
    await user.click(within(dialog).getByTestId('submission-save'))
    await waitFor(() => expect(callsTo(bridge, 'hmrc.save')).toHaveLength(1))
    expect(callsTo(bridge, 'hmrc.save')[0]).toMatchObject({ id: 5, values: { kind: 'vat_return', periodEnd: '2026-06-30', outcome: 'rejected', reference: '012-345678-901' } })
    expect(await screen.findByText('Submission saved')).toBeTruthy()
  })

  it('shows what to do when nothing is logged yet', async () => {
    installBridge({ 'hmrc.list': () => ok({ rows: [], total: 0, people: [], canDelete: false }) })
    renderWithApp(<HmrcTab />)
    expect(await screen.findByRole('heading', { name: 'No HMRC submissions logged yet' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Log a submission' })).toBeTruthy()
  })
})

describe('Onboarding gaps', () => {
  const worklist: GapsWorklist = {
    rows: [
      {
        client: { ...CLIENT, status: 'active' },
        assignee: { id: 3, name: 'Sam Staff' },
        gaps: [
          { key: 'email', label: 'Email address', reason: 'Needed for correspondence, engagement letters and invoices.' },
          { key: 'auth_code', label: 'Companies House authentication code', reason: 'Needed to file at Companies House.' }
        ],
        applies: 12
      },
      { client: { id: 2, code: 'CL0002', name: 'Birch & Sons', type: 'partnership', noLonger: null, status: 'active' }, assignee: null, gaps: [{ key: 'email', label: 'Email address', reason: 'Needed for correspondence, engagement letters and invoices.' }], applies: 8 }
    ],
    requirements: [
      { key: 'email', label: 'Email address', reason: 'Needed for correspondence, engagement letters and invoices.', clients: 2 },
      { key: 'auth_code', label: 'Companies House authentication code', reason: 'Needed to file at Companies House.', clients: 1 }
    ],
    totals: { gaps: 3, clientsWithGaps: 2, clientsChecked: 5 },
    checkedAt: null,
    people: [{ id: 3, name: 'Sam Staff' }]
  }

  it('shows chips with counts, filters by one, and waives a gap with a reason', async () => {
    const bridge = installBridge({ 'onboarding.gaps': () => ok(worklist), 'onboarding.mark': () => ok({ client: CLIENT, items: [], noLonger: false }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <OnboardingGapsScreen />
        <Toaster />
      </>
    )
    expect(await screen.findByText('3 gaps across 2 clients')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Email address 2' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Companies House authentication code 1' }))
    expect(screen.getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(screen.queryByText('Birch & Sons')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Companies House authentication code: mark provided or waived for Alder Bakeries Ltd' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Not needed…' }))
    await user.type(within(dialog).getByLabelText(/Why it isn’t needed/), 'Filed by the company itself')
    await user.click(within(dialog).getByRole('button', { name: 'Waive' }))
    await waitFor(() => expect(callsTo(bridge, 'onboarding.mark')).toEqual([{ clientId: 1, requirement: 'auth_code', status: 'waived', reason: 'Filed by the company itself' }]))
    expect(await screen.findByText('Companies House authentication code waived')).toBeTruthy()
  })

  it('celebrates when there are no gaps', async () => {
    installBridge({ 'onboarding.gaps': () => ok({ ...worklist, rows: [], requirements: [], totals: { gaps: 0, clientsWithGaps: 0, clientsChecked: 5 }, checkedAt: '2026-10-27T09:00:00.000Z' }) })
    renderWithApp(<OnboardingGapsScreen />)
    expect(await screen.findByRole('heading', { name: 'No gaps' })).toBeTruthy()
    expect(screen.getByText(/last checked 27 Oct 2026/)).toBeTruthy()
  })
})

describe('the client file’s Deadlines tab', () => {
  it('shows open deadlines, what can’t be worked out yet with a way to put it right, and the closed ones', async () => {
    const forClient: ClientDeadlines = {
      client: CLIENT,
      open: [vat],
      done: [{ ...accounts, status: 'filed', doneOn: '2026-10-20', reference: 'X1Y2Z3', urgency: null }],
      cannotWorkOut: [{ service: 'pension', serviceLabel: 'Auto-enrolment', kind: 'pension_redeclaration', need: 'Add the workplace pension, with its duties start date, under Registers to work out the re-declaration deadlines.', fix: 'registers' }],
      noLonger: false,
      hasDeadlineServices: true,
      today: TODAY
    }
    installBridge({ 'deadlines.forClient': () => ok(forClient) })
    const user = userEvent.setup()
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Can’t be worked out yet' })).toBeTruthy()
    expect(screen.getByText('Auto-enrolment')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Open deadlines' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Filed and not needed' })).toBeTruthy()
    expect(screen.getByText('Filed 20 Oct 2026')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open Registers' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'registers' } })
  })

  it('says so for a client the practice no longer acts for', async () => {
    installBridge({ 'deadlines.forClient': () => ok({ client: { ...CLIENT, noLonger: 'Former client' }, open: [], done: [], cannotWorkOut: [], noLonger: true, hasDeadlineServices: false, today: TODAY }) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'No deadlines: former client' })).toBeTruthy()
  })
})

describe('Go to…', () => {
  it('finds deadlines by a client or kind, and shortcuts for mine and overdue', async () => {
    installBridge({ 'deadlines.list': () => ok(list([accounts])) })
    const ctx = { role: 'partner' as const, dev: false, navigate: (id: string, params?: unknown) => useRouter.getState().navigate(id as 'deadlines', params as Record<string, string>) }
    const results = await complianceSearchProvider.search('alder', ctx)
    expect(results.map((r) => r.title)).toEqual(['Annual accounts · Alder Bakeries Ltd'])
    expect(results[0].subtitle).toBe('Year ending 31 Mar 2026 · due 20 Oct 2026, 7 days overdue')
    results[0].perform(ctx)
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines' } })
    const mine = await complianceSearchProvider.search('my deadlines', ctx)
    expect(mine[0].title).toBe('My deadlines')
    mine[0].perform(ctx)
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: { assignee: 'me', due: 'all' } })
  })
})
