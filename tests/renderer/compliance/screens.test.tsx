// @vitest-environment jsdom
/**
 * The compliance screens with a fake main process: the Deadlines worklist
 * (the overdue section above the list, chips with counts, the Later window
 * with the "N more due later" footer and the Period in progress badge, Mark
 * filed with the HMRC log, Not needed with a reason, the done view), the HMRC log, Onboarding gaps
 * (chips, Provided and Waived) and the client file's Deadlines tab (the open
 * card's two groups with their counts, "Deadlines stopped from {date}", "Add
 * the date it stopped (Stop deadlines…)" for a winding-down client, and a
 * former client's hidden open deadlines). Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  CLIENT_DEADLINE_GROUPS,
  CLIENT_DEADLINE_GROUP_LABELS,
  type ClientDeadlineGroup,
  type ClientDeadlines,
  type DeadlineList,
  type DeadlineRow,
  type DeadlineSummary,
  type GapsWorklist,
  type HmrcList,
  type HmrcSubmission
} from '@shared/contracts/compliance'
import ClientDeadlinesTab from '@renderer/screens/compliance/ClientDeadlinesTab'
import { DeadlineDialog } from '@renderer/screens/compliance/DeadlineDialog'
import { DeadlineTable } from '@renderer/screens/compliance/DeadlineTable'
import DeadlinesScreen from '@renderer/screens/compliance/DeadlinesScreen'
import HmrcTab from '@renderer/screens/compliance/HmrcTab'
import OnboardingGapsScreen from '@renderer/screens/compliance/OnboardingGapsScreen'
import { useDeadlinesState } from '@renderer/screens/compliance/deadlinesState'
import { complianceSearchProvider } from '@renderer/screens/compliance/searchProvider'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' as const, noLonger: null }

function deadline(over: Partial<DeadlineRow>): DeadlineRow {
  // A period ending today or later is still under way, as main works it out.
  const periodEnd = over.periodEnd ?? '2026-09-30'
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
    periodInProgress: periodEnd >= TODAY,
    status: 'open',
    historic: false,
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

/** The client file's two groups, as main gives them: due within 365 days (overdue included), then later. */
function openGroups(open: DeadlineRow[]): ClientDeadlineGroup[] {
  return CLIENT_DEADLINE_GROUPS.map((key) => {
    const rows = open.filter((r) => (r.daysLeft <= 365 ? 'within12Months' : 'later') === key)
    return { key, label: CLIENT_DEADLINE_GROUP_LABELS[key], count: rows.length, rows }
  })
}

