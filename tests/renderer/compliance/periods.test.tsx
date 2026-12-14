// @vitest-environment jsdom
/**
 * The Accounting periods card on the client file's Deadlines tab, its
 * Change the accounting period… dialog, and the client edit dialog's
 * year-end hint and Stop deadlines… offer (07 §36.5, §36.7; P7.50, P7.50a,
 * P7.50b, P7.52d, P7.52g): each period listed with its source, the change
 * and row actions for managers and partners only; the three modes and what
 * each sends to
 * the preview (the AA01 date asked for a shortened or extended change, the
 * 7-day option); the preview's check and rows, then the save with its
 * reason; a recorded period's Change… opening the same dialog, under the
 * same name, prefilled with the period as recorded; Confirm as shortened and
 * It was extended opening the dialog prefilled; and choosing Ceased or
 * Dissolved offering Stop deadlines…,
 * which saves the changes and opens the Stop dialog on the Deadlines tab;
 * and Companies House's notes on the card, for everyone, with *Record
 * Companies House's period* (the dialog prefilled, then the preview and the
 * save) and *Use Companies House's date* (asked first, then the override)
 * for a manager or partner, nothing sent before a person acts.
 * A fake main process and made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientDeadlines, ListedPeriod, PeriodChNote, PeriodList, PeriodPreview, PeriodPreviewInput, PeriodSaveResult } from '@shared/contracts/compliance'
import { Toaster } from '@renderer/components/layout/Toaster'
import { ClientEditDialog } from '@renderer/screens/clients/ClientEditDialog'
import ClientDeadlinesTab from '@renderer/screens/compliance/ClientDeadlinesTab'
import { useRouter } from '@renderer/stores/router'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, client, installBridge, ok, renderWithApp, type Answer } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' as const, noLonger: null }

function forClient(over: Partial<ClientDeadlines> = {}): ClientDeadlines {
  return {
    client: CLIENT,
    open: [],
    openGroups: [],
    done: [],
    historic: [],
    cannotWorkOut: [],
    noLonger: false,
    stoppedOn: null,
    tradingStoppedOn: null,
    hiddenOpen: 0,
    hasDeadlineServices: true,
    today: TODAY,
    ...over
  }
}

function period(over: Partial<ListedPeriod>): ListedPeriod {
  return {
    id: null,
    scope: 'accounts',
    startsOn: '2026-04-01',
    endsOn: '2027-03-31',
    source: 'worked_out',
    sourceLabel: 'Worked out',
    first: false,
    change: null,
    origin: null,
    referenceDate: null,
    noticeOn: null,
    ctNoticeServedOn: null,
    reason: null,
    evidence: null,
    limitException: null,
    limitExceptionReason: null,
    ...over
  }
}

const filed = period({ startsOn: '2024-04-01', endsOn: '2025-03-31', source: 'filing', sourceLabel: 'From a filing' })
const shortened = period({ id: 7, startsOn: '2025-04-01', endsOn: '2025-12-31', source: 'recorded', sourceLabel: 'Recorded', change: 'shortened', origin: 'person', noticeOn: '2025-10-15', reason: 'AA01 filed to line up with the group' })
const workedOut = period({ startsOn: '2026-01-01', endsOn: '2026-12-31', source: 'worked_out', sourceLabel: 'Worked out' })
const assumed = period({ startsOn: '2026-04-01', endsOn: '2026-12-31', source: 'assumed_shortened', sourceLabel: 'Assumed shortened' })

function list(periods: ListedPeriod[], companiesHouse?: PeriodChNote[]): PeriodList {
  return { clientId: 1, client: CLIENT.name, yearEnd: { month: 12, day: 31 }, periods, ...(companiesHouse ? { companiesHouse } : {}) }
}

/** Companies House's next accounts made up to 31 Mar 2027: the worked-out period extended, the year end 31 March from now on. */
const NEXT_REASON = 'Companies House has the next accounts made up to 31 Mar 2027, for the period from 1 Jan 2026.'
const chNext: PeriodChNote = {
  code: 'ch_period_differs',
  which: 'next',
  companiesHouse: { startsOn: '2026-01-01', endsOn: '2027-03-31' },
  ours: { start: '2026-01-01', end: '2026-12-31' },
  message: 'Companies House has the next accounts made up to 31 Mar 2027, and the client’s file has the period 1 Jan 2026 to 31 Dec 2026. Check the period with Companies House, or use Record Companies House’s period.',
  record: { clientId: 1, id: null, scope: 'accounts', startsOn: '2026-01-01', endsOn: '2027-03-31', change: 'extended', origin: 'companies_house', reason: NEXT_REASON, yearEnd: { month: 3, day: 31 } }
}

