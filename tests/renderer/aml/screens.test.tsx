// @vitest-environment jsdom
/**
 * The aml domain's screens with a fake main process: the AML tab (reviews
 * due first, tiles, chips, Record a check), the client file's AML tab (the
 * standing, the retention rule, the check dialog's enhanced due diligence
 * rule), Data issues (bulk resolve, waiving with a reason, the dialog's
 * record link, working down the list in the dialog with Previous and Next,
 * a choose-a-value issue's two values with its one-click fix, asked first,
 * a problem with Try again in place of the totals, the kind
 * select, column and label, and All N matching… counted first) and the
 * audit log (changed fields in words, the detail, the chain check).
 * Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AmlCheck, AmlClientRow, AmlList, AuditChainReport, AuditPage, ClientAml, DataIssue, IssueList, IssueSummary } from '@shared/contracts/aml'
import AmlTab from '@renderer/screens/compliance/AmlTab'
import ClientAmlTab from '@renderer/screens/compliance/ClientAmlTab'
import ClientIssuesTab from '@renderer/screens/data/ClientIssuesTab'
import IssuesScreen from '@renderer/screens/data/IssuesScreen'
import AuditLogTab, { prettyValue, shortValue } from '@renderer/screens/security/AuditLogTab'
import { screeningWords } from '@renderer/screens/aml/kit'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const ALDER = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' as const, noLonger: null }
const CEDAR = { id: 2, code: 'CL0002', name: 'Cedar Consulting Ltd', type: 'company' as const, noLonger: null }

function check(over: Partial<AmlCheck> = {}): AmlCheck {
  return {
    id: 10,
    client: ALDER,
    kind: 'cdd',
    kindLabel: 'Customer due diligence',
    checkedOn: '2026-10-20',
    riskLevel: 'low',
    riskReasons: 'UK trading company, known directors.',
    eddDone: false,
    eddNotes: null,
    sourceOfFunds: null,
    sourceOfWealth: null,
    idType: 'passport',
    idTypeLabel: 'Passport',
    idNumber: { set: true },
    idExpiresOn: '2031-05-04',
    idExpired: false,
    verificationMethod: 'in_person',
    electronicCheckRef: null,
    pepOutcome: 'clear',
    sanctionsOutcome: 'clear',
    outcome: 'verified',
    outcomeLabel: 'Verified',
    reviewDueOn: '2029-10-20',
    notes: null,
    checkedBy: { id: 3, name: 'Sam Staff' },
    latest: true,
    createdAt: '2026-10-20T10:00:00.000Z',
    updatedAt: '2026-10-20T10:00:00.000Z',
    updatedBy: 'Sam Staff',
    can: { edit: true, delete: false },
    ...over
  }
}

const retention = { noLonger: false, relationshipEndedOn: null, keepUntil: null, deletable: false }

function row(over: Partial<AmlClientRow> & { client: AmlClientRow['client'] }): AmlClientRow {
  return {
    assignee: { id: 3, name: 'Sam Staff' },
    standing: { state: 'in_date', label: 'In date', riskLevel: 'low', reviewDueOn: '2029-10-20', daysToReview: 1089, cddDone: true, checks: 1 },
    latest: { id: 10, kind: 'cdd', kindLabel: 'Customer due diligence', checkedOn: '2026-10-20', outcome: 'verified', outcomeLabel: 'Verified', riskLevel: 'low', pepOutcome: 'clear', sanctionsOutcome: 'clear', idType: 'passport', idExpiresOn: '2031-05-04', idExpired: false, checkedBy: { id: 3, name: 'Sam Staff' } },
    retention,
    ...over
  }
}

const overdueRow = row({
  client: CEDAR,
  assignee: { id: 2, name: 'Morgan Manager' },
  standing: { state: 'overdue', label: 'Review overdue', riskLevel: 'medium', reviewDueOn: '2025-06-01', daysToReview: -513, cddDone: true, checks: 1 },
  latest: { id: 11, kind: 'cdd', kindLabel: 'Customer due diligence', checkedOn: '2023-06-01', outcome: 'verified', outcomeLabel: 'Verified', riskLevel: 'medium', pepOutcome: 'clear', sanctionsOutcome: 'not_checked', idType: 'driving_licence', idExpiresOn: '2026-01-01', idExpired: true, checkedBy: null }
})
const noneRow = row({ client: { id: 3, code: 'CL0003', name: 'Birch Farms', type: 'partnership', noLonger: null }, assignee: null, standing: { state: 'none', label: 'No check yet', riskLevel: null, reviewDueOn: null, daysToReview: null, cddDone: false, checks: 0 }, latest: null })

function list(rows: AmlClientRow[]): AmlList {
  return {
    rows,
    total: rows.length,
    facets: {
      states: { overdue: 1, due_soon: 0, none: 1, not_verified: 0, pending: 0, in_date: 1, retained: 0 },
      risks: { low: 1, medium: 1, high: 0 },
      filters: { all: 3, due: 1, overdue: 1, none: 1, high: 0, not_verified: 0 },
      people: [
        { id: 2, name: 'Morgan Manager', count: 1 },
        { id: 3, name: 'Sam Staff', count: 1 }
      ],
      mine: 0,
      unassigned: 1
    },
    today: TODAY,
    canDelete: true
  }
}

function issue(over: Partial<DataIssue> = {}): DataIssue {
  return {
    id: 7,
    status: 'open',
    severity: 'warning',
    source: 'reference_check',
    sourceLabel: 'Reference checks',
    kind: 'utr_check',
    kindLabel: 'A reference that doesn’t pass its check (UTR)',
    title: 'The UTR doesn’t pass its check',
    detail: 'The check digit is wrong. It was saved as entered.',
    client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' },
    entity: 'client',
    entityLabel: 'Client',
    entityId: '1',
    field: 'utr',
    fieldLabel: 'UTR',
    note: null,
    firstSeenAt: '2026-10-20T10:00:00.000Z',
    lastSeenAt: '2026-10-26T10:00:00.000Z',
    statusBy: null,
    statusAt: null,
    resolvedAt: null,
    waivedReason: null,
    target: { route: 'clientFile', params: { clientId: 1, tab: 'overview' }, label: 'Open the client' },
    ...over
  }
}

const issues = (rows: DataIssue[]): IssueList => ({ rows, total: rows.length, facets: { status: { open: rows.length, in_progress: 0, resolved: 0, waived: 0 }, severity: { error: 1, warning: 1, info: 0 }, sources: [{ source: 'reference_check', label: 'Reference checks', count: rows.length }], kinds: [{ kind: 'utr_check', label: 'A reference that doesn’t pass its check (UTR)', count: rows.length }] } })
const UTR_KIND = 'A reference that doesn’t pass its check (UTR)'
const CONFLICT_KIND = 'Two different values for one field'
/** issues.list answered by kind: the UTR issue, or the conflicting value when that kind is asked for; both kinds in the facet. */
function issuesByKind(req: unknown): IssueList {
  const kind = (req as { kind?: string | null }).kind ?? null
  const conflict = issue({ id: 9, kind: 'conflicting_value', kindLabel: CONFLICT_KIND, title: 'Two values for the year end', source: 'import', sourceLabel: 'Workbook import', field: 'year_end', fieldLabel: 'Year end' })
  const list = issues(kind === 'conflicting_value' ? [conflict] : [issue()])
  return { ...list, facets: { ...list.facets, kinds: [{ kind: 'utr_check', label: UTR_KIND, count: 1 }, { kind: 'conflicting_value', label: CONFLICT_KIND, count: 1 }] } }
}
const issueSummary: IssueSummary = { open: 2, inProgress: 0, needFixing: 1, waived: 0, resolvedRecently: 3, byKind: [{ source: 'reference_check', kind: 'utr_check', label: 'A reference that doesn’t pass its check (UTR)', count: 2 }] }

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('the AML tab', () => {
  it('lists clients reviews due first, with tiles and chips that narrow the list, and opens a client’s AML tab', async () => {
    const bridge = installBridge({ 'aml.list': () => ok(list([overdueRow, noneRow, row({ client: ALDER })])) })
    const user = userEvent.setup()
    renderWithApp(<AmlTab />)
    await screen.findByText('Cedar Consulting Ltd')
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows[0].textContent).toContain('Cedar Consulting Ltd')
    expect(rows[0].textContent).toContain('Review overdue')
    expect(rows[0].textContent).toContain('Overdue by 513 days')
    expect(rows[0].textContent).toContain('ID evidence expired 1 Jan 2026')
    expect(rows[1].textContent).toContain('No check yet')
    expect(rows[2].textContent).toContain('In date')
    expect(screen.getByRole('button', { name: 'Overdue 1' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'No check yet 1' }))
    await waitFor(() => expect(callsTo(bridge, 'aml.list').some((q) => (q as { filter: string }).filter === 'none')).toBe(true))
    await user.click(rows[0])
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 2, tab: 'aml' } })
  })

  it('says what to do when there are no clients yet', async () => {
    installBridge({ 'aml.list': () => ok({ ...list([]), facets: { ...list([]).facets, filters: { all: 0, due: 0, overdue: 0, none: 0, high: 0, not_verified: 0 } } }) })
    renderWithApp(<AmlTab />)
    expect(await screen.findByText('No clients to check yet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Clients' })).toBeTruthy()
  })
})

