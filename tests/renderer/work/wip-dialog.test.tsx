// @vitest-environment jsdom
/**
 * The work in progress dialog with a fake main process, pinned as it is
 * before it moves onto its hooks and presenter (P3.98a, docs/06_Plan.md
 * §3H): a new entry for a client says it is opening while the client is
 * read, then shows the value of the time and rate typed and records it; with
 * nothing typed it names what is missing, and asks for the fee for a fixed
 * fee; an entry being changed opens with its values, saves with its id and
 * is deleted after asking; and an entry on an invoice is shown, not changed,
 * with how to free it and the way to that invoice. Made-up data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import type { WipEntry } from '@shared/contracts/work'
import { todayInLondon } from '@shared/domain/dates'
import { WipDialog } from '@renderer/screens/work/WipDialog'
import { Toaster } from '@renderer/components/layout/Toaster'
import { formatDate } from '@renderer/lib/format'
import { callsTo, installBridge, ok, renderWithApp } from '../clients/kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const ME = { id: 1, name: 'Pat Partner' }
const SAM = { id: 3, name: 'Sam Staff' }

function wip(over: Partial<WipEntry> = {}): WipEntry {
  return {
    id: 20,
    client: CLIENT,
    entryDate: '2026-10-20',
    kind: 'time',
    description: 'Monthly bookkeeping',
    service: 'bookkeeping',
    serviceLabel: 'Bookkeeping',
    minutes: 90,
    ratePence: 12000,
    valuePence: 18000,
    billable: true,
    person: SAM,
    invoice: null,
    createdAt: '',
    updatedAt: '',
    can: { change: true, delete: true },
    ...over
  }
}

function draw(ui: ReactElement): void {
  renderWithApp(
    <>
      {ui}
      <Toaster />
    </>
  )
}

describe('the work in progress dialog', () => {
  it('opens a new entry for a client once the client is read, shows the value typed and records it', async () => {
    let answer: (v: unknown) => void = () => undefined
    const bridge = installBridge({
      'clients.get': () => new Promise((r) => (answer = r)),
      'people.directory': () => ok([ME, SAM]),
      'wip.save': () => ok(wip({ id: 21, description: 'Year-end accounts', service: null, serviceLabel: null }))
    })
    const onClose = vi.fn()
    const user = userEvent.setup()
    draw(<WipDialog entry={null} prefill={{ clientId: 1 }} onClose={onClose} />)

    const opening = await screen.findByRole('dialog', { name: 'Record time' })
    expect(within(opening).getByText('Opening…')).toBeTruthy()
    answer(ok({ id: 1, name: 'Alder Bakeries Ltd', code: 'CL0001' }))

    const form = await screen.findByRole('dialog', { name: 'Record work' })
    expect(within(form).getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(callsTo(bridge, 'clients.get')).toEqual([{ id: 1 }])
    expect(within(form).getByText('Value')).toBeTruthy()

    await user.type(within(form).getByTestId('wip-description'), 'Year-end accounts')
    await user.type(within(form).getByRole('textbox', { name: 'Time spent' }), '1:30')
    await user.type(within(form).getByRole('textbox', { name: 'Hourly rate' }), '120')
    expect(within(form).getByText('1h 30m at £120.00 an hour')).toBeTruthy()
    expect(within(form).getByText('£180.00')).toBeTruthy()
    const who = within(form).getByRole('combobox', { name: 'Who did it' }) as HTMLSelectElement
    await waitFor(() => expect(who.disabled).toBe(false))
    await user.selectOptions(who, '3')

    await user.click(within(form).getByTestId('wip-save'))
    await waitFor(() =>
      expect(callsTo(bridge, 'wip.save')).toEqual([
        { values: { clientId: 1, entryDate: todayInLondon(), kind: 'time', description: 'Year-end accounts', service: null, minutes: 90, ratePence: 12000, valuePence: null, billable: true, personId: 3 } }
      ])
    )
    expect(await screen.findByText('£180.00 recorded')).toBeTruthy()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('names what is missing before recording, and asks for the fee instead for a fixed fee', async () => {
    const bridge = installBridge({ 'people.directory': () => ok([ME, SAM]) })
    const user = userEvent.setup()
    draw(<WipDialog entry={null} onClose={vi.fn()} />)

    const form = await screen.findByRole('dialog', { name: 'Record work' })
    await user.click(within(form).getByTestId('wip-save'))
    expect(await within(form).findByText('Choose the client the work was for.')).toBeTruthy()
    expect(within(form).getByText('Say what the work was.')).toBeTruthy()
    expect(within(form).getByText('Enter the time spent, like 1:30 or 45m.')).toBeTruthy()
    expect(within(form).getByText('Enter the hourly rate.')).toBeTruthy()
    expect(within(form).queryByText('Enter the date.')).toBeNull()

    await user.click(within(form).getByRole('radio', { name: 'Fixed fee' }))
    expect(within(form).queryByRole('textbox', { name: 'Time spent' })).toBeNull()
    expect(within(form).getByRole('textbox', { name: 'Fee' })).toBeTruthy()
    await user.click(within(form).getByTestId('wip-save'))
    expect(await within(form).findByText('Enter the fee.')).toBeTruthy()
    expect(callsTo(bridge, 'wip.save')).toEqual([])
    expect(callsTo(bridge, 'clients.get')).toEqual([])
  })

  it('opens an entry being changed with its values and saves it with its id', async () => {
    const bridge = installBridge({ 'people.directory': () => ok([ME, SAM]), 'wip.save': () => ok(wip({})) })
    const onClose = vi.fn()
    const user = userEvent.setup()
    draw(<WipDialog entry={wip({})} onClose={onClose} />)

    const form = await screen.findByRole('dialog', { name: 'Work in progress' })
    expect(within(form).getByText('Alder Bakeries Ltd (CL0001)')).toBeTruthy()
    expect(within(form).getByText('Alder Bakeries Ltd')).toBeTruthy()
    expect(within(form).getByDisplayValue('Monthly bookkeeping')).toBeTruthy()
    expect(within(form).getByDisplayValue('1h 30m')).toBeTruthy()
    expect(within(form).getByDisplayValue('120.00')).toBeTruthy()
    expect(within(form).getByText('1h 30m at £120.00 an hour')).toBeTruthy()

    await user.click(within(form).getByTestId('wip-save'))
    await waitFor(() =>
      expect(callsTo(bridge, 'wip.save')).toEqual([
        { id: 20, values: { clientId: 1, entryDate: '2026-10-20', kind: 'time', description: 'Monthly bookkeeping', service: 'bookkeeping', minutes: 90, ratePence: 12000, valuePence: null, billable: true, personId: 3 } }
      ])
    )
    expect(await screen.findByText('Entry saved')).toBeTruthy()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('deletes an entry only after asking', async () => {
    const bridge = installBridge({ 'people.directory': () => ok([ME, SAM]), 'wip.delete': () => ok(null) })
    const onClose = vi.fn()
    const user = userEvent.setup()
    draw(<WipDialog entry={wip({})} onClose={onClose} />)

    const form = await screen.findByRole('dialog', { name: 'Work in progress' })
    await user.click(within(form).getByRole('button', { name: 'Delete' }))
    const question = await screen.findByRole('alertdialog', { name: 'Delete this entry?' })
    expect(within(question).getByText(/£180\.00 for Alder Bakeries Ltd \(Monthly bookkeeping\) goes from the record\./)).toBeTruthy()
    expect(callsTo(bridge, 'wip.delete')).toEqual([])
    await user.click(within(question).getByRole('button', { name: 'Delete entry' }))
    await waitFor(() => expect(callsTo(bridge, 'wip.delete')).toEqual([{ id: 20 }]))
    expect(await screen.findByText('Entry deleted')).toBeTruthy()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows an entry on an issued invoice without changing it, and opens that invoice', async () => {
    installBridge({})
    const onClose = vi.fn()
    const onOpenInvoice = vi.fn()
    const user = userEvent.setup()
    draw(<WipDialog entry={wip({ invoice: { id: 5, number: 'INV-0005', status: 'open' } })} onClose={onClose} onOpenInvoice={onOpenInvoice} />)

    const dialog = await screen.findByRole('dialog', { name: 'Monthly bookkeeping' })
    expect(within(dialog).getByText(`Alder Bakeries Ltd (CL0001) · ${formatDate('2026-10-20')}`)).toBeTruthy()
    expect(within(dialog).getByText(/This entry is on INV-0005/)).toBeTruthy()
    expect(within(dialog).getByText('Open')).toBeTruthy()
    expect(within(dialog).getByText(/Raise a credit note if the invoice is wrong\./)).toBeTruthy()
    expect(within(dialog).getByText('£180.00')).toBeTruthy()
    expect(within(dialog).getByText('1h 30m at £120.00 an hour')).toBeTruthy()
    expect(within(dialog).getByText('Bookkeeping')).toBeTruthy()
    expect(within(dialog).getByText('Sam Staff')).toBeTruthy()
    expect(within(dialog).queryByTestId('wip-save')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Open INV-0005' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onOpenInvoice).toHaveBeenCalledWith(5)
  })

  it('says to delete the draft for an entry on a draft invoice', async () => {
    installBridge({})
    draw(<WipDialog entry={wip({ invoice: { id: 6, number: null, status: 'draft' } })} onClose={vi.fn()} onOpenInvoice={vi.fn()} />)

    const dialog = await screen.findByRole('dialog', { name: 'Monthly bookkeeping' })
    expect(within(dialog).getByText(/This entry is on a draft invoice/)).toBeTruthy()
    expect(within(dialog).getByText('Draft')).toBeTruthy()
    expect(within(dialog).getByText(/Delete the draft to free it\./)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Open the draft invoice' })).toBeTruthy()
    expect(within(dialog).queryByTestId('wip-save')).toBeNull()
  })
})