/** Companies House's last accounts filed to 30 Nov 2025: the recorded shortened period (id 7) shorter still, the year end left as it is. */
const LAST_REASON = 'Companies House has the last accounts filed for 1 Apr 2025 to 30 Nov 2025.'
const chLast: PeriodChNote = {
  code: 'ch_period_differs',
  which: 'last',
  companiesHouse: { startsOn: '2025-04-01', endsOn: '2025-11-30' },
  ours: { start: '2025-04-01', end: '2025-12-31' },
  message: 'Companies House has the last accounts filed for 1 Apr 2025 to 30 Nov 2025, and the client’s file has the period 1 Apr 2025 to 31 Dec 2025. Check the period with Companies House, or use Record Companies House’s period.',
  record: { clientId: 1, id: 7, scope: 'accounts', startsOn: '2025-04-01', endsOn: '2025-11-30', change: 'shortened', origin: 'companies_house', reason: LAST_REASON, yearEnd: null }
}

/** Companies House's accounts due date for the period ending 31 Dec 2026, with its open accounts row (id 41) to change. */
const DUE_WHY = 'Companies House has the accounts for the period ending 31 Dec 2026 due on 31 Oct 2027.'
const chDue: PeriodChNote = {
  code: 'ch_due_differs',
  period: { start: '2026-01-01', end: '2026-12-31' },
  ours: '2027-09-30',
  companiesHouse: '2027-10-31',
  message: 'Companies House has the accounts for the period ending 31 Dec 2026 due on 31 Oct 2027, and the client’s file has 30 Sep 2027. Check the date with Companies House, or choose Use Companies House’s date.',
  use: { id: 41, dueDate: '2027-10-31', why: DUE_WHY }
}

/** What main's preview answers for the input sent: the period as given, with no deadline changes unless asked. */
function previewOf(input: PeriodPreviewInput, over: Partial<PeriodPreview> = {}): PeriodPreview {
  return {
    clientId: input.clientId,
    client: CLIENT.name,
    period: {
      id: input.id ?? null,
      scope: input.scope ?? 'accounts',
      startsOn: input.startsOn,
      endsOn: input.endsOn,
      change: input.change,
      origin: input.origin ?? 'person',
      referenceDate: input.referenceDate ?? null,
      noticeOn: input.noticeOn ?? null,
      ctNoticeServedOn: input.ctNoticeServedOn ?? null,
      reason: input.reason ?? null,
      evidence: input.evidence ?? null,
      limitException: input.limitException ?? null,
      limitExceptionReason: input.limitExceptionReason ?? null
    },
    yearEnd: { before: { month: 12, day: 31 }, after: input.yearEnd ?? null },
    check: { errors: [], warnings: [] },
    breakerCount: 0,
    moved: [],
    redated: [],
    added: [],
    revived: [],
    retired: [],
    removed: [],
    noted: [],
    ...over
  }
}

const previewing =
  (over: Partial<PeriodPreview> = {}): Answer =>
  (req) =>
    ok(previewOf(req as PeriodPreviewInput, over))

const signedIn = (role: 'staff' | 'manager' | 'partner'): Answer => () =>
  ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 2, username: `${role}.person`, name: `A ${role}`, role }, firmName: 'Alder & Birch LLP' })

/** The field in the dialog with this label. */
const field = (dialog: HTMLElement, label: RegExp): HTMLInputElement => within(dialog).getByLabelText(label) as HTMLInputElement

const date = (dialog: HTMLElement, label: RegExp, value: string): void => {
  fireEvent.change(field(dialog, label), { target: { value } })
}