describe('the client file’s AML tab', () => {
  const file = (over: Partial<ClientAml> = {}): ClientAml => ({
    client: ALDER,
    assignee: { id: 3, name: 'Sam Staff' },
    standing: { state: 'in_date', label: 'In date', riskLevel: 'low', reviewDueOn: '2029-10-20', daysToReview: 1089, cddDone: true, checks: 1 },
    checks: [check()],
    retention,
    today: TODAY,
    canDelete: false,
    ...over
  })

  it('shows the standing from the latest check and the checks on file', async () => {
    installBridge({ 'aml.forClient': () => ok(file()) })
    renderWithApp(<ClientAmlTab clientId={1} />)
    expect(await screen.findByText('AML standing')).toBeTruthy()
    expect(screen.getAllByText('In date').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Low risk').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Passport').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Record a review' })).toBeTruthy()
    expect(screen.getByRole('row', { name: /Open the customer due diligence of 20 Oct 2026/ })).toBeTruthy()
  })

  it('asks for customer due diligence when none is recorded, and explains the retention of a former client’s records', async () => {
    installBridge({ 'aml.forClient': () => ok(file({ checks: [], standing: { state: 'none', label: 'No check yet', riskLevel: null, reviewDueOn: null, daysToReview: null, cddDone: false, checks: 0 } })) })
    renderWithApp(<ClientAmlTab clientId={1} />)
    expect(await screen.findByText('Customer due diligence not yet recorded')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Record customer due diligence' })).toBeTruthy()
    cleanup()
    delete window.aeterna
    installBridge({
      'aml.forClient': () => ok(file({ client: { ...ALDER, noLonger: 'Former client' }, standing: { state: 'retained', label: 'Kept on file', riskLevel: 'low', reviewDueOn: '2029-10-20', daysToReview: 1089, cddDone: true, checks: 1 }, retention: { noLonger: true, relationshipEndedOn: '2026-06-30', keepUntil: '2031-06-30', deletable: false } }))
    })
    renderWithApp(<ClientAmlTab clientId={1} />)
    expect(await screen.findByText('Kept on file until 30 Jun 2031')).toBeTruthy()
  })

  it('records a check, refusing a high-risk one until enhanced due diligence is done, and shows the refusal under the field', async () => {
    const bridge = installBridge({
      'aml.forClient': () => ok(file({ checks: [], standing: { state: 'none', label: 'No check yet', riskLevel: null, reviewDueOn: null, daysToReview: null, cddDone: false, checks: 0 } })),
      'people.directory': () => ok([{ id: 1, name: 'Pat Partner', role: 'partner' }]),
      'aml.save': (req) => {
        const v = (req as { values: { riskLevel: string; eddDone: boolean } }).values
        if (v.riskLevel === 'high' && !v.eddDone) return { ok: false, error: { code: 'invalid', message: 'A high-risk client needs enhanced due diligence before the check can be saved. Tick it and say what was done.', field: 'eddDone' } }
        return ok({ check: check({ riskLevel: 'high', eddDone: true, reviewDueOn: '2027-10-27' }), note: 'Next review due in 12 months, on 27 Oct 2027.' })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <ClientAmlTab clientId={1} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('button', { name: 'Record customer due diligence' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Only needed for high-risk clients.')).toBeTruthy()
    await user.click(within(dialog).getByRole('radio', { name: /High/ }))
    expect(within(dialog).getByText('Required before this check can be saved')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Record check' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain('enhanced due diligence')
    await user.click(within(dialog).getByRole('checkbox', { name: /Enhanced due diligence done/ }))
    await user.type(within(dialog).getByLabelText(/What was done/), 'Senior approval; source of wealth checked.')
    await user.click(within(dialog).getByRole('button', { name: 'Record check' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const sent = callsTo(bridge, 'aml.save').at(-1) as { values: Record<string, unknown> }
    expect(sent.values).toMatchObject({ clientId: 1, kind: 'cdd', riskLevel: 'high', eddDone: true, eddNotes: 'Senior approval; source of wealth checked.', outcome: 'verified', reviewDueOn: null })
    expect(await screen.findByText('Next review due in 12 months, on 27 Oct 2027.')).toBeTruthy()
  })

  it('asks for the password when showing the ID number needs it, tries once more, and stays quiet when cancelled', async () => {
    let answered = 0
    const bridge = installBridge({
      'aml.forClient': () => ok(file()),
      'aml.reveal': () => (answered === 0 ? refuse('forbidden', 'For your security, enter your password again to show the ID document number.', 'reauth') : ok({ value: '533845612' })),
      'auth.reauth': () => {
        answered++
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      }
    })
    const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
    renderWithApp(
      <>
        <ClientAmlTab clientId={1} />
        <ReauthHost />
        <Toaster />
      </>
    )
    const user = userEvent.setup()
    await screen.findByText('AML standing')

    // Cancelled: the dots stay, and no error is shown.
    await user.click(screen.getByRole('button', { name: 'Show the id document number' }))
    expect(await screen.findByText('To show the ID document number, confirm it’s you.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByTestId('reauth-password')).toBeNull())
    expect(screen.queryByText('533845612')).toBeNull()
    expect(screen.queryByText('The id document number couldn’t be shown')).toBeNull()
    expect(callsTo(bridge, 'aml.reveal')).toHaveLength(1)

    // Answered: the number is asked for again and shown.
    await user.click(screen.getByRole('button', { name: 'Show the id document number' }))
    await user.type(await screen.findByTestId('reauth-password'), 'a made-up password{Enter}')
    expect(await screen.findByText('533845612')).toBeTruthy()
    expect(callsTo(bridge, 'aml.reveal')).toHaveLength(3)
    expect(screen.queryByText('The id document number couldn’t be shown')).toBeNull()
  })

  it('still shows any other refusal of the ID number as an error', async () => {
    installBridge({
      'aml.forClient': () => ok(file()),
      'aml.reveal': () => refuse('forbidden', 'Only a manager or a partner can see an ID document number.')
    })
    renderWithApp(
      <>
        <ClientAmlTab clientId={1} />
        <Toaster />
      </>
    )
    const user = userEvent.setup()
    await screen.findByText('AML standing')
    await user.click(screen.getByRole('button', { name: 'Show the id document number' }))
    expect(await screen.findByText('The id document number couldn’t be shown')).toBeTruthy()
    expect(screen.getByText('Only a manager or a partner can see an ID document number.')).toBeTruthy()
  })
})

describe('the Data issues screen', () => {
  it('lists issues, resolves several with the tick boxes, and waives one with a reason', async () => {
    const bridge = installBridge({
      'issues.list': () => ok(issues([issue({ id: 8, severity: 'error', title: 'Two rows in the workbook name this client', client: { id: 2, code: 'CL0002', name: 'Cedar Consulting Ltd' }, source: 'import', sourceLabel: 'Workbook import' }), issue()])),
      'issues.summary': () => ok(issueSummary),
      'issues.setStatus': (req) => {
        const r = req as { ids: number[] }
        return ok({ changed: r.ids.length, issues: [] })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <IssuesScreen params={{}} />
        <Toaster />
      </>
    )
    expect(await screen.findByText('2 issues open · 1 needs fixing')).toBeTruthy()
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows[0].textContent).toContain('Needs fixing')
    expect(rows[0].textContent).toContain('Cedar Consulting Ltd')
    expect(rows[1].textContent).toContain('UTR')
    const boxes = within(screen.getByRole('table')).getAllByRole('checkbox')
    await user.click(boxes[1])
    await user.click(boxes[2])
    expect(screen.getByText('2 issues ticked')).toBeTruthy()
    await user.click(screen.getByTestId('issues-bulk-resolve'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus')).toEqual([{ ids: [8, 7], status: 'resolved', reason: null }]))
    expect(await screen.findByText('2 issues marked resolved')).toBeTruthy()
    // Waiving asks why.
    await user.click(within(screen.getByRole('table')).getAllByRole('checkbox')[2])
    await user.click(screen.getByRole('button', { name: 'Waive…' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByTestId('issues-waive-confirm'))
    expect(within(dialog).getByText('Say why it isn’t a problem, for whoever reads the register later.')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Why it isn’t a problem/), 'HMRC confirmed it by letter.')
    await user.click(within(dialog).getByTestId('issues-waive-confirm'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus').at(-1)).toEqual({ ids: [7], status: 'waived', reason: 'HMRC confirmed it by letter.' }))
  })

  it('opens an issue with the way to put it right, and a note', async () => {
    const bridge = installBridge({
      'issues.list': () => ok(issues([issue()])),
      'issues.summary': () => ok(issueSummary),
      'issues.setNote': (req) => ok(issue({ note: (req as { note: string }).note }))
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <IssuesScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Field: UTR')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Note/), 'Asked the client for the HMRC letter.')
    await user.click(within(dialog).getByTestId('issue-save-note'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setNote')).toEqual([{ id: 7, note: 'Asked the client for the HMRC letter.' }]))
    await user.click(within(dialog).getByRole('button', { name: 'Open the client' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'clientFile', params: { clientId: 1, tab: 'overview' } })
  })

  it('works down the list in the dialog: each change moves on to the next issue, Previous and Next move through it, the last change closes it, and Escape closes it', async () => {
    const held = [
      issue({ id: 21, title: 'The UTR doesn’t pass its check' }),
      issue({ id: 22, title: 'The VAT number doesn’t pass its check', field: 'vat_number', fieldLabel: 'VAT number' }),
      issue({ id: 23, title: 'The PAYE reference is a placeholder', field: 'paye_reference', fieldLabel: 'PAYE reference' })
    ]
    const changed = new Map<number, string>()
    const bridge = installBridge({
      // The open view: an issue leaves it once resolved or waived.
      'issues.list': () => {
        const open = issues(held.filter((i) => !changed.has(i.id)))
        return ok({ ...open, facets: { ...open.facets, status: { ...open.facets.status, resolved: changed.size } } })
      },
      'issues.summary': () => ok(issueSummary),
      'issues.setStatus': (req) => {
        const r = req as { ids: number[]; status: string }
        for (const id of r.ids) changed.set(id, r.status)
        return ok({ changed: r.ids.length, issues: [] })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <IssuesScreen params={{}} />
        <Toaster />
      </>
    )
    const shows = (dialog: HTMLElement, title: string): void => {
      expect(within(dialog).getByText(title)).toBeTruthy()
    }
    // Escape closes it as before, changing nothing.
    await user.click(await screen.findByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'issues.setStatus')).toHaveLength(0)

    // Next and Previous move through the list, with the issue's place in it.
    await user.click(screen.getByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByTestId('issue-position').textContent).toBe('Issue 1 of 3')
    expect((within(dialog).getByTestId('issue-previous') as HTMLButtonElement).disabled).toBe(true)
    await user.click(within(dialog).getByTestId('issue-next'))
    shows(dialog, 'The VAT number doesn’t pass its check')
    expect(within(dialog).getByText('Field: VAT number')).toBeTruthy()
    expect(within(dialog).getByTestId('issue-position').textContent).toBe('Issue 2 of 3')
    await user.click(within(dialog).getByTestId('issue-previous'))
    shows(dialog, 'The UTR doesn’t pass its check')
    expect(within(dialog).getByTestId('issue-position').textContent).toBe('Issue 1 of 3')

    // Resolving the first keeps the dialog open on the second, the toast saying what became of the first.
    await user.click(within(dialog).getByTestId('issue-resolve'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus')).toEqual([{ ids: [21], status: 'resolved', reason: null }]))
    expect(await screen.findByText('1 issue marked resolved')).toBeTruthy()
    await waitFor(() => shows(dialog, 'The VAT number doesn’t pass its check'))
    await waitFor(() => expect(within(dialog).getByTestId('issue-position').textContent).toBe('Issue 1 of 2'))

    // Waiving the second, with a reason, moves on to the third.
    await user.click(within(dialog).getByRole('button', { name: 'Waive…' }))
    const waive = await screen.findByRole('dialog', { name: 'Waive this issue?' })
    await user.type(within(waive).getByLabelText(/Why it isn’t a problem/), 'HMRC confirmed it by letter.')
    await user.click(within(waive).getByTestId('issues-waive-confirm'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus').at(-1)).toEqual({ ids: [22], status: 'waived', reason: 'HMRC confirmed it by letter.' }))
    expect(await screen.findByText('1 issue waived')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Waive this issue?' })).toBeNull())
    await waitFor(() => shows(dialog, 'The PAYE reference is a placeholder'))
    expect(within(dialog).getByText('Field: PAYE reference')).toBeTruthy()
    // The only issue left in the list: no place to show, nothing to move to.
    await waitFor(() => expect(within(dialog).queryByTestId('issue-position')).toBeNull())

    // Resolving the last one closes the dialog.
    await user.click(within(dialog).getByTestId('issue-resolve'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus').at(-1)).toEqual({ ids: [23], status: 'resolved', reason: null }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'issues.setStatus')).toHaveLength(3)
    expect((await screen.findAllByText('1 issue marked resolved')).length).toBeGreaterThan(0)
  })

  it('shows a choose-a-value issue’s two values and uses the workbook’s in one click, asked first, moving on; Cancel on the rule’s date changes nothing', async () => {
    const ctTitle = 'Two different values for CT_UTR on one client; the first was kept'
    const dueTitle = 'Accounts for the period ending 31 Dec 2025: the workbook says due 31 Oct 2026, the statutory rule gives 30 Sep 2026'
    const held = [
      issue({ id: 31, kind: 'conflicting_value', kindLabel: CONFLICT_KIND, title: ctTitle, source: 'import', sourceLabel: 'Workbook import', field: 'ct_utr', fieldLabel: 'Corporation Tax UTR', values: { choice: 'other', kept: '2345678912', other: '1112223334' } }),
      issue({
        id: 32,
        kind: 'due_date_differs_from_rule',
        kindLabel: 'Due date differs from the statutory rule',
        title: dueTitle,
        source: 'import',
        sourceLabel: 'Workbook import',
        entity: 'deadline',
        entityLabel: 'Deadline',
        field: 'due_date',
        fieldLabel: 'Due date',
        values: { choice: 'rule', workbook: '2026-10-31', rule: '2026-09-30' }
      })
    ]
    const used = new Set<number>()
    const bridge = installBridge({
      // The open view: an issue leaves it once its value is used.
      'issues.list': () => ok(issues(held.filter((i) => !used.has(i.id)))),
      'issues.summary': () => ok(issueSummary),
      'issues.applyValue': (req) => {
        const r = req as { id: number }
        used.add(r.id)
        return ok({ ...held.find((i) => i.id === r.id)!, status: 'resolved' as const })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <IssuesScreen params={{}} />
        <Toaster />
      </>
    )
    await user.click(await screen.findByRole('row', { name: new RegExp(`Open the issue “${ctTitle}”`) }))
    const dialog = await screen.findByRole('dialog')
    // Both values, the one on file now and the workbook's other one.
    const values = within(dialog).getByTestId('issue-values')
    expect(within(values).getByText('On file now')).toBeTruthy()
    expect(within(values).getByText('2345678912')).toBeTruthy()
    expect(within(values).getByText('The workbook’s other value')).toBeTruthy()
    expect(within(values).getByText('1112223334')).toBeTruthy()

    // Asked first, then used: the toast says so and the dialog moves on to the next issue.
    await user.click(within(values).getByRole('button', { name: 'Use the workbook’s value' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Use the workbook’s other value?' })
    expect(ask.textContent).toContain('Corporation Tax UTR for Alder Bakeries Ltd becomes 1112223334 in place of 2345678912')
    await user.click(within(ask).getByRole('button', { name: 'Use the workbook’s value' }))
    await waitFor(() => expect(callsTo(bridge, 'issues.applyValue')).toEqual([{ id: 31, choice: 'other' }]))
    expect(await screen.findByText('Used the workbook’s value')).toBeTruthy()
    await waitFor(() => expect(within(dialog).getByText(dueTitle)).toBeTruthy())

    // The due date's issue offers the rule's date; Cancel calls nothing and leaves it open.
    const dates = within(dialog).getByTestId('issue-values')
    expect(within(dates).getByText('The workbook’s due date')).toBeTruthy()
    expect(within(dates).getByText('31 October 2026')).toBeTruthy()
    expect(within(dates).getByText('The statutory rule’s date')).toBeTruthy()
    expect(within(dates).getByText('30 September 2026')).toBeTruthy()
    await user.click(within(dates).getByRole('button', { name: 'Use the rule’s date' }))
    const rule = await screen.findByRole('alertdialog', { name: 'Use the rule’s date?' })
    expect(rule.textContent).toContain('becomes due on 30 September 2026, the statutory rule’s date, in place of 31 October 2026')
    await user.click(within(rule).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'issues.applyValue')).toHaveLength(1)
    expect(within(dialog).getByText(dueTitle)).toBeTruthy()
  })

  it('shows a problem with Try again in place of the totals when they can’t be worked out, and the list still works', async () => {
    let answered = 0
    const bridge = installBridge({
      'issues.list': () => ok(issues([issue()])),
      'issues.summary': () => (answered++ === 0 ? refuse('unavailable', 'The database is busy.') : ok(issueSummary))
    })
    const user = userEvent.setup()
    renderWithApp(<IssuesScreen params={{}} />)
    const problem = await screen.findByRole('alert')
    expect(within(problem).getByText('The totals couldn’t be worked out')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    expect(screen.queryByText('Need fixing')).toBeNull()
    expect(screen.queryByText('Resolved this month')).toBeNull()
    expect(await screen.findByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ })).toBeTruthy()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('2 issues open · 1 needs fixing')).toBeTruthy()
    expect(screen.getByText('Resolved this month')).toBeTruthy()
    expect(screen.queryByText('The totals couldn’t be worked out')).toBeNull()
    expect(callsTo(bridge, 'issues.summary')).toHaveLength(2)
  })

  it('narrows the list by kind with the Kind select, shows the kind in the table and the dialog, and Clear takes it off', async () => {
    const bridge = installBridge({ 'issues.list': (req) => ok(issuesByKind(req)), 'issues.summary': () => ok(issueSummary) })
    const user = userEvent.setup()
    renderWithApp(<IssuesScreen params={{}} />)
    const utrRow = await screen.findByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ })
    expect(callsTo(bridge, 'issues.list')[0]).toMatchObject({ kind: null })
    expect(within(screen.getByRole('table')).getByRole('columnheader', { name: /Kind/ })).toBeTruthy()
    expect(utrRow.textContent).toContain(UTR_KIND)
    const select = screen.getByRole('combobox', { name: 'Kind' }) as HTMLSelectElement
    expect(within(select).getByRole('option', { name: `${CONFLICT_KIND} (1)` })).toBeTruthy()
    await user.selectOptions(select, 'conflicting_value')
    await waitFor(() => expect(callsTo(bridge, 'issues.list').at(-1)).toMatchObject({ kind: 'conflicting_value' }))
    const conflictRow = await screen.findByRole('row', { name: /Open the issue “Two values for the year end”/ })
    expect(conflictRow.textContent).toContain(CONFLICT_KIND)
    expect(screen.queryByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => expect(callsTo(bridge, 'issues.list').at(-1)).toMatchObject({ kind: null }))
    expect((screen.getByRole('combobox', { name: 'Kind' }) as HTMLSelectElement).value).toBe('')
    await user.click(await screen.findByRole('row', { name: /Open the issue “The UTR doesn’t pass its check”/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Kind')).toBeTruthy()
    expect(within(dialog).getByText(UTR_KIND)).toBeTruthy()
  })

  it('reads the kind from the route and shows it as chosen', async () => {
    const bridge = installBridge({ 'issues.list': (req) => ok(issuesByKind(req)), 'issues.summary': () => ok(issueSummary) })
    renderWithApp(<IssuesScreen params={{ kind: 'conflicting_value' }} />)
    expect(await screen.findByRole('row', { name: /Open the issue “Two values for the year end”/ })).toBeTruthy()
    expect(callsTo(bridge, 'issues.list')[0]).toMatchObject({ kind: 'conflicting_value' })
    expect((screen.getByRole('combobox', { name: 'Kind' }) as HTMLSelectElement).value).toBe('conflicting_value')
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy()
  })

  it('changes every matching issue from the bulk bar with nothing ticked: counted first, a reason asked before waiving, the filters sent', async () => {
    const bridge = installBridge({
      'issues.list': (req) => ok({ ...issuesByKind(req), total: 110 }),
      'issues.summary': () => ok(issueSummary),
      'issues.setStatus': (req) => {
        const r = req as { status: string; preview?: true }
        if (r.preview) return ok({ matched: 110, changed: r.status === 'resolved' ? 108 : 110, issues: [] })
        return ok({ matched: 110, changed: 110, issues: [] })
      }
    })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <IssuesScreen params={{ kind: 'conflicting_value' }} />
        <Toaster />
      </>
    )
    expect(await screen.findByRole('row', { name: /Open the issue “Two values for the year end”/ })).toBeTruthy()
    const query = { view: 'open', severity: null, source: null, kind: 'conflicting_value', search: '', clientId: null }
    await user.click(await screen.findByRole('button', { name: 'All 110 matching…' }))
    const dialog = await screen.findByRole('dialog')
    // Counted first, for resolving, with the list's own filters.
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus')).toEqual([{ query, status: 'resolved', preview: true }]))
    expect(await within(dialog).findByText('Resolve 108 issues of this kind?')).toBeTruthy()
    expect(within(dialog).getByTestId('issues-matching-count').textContent).toContain('2 are already resolved and stay as they are')
    // Waiving is counted again, and asks why before anything is sent.
    await user.click(within(dialog).getByRole('radio', { name: 'Waived' }))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus').at(-1)).toEqual({ query, status: 'waived', preview: true }))
    expect(await within(dialog).findByText('Waive 110 issues of this kind?')).toBeTruthy()
    await user.click(within(dialog).getByTestId('issues-matching-confirm'))
    expect(within(dialog).getByText('Say why they aren’t a problem, for whoever reads the register later.')).toBeTruthy()
    expect(callsTo(bridge, 'issues.setStatus').filter((r) => !(r as { preview?: true }).preview)).toHaveLength(0)
    await user.type(within(dialog).getByLabelText(/Why they aren’t a problem/), 'Checked once; nothing to put right.')
    await user.click(within(dialog).getByTestId('issues-matching-confirm'))
    await waitFor(() => expect(callsTo(bridge, 'issues.setStatus').at(-1)).toEqual({ query, status: 'waived', reason: 'Checked once; nothing to put right.' }))
    expect(await screen.findByText('110 issues waived')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows a refused count in its place and can’t be confirmed, and ticking a row brings back the bar over the ticked issues', async () => {
    const bridge = installBridge({
      'issues.list': () => ok({ ...issues([issue(), issue({ id: 8, title: 'The VAT number doesn’t pass its check' })]), total: 6200 }),
      'issues.summary': () => ok(issueSummary),
      'issues.setStatus': () => refuse('invalid', '6,200 issues match the filters; change at most 5,000 at once. Narrow the filters first.', 'query')
    })
    const user = userEvent.setup()
    renderWithApp(<IssuesScreen params={{}} />)
    await user.click(await screen.findByRole('button', { name: 'All 6,200 matching…' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('6,200 issues match the filters; change at most 5,000 at once. Narrow the filters first.')).toBeTruthy()
    expect(within(dialog).getByText('Resolve 6,200 matching issues?')).toBeTruthy()
    expect((within(dialog).getByTestId('issues-matching-confirm') as HTMLButtonElement).disabled).toBe(true)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(callsTo(bridge, 'issues.setStatus')).toEqual([{ query: { view: 'open', severity: null, source: null, kind: null, search: '', clientId: null }, status: 'resolved', preview: true }])
    await user.click(within(screen.getByRole('table')).getAllByRole('checkbox')[1])
    expect(screen.getByText('1 issue ticked')).toBeTruthy()
    expect(screen.getByTestId('issues-bulk-resolve')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /matching…/ })).toBeNull()
  })

  it('celebrates an empty register', async () => {
    installBridge({ 'issues.list': () => ok({ rows: [], total: 0, facets: { status: { open: 0, in_progress: 0, resolved: 0, waived: 0 }, severity: { error: 0, warning: 0, info: 0 }, sources: [], kinds: [] } }), 'issues.summary': () => ok({ open: 0, inProgress: 0, needFixing: 0, waived: 0, resolvedRecently: 0, byKind: [] }) })
    renderWithApp(<IssuesScreen params={{}} />)
    expect(await screen.findByText('No data issues')).toBeTruthy()
  })

  it('shows a client’s own issues on the client file', async () => {
    installBridge({ 'issues.list': () => ok(issues([issue()])) })
    renderWithApp(<ClientIssuesTab clientId={1} />)
    expect(await screen.findByText('1 issue open')).toBeTruthy()
    expect(screen.getByRole('row', { name: /Open the issue/ })).toBeTruthy()
  })
})

describe('the audit log', () => {
  const page: AuditPage = {
    entries: [
      {
        id: 12,
        at: '2026-10-27T09:30:00.000Z',
        actor: { kind: 'user', id: 1, name: 'Pat Partner' },
        who: 'Pat Partner',
        action: 'clients.update',
        actionLabel: 'Clients · changed',
        entity: 'client',
        entityLabel: 'Client',
        entityId: '1',
        client: { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' },
        summary: 'Changed Alder Bakeries Ltd (VAT number, email)',
        changed: [
          { field: 'vat_number', label: 'VAT number', before: null, after: 'GB999999973' },
          { field: 'email', label: 'email', before: 'old@alder.example', after: 'office@alder.example' }
        ],
        before: { vat_number: null, email: 'old@alder.example' },
        after: { vat_number: 'GB999999973', email: 'office@alder.example' },
        truncated: false
      },
      {
        id: 11,
        at: '2026-10-26T09:00:00.000Z',
        actor: { kind: 'system', id: null, name: 'Deadline check' },
        who: 'Deadline check',
        action: 'deadlines.recheck',
        actionLabel: 'Deadlines · rechecked',
        entity: 'deadline',
        entityLabel: 'Deadline',
        entityId: null,
        client: null,
        summary: 'Worked out deadlines again',
        changed: [],
        before: null,
        after: null,
        truncated: false
      }
    ],
    total: 2,
    nextBeforeId: null,
    people: [{ id: 1, name: 'Pat Partner', count: 1 }],
    systemEntries: 1,
    actions: [
      { action: 'clients.update', label: 'Clients · changed', count: 1 },
      { action: 'deadlines.recheck', label: 'Deadlines · rechecked', count: 1 }
    ],
    entities: [
      { entity: 'client', label: 'Client', count: 1 },
      { entity: 'deadline', label: 'Deadline', count: 1 }
    ]
  }
  const intact: AuditChainReport = { ok: true, entries: 2, checkedAt: '2026-10-27T10:00:00.000Z', head: { id: 12, at: '2026-10-27T09:30:00.000Z', fingerprint: 'A1B2 C3D4 E5F6 A7B8' }, problem: null, ms: 3 }

  it('lists entries with the fields changed in words, opens the detail, and says the chain is intact', async () => {
    installBridge({ 'audit.list': () => ok(page), 'audit.check': () => ok(intact) })
    const user = userEvent.setup()
    renderWithApp(<AuditLogTab />)
    expect(await screen.findByText('The log is intact')).toBeTruthy()
    expect(screen.getByText('A1B2 C3D4 E5F6 A7B8')).toBeTruthy()
    const items = within(screen.getByTestId('audit-entries')).getAllByRole('listitem')
    expect(items[0].textContent).toContain('Pat Partner')
    expect(items[0].textContent).toContain('Changed: VAT number, email')
    expect(items[1].textContent).toContain('Deadline check')
    await user.click(within(items[0]).getByRole('button', { name: 'Show the detail of entry 12' }))
    expect(within(items[0]).getByRole('table', { name: 'Fields changed in entry 12' })).toBeTruthy()
    expect(within(items[0]).getByText('GB999999973')).toBeTruthy()
    expect(screen.getByText('Showing 2 of 2 entries.')).toBeTruthy()
  })

  it('names an entry changed outside the app, and narrows by person', async () => {
    const bridge = installBridge({
      'audit.list': () => ok(page),
      'audit.check': () => ok({ ...intact, ok: false, problem: { firstBadId: 11, reason: 'changed', message: 'Audit entry 11 was changed outside the app.' } })
    })
    const user = userEvent.setup()
    renderWithApp(<AuditLogTab />)
    expect(await screen.findByText('The log was changed outside the app')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Audit entry 11 was changed outside the app.')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Who' }), 'system')
    await waitFor(() => expect(callsTo(bridge, 'audit.list').some((q) => (q as { actor: unknown }).actor === 'system')).toBe(true))
  })

  it('reads values and screening for the screen', () => {
    expect(prettyValue({ a: 1 })).toBe('{\n  "a": 1\n}')
    expect(prettyValue('text')).toBe('text')
    expect(prettyValue(null)).toBe('')
    expect(shortValue(null)).toBe('—')
    expect(shortValue('x'.repeat(100))).toHaveLength(80)
    expect(screeningWords('clear', 'clear')).toEqual({ text: 'Clear', tone: 'success' })
    expect(screeningWords('not_checked', 'not_checked')).toEqual({ text: 'Not screened', tone: 'neutral' })
    expect(screeningWords('pep', 'clear')).toEqual({ text: 'PEP', tone: 'danger' })
    expect(screeningWords('clear', 'potential_match').text).toBe('possible sanctions match')
    expect(screeningWords('associate', 'not_checked')).toEqual({ text: 'PEP associate · sanctions not screened', tone: 'warning' })
  })
})
