// @vitest-environment jsdom
/**
 * The submission dialog's filing guard (07 §36.4, C15.5b): an open deadline
 * whose period is still running is listed under "The deadline it files" as a
 * choice that can't be taken, reading "Period ends {date}"; one whose period
 * has ended, or a kind that may be filed early, can be chosen. The rule is
 * the shared `filingOpensOn()`. A fake main process and made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CLIENT_DEADLINE_GROUPS, CLIENT_DEADLINE_GROUP_LABELS, type ClientDeadlineGroup, type ClientDeadlines, type DeadlineRow, type HmrcSubmission } from '@shared/contracts/compliance'
import { SubmissionDialog } from '@renderer/screens/compliance/SubmissionDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, renderWithApp } from '../clients/kit'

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
    assignee: null,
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

/** The quarter to 30 Sep has ended; the quarter to 31 Dec is still running on 27 Oct. */
const vatEnded = deadline({})
const vatRunning = deadline({ id: 12, period: 'Period ending 31 Dec 2026', periodEnd: '2026-12-31', dueDate: '2027-02-07', daysLeft: 103, urgency: 'upcoming' })
/** Self Assessment: 2025-26 has ended; 2026-27 runs to 5 Apr 2027. */
const saEnded = deadline({ id: 20, kind: 'self_assessment', kindLabel: 'Self Assessment return', period: 'Tax year 2025-26', periodEnd: '2026-04-05', taxYear: '2025-26', dueDate: '2027-01-31', daysLeft: 96, urgency: 'upcoming', submissionKind: 'self_assessment' })
const saRunning = deadline({ id: 21, kind: 'self_assessment', kindLabel: 'Self Assessment return', period: 'Tax year 2026-27', periodEnd: '2027-04-05', taxYear: '2026-27', dueDate: '2028-01-31', daysLeft: 461, urgency: 'upcoming', submissionKind: 'self_assessment' })
/** A CIS month still running: CIS may be filed early, so it stays a choice. */
const cisRunning = deadline({ id: 30, kind: 'cis_return', kindLabel: 'CIS monthly return', period: 'Tax month to 5 Nov 2026', periodEnd: '2026-11-05', dueDate: '2026-11-19', daysLeft: 23, urgency: 'soon', submissionKind: 'cis_return' })

/** The client file's two groups, as main gives them: due within 365 days (overdue included), then later. */
function openGroups(open: DeadlineRow[]): ClientDeadlineGroup[] {
  return CLIENT_DEADLINE_GROUPS.map((key) => {
    const rows = open.filter((r) => (r.daysLeft <= 365 ? 'within12Months' : 'later') === key)
    return { key, label: CLIENT_DEADLINE_GROUP_LABELS[key], count: rows.length, rows }
  })
}

function forClient(open: DeadlineRow[]): ClientDeadlines {
  return { client: CLIENT, open, openGroups: openGroups(open), done: [], historic: [], cannotWorkOut: [], noLonger: false, stoppedOn: null, tradingStoppedOn: null, hiddenOpen: 0, hasDeadlineServices: true, today: TODAY }
}

function saved(over: Partial<HmrcSubmission>): { submission: HmrcSubmission; note: null } {
  const submission: HmrcSubmission = {
    id: 5,
    client: CLIENT,
    kind: 'vat_return',
    kindLabel: 'VAT return',
    periodEnd: '2026-09-30',
    taxYear: null,
    period: 'Period ending 30 Sep 2026',
    submittedOn: TODAY,
    reference: null,
    outcome: 'accepted',
    amountPence: null,
    notes: null,
    submittedBy: { id: 1, name: 'Pat Partner' },
    deadline: null,
    createdAt: `${TODAY}T10:00:00.000Z`,
    updatedAt: `${TODAY}T10:00:00.000Z`,
    updatedBy: 'Pat Partner',
    can: { edit: true, delete: true },
    ...over
  }
  return { submission, note: null }
}

function renderDialog(): void {
  renderWithApp(
    <>
      <SubmissionDialog submission={null} clientId={CLIENT.id} clientName={CLIENT.name} clientCode={CLIENT.code} onClose={() => undefined} />
      <Toaster />
    </>
  )
}

const deadlineField = (): HTMLSelectElement => screen.getByRole('combobox', { name: /The deadline it files/ }) as HTMLSelectElement
const choice = (name: string | RegExp): HTMLOptionElement => within(deadlineField()).getByRole('option', { name }) as HTMLOptionElement

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  vi.useRealTimers()
})

describe('the submission dialog’s filing guard', () => {
  it('lists a VAT quarter still running as a disabled choice reading when it ends, and links one that has ended', async () => {
    const bridge = installBridge({ 'deadlines.forClient': () => ok(forClient([vatEnded, vatRunning])), 'hmrc.save': () => ok(saved({})) })
    const user = userEvent.setup()
    renderDialog()
    await screen.findByRole('combobox', { name: /The deadline it files/ })
    const running = choice('Period ending 31 Dec 2026 · Period ends 31 Dec 2026')
    expect(running.disabled).toBe(true)
    const ended = choice('Period ending 30 Sep 2026 · due 7 Nov 2026')
    expect(ended.disabled).toBe(false)
    await user.selectOptions(deadlineField(), ended)
    expect(deadlineField().value).toBe('10')
    await user.click(screen.getByTestId('submission-save'))
    await waitFor(() => expect(callsTo(bridge, 'hmrc.save')).toHaveLength(1))
    expect(callsTo(bridge, 'hmrc.save')[0]).toMatchObject({ values: { clientId: 1, kind: 'vat_return', periodEnd: '2026-09-30', submittedOn: TODAY, deadlineId: 10 } })
  })

  it('does the same for a return by tax year: the year still running is disabled, the year that has ended can be chosen', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient([saEnded, saRunning])) })
    const user = userEvent.setup()
    renderDialog()
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Kind of return' }), 'self_assessment')
    const running = choice('Tax year 2026-27 · Period ends 5 Apr 2027')
    expect(running.disabled).toBe(true)
    const ended = choice('Tax year 2025-26 · due 31 Jan 2027')
    expect(ended.disabled).toBe(false)
    await user.selectOptions(deadlineField(), ended)
    expect(deadlineField().value).toBe('20')
    expect((screen.getByRole('textbox', { name: /Tax year/ }) as HTMLInputElement).value).toBe('2025-26')
  })

  it('keeps a kind that may be filed early as a choice while its period runs', async () => {
    installBridge({ 'deadlines.forClient': () => ok(forClient([cisRunning])) })
    const user = userEvent.setup()
    renderDialog()
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Kind of return' }), 'cis_return')
    const month = choice('Tax month to 5 Nov 2026 · due 19 Nov 2026')
    expect(month.disabled).toBe(false)
    expect(within(deadlineField()).queryByRole('option', { name: /Period ends/ })).toBeNull()
  })
})