function renderTab(): void {
  renderWithApp(
    <>
      <ClientDeadlinesTab clientId={1} />
      <Toaster />
    </>
  )
}

/** Renders the Deadlines tab, opens Change the accounting period… and returns the dialog. */
async function openChange(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderTab()
  await user.click(await screen.findByTestId('period-change'))
  return screen.findByRole('dialog', { name: 'Change the accounting period' })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  vi.useRealTimers()
})

describe('the Accounting periods card on the Deadlines tab', () => {
  it('lists each period with its source, below the deadlines, with the change and row actions for a partner', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([filed, shortened, workedOut])) })
    renderTab()
    const table = await screen.findByRole('table', { name: 'Accounting periods' })
    expect(callsTo(bridge, 'accountingPeriods.list')).toEqual([{ clientId: 1 }])
    expect(within(table).getByText('From a filing')).toBeTruthy()
    expect(within(table).getByText('Recorded · shortened')).toBeTruthy()
    expect(within(table).getByText('Worked out')).toBeTruthy()
    expect(screen.getByTestId('period-change').textContent).toContain('Change the accounting period…')
    expect(within(table).getByRole('button', { name: 'Change the period 1 Apr 2025 to 31 Dec 2025' })).toBeTruthy()
    expect(within(table).getByRole('button', { name: 'Remove the period 1 Apr 2025 to 31 Dec 2025' })).toBeTruthy()
    // A worked-out or filed period has no actions of its own.
    expect(within(table).getAllByRole('button', { name: /^Change the period/ })).toHaveLength(1)
    const open = screen.getByRole('heading', { name: 'Open deadlines' })
    expect(open.compareDocumentPosition(screen.getByRole('heading', { name: 'Accounting periods' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('lists the periods for staff, with no way to change them', async () => {
    installBridge({ 'auth.status': signedIn('staff'), 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([shortened, assumed])) })
    renderTab()
    const table = await screen.findByRole('table', { name: 'Accounting periods' })
    expect(within(table).getByText('Recorded · shortened')).toBeTruthy()
    expect(within(table).getByText('Assumed shortened')).toBeTruthy()
    await waitFor(() => expect(screen.queryByTestId('period-change')).toBeNull())
    expect(within(table).queryByRole('button')).toBeNull()
  })

  it('is not offered for a former client, and its periods are not asked for', async () => {
    const bridge = installBridge({
      'deadlines.forClient': () => ok(forClient({ client: { ...CLIENT, noLonger: 'Former client' }, noLonger: true, hasDeadlineServices: false, hiddenOpen: 2 })),
      'accountingPeriods.list': () => ok(list([workedOut]))
    })
    renderTab()
    expect(await screen.findByRole('heading', { name: 'No deadlines: former client' })).toBeTruthy()
    expect(screen.queryByTestId('accounting-periods')).toBeNull()
    expect(callsTo(bridge, 'accountingPeriods.list')).toEqual([])
  })
})

describe('the three modes of Change the accounting period…', () => {
  it('this period only: a one-off period of account by default, the year end left as it is', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    expect(within(dialog).getByRole('radio', { name: /^This period only/ }).getAttribute('aria-checked')).toBe('true')
    expect(within(dialog).queryByTestId('period-new-year-end')).toBeNull()
    date(dialog, /^First day/, '2026-01-01')
    date(dialog, /^Last day/, '2026-12-20')
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toEqual({
      clientId: 1,
      id: null,
      scope: 'accounts',
      startsOn: '2026-01-01',
      endsOn: '2026-12-20',
      change: 'one_off',
      origin: 'person',
      referenceDate: null,
      noticeOn: null,
      ctNoticeServedOn: null,
      limitException: null,
      limitExceptionReason: null,
      reason: null,
      evidence: null,
      yearEnd: null
    })
  })

  it('change the year end from now on: asks for the AA01 date first, and sends the year end the period ends on', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    await user.click(within(dialog).getByRole('radio', { name: /^Change the year end from now on/ }))
    expect(within(dialog).queryByText('Kind of period')).toBeNull()
    date(dialog, /^First day/, '2026-01-01')
    date(dialog, /^Last day/, '2026-09-30')
    expect(within(dialog).getByTestId('period-new-year-end').textContent).toBe('The year end becomes 30 September (now 31 December).')
    await user.click(within(dialog).getByTestId('period-preview'))
    expect(within(dialog).getByText('Enter the day the AA01 notice was given to Companies House: a shortened or extended period needs it.')).toBeTruthy()
    expect(callsTo(bridge, 'accountingPeriods.preview')).toEqual([])
    date(dialog, /^AA01 notice given on/, '2026-06-15')
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toMatchObject({ scope: 'accounts', startsOn: '2026-01-01', endsOn: '2026-09-30', change: 'shortened', noticeOn: '2026-06-15', referenceDate: null, yearEnd: { month: 9, day: 30 } })
  })

  it('change the year end from now on with the 7-day option: the year end follows the accounting reference date', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    await user.click(within(dialog).getByRole('radio', { name: /^Change the year end from now on/ }))
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /^How the period changed/ }), 'extended')
    date(dialog, /^First day/, '2026-01-01')
    date(dialog, /^Last day/, '2027-03-27')
    date(dialog, /^AA01 notice given on/, '2026-11-02')
    await user.click(within(dialog).getByRole('checkbox', { name: /^Made up to a date within 7 days/ }))
    date(dialog, /^Accounting reference date/, '2027-03-31')
    expect(within(dialog).getByTestId('period-new-year-end').textContent).toBe('The year end becomes 31 March (now 31 December).')
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toMatchObject({ change: 'extended', endsOn: '2027-03-27', noticeOn: '2026-11-02', referenceDate: '2027-03-31', yearEnd: { month: 3, day: 31 } })
  })

  it('the year end was recorded wrongly: a correction, with no AA01 date and no choice of change', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    await user.click(within(dialog).getByRole('radio', { name: /^The year end was recorded wrongly/ }))
    expect(within(dialog).queryByRole('combobox', { name: /^How the period changed/ })).toBeNull()
    expect(within(dialog).queryByText(/^AA01 notice given on/)).toBeNull()
    date(dialog, /^First day/, '2026-04-01')
    date(dialog, /^Last day/, '2027-03-31')
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toMatchObject({ scope: 'accounts', change: 'correction', noticeOn: null, yearEnd: { month: 3, day: 31 } })
  })

  it('shows the preview’s warnings and rows, asks for the reason, then saves', async () => {
    const moved = { id: 41, kind: 'accounts' as const, label: 'Annual accounts · Period ending 20 Dec 2026', periodEnd: '2026-12-20', dueDate: '2027-09-20', origin: 'generated', status: 'open', overdue: false, fromPeriodEnd: '2026-12-31', fromDueDate: '2027-09-30', fromLabel: 'Annual accounts · Year ending 31 Dec 2026' }
    const answer = { moved: [moved], check: { errors: [], warnings: [{ code: 'annual_vat' as const, message: 'This client is on annual VAT accounting: its VAT year stays on the old year end.' }] } }
    const bridge = installBridge({
      'deadlines.forClient': () => ok(forClient()),
      'accountingPeriods.list': () => ok(list([workedOut])),
      'accountingPeriods.preview': previewing(answer),
      'accountingPeriods.save': (req) => ok({ ...previewOf(req as PeriodPreviewInput, answer), periodId: 8 } satisfies PeriodSaveResult)
    })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    date(dialog, /^First day/, '2026-01-01')
    date(dialog, /^Last day/, '2026-12-20')
    await user.click(within(dialog).getByTestId('period-preview'))
    expect((await within(dialog).findByTestId('period-warnings')).textContent).toContain('its VAT year stays on the old year end')
    const group = within(dialog).getByRole('region', { name: 'Moved' })
    expect(within(group).getByText('Annual accounts · Period ending 20 Dec 2026')).toBeTruthy()
    expect(within(group).getByText('Was Annual accounts · Year ending 31 Dec 2026, due 30 Sep 2027')).toBeTruthy()
    await user.click(within(dialog).getByTestId('period-save'))
    expect(within(dialog).getByText('Enter the reason for the change.')).toBeTruthy()
    expect(callsTo(bridge, 'accountingPeriods.save')).toEqual([])
    await user.type(within(dialog).getByRole('textbox', { name: /^Why/ }), 'Trading period ran to the stocktake')
    await user.click(within(dialog).getByTestId('period-save'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.save')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.save')[0]).toMatchObject({ clientId: 1, startsOn: '2026-01-01', endsOn: '2026-12-20', change: 'one_off', reason: 'Trading period ran to the stocktake' })
    expect(await screen.findByText('The accounting period is recorded')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change the accounting period' })).toBeNull())
  })

  it('saves nothing while the preview’s check has an error', async () => {
    const bridge = installBridge({
      'deadlines.forClient': () => ok(forClient()),
      'accountingPeriods.list': () => ok(list([workedOut])),
      'accountingPeriods.preview': previewing({ check: { errors: [{ code: 'over_18_months', message: 'A period can’t be longer than 18 months unless a partner records the exception.' }], warnings: [] } })
    })
    const user = userEvent.setup()
    const dialog = await openChange(user)
    date(dialog, /^First day/, '2026-01-01')
    date(dialog, /^Last day/, '2027-12-31')
    await user.click(within(dialog).getByTestId('period-preview'))
    expect((await within(dialog).findByTestId('period-errors')).textContent).toContain('longer than 18 months')
    expect((within(dialog).getByTestId('period-save') as HTMLButtonElement).disabled).toBe(true)
    expect(within(dialog).queryByRole('textbox', { name: /^Why/ })).toBeNull()
    expect(callsTo(bridge, 'accountingPeriods.save')).toEqual([])
  })
})

