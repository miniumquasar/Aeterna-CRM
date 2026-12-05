// @vitest-environment jsdom
/**
 * Deadlines added or changed by hand (07 §36.6) and a confirmation
 * statement's Made up to (07 §36.4), in the renderer: the deadline editor of
 * P7.36 (Add a deadline, the near-duplicate question, main's refusals shown
 * as given), and the deadline dialog's Edit, Change the due date, Undo the
 * override and Remove, offered as the row's `can` says. A fake main process
 * and made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DeadlineRow } from '@shared/contracts/compliance'
import { Toaster } from '@renderer/components/layout/Toaster'
import { DeadlineDialog } from '@renderer/screens/compliance/DeadlineDialog'
import { DeadlineEditorView } from '@renderer/screens/compliance/manual/DeadlineEditorView'
import { useDeadlineEditor } from '@renderer/screens/compliance/manual/useDeadlineEditor'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', type: 'company' as const, noLonger: null }
const NONE = { edit: false, changeDate: false, revert: false, remove: false }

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
    periodInProgress: false,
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
    can: { change: true, assign: false, ...NONE },
    ...over
  }
}

/** A deadline the rules worked out, as a manager sees it: only its date can be changed. */
const vat = deadline({ can: { change: true, assign: true, ...NONE, changeDate: true } })
/** The same, as staff see it: nothing by hand. */
const vatForStaff = deadline({})
/** An override of it: its date changed by hand, which a manager can change again or undo. */
const override = deadline({ origin: 'manual', dueDate: '2026-12-01', daysLeft: 35, urgency: 'upcoming', basis: 'Due date changed by Morgan Manager on 27 Oct 2026: Agreed with HMRC. The rules give 7 Nov 2026.', can: { change: true, assign: true, ...NONE, changeDate: true, revert: true } })
/** An *other* deadline added by hand, by the person looking at it. */
const claim = deadline({ id: 30, kind: 'other', kindLabel: 'Grant claim', period: 'Due 15 Feb 2027', periodEnd: '2027-02-15', dueDate: '2027-02-15', daysLeft: 111, urgency: 'upcoming', origin: 'manual', basis: 'Added by Pat Partner on 27 Oct 2026: The council’s deadline', submissionKind: null, can: { change: true, assign: true, ...NONE, edit: true, remove: true } })
/** A confirmation statement on its anniversary, filed early. */
const statement = deadline({ id: 40, kind: 'confirmation_statement', kindLabel: 'Confirmation statement', period: 'Made up to 15 Mar 2027', periodEnd: '2027-03-15', dueDate: '2027-03-29', daysLeft: 153, urgency: 'upcoming', periodInProgress: true, submissionKind: null })

const changed = (d: DeadlineRow, note: string | null = null): unknown => ok({ deadline: d, note })

function renderDialog(d: DeadlineRow, mode: 'details' | 'file' = 'details', onClose: () => void = () => undefined): void {
  renderWithApp(
    <>
      <DeadlineDialog deadline={d} mode={mode} onClose={onClose} />
      <Toaster />
    </>
  )
}

/** The editor on its own, as the client file's Deadlines tab composes it. */
function Editor(): JSX.Element {
  return <DeadlineEditorView {...useDeadlineEditor(CLIENT.id, { available: true })} />
}

const date = (label: RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  vi.useRealTimers()
})

