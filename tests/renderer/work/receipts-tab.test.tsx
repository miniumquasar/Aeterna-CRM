// @vitest-environment jsdom
/**
 * P3.161a: Billing's Receipts tab, pinned before its container moves onto
 * useReceiptsTab() and ReceiptsTabView (P3.161b): what it asks
 * receipts.list for, the table with the count and total under it, a row and
 * Record a receipt calling back, the search and dates with Clear, Nothing
 * matches, the empty state, and the problem with Try again. Made-up data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReceiptList, ReceiptRow } from '@shared/contracts/work'
import { ReceiptsTab } from '@renderer/screens/work/ReceiptsTab'
import { formatDate } from '@renderer/lib/format'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const ALDER = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const BIRCH = { id: 2, code: 'CL0002', name: 'Birch Joinery Ltd', noLonger: null }
const ME = { id: 1, name: 'Pat Partner' }

function receipt(over: Partial<ReceiptRow>): ReceiptRow {
  return {
    id: 9,
    client: ALDER,
    invoice: { id: 5, number: 'INV-0005' },
    receivedOn: '2026-10-10',
    amountPence: 50000,
    method: 'bank_transfer',
    reference: 'BACS ALDER',
    notes: null,
    recordedBy: ME,
    createdAt: '2026-10-10T09:00:00.000Z',
    updatedAt: '2026-10-10T09:00:00.000Z',
    can: { edit: true, delete: true },
    ...over
  }
}
const paid = receipt({})
const onAccount = receipt({ id: 10, client: BIRCH, invoice: null, receivedOn: '2026-10-20', amountPence: 25000, method: 'card', reference: null })
const refund = receipt({ id: 11, invoice: null, receivedOn: '2026-10-22', amountPence: -5000, method: null, reference: 'REFUND' })
const listOf = (rows: ReceiptRow[], over: Partial<ReceiptList> = {}): ReceiptList => ({ rows, total: rows.length, totalPence: rows.reduce((sum, r) => sum + r.amountPence, 0), canDelete: true, ...over })
const NOTHING_SET = { search: '', from: null, to: null }
const paidRow = `Open the receipt of money from Alder Bakeries Ltd, ${formatDate('2026-10-10')}`

function renderTab(): { onOpen: ReturnType<typeof vi.fn>; onNew: ReturnType<typeof vi.fn> } {
  const onOpen = vi.fn()
  const onNew = vi.fn()
  renderWithApp(<ReceiptsTab onOpen={onOpen} onNew={onNew} />)
  return { onOpen, onNew }
}

describe('the Receipts tab', () => {
  it('asks for every receipt and lists them, with the count and the total under the table', async () => {
    const bridge = installBridge({ 'receipts.list': () => ok(listOf([refund, onAccount, paid])) })
    renderTab()
    expect(await screen.findByText('INV-0005')).toBeTruthy()
    expect(callsTo(bridge, 'receipts.list')[0]).toEqual(NOTHING_SET)
    const table = within(screen.getByRole('table', { name: 'Receipts' }))
    expect(table.getByText(formatDate('2026-10-10'))).toBeTruthy()
    expect(table.getByText('Birch Joinery Ltd')).toBeTruthy()
    expect(table.getAllByText('On account')).toHaveLength(2)
    expect(table.getByText('£500.00')).toBeTruthy()
    expect(table.getByText('minus £50.00')).toBeTruthy()
    expect(table.getByText('Bank transfer')).toBeTruthy()
    expect(table.getByText('Card')).toBeTruthy()
    expect(table.getByText('BACS ALDER')).toBeTruthy()
    expect(table.getByRole('row', { name: paidRow })).toBeTruthy()
    expect(table.getByRole('row', { name: `Open the receipt of a refund from Alder Bakeries Ltd, ${formatDate('2026-10-22')}` })).toBeTruthy()
    expect(screen.getByText('3 receipts')).toBeTruthy()
    expect(screen.getByText('£700.00')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('opens a row and Record a receipt through its two callbacks', async () => {
    installBridge({ 'receipts.list': () => ok(listOf([paid])) })
    const { onOpen, onNew } = renderTab()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('row', { name: paidRow }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0][0]).toEqual(paid)
    await user.click(screen.getByTestId('receipt-new'))
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('says when more receipts match than it shows', async () => {
    installBridge({ 'receipts.list': () => ok(listOf([paid, onAccount], { total: 3, totalPence: 70000 })) })
    renderTab()
    expect(await screen.findByText('Showing the first 2 of 3 receipts.')).toBeTruthy()
    expect(screen.getByText('£700.00')).toBeTruthy()
  })

  it('sends the search trimmed once typing pauses and the dates as chosen, and Clear sends them empty again', async () => {
    const bridge = installBridge({ 'receipts.list': () => ok(listOf([paid])) })
    renderTab()
    const user = userEvent.setup()
    await screen.findByText('INV-0005')
    const box = screen.getByRole('searchbox', { name: 'Search receipts' })
    await user.type(box, '  alder ')
    await waitFor(() => expect(callsTo(bridge, 'receipts.list')).toContainEqual({ search: 'alder', from: null, to: null }))
    fireEvent.change(screen.getByLabelText('Received from'), { target: { value: '2026-10-01' } })
    await waitFor(() => expect(callsTo(bridge, 'receipts.list')).toContainEqual({ search: 'alder', from: '2026-10-01', to: null }))
    fireEvent.change(screen.getByLabelText('Received to'), { target: { value: '2026-10-31' } })
    await waitFor(() => expect(callsTo(bridge, 'receipts.list')).toContainEqual({ search: 'alder', from: '2026-10-01', to: '2026-10-31' }))
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect((box as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Received from') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Received to') as HTMLInputElement).value).toBe('')
    await waitFor(() => expect(callsTo(bridge, 'receipts.list').at(-1)).toEqual(NOTHING_SET))
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('says nothing matches a search that finds nothing, with a way to clear it', async () => {
    const bridge = installBridge({ 'receipts.list': (req) => ok((req as { search: string }).search === '' ? listOf([paid]) : listOf([])) })
    renderTab()
    const user = userEvent.setup()
    await screen.findByText('INV-0005')
    await user.type(screen.getByRole('searchbox', { name: 'Search receipts' }), 'zzz')
    expect(await screen.findByText('Nothing matches')).toBeTruthy()
    expect(screen.getByText('No receipt matches the search and dates.')).toBeTruthy()
    expect(screen.queryByText('No receipts yet')).toBeNull()
    expect(screen.queryByText(/^\d+ receipts?$/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Clear the search and dates' }))
    expect(await screen.findByText('INV-0005')).toBeTruthy()
    await waitFor(() => expect(callsTo(bridge, 'receipts.list').at(-1)).toEqual(NOTHING_SET))
  })

  it('shows No receipts yet, with Record a receipt, when none is recorded and nothing is set', async () => {
    installBridge({ 'receipts.list': () => ok(listOf([])) })
    const { onNew } = renderTab()
    const user = userEvent.setup()
    expect(await screen.findByText('No receipts yet')).toBeTruthy()
    expect(screen.getByText(/^Record money as it arrives/)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
    await user.click(screen.getByTestId('receipt-new'))
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  it('shows the problem with Try again when the receipts can’t be read, then the list', async () => {
    let answered = 0
    const bridge = installBridge({ 'receipts.list': () => (answered++ === 0 ? refuse('unavailable', 'The database is busy.') : ok(listOf([paid]))) })
    renderTab()
    const user = userEvent.setup()
    const problem = await screen.findByRole('alert')
    expect(within(problem).getByText('The receipts couldn’t be loaded')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('INV-0005')).toBeTruthy()
    expect(screen.queryByText('The receipts couldn’t be loaded')).toBeNull()
    expect(callsTo(bridge, 'receipts.list')).toHaveLength(2)
  })
})