describe('a recorded period', () => {
  it('Change… opens the same dialog, under the same name, prefilled with the period as recorded, and previews it under its id', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([shortened, workedOut])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByRole('button', { name: 'Change the period 1 Apr 2025 to 31 Dec 2025' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the accounting period' })
    expect(within(dialog).getByRole('radio', { name: /^This period only/ }).getAttribute('aria-checked')).toBe('true')
    expect(field(dialog, /^First day/).value).toBe('2025-04-01')
    expect(field(dialog, /^Last day/).value).toBe('2025-12-31')
    expect((within(dialog).getByRole('combobox', { name: /^How the period changed/ }) as HTMLSelectElement).value).toBe('shortened')
    expect(field(dialog, /^AA01 notice given on/).value).toBe('2025-10-15')
    expect(callsTo(bridge, 'accountingPeriods.preview')).toEqual([])
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toMatchObject({
      id: 7,
      scope: 'accounts',
      startsOn: '2025-04-01',
      endsOn: '2025-12-31',
      change: 'shortened',
      origin: 'person',
      noticeOn: '2025-10-15',
      reason: 'AA01 filed to line up with the group',
      yearEnd: null
    })
  })
})

describe('an assumed-shortened period', () => {
  it('Confirm as shortened opens the dialog prefilled as a shortened change of the year end', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([assumed])) })
    const user = userEvent.setup()
    renderTab()
    expect(await screen.findByText(/a period that ends sooner was taken as shortened/)).toBeTruthy()
    await user.click(screen.getByTestId('period-confirm-shortened'))
    const dialog = await screen.findByRole('dialog', { name: 'Change the accounting period' })
    expect(within(dialog).getByRole('radio', { name: /^Change the year end from now on/ }).getAttribute('aria-checked')).toBe('true')
    expect(field(dialog, /^First day/).value).toBe('2026-04-01')
    expect(field(dialog, /^Last day/).value).toBe('2026-12-31')
    expect((within(dialog).getByRole('combobox', { name: /^How the period changed/ }) as HTMLSelectElement).value).toBe('shortened')
    expect(field(dialog, /^AA01 notice given on/)).toBeTruthy()
  })

  it('It was extended opens the dialog prefilled as extended to the next year end', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([assumed])) })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('period-was-extended'))
    const dialog = await screen.findByRole('dialog', { name: 'Change the accounting period' })
    expect(within(dialog).getByRole('radio', { name: /^Change the year end from now on/ }).getAttribute('aria-checked')).toBe('true')
    expect(field(dialog, /^First day/).value).toBe('2026-04-01')
    expect(field(dialog, /^Last day/).value).toBe('2027-12-31')
    expect((within(dialog).getByRole('combobox', { name: /^How the period changed/ }) as HTMLSelectElement).value).toBe('extended')
  })
})