describe('the deadline editor (P7.36)', () => {
  it('adds an other deadline with its title, due date and why', async () => {
    const bridge = installBridge({ 'people.directory': () => ok([]), 'deadlines.add': () => changed(claim) })
    const user = userEvent.setup()
    renderWithApp(
      <>
        <Editor />
        <Toaster />
      </>
    )
    await user.click(screen.getByTestId('deadline-add'))
    const dialog = await screen.findByRole('dialog', { name: 'Add a deadline' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Kind/ }), 'other')
    await user.type(within(dialog).getByRole('textbox', { name: /What it is/ }), 'Grant claim')
    date(/^Due date/, '2027-02-15')
    await user.type(within(dialog).getByRole('textbox', { name: /^Why/ }), 'The council’s deadline')
    await user.click(screen.getByTestId('deadline-editor-save'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.add')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.add')[0]).toMatchObject({ clientId: 1, kind: 'other', title: 'Grant claim', dueDate: '2027-02-15', why: 'The council’s deadline', periodEnd: null })
    expect(await screen.findByText('Grant claim added')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Add a deadline' })).toBeNull()
  })

  it('says what is missing before sending, and that a past due date shows as overdue', async () => {
    const bridge = installBridge({ 'people.directory': () => ok([]) })
    const user = userEvent.setup()
    renderWithApp(<Editor />)
    await user.click(screen.getByTestId('deadline-add'))
    await user.click(screen.getByTestId('deadline-editor-save'))
    expect(await screen.findByText('Enter the due date.')).toBeTruthy()
    expect(screen.getByText('Enter the period end.')).toBeTruthy()
    date(/^Due date/, '2026-10-01')
    expect(screen.getByText('This date has passed: it can be kept, and shows as overdue.')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.add')).toHaveLength(0)
  })

  it('asks before adding a near duplicate, and sends it again with the confirmation', async () => {
    let sent = 0
    const bridge = installBridge({
      'people.directory': () => ok([]),
      'deadlines.add': () => (++sent === 1 ? refuse('conflict', 'There is a VAT return for period ending 30 Sep 2026, 5 days away. Add this one as well?', 'confirmNearDuplicate') : changed(vat))
    })
    const user = userEvent.setup()
    renderWithApp(<Editor />)
    await user.click(screen.getByTestId('deadline-add'))
    const dialog = await screen.findByRole('dialog', { name: 'Add a deadline' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Kind/ }), 'vat_return')
    date(/^Period end/, '2026-10-05')
    date(/^Due date/, '2026-11-12')
    await user.click(screen.getByTestId('deadline-editor-save'))
    const ask = await screen.findByRole('alertdialog')
    expect(within(ask).getByText(/5 days away/)).toBeTruthy()
    await user.click(within(ask).getByRole('button', { name: 'Add it anyway' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.add')).toHaveLength(2))
    expect(callsTo(bridge, 'deadlines.add')[0]).not.toHaveProperty('confirmNearDuplicate')
    expect(callsTo(bridge, 'deadlines.add')[1]).toMatchObject({ kind: 'vat_return', periodEnd: '2026-10-05', confirmNearDuplicate: true })
  })

  it('shows main’s refusal as given: on its field, or under the form', async () => {
    let sent = 0
    installBridge({
      'people.directory': () => ok([]),
      'deadlines.add': () =>
        ++sent === 1
          ? refuse('conflict', 'There is already a VAT return for period ending 30 Sep 2026 (open). Open it instead.', 'periodEnd')
          : refuse('forbidden', 'The rules give this VAT return for period ending 30 Sep 2026, due 7 Nov 2026. A manager can change its date with a reason.')
    })
    const user = userEvent.setup()
    renderWithApp(<Editor />)
    await user.click(screen.getByTestId('deadline-add'))
    const dialog = await screen.findByRole('dialog', { name: 'Add a deadline' })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /Kind/ }), 'vat_return')
    date(/^Period end/, '2026-09-30')
    date(/^Due date/, '2026-11-20')
    await user.click(screen.getByTestId('deadline-editor-save'))
    expect(await screen.findByText('There is already a VAT return for period ending 30 Sep 2026 (open). Open it instead.')).toBeTruthy()
    await user.click(screen.getByTestId('deadline-editor-save'))
    expect((await screen.findByRole('alert')).textContent).toContain('A manager can change its date with a reason.')
  })
})