function list(rows: DeadlineRow[], over: Partial<DeadlineList> = {}): DeadlineList {
  return {
    rows,
    total: rows.length,
    facets: {
      due: { overdue: 1, week: 1, month: 2, quarter: 2, later: 0, all: 2 },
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

/**
 * deadlines.list as main answers it: the overdue rows for the Overdue window,
 * and the others for any window but All open, which has both (C6.14).
 */
function byWindow(overdue: DeadlineRow[], ahead: DeadlineRow[]): (req: unknown) => ReturnType<typeof ok> {
  return (req) => {
    const due = (req as { due?: string }).due
    return ok(list(due === 'overdue' ? overdue : due === 'all' ? [...overdue, ...ahead] : ahead))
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
  it('opens on the next 90 days, with the overdue ones in their own section above the list, chips with their counts and the subtitle', async () => {
    const bridge = installBridge({ 'deadlines.list': byWindow([accounts], [vat]), 'deadlines.summary': () => ok(summary) })
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByText('1 overdue · 2 due in the next 90 days')).toBeTruthy()
    expect(useDeadlinesState.getState().due).toBe('quarter')
    expect(screen.getByRole('radio', { name: 'Next 90 days · 2' }).getAttribute('aria-checked')).toBe('true')
    const asked = callsTo(bridge, 'deadlines.list') as Array<{ due: string }>
    expect(asked.map((r) => r.due).sort()).toEqual(['overdue', 'quarter'])

    const section = (await screen.findByRole('heading', { name: 'Overdue', level: 2 })).closest('section') as HTMLElement
    expect(section).toBeTruthy()
    expect(within(section).getByText('1 deadline past the due date, most overdue first')).toBeTruthy()
    const overdueRows = within(within(section).getByRole('table')).getAllByRole('row').slice(1)
    expect(overdueRows).toHaveLength(1)
    expect(overdueRows[0].textContent).toContain('Annual accounts')
    expect(overdueRows[0].textContent).toContain('7 days overdue')
    expect(overdueRows[0].textContent).toContain('Overdue')

    const [overdueTable, mainTable] = screen.getAllByRole('table')
    expect(section.contains(overdueTable)).toBe(true)
    expect(section.contains(mainTable)).toBe(false)
    expect(overdueTable.compareDocumentPosition(mainTable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const rows = within(mainTable).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('In 11 days')
    expect(rows[0].textContent).not.toContain('Annual accounts')
    expect(screen.getByRole('radio', { name: 'Overdue · 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'VAT return 1' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unassigned 1' })).toBeTruthy()
  })

  it('marks a deadline filed with a date and reference, logging the HMRC submission, and offers Undo', async () => {
    // The dialog fills in today's date in London, so the clock (Date only) is set to noon on TODAY, a GMT day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
    const bridge = installBridge({
      'deadlines.list': byWindow([], [vat]),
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
      'deadlines.list': byWindow([accounts], []),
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

  it('shows no Overdue section on the Overdue window or All open, where the list holds them', async () => {
    const bridge = installBridge({ 'deadlines.list': byWindow([accounts], [vat]), 'deadlines.summary': () => ok(summary) })
    const user = userEvent.setup()
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByRole('heading', { name: 'Overdue', level: 2 })).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: /^All open/ }))
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(2))
    expect(screen.queryByRole('heading', { name: 'Overdue', level: 2 })).toBeNull()
    await user.click(screen.getByRole('radio', { name: /^Overdue/ }))
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(1))
    expect(screen.queryByRole('heading', { name: 'Overdue', level: 2 })).toBeNull()
    expect((callsTo(bridge, 'deadlines.list') as Array<{ due: string }>).every((r) => ['overdue', 'quarter', 'all'].includes(r.due))).toBe(true)
  })

  it('offers the next 90 days from an empty Overdue window, and says the overdue ones are above an empty window', async () => {
    installBridge({ 'deadlines.list': byWindow([], []), 'deadlines.summary': () => ok(summary) })
    const user = userEvent.setup()
    renderWithApp(<DeadlinesScreen params={{ due: 'overdue' }} />)
    expect(await screen.findByRole('heading', { name: 'Nothing overdue' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Show next 90 days' }))
    expect(useDeadlinesState.getState().due).toBe('quarter')
    cleanup()

    installBridge({ 'deadlines.list': byWindow([accounts], []), 'deadlines.summary': () => ok(summary) })
    renderWithApp(<DeadlinesScreen params={{ due: 'week' }} />)
    expect(await screen.findByRole('heading', { name: 'Nothing due in the next 7 days' })).toBeTruthy()
    expect(await screen.findByText('Nothing falls due in this window. The overdue ones are above.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Overdue', level: 2 })).toBeTruthy()
  })

  it('reads Overdue to All open with Later, offers the rows due later under every window that leaves them out, and badges a period in progress', async () => {
    // A year in progress (07 §36.2 (b)): its period ends after today, and it is due more than 90 days ahead.
    const yearInProgress = deadline({ id: 13, kind: 'accounts', kindLabel: 'Annual accounts', period: 'Year ending 31 Mar 2027', periodEnd: '2027-03-31', dueDate: '2027-12-31', daysLeft: 430, urgency: 'upcoming', submissionKind: null, basis: 'Accounts for the year ending 31 Mar 2027: 9 months after the year end (private company, Companies House)' })
    expect(yearInProgress.periodInProgress).toBe(true)
    const due = { overdue: 1, week: 1, month: 1, quarter: 1, later: 1, all: 3 }
    installBridge({
      'deadlines.list': (req) => {
        const asked = (req as { due?: string }).due
        const rows = asked === 'overdue' ? [accounts] : asked === 'later' ? [yearInProgress] : asked === 'all' ? [accounts, vat, yearInProgress] : [vat]
        return ok(list(rows, { facets: { ...list([]).facets, due } }))
      },
      'deadlines.summary': () => ok(summary)
    })
    const user = userEvent.setup()
    renderWithApp(<DeadlinesScreen params={{}} />)
    const windows = (): HTMLElement => screen.getByRole('radiogroup', { name: 'Due' })
    await waitFor(() => expect(within(windows()).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Overdue · 1', 'Next 7 days · 1', 'Next 30 days · 1', 'Next 90 days · 1', 'Later · 1', 'All open · 3']))

    // The next 90 days leave the year in progress out: the footer says so, and neither row there is badged.
    expect(await screen.findByText('1 more due later.')).toBeTruthy()
    expect(screen.queryByText('Period in progress')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show the 1 deadline due later' }))
    expect(useDeadlinesState.getState().due).toBe('later')
    expect(within(windows()).getByRole('radio', { name: 'Later · 1' }).getAttribute('aria-checked')).toBe('true')

    // Later holds it, with the badge beside its status; nothing is due later than Later, so no footer.
    const row = await screen.findByRole('row', { name: /^Open Annual accounts for Alder Bakeries Ltd, due .+, upcoming, period in progress$/ })
    expect(within(row).getByText('Upcoming')).toBeTruthy()
    expect(within(row).getByText('Period in progress')).toBeTruthy()
    expect(screen.queryByText(/more due later/)).toBeNull()

    // Every window before Later has the footer; All open has none, and badges only the period in progress.
    for (const name of [/^Overdue/, /^Next 7 days/, /^Next 30 days/, /^Next 90 days/]) {
      await user.click(within(windows()).getByRole('radio', { name }))
      expect(await screen.findByText('1 more due later.')).toBeTruthy()
    }
    await user.click(within(windows()).getByRole('radio', { name: /^All open/ }))
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(3))
    expect(screen.queryByText(/more due later/)).toBeNull()
    expect(screen.getAllByText('Period in progress')).toHaveLength(1)
    expect(screen.getByRole('row', { name: /^Open VAT return for Alder Bakeries Ltd, due .+, due soon$/ })).toBeTruthy()
  })

  it('says when nothing is due later, and offers every open deadline', async () => {
    installBridge({ 'deadlines.list': byWindow([], []), 'deadlines.summary': () => ok(summary) })
    const user = userEvent.setup()
    renderWithApp(<DeadlinesScreen params={{ due: 'later' }} />)
    expect(await screen.findByRole('heading', { name: 'Nothing due later' })).toBeTruthy()
    expect(screen.getByText('Nothing falls due more than 90 days ahead.')).toBeTruthy()
    expect(screen.queryByText(/more due later/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show all open' }))
    expect(useDeadlinesState.getState().due).toBe('all')
  })

  it('says when there is nothing open', async () => {
    installBridge({ 'deadlines.list': () => ok(list([], { facets: { ...list([]).facets, due: { overdue: 0, week: 0, month: 0, quarter: 0, later: 0, all: 0 } } })), 'deadlines.summary': () => ok({ ...summary, overdue: 0, dueIn30Days: 0, next: null }) })
    renderWithApp(<DeadlinesScreen params={{}} />)
    expect(await screen.findByRole('heading', { name: 'No open deadlines' })).toBeTruthy()
  })

  it('keeps the dialog open through the list emptying under it, so filing the last open deadline still says so and closes (P3.113b)', async () => {
    // As on Windows (P4.24): the list and the summary come back empty while the deadline is still being read again, so
    // the screen turns to "No open deadlines" under the dialog; drawn afresh there, the dialog lost its save's message and close.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
    const filedVat: DeadlineRow = { ...vat, status: 'filed', doneOn: TODAY, urgency: null }
    const none = { facets: { ...list([]).facets, due: { overdue: 0, week: 0, month: 0, quarter: 0, later: 0, all: 0 } } }
    let filed = false
    let readAgain = (): void => undefined
    const reread = new Promise<void>((done) => (readAgain = done))
    installBridge({
      'deadlines.list': (req) => (filed ? ok(list([], none)) : byWindow([], [vat])(req)),
      'deadlines.summary': () => ok(filed ? { ...summary, overdue: 0, dueIn30Days: 0, next: null } : summary),
      'deadlines.get': () => (filed ? reread.then(() => ok(filedVat)) : ok(vat)),
      'deadlines.markFiled': () => {
        filed = true
        return ok({ deadline: filedVat, note: null })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <DeadlinesScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Mark VAT return for Alder Bakeries Ltd filed' }))
    await user.click(within(screen.getByRole('dialog')).getByTestId('deadline-save-filed'))
    expect(await screen.findByText('No open deadlines')).toBeTruthy()
    readAgain()
    expect(await screen.findByText('VAT return marked filed')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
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
      openGroups: openGroups([vat]),
      done: [{ ...accounts, status: 'filed', doneOn: '2026-10-20', reference: 'X1Y2Z3', urgency: null }],
      historic: [],
      cannotWorkOut: [{ service: 'pension', serviceLabel: 'Auto-enrolment', kind: 'pension_redeclaration', need: 'Add the workplace pension, with its duties start date, under Registers to work out the re-declaration deadlines.', fix: 'registers' }],
      noLonger: false,
      stoppedOn: null,
      tradingStoppedOn: null,
      hiddenOpen: 0,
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
    expect(screen.queryByRole('heading', { name: 'Historic periods' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Open Registers' }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'registers' } })
  })

  it('says so for a client the practice no longer acts for', async () => {
    installBridge({ 'deadlines.forClient': () => ok({ client: { ...CLIENT, noLonger: 'Former client' }, open: [], openGroups: openGroups([]), done: [], historic: [], cannotWorkOut: [], noLonger: true, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 3, hasDeadlineServices: false, today: TODAY }) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'No deadlines: former client' })).toBeTruthy()
    expect(screen.getByText('3 open deadlines are hidden because Alder Bakeries Ltd is a former client')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /^Due within 12 months/ })).toBeNull()
    expect(screen.queryByTestId('deadlines-add-stop-date')).toBeNull()
  })

  /** deadlines.forClient for a current client with nothing open, changed by `over`; the groups follow `open`. */
  function forClient(over: Partial<ClientDeadlines>): ClientDeadlines {
    const open = over.open ?? []
    return { client: CLIENT, open, openGroups: openGroups(open), done: [], historic: [], cannotWorkOut: [], noLonger: false, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0, hasDeadlineServices: true, today: TODAY, ...over }
  }

  const yearInProgress = deadline({ id: 13, kind: 'accounts', kindLabel: 'Annual accounts', period: 'Year ending 31 Mar 2027', periodEnd: '2027-03-31', dueDate: '2027-12-31', daysLeft: 430, urgency: 'upcoming', submissionKind: null, basis: 'Accounts for the year ending 31 Mar 2027: 9 months after the year end (private company, Companies House)' })

  it('splits the open card into Due within 12 months and Later: periods under way, each with its count', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({ open: [accounts, vat, yearInProgress] })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Due within 12 months (2)' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Later: periods under way (1)' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Open deadlines' })).toBeTruthy()
    const soon = screen.getByRole('table', { name: 'Due within 12 months' })
    expect(within(soon).getByRole('row', { name: /^Open Annual accounts for Alder Bakeries Ltd, due 20 Oct 2026/ })).toBeTruthy()
    expect(within(soon).getByRole('row', { name: /^Open VAT return for Alder Bakeries Ltd, due 7 Nov 2026/ })).toBeTruthy()
    expect(within(soon).queryByRole('row', { name: /due 31 Dec 2027/ })).toBeNull()
    const later = screen.getByRole('table', { name: 'Later: periods under way' })
    expect(within(later).getByRole('row', { name: /^Open Annual accounts for Alder Bakeries Ltd, due 31 Dec 2027/ })).toBeTruthy()
    expect(within(later).queryByRole('row', { name: /due 7 Nov 2026/ })).toBeNull()
    // A current client with no stop: neither banner.
    expect(screen.queryByTestId('deadlines-stopped')).toBeNull()
    expect(screen.queryByTestId('deadlines-add-stop-date')).toBeNull()
  })

  it('leaves an empty group out', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({ open: [yearInProgress] })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Later: periods under way (1)' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /^Due within 12 months/ })).toBeNull()
    expect(screen.queryByRole('table', { name: 'Due within 12 months' })).toBeNull()
  })

  it('says Nothing open, with no groups, when both are empty', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({})) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByText('Nothing open')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /^Due within 12 months/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: /^Later: periods under way/ })).toBeNull()
  })

  it('shows "Deadlines stopped from {date}" when a stop is set, and asks for no date then', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({ client: { ...CLIENT, noLonger: 'Ceased' }, open: [vat], stoppedOn: '2026-10-01' })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByText('Deadlines stopped from 1 October 2026')).toBeTruthy()
    expect(screen.getByText('The business ceased on 1 October 2026.')).toBeTruthy()
    expect(screen.queryByTestId('deadlines-add-stop-date')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Due within 12 months (1)' })).toBeTruthy()
  })

  it('asks for the date it stopped for a winding-down client with no day the business ceased, and keeps its deadlines listed', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({ client: { ...CLIENT, noLonger: 'Dissolved' }, open: [accounts] })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    const banner = await screen.findByTestId('deadlines-add-stop-date')
    expect(within(banner).getByText('Add the date it stopped (Stop deadlines…)')).toBeTruthy()
    expect(banner.textContent).toContain('Alder Bakeries Ltd is dissolved, but the day the business ceased isn’t recorded.')
    expect(screen.queryByTestId('deadlines-stopped')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Due within 12 months (1)' })).toBeTruthy()
  })

  it('still asks for the day the business ceased when only the trading stop is recorded', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient({ client: { ...CLIENT, noLonger: 'Ceased' }, tradingStoppedOn: '2026-06-30' })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByText('Deadlines stopped from 30 June 2026')).toBeTruthy()
    expect(screen.getByTestId('deadlines-add-stop-date')).toBeTruthy()
  })

  it('counts one hidden open deadline in the singular, and says nothing when none is hidden', async () => {
    const former = { client: { ...CLIENT, noLonger: 'Former client' }, noLonger: true, hasDeadlineServices: false }
    installBridge({ 'deadlines.forClient': () => ok(forClient({ ...former, hiddenOpen: 1 })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByText('1 open deadline is hidden because Alder Bakeries Ltd is a former client')).toBeTruthy()
    cleanup()

    installBridge({ 'deadlines.forClient': () => ok(forClient({ ...former, hiddenOpen: 0 })) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'No deadlines: former client' })).toBeTruthy()
    expect(screen.queryByTestId('deadlines-hidden-open')).toBeNull()
  })

  const past = deadline({ id: 12, kindLabel: 'VAT return', period: 'Period ending 31 Mar 2019', periodEnd: '2019-03-31', dueDate: '2019-05-07', daysLeft: -2730, historic: true, urgency: null, origin: 'imported' })

  it('lists the periods kept as history in their own card, and opens one in the deadline dialog', async () => {
    const forClient: ClientDeadlines = { client: CLIENT, open: [vat], openGroups: openGroups([vat]), done: [], historic: [past], cannotWorkOut: [], noLonger: false, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0, hasDeadlineServices: true, today: TODAY }
    installBridge({ 'deadlines.forClient': () => ok(forClient), 'deadlines.get': () => ok(past) })
    const user = userEvent.setup()
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    const heading = await screen.findByRole('heading', { name: 'Historic periods' })
    expect(screen.getByText('Periods the master workbook listed with no outcome. They are not on the worklist.')).toBeTruthy()
    const table = screen.getByRole('table', { name: 'Historic periods' })
    expect(within(table).getByText('No filing date recorded')).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Due within 12 months' })).queryByText('31 Mar 2019', { exact: false })).toBeNull()
    expect(heading).toBeTruthy()
    await user.click(within(table).getByRole('row', { name: /Open VAT return for Alder Bakeries Ltd/ }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('shows the historic periods for a client the practice no longer acts for too', async () => {
    installBridge({ 'deadlines.forClient': () => ok({ client: { ...CLIENT, noLonger: 'Former client' }, open: [], openGroups: openGroups([]), done: [], historic: [past], cannotWorkOut: [], noLonger: true, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 3, hasDeadlineServices: false, today: TODAY }) })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Historic periods' })).toBeTruthy()
    expect(within(screen.getByRole('table', { name: 'Historic periods' })).getByText('No filing date recorded')).toBeTruthy()
  })

  it('opens the deadline a data issue points at, and takes it out of the route on closing', async () => {
    const forClient: ClientDeadlines = { client: CLIENT, open: [vat], openGroups: openGroups([vat]), done: [], historic: [past], cannotWorkOut: [], noLonger: false, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0, hasDeadlineServices: true, today: TODAY }
    installBridge({ 'deadlines.forClient': () => ok(forClient), 'deadlines.get': (req) => ok((req as { id: number }).id === past.id ? past : vat), 'people.directory': () => ok([]) })
    useRouter.getState().navigate('clientFile', { clientId: 1, tab: 'deadlines', recordId: 12 })
    const user = userEvent.setup()
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    const dialog = await screen.findByRole('dialog', { name: 'VAT return' })
    expect(within(dialog).getByText('Period ending 31 Mar 2019 · Alder Bakeries Ltd (CL0001)')).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Replaced, so Back goes to where the person was before, not to the dialog again.
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines' } })
    expect(useRouter.getState().back).toEqual([{ id: 'home', params: {} }])
    // A row still opens its own deadline.
    await user.click(within(screen.getByRole('table', { name: 'Due within 12 months' })).getByRole('row', { name: /Open VAT return for Alder Bakeries Ltd/ }))
    expect(await screen.findByRole('dialog', { name: 'VAT return' })).toBeTruthy()
  })

  it('ignores a recordId that names none of the client’s deadlines, or names them on another client’s file', async () => {
    const forClient: ClientDeadlines = { client: CLIENT, open: [vat], openGroups: openGroups([vat]), done: [], historic: [past], cannotWorkOut: [], noLonger: false, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0, hasDeadlineServices: true, today: TODAY }
    installBridge({ 'deadlines.forClient': () => ok(forClient), 'deadlines.get': () => ok(past), 'people.directory': () => ok([]) })
    useRouter.getState().navigate('clientFile', { clientId: 1, tab: 'deadlines', recordId: 99 })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Open deadlines' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    useRouter.getState().navigate('clientFile', { clientId: 2, tab: 'deadlines', recordId: 12 })
    renderWithApp(<ClientDeadlinesTab clientId={1} />)
    expect(await screen.findByRole('heading', { name: 'Open deadlines' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('a historic period', () => {
  const historic = deadline({ id: 12, kindLabel: 'VAT return', period: 'Period ending 31 Mar 2019', periodEnd: '2019-03-31', dueDate: '2019-05-07', daysLeft: -2730, historic: true, urgency: null, origin: 'imported' })

  it('reads "Historic" in the neutral tone, says no filing date is recorded, never looks overdue and sorts after the open rows', () => {
    installBridge({})
    renderWithApp(<DeadlineTable caption="Deadlines" rows={[historic, vat, accounts]} today={TODAY} onOpen={() => undefined} />)
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent?.includes('31 Mar 2019'))).toEqual([false, false, true])
    const last = rows[2]
    const pill = within(last).getByText('Historic').closest('span.rounded-full') as HTMLElement
    expect(pill.className).toContain('text-fg-muted')
    expect(pill.className).not.toContain('danger')
    expect(pill.querySelector('[aria-hidden]')?.className).not.toContain('danger')
    const due = within(last).getByText('No filing date recorded')
    expect(due.className).not.toContain('text-danger')
    expect(last.textContent).not.toMatch(/overdue/i)
    expect(within(rows[0]).getByText('7 days overdue').className).toContain('text-danger')
  })
})

describe('the deadline dialog’s history actions', () => {
  const historic = deadline({ id: 12, kindLabel: 'VAT return', period: 'Period ending 31 Mar 2019', periodEnd: '2019-03-31', dueDate: '2019-05-07', daysLeft: -2730, historic: true, urgency: null, origin: 'imported' })

  it('offers Treat as live work on a historic row beside Mark filed and Not needed, asks first, and calls deadlines.setHistoric', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(historic), 'people.directory': () => ok([]), 'deadlines.setHistoric': () => ok({ ...historic, historic: false, urgency: 'overdue' }) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <DeadlineDialog deadline={historic} onClose={() => undefined} />
        <Toaster />
      </>
    )
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Mark filed…' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Not needed…' })).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Treat as history' })).toBeNull()
    expect(dialog.textContent).not.toMatch(/overdue/i)
    await user.click(within(dialog).getByRole('button', { name: 'Treat as live work' }))
    const ask = await screen.findByRole('alertdialog')
    expect(within(ask).getByText(/goes back on the worklist, as overdue/)).toBeTruthy()
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'deadlines.setHistoric')).toHaveLength(0)
    await user.click(within(dialog).getByRole('button', { name: 'Treat as live work' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Treat as live work' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.setHistoric')).toEqual([{ id: 12, historic: false }]))
    expect(await screen.findByText('VAT return back on the worklist')).toBeTruthy()
  })

  it('offers Treat as history on an open live row to managers and partners, and calls deadlines.setHistoric after asking', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(vat), 'people.directory': () => ok([]), 'deadlines.setHistoric': () => ok({ ...vat, historic: true, urgency: null }) })
    const user = userEvent.setup()
    renderWithApp(<DeadlineDialog deadline={vat} onClose={() => undefined} />)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Treat as live work' })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Treat as history' }))
    const ask = await screen.findByRole('alertdialog')
    expect(within(ask).getByText(/leaves the worklist and the overdue count/)).toBeTruthy()
    await user.click(within(ask).getByRole('button', { name: 'Treat as history' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.setHistoric')).toEqual([{ id: 10, historic: true }]))
  })

  it('offers neither to staff, nor on a filed row', () => {
    installBridge({ 'deadlines.get': (req) => ok((req as { id: number }).id === 10 ? { ...vat, can: { change: true, assign: false } } : { ...accounts, status: 'filed', doneOn: '2026-10-20', urgency: null, can: { change: true, assign: false } }) })
    renderWithApp(<DeadlineDialog deadline={{ ...vat, can: { change: true, assign: false } }} onClose={() => undefined} />)
    expect(screen.queryByRole('button', { name: /Treat as/ })).toBeNull()
    cleanup()
    renderWithApp(<DeadlineDialog deadline={{ ...accounts, status: 'filed', doneOn: '2026-10-20', urgency: null, can: { change: true, assign: false } }} onClose={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Treat as/ })).toBeNull()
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