describe('Companies House’s notes on the card', () => {
  it('shows each note with its action to a partner, and sends nothing until a person acts', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut], [chNext, chDue])) })
    renderTab()
    const notes = await screen.findByRole('region', { name: 'Companies House' })
    const [period, due] = within(notes).getAllByRole('note')
    expect(period!.textContent).toContain('Companies House has the next accounts made up to 31 Mar 2027')
    expect(within(period!).getByRole('button', { name: 'Record Companies House’s period' })).toBeTruthy()
    expect(due!.textContent).toContain('due on 31 Oct 2027, and the client’s file has 30 Sep 2027')
    expect(within(due!).getByRole('button', { name: 'Use Companies House’s date' })).toBeTruthy()
    // Above the periods, and nothing applied by itself.
    expect(notes.compareDocumentPosition(screen.getByRole('table', { name: 'Accounting periods' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(callsTo(bridge, 'accountingPeriods.preview')).toEqual([])
    expect(callsTo(bridge, 'accountingPeriods.save')).toEqual([])
    expect(callsTo(bridge, 'deadlines.edit')).toEqual([])
  })

  it('shows the notes to staff with neither action, and no notes while Companies House agrees', async () => {
    installBridge({ 'auth.status': signedIn('staff'), 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut], [chNext, chDue])) })
    renderTab()
    const notes = await screen.findByRole('region', { name: 'Companies House' })
    expect(within(notes).getAllByRole('note')).toHaveLength(2)
    await waitFor(() => expect(screen.queryByTestId('period-change')).toBeNull())
    expect(within(notes).queryByRole('button')).toBeNull()
    cleanup()

    installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut], [])) })
    renderTab()
    await screen.findByRole('table', { name: 'Accounting periods' })
    expect(screen.queryByTestId('period-ch-notes')).toBeNull()
  })

  it('Record Companies House’s period opens the dialog prefilled, changing the year end from now on, then previews and saves it as Companies House’s', async () => {
    const bridge = installBridge({
      'deadlines.forClient': () => ok(forClient()),
      'accountingPeriods.list': () => ok(list([workedOut], [chNext])),
      'accountingPeriods.preview': previewing(),
      'accountingPeriods.save': (req) => ok({ ...previewOf(req as PeriodPreviewInput), periodId: 9 } satisfies PeriodSaveResult)
    })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('period-ch-record'))
    const dialog = await screen.findByRole('dialog', { name: 'Change the accounting period' })
    expect(within(dialog).getByRole('radio', { name: /^Change the year end from now on/ }).getAttribute('aria-checked')).toBe('true')
    expect(field(dialog, /^First day/).value).toBe('2026-01-01')
    expect(field(dialog, /^Last day/).value).toBe('2027-03-31')
    expect((within(dialog).getByRole('combobox', { name: /^How the period changed/ }) as HTMLSelectElement).value).toBe('extended')
    expect(within(dialog).getByTestId('period-new-year-end').textContent).toBe('The year end becomes 31 March (now 31 December).')
    expect(callsTo(bridge, 'accountingPeriods.preview')).toEqual([])
    // Companies House's period needs no AA01 date of the practice's own.
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toEqual({
      clientId: 1,
      id: null,
      scope: 'accounts',
      startsOn: '2026-01-01',
      endsOn: '2027-03-31',
      change: 'extended',
      origin: 'companies_house',
      referenceDate: null,
      noticeOn: null,
      ctNoticeServedOn: null,
      limitException: null,
      limitExceptionReason: null,
      reason: NEXT_REASON,
      evidence: null,
      yearEnd: { month: 3, day: 31 }
    })
    expect((within(dialog).getByRole('textbox', { name: /^Why/ }) as HTMLTextAreaElement).value).toBe(NEXT_REASON)
    expect(callsTo(bridge, 'accountingPeriods.save')).toEqual([])
    await user.click(within(dialog).getByTestId('period-save'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.save')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.save')[0]).toMatchObject({ id: null, origin: 'companies_house', startsOn: '2026-01-01', endsOn: '2027-03-31', change: 'extended', reason: NEXT_REASON, yearEnd: { month: 3, day: 31 } })
    expect(await screen.findByText('The accounting period is recorded')).toBeTruthy()
  })

  it('Record Companies House’s period changes the recorded period it differs from, for this period only', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([shortened, workedOut], [chLast])), 'accountingPeriods.preview': previewing() })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('period-ch-record'))
    const dialog = await screen.findByRole('dialog', { name: 'Change the accounting period' })
    expect(within(dialog).getByRole('radio', { name: /^This period only/ }).getAttribute('aria-checked')).toBe('true')
    expect(within(dialog).queryByTestId('period-new-year-end')).toBeNull()
    expect(field(dialog, /^Last day/).value).toBe('2025-11-30')
    expect((within(dialog).getByRole('combobox', { name: /^How the period changed/ }) as HTMLSelectElement).value).toBe('shortened')
    await user.click(within(dialog).getByTestId('period-preview'))
    await waitFor(() => expect(callsTo(bridge, 'accountingPeriods.preview')).toHaveLength(1))
    expect(callsTo(bridge, 'accountingPeriods.preview')[0]).toMatchObject({ id: 7, scope: 'accounts', startsOn: '2025-04-01', endsOn: '2025-11-30', change: 'shortened', origin: 'companies_house', noticeOn: null, reason: LAST_REASON, yearEnd: null })
  })

  it('Use Companies House’s date asks first, then makes it an override of the open accounts row with the note’s reason', async () => {
    const bridge = installBridge({
      'deadlines.forClient': () => ok(forClient()),
      'accountingPeriods.list': () => ok(list([workedOut], [chDue])),
      'deadlines.edit': () => ok({ deadline: null, note: 'Annual accounts for the period ending 31 Dec 2026 are now due 31 Oct 2027.' })
    })
    const user = userEvent.setup()
    renderTab()
    await user.click(await screen.findByTestId('period-ch-use-date'))
    let ask = await screen.findByRole('alertdialog', { name: 'Use Companies House’s date?' })
    expect(ask.textContent).toContain('become due on 31 October 2027, Companies House’s date, instead of 30 September 2027')
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'deadlines.edit')).toEqual([])

    await user.click(screen.getByTestId('period-ch-use-date'))
    ask = await screen.findByRole('alertdialog', { name: 'Use Companies House’s date?' })
    await user.click(within(ask).getByRole('button', { name: 'Use Companies House’s date' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.edit')).toEqual([{ id: 41, dueDate: '2027-10-31', why: DUE_WHY }]))
    expect(await screen.findByText('Companies House’s date is used')).toBeTruthy()
  })

  it('offers a manager both actions, but no date to use when no open accounts row of the period is on file', async () => {
    installBridge({ 'auth.status': signedIn('manager'), 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut], [chNext, { ...chDue, use: null }])) })
    renderTab()
    const notes = await screen.findByRole('region', { name: 'Companies House' })
    const [period, due] = within(notes).getAllByRole('note')
    expect(await within(period!).findByRole('button', { name: 'Record Companies House’s period' })).toBeTruthy()
    expect(due!.textContent).toContain('due on 31 Oct 2027')
    expect(within(due!).queryByRole('button')).toBeNull()
  })
})

