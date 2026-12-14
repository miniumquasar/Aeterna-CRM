// @vitest-environment jsdom
/**
 * Stop deadlines… in the renderer (07 §36.5; P7.44, P7.52f): the three facts it
 * asks for (the business ceased, trading stopped, or both with two dates
 * side by side), the preview with keep or not needed for each imported and
 * manual row, the status change offered only when the date is today or
 * earlier, and Undo, on the toast and on the banner, with main's refusal
 * shown as given when the status has changed since; and Companies House's
 * cessation date, offered with the preview and on the first step, filled
 * in only by a person and sent only with the next preview. Managers and
 * partners only. A fake main process and made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StopPreview, StopPreviewInput, StopResult, StopRow, UndoStopResult } from '@shared/contracts/compliance'
import type { CivilDate } from '@shared/domain/dates'
import { Toaster } from '@renderer/components/layout/Toaster'
import { StopDeadlinesView } from '@renderer/screens/compliance/stop/StopDeadlinesView'
import { useStopDeadlines } from '@renderer/screens/compliance/stop/useStopDeadlines'
import { useActor } from '@renderer/stores/session'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = 'Alder Bakeries Ltd'

function row(over: Partial<StopRow>): StopRow {
  return { id: 1, kind: 'vat_return', label: 'VAT return · Period ending 31 Dec 2026', periodEnd: '2026-12-31', dueDate: '2027-02-07', origin: 'generated', status: 'open', overdue: false, ...over }
}

const removedVat = row({ id: 11 })
const retiredPaye = row({ id: 12, kind: 'payroll_year_end', label: 'Payroll year end · 2026-27', periodEnd: '2027-04-05', dueDate: '2027-04-19', overdue: true })
const finalAccounts = row({ id: 13, kind: 'accounts', label: 'Accounts · Period ending 31 Mar 2027', periodEnd: '2027-03-31', dueDate: '2027-12-31' })
const imported = row({ id: 21, kind: 'other', label: 'Grant claim · Due 15 Feb 2027', periodEnd: '2027-02-15', dueDate: '2027-02-15', origin: 'imported' })
const manual = row({ id: 22, kind: 'other', label: 'Council return · Due 1 Mar 2027', periodEnd: '2027-03-01', dueDate: '2027-03-01', origin: 'manual' })

function preview(over: Partial<StopPreview> = {}): StopPreview {
  return {
    clientId: 1,
    client: CLIENT,
    fact: 'ceased',
    ceasedOn: '2026-10-01',
    tradingCeasedOn: null,
    from: '2026-10-01',
    removed: [removedVat],
    retired: [retiredPaye],
    finalCycle: [finalAccounts],
    choose: [imported, manual],
    offered: [],
    statusOffered: true,
    breakerCount: 0,
    ...over
  }
}

function result(p: StopPreview, over: Partial<StopResult> = {}): StopResult {
  return { ...p, stopId: 900, notNeeded: [], kept: p.choose, status: null, ...over }
}

function undone(over: Partial<UndoStopResult> = {}): UndoStopResult {
  return { clientId: 1, stopId: 900, revived: [retiredPaye], remade: 1, reopen: [], status: 'active', ...over }
}

const signedIn = (role: 'staff' | 'manager' | 'partner'): Answer => () =>
  ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { id: 2, username: `${role}.person`, name: `A ${role}`, role }, firmName: 'Alder & Birch LLP' })

/** Stop deadlines… on its own, as the client file's Deadlines tab composes it. */
function Stop({ stoppedOn = null, tradingStoppedOn = null }: { stoppedOn?: CivilDate | null; tradingStoppedOn?: CivilDate | null }): JSX.Element {
  const role = useActor()?.role
  return (
    <>
      <StopDeadlinesView {...useStopDeadlines(1, { available: true, stoppedOn, tradingStoppedOn })} />
      {role && <span data-testid="signed-in-as">{role}</span>}
    </>
  )
}

function renderStop(props: { stoppedOn?: CivilDate | null; tradingStoppedOn?: CivilDate | null } = {}): void {
  renderWithApp(
    <>
      <Stop {...props} />
      <Toaster />
    </>
  )
}