describe('the deadline dialog’s actions by hand (07 §36.6)', () => {
  it('offers nothing by hand when the row offers nothing, nor on a filed row', () => {
    installBridge({ 'deadlines.get': () => ok(vatForStaff) })
    renderDialog(vatForStaff)
    expect(screen.queryByRole('group', { name: 'Change by hand' })).toBeNull()
    cleanup()
    const filed = deadline({ status: 'filed', doneOn: '2026-10-20', urgency: null, can: { change: true, assign: false, ...NONE, edit: true, remove: true } })
    installBridge({ 'deadlines.get': () => ok(filed) })
    renderDialog(filed)
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Edit|Remove|Change the due date|Undo the override/ })).toBeNull()
  })

  it('offers a manager only Change the due date on a worked-out row, which needs a reason and sends deadlines.edit', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(vat), 'people.directory': () => ok([]), 'deadlines.edit': () => changed(override, 'The rules leave this date alone until the override is undone.') })
    const user = userEvent.setup()
    renderDialog(vat)
    const group = screen.getByRole('group', { name: 'Change by hand' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Change the due date…'])
    await user.click(within(group).getByRole('button', { name: 'Change the due date…' }))
    const editor = await screen.findByRole('dialog', { name: 'Change the due date: VAT return' })
    expect(within(editor).queryByLabelText(/^Period end/)).toBeNull()
    date(/^New due date/, '2026-12-01')
    await user.click(screen.getByTestId('deadline-editor-save'))
    expect(await screen.findByText('Say why the due date is different.')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.edit')).toHaveLength(0)
    await user.type(within(editor).getByRole('textbox', { name: /Why the date is different/ }), 'Agreed with HMRC')
    await user.click(screen.getByTestId('deadline-editor-save'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.edit')).toEqual([{ id: 10, dueDate: '2026-12-01', why: 'Agreed with HMRC' }]))
    expect(await screen.findByText('The rules leave this date alone until the override is undone.')).toBeTruthy()
    // The editor closes, and the dialog is back on the deadline.
    expect(await screen.findByRole('dialog', { name: 'VAT return' })).toBeTruthy()
  })

  it('changes an override’s date as a date only, and undoes it after asking', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(override), 'people.directory': () => ok([]), 'deadlines.revertToRules': () => changed(vat, 'The rules keep its date from now on.') })
    const user = userEvent.setup()
    renderDialog(override)
    const group = screen.getByRole('group', { name: 'Change by hand' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Change the due date…', 'Undo the override'])
    await user.click(within(group).getByRole('button', { name: 'Change the due date…' }))
    const editor = await screen.findByRole('dialog', { name: 'Change the due date: VAT return' })
    expect(within(editor).queryByLabelText(/^Period end/)).toBeNull()
    await user.click(within(editor).getByRole('button', { name: 'Cancel' }))
    await user.click(within(await screen.findByRole('group', { name: 'Change by hand' })).getByRole('button', { name: 'Undo the override' }))
    const ask = await screen.findByRole('alertdialog')
    expect(within(ask).getByText(/in place of 1 Dec 2026/)).toBeTruthy()
    await user.click(within(ask).getByRole('button', { name: 'Undo the override' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.revertToRules')).toEqual([{ id: 10 }]))
    expect(await screen.findByText('Override undone')).toBeTruthy()
    expect(screen.getByText('VAT return is due 7 Nov 2026 again. The rules keep its date from now on.')).toBeTruthy()
  })

  it('edits a deadline added by hand with its own fields', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(claim), 'people.directory': () => ok([]), 'deadlines.edit': () => changed({ ...claim, kindLabel: 'Grant claim (final)' }) })
    const user = userEvent.setup()
    renderDialog(claim)
    const group = screen.getByRole('group', { name: 'Change by hand' })
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit…', 'Remove…'])
    await user.click(within(group).getByRole('button', { name: 'Edit…' }))
    const editor = await screen.findByRole('dialog', { name: 'Change: Grant claim' })
    const title = within(editor).getByRole('textbox', { name: /What it is/ })
    await user.clear(title)
    await user.type(title, 'Grant claim (final)')
    await user.click(screen.getByTestId('deadline-editor-save'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.edit')).toEqual([{ id: 30, dueDate: '2027-02-15', why: null, title: 'Grant claim (final)' }]))
  })

  it('removes a deadline added by hand after asking, and shows a refusal as main gives it', async () => {
    let sent = 0
    const onClose = vi.fn()
    const bridge = installBridge({
      'deadlines.get': () => ok(claim),
      'deadlines.remove': () => (++sent === 1 ? refuse('conflict', 'An HMRC submission is linked to this deadline, so it can’t be removed.') : ok({ removed: 30 }))
    })
    const user = userEvent.setup()
    renderDialog(claim, 'details', onClose)
    const removeIt = async (): Promise<void> => {
      await user.click(within(screen.getByRole('group', { name: 'Change by hand' })).getByRole('button', { name: 'Remove…' }))
      const ask = await screen.findByRole('alertdialog')
      expect(within(ask).getByText(/was added by hand/)).toBeTruthy()
      await user.click(within(ask).getByRole('button', { name: 'Remove' }))
    }
    await removeIt()
    expect(await screen.findByText('An HMRC submission is linked to this deadline, so it can’t be removed.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    await removeIt()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(callsTo(bridge, 'deadlines.remove')).toEqual([{ id: 30 }, { id: 30 }])
    expect(await screen.findByText('Grant claim removed')).toBeTruthy()
  })
})

describe('Made up to, when a confirmation statement is filed (07 §36.4)', () => {
  it('defaults to the earlier of the period end and the filing date, and sends it', async () => {
    const bridge = installBridge({ 'deadlines.get': () => ok(statement), 'deadlines.markFiled': () => changed({ ...statement, status: 'filed', doneOn: TODAY, periodEnd: TODAY }) })
    const user = userEvent.setup()
    renderDialog(statement, 'file')
    const madeUpTo = screen.getByLabelText(/^Made up to/) as HTMLInputElement
    expect(madeUpTo.value).toBe(TODAY)
    expect(madeUpTo.max).toBe(TODAY)
    // Filed on an earlier day, it follows; changed by hand, it stays.
    date(/^Filed on/, '2026-10-20')
    expect(madeUpTo.value).toBe('2026-10-20')
    date(/^Made up to/, '2026-10-15')
    date(/^Filed on/, '2026-10-21')
    expect(madeUpTo.value).toBe('2026-10-15')
    await user.click(screen.getByTestId('deadline-save-filed'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.markFiled')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.markFiled')[0]).toMatchObject({ id: 40, doneOn: '2026-10-21', madeUpTo: '2026-10-15' })
  })

  it('shows a refusal of the date on the field, and asks for nothing on other kinds', async () => {
    const bridge = installBridge({
      'deadlines.get': (req) => ok((req as { id: number }).id === 40 ? statement : vat),
      'deadlines.markFiled': () => refuse('invalid', 'Made up to must be after 15 Mar 2026, the date the one before was made up to.', 'madeUpTo')
    })
    const user = userEvent.setup()
    renderDialog(statement, 'file')
    await user.click(screen.getByTestId('deadline-save-filed'))
    expect(await screen.findByText('Made up to must be after 15 Mar 2026, the date the one before was made up to.')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.markFiled')[0]).toMatchObject({ madeUpTo: TODAY })
    cleanup()
    installBridge({ 'deadlines.get': () => ok(vat) })
    renderDialog(vat, 'file')
    expect(screen.queryByLabelText(/^Made up to/)).toBeNull()
  })
})