describe('the client edit dialog', () => {
  it('points from the year end to the Accounting periods card', () => {
    installBridge({})
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    expect(screen.getByTestId('client-edit-year-end-hint').textContent).toContain('Accounting periods card of the Deadlines tab')
  })

  it('offers Stop deadlines… when Ceased or Dissolved is chosen, to a partner', async () => {
    installBridge({})
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    const status = screen.getByRole('combobox', { name: /^Status/ })
    expect(screen.queryByTestId('client-edit-stop-offer')).toBeNull()
    await user.selectOptions(status, 'ceased')
    expect((await screen.findByTestId('client-edit-stop-offer')).textContent).toContain('Add the date it stopped with Stop deadlines…')
    await user.selectOptions(status, 'dissolved')
    expect(screen.getByTestId('client-edit-stop')).toBeTruthy()
    await user.selectOptions(status, 'dormant')
    expect(screen.queryByTestId('client-edit-stop-offer')).toBeNull()
  })

  it('offers it to a manager, never to staff, and not once the date it ceased is recorded', async () => {
    installBridge({ 'auth.status': signedIn('manager') })
    const user = userEvent.setup()
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'ceased')
    expect(await screen.findByTestId('client-edit-stop-offer')).toBeTruthy()
    cleanup()

    installBridge({ 'auth.status': signedIn('staff') })
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => undefined} />)
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'ceased')
    await waitFor(() => expect(screen.queryByTestId('client-edit-stop-offer')).toBeNull())
    cleanup()

    installBridge({})
    renderWithApp(<ClientEditDialog client={client({ ceasedOn: '2026-09-30' })} startAt="details" onClose={() => undefined} />)
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'dissolved')
    await waitFor(() => expect(screen.queryByTestId('client-edit-stop-offer')).toBeNull())
  })

  it('saves the changes, then opens the Deadlines tab asking for Stop deadlines…', async () => {
    useRouter.getState().reset({ id: 'clientFile', params: { clientId: 1, tab: 'overview' } })
    const bridge = installBridge({ 'clients.update': () => ok({ client: client({ status: 'ceased' }), notes: [] }) })
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<ClientEditDialog client={client()} startAt="details" onClose={() => (closed = true)} />)
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'ceased')
    await user.click(await screen.findByTestId('client-edit-stop'))
    await waitFor(() => expect(callsTo(bridge, 'clients.update')).toEqual([{ id: 1, values: { status: 'ceased' } }]))
    await waitFor(() => expect(closed).toBe(true))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines', stop: 'facts' } })
  })

  it('with nothing else to save, goes straight to Stop deadlines… for a client already Ceased', async () => {
    const bridge = installBridge({})
    const user = userEvent.setup()
    let closed = false
    renderWithApp(<ClientEditDialog client={client({ status: 'ceased' })} startAt="details" onClose={() => (closed = true)} />)
    await user.click(await screen.findByTestId('client-edit-stop'))
    await waitFor(() => expect(closed).toBe(true))
    expect(callsTo(bridge, 'clients.update')).toEqual([])
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines', stop: 'facts' } })
  })
})