const date = (label: RegExp, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

/** Renders Stop deadlines…, opens the dialog and returns it. */
async function openDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderStop()
  await user.click(await screen.findByTestId('deadlines-stop'))
  return screen.findByRole('dialog', { name: 'Stop deadlines' })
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

describe('who is offered Stop deadlines…', () => {
  it('offers it to a manager and a partner, never to staff', async () => {
    installBridge({ 'auth.status': signedIn('manager') })
    renderStop()
    expect(await screen.findByTestId('deadlines-stop')).toBeTruthy()
    cleanup()
    installBridge({})
    renderStop()
    expect(await screen.findByTestId('deadlines-stop')).toBeTruthy()
    cleanup()
    installBridge({ 'auth.status': signedIn('staff') })
    renderStop()
    expect((await screen.findByTestId('signed-in-as')).textContent).toBe('staff')
    expect(screen.queryByTestId('deadlines-stop')).toBeNull()
  })
})

describe('the three facts (07 §36.5)', () => {
  it('asks for the day the business ceased, and sends only that date', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(preview()) })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    expect(within(dialog).getByRole('radio', { name: /^The business ceased/ }).getAttribute('aria-checked')).toBe('true')
    expect(within(dialog).getByLabelText(/^The business ceased on/)).toBeTruthy()
    expect(within(dialog).queryByLabelText(/^Trading stopped on/)).toBeNull()
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.previewStop')[0]).toEqual({ clientId: 1, fact: 'ceased', ceasedOn: '2026-10-01' })
  })

  it('asks for the day trading stopped, and sends only that date', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(preview({ fact: 'trading', ceasedOn: null, tradingCeasedOn: '2026-09-30', from: '2026-09-30' })) })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('radio', { name: /^Trading stopped/ }))
    expect(within(dialog).getByLabelText(/^Trading stopped on/)).toBeTruthy()
    expect(within(dialog).queryByLabelText(/^The business ceased on/)).toBeNull()
    date(/^Trading stopped on/, '2026-09-30')
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.previewStop')[0]).toEqual({ clientId: 1, fact: 'trading', tradingCeasedOn: '2026-09-30' })
  })

  it('asks for both dates side by side, says which is missing before sending, and sends both', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(preview({ fact: 'both', tradingCeasedOn: '2026-06-30' })) })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('radio', { name: /^Both/ }))
    const trading = within(dialog).getByLabelText(/^Trading stopped on/)
    const ceased = within(dialog).getByLabelText(/^The business ceased on/)
    expect(trading.compareDocumentPosition(ceased) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(screen.getByTestId('stop-preview'))
    expect(await within(dialog).findByText('Enter the date the business ceased.')).toBeTruthy()
    expect(within(dialog).getByText('Enter the date trading stopped.')).toBeTruthy()
    expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(0)
    date(/^Trading stopped on/, '2026-06-30')
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.previewStop')[0]).toEqual({ clientId: 1, fact: 'both', ceasedOn: '2026-10-01', tradingCeasedOn: '2026-06-30' })
  })

  it('shows main’s refusal on its field', async () => {
    installBridge({ 'deadlines.previewStop': () => refuse('invalid', 'The business can’t cease before it was incorporated (2 Jun 2014).', 'ceasedOn') })
    const user = userEvent.setup()
    await openDialog(user)
    date(/^The business ceased on/, '2010-01-01')
    await user.click(screen.getByTestId('stop-preview'))
    expect(await screen.findByText('The business can’t cease before it was incorporated (2 Jun 2014).')).toBeTruthy()
    expect(screen.queryByTestId('stop-confirm')).toBeNull()
  })
})