describe('arriving on the Deadlines tab from the offer', () => {
  const arrive = (): void => useRouter.getState().reset({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines', stop: 'facts' } })

  it('opens Stop deadlines… at its first step, and closing it takes the ask out of the route', async () => {
    arrive()
    installBridge({ 'deadlines.forClient': () => ok(forClient({ client: { ...CLIENT, noLonger: 'Ceased' } })), 'accountingPeriods.list': () => ok(list([workedOut])) })
    const user = userEvent.setup()
    renderTab()
    const dialog = await screen.findByRole('dialog', { name: 'Stop deadlines' })
    expect(within(dialog).getByRole('radio', { name: /^The business ceased/ }).getAttribute('aria-checked')).toBe('true')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Stop deadlines' })).toBeNull())
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines' } })
  })

  it('opens nothing for staff', async () => {
    arrive()
    installBridge({ 'auth.status': signedIn('staff'), 'deadlines.forClient': () => ok(forClient()), 'accountingPeriods.list': () => ok(list([workedOut])) })
    renderTab()
    await screen.findByRole('table', { name: 'Accounting periods' })
    await waitFor(() => expect(screen.queryByTestId('period-change')).toBeNull())
    expect(screen.queryByRole('dialog', { name: 'Stop deadlines' })).toBeNull()
  })

  it('opens nothing while AETERNA CRM is read-only', async () => {
    arrive()
    installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2027-10-01', graceEndsOn: '2027-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'deadlines.forClient': () => ok(forClient()),
      'accountingPeriods.list': () => ok(list([workedOut]))
    })
    renderTab()
    await waitFor(() => expect(screen.getByTestId('deadlines-stop').getAttribute('aria-disabled')).toBe('true'))
    expect(screen.queryByRole('dialog', { name: 'Stop deadlines' })).toBeNull()
  })
})