describe('the preview and the stop', () => {
  it('shows what changes, lets each imported and manual row be kept or marked not needed, and stops with the status chosen', async () => {
    const p = preview()
    const bridge = installBridge({
      'deadlines.previewStop': () => ok(p),
      'deadlines.stop': () => ok(result(p, { notNeeded: [manual], kept: [imported], status: 'ceased' }))
    })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    const rows = await within(dialog).findByTestId('stop-preview-rows')
    expect(within(rows).getByRole('region', { name: 'Removed' }).textContent).toContain(removedVat.label)
    expect(within(rows).getByRole('region', { name: 'No longer apply' }).textContent).toContain(retiredPaye.label)
    expect(within(within(rows).getByRole('region', { name: 'No longer apply' })).getByText('Overdue')).toBeTruthy()
    expect(within(rows).getByRole('region', { name: 'Kept: the final ones' }).textContent).toContain(finalAccounts.label)
    expect(within(rows).queryByRole('region', { name: 'Offered by the trading stop' })).toBeNull()
    const choose = within(rows).getByRole('region', { name: 'From the workbook or added by hand' })
    const manualChoice = within(choose).getByRole('radiogroup', { name: `${manual.label}: keep or mark not needed` })
    expect(within(manualChoice).getByRole('radio', { name: 'Keep' }).getAttribute('aria-checked')).toBe('true')
    await user.click(within(manualChoice).getByRole('radio', { name: 'Not needed' }))
    expect(within(manualChoice).getByRole('radio', { name: 'Not needed' }).getAttribute('aria-checked')).toBe('true')
    await user.selectOptions(within(dialog).getByRole('combobox', { name: /The client’s status/ }), 'ceased')
    await user.click(screen.getByTestId('stop-confirm'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.stop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.stop')[0]).toEqual({ clientId: 1, fact: 'ceased', ceasedOn: '2026-10-01', notNeeded: [22], status: 'ceased' })
    expect(await screen.findByText('Deadlines stopped from 1 October 2026')).toBeTruthy()
    expect(screen.getByText('2 deadlines no longer apply. 1 marked not needed.')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'Stop deadlines' })).toBeNull()
  })

  it('offers no status change when the date is in the future, and sends none', async () => {
    const p = preview({ ceasedOn: '2026-12-31', from: '2026-12-31', statusOffered: false, choose: [] })
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(p), 'deadlines.stop': () => ok(result(p)) })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    date(/^The business ceased on/, '2026-12-31')
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    expect(within(dialog).queryByRole('combobox', { name: /The client’s status/ })).toBeNull()
    expect(within(dialog).queryByRole('region', { name: 'From the workbook or added by hand' })).toBeNull()
    await user.click(screen.getByTestId('stop-confirm'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.stop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.stop')[0]).toEqual({ clientId: 1, fact: 'ceased', ceasedOn: '2026-12-31', notNeeded: [], status: null })
  })

  it('goes back to the facts, and a changed date asks for the preview again', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(preview()) })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))
    expect(within(dialog).getByLabelText(/^The business ceased on/)).toBeTruthy()
    date(/^The business ceased on/, '2026-09-01')
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(2))
    expect(callsTo(bridge, 'deadlines.previewStop')[1]).toMatchObject({ ceasedOn: '2026-09-01' })
    expect(callsTo(bridge, 'deadlines.stop')).toHaveLength(0)
  })
})

describe('Companies House’s cessation date (07 §36.5)', () => {
  const CH_CEASED = '2026-09-15'
  /** Main's preview for the dates sent, with Companies House's date suggested. */
  const suggesting =
    (suggestedCeasedOn: CivilDate | null = CH_CEASED): Answer =>
    (req) => {
      const r = req as StopPreviewInput
      const ceasedOn = r.ceasedOn ?? null
      const tradingCeasedOn = r.tradingCeasedOn ?? null
      return ok(preview({ fact: r.fact, ceasedOn, tradingCeasedOn, from: (ceasedOn ?? tradingCeasedOn)!, suggestedCeasedOn }))
    }

  it('offers it with the preview and on the first step, and fills it in only when a person uses it', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': suggesting() })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    expect(within(dialog).getByTestId('stop-ch-suggestion').textContent).toContain('Companies House has 15 September 2026 as the date this business ceased')
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))
    const offer = within(dialog).getByTestId('stop-ch-suggestion')
    expect((within(dialog).getByLabelText(/^The business ceased on/) as HTMLInputElement).value).toBe('2026-10-01')
    await user.click(within(offer).getByRole('button', { name: 'Use Companies House’s date' }))
    expect((within(dialog).getByLabelText(/^The business ceased on/) as HTMLInputElement).value).toBe(CH_CEASED)
    expect(within(dialog).getByText('Companies House’s date: check it before you preview.')).toBeTruthy()
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
    // Nothing is sent until the person previews again, and nothing is stopped.
    expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(1)
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(2))
    expect(callsTo(bridge, 'deadlines.previewStop')[1]).toEqual({ clientId: 1, fact: 'ceased', ceasedOn: CH_CEASED })
    await within(dialog).findByTestId('stop-preview-rows')
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
    expect(callsTo(bridge, 'deadlines.stop')).toEqual([])
  })

  it('makes a trading stop alone both, keeping the day trading stopped, from the preview', async () => {
    const bridge = installBridge({ 'deadlines.previewStop': suggesting() })
    const user = userEvent.setup()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('radio', { name: /^Trading stopped/ }))
    date(/^Trading stopped on/, '2026-06-30')
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    await user.click(within(within(dialog).getByTestId('stop-ch-suggestion')).getByRole('button', { name: 'Use Companies House’s date' }))
    expect(within(dialog).getByRole('radio', { name: /^Both/ }).getAttribute('aria-checked')).toBe('true')
    expect((within(dialog).getByLabelText(/^Trading stopped on/) as HTMLInputElement).value).toBe('2026-06-30')
    expect((within(dialog).getByLabelText(/^The business ceased on/) as HTMLInputElement).value).toBe(CH_CEASED)
    await user.click(screen.getByTestId('stop-preview'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.previewStop')).toHaveLength(2))
    expect(callsTo(bridge, 'deadlines.previewStop')[1]).toEqual({ clientId: 1, fact: 'both', ceasedOn: CH_CEASED, tradingCeasedOn: '2026-06-30' })
  })

  it('offers nothing when Companies House gives no date, or the date already given, and forgets it when the dialog closes', async () => {
    installBridge({ 'deadlines.previewStop': suggesting(null) })
    const user = userEvent.setup()
    let dialog = await openDialog(user)
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
    cleanup()

    installBridge({ 'deadlines.previewStop': suggesting() })
    dialog = await openDialog(user)
    date(/^The business ceased on/, CH_CEASED)
    await user.click(screen.getByTestId('stop-preview'))
    await within(dialog).findByTestId('stop-preview-rows')
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Back' }))
    date(/^The business ceased on/, '2026-10-01')
    expect(within(dialog).getByTestId('stop-ch-suggestion')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Stop deadlines' })).toBeNull())
    await user.click(screen.getByTestId('deadlines-stop'))
    dialog = await screen.findByRole('dialog', { name: 'Stop deadlines' })
    expect(within(dialog).queryByTestId('stop-ch-suggestion')).toBeNull()
  })
})

describe('Undo (deadlines.undoStop)', () => {
  it('undoes the stop from the toast', async () => {
    const p = preview()
    const bridge = installBridge({ 'deadlines.previewStop': () => ok(p), 'deadlines.stop': () => ok(result(p)), 'deadlines.undoStop': () => ok(undone()) })
    const user = userEvent.setup()
    await openDialog(user)
    date(/^The business ceased on/, '2026-10-01')
    await user.click(screen.getByTestId('stop-preview'))
    await screen.findByTestId('stop-confirm')
    await user.click(screen.getByTestId('stop-confirm'))
    await screen.findByText(/^Deadlines stopped from /)
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.undoStop')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.undoStop')[0]).toEqual({ clientId: 1 })
    expect(await screen.findByText('The stop is undone')).toBeTruthy()
    expect(screen.getByText('2 deadlines back on the list.')).toBeTruthy()
  })

  it('shows the banner with the dates, undoes from it, and offers the rows marked not needed for reopening', async () => {
    const bridge = installBridge({ 'deadlines.undoStop': () => ok(undone({ reopen: [manual] })), 'deadlines.reopen': () => ok({ deadline: null, note: null }) })
    const user = userEvent.setup()
    renderStop({ stoppedOn: '2026-10-01', tradingStoppedOn: '2026-06-30' })
    const banner = await screen.findByTestId('deadlines-stopped')
    expect(banner.textContent).toMatch(/Deadlines stopped from 1 October 2026/)
    expect(banner.textContent).toMatch(/The business ceased on 1 October 2026\./)
    expect(banner.textContent).toMatch(/Trading stopped on 30 June 2026\./)
    await user.click(await within(banner).findByTestId('stop-undo'))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.undoStop')).toHaveLength(1))
    expect(await screen.findByText('The stop is undone')).toBeTruthy()
    expect(screen.getByText('2 deadlines back on the list. 1 marked not needed by the stop can be reopened.')).toBeTruthy()
    const reopen = screen.getByTestId('stop-reopen')
    expect(reopen.textContent).toContain(manual.label)
    await user.click(within(reopen).getByRole('button', { name: 'Reopen' }))
    await waitFor(() => expect(callsTo(bridge, 'deadlines.reopen')).toHaveLength(1))
    expect(callsTo(bridge, 'deadlines.reopen')[0]).toEqual({ id: 22 })
    await waitFor(() => expect(screen.queryByTestId('stop-reopen')).toBeNull())
  })

  it('shows main’s refusal as given when the status has changed since the stop', async () => {
    const message = `${CLIENT} is now Active; change the status first or keep the stop`
    installBridge({ 'deadlines.undoStop': () => refuse('conflict', message) })
    const user = userEvent.setup()
    renderStop({ stoppedOn: '2026-10-01' })
    await user.click(await screen.findByTestId('stop-undo'))
    expect(await screen.findByText('The stop couldn’t be undone')).toBeTruthy()
    expect(screen.getByText(message)).toBeTruthy()
    expect(screen.queryByTestId('stop-reopen')).toBeNull()
    expect(screen.getByTestId('deadlines-stopped')).toBeTruthy()
  })

  it('shows the banner to staff without Undo', async () => {
    installBridge({ 'auth.status': signedIn('staff') })
    renderStop({ stoppedOn: '2026-10-01' })
    expect(await screen.findByTestId('deadlines-stopped')).toBeTruthy()
    expect((await screen.findByTestId('signed-in-as')).textContent).toBe('staff')
    expect(screen.queryByTestId('stop-undo')).toBeNull()
    expect(screen.queryByTestId('deadlines-stop')).toBeNull()
  })
})
