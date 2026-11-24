// @vitest-environment jsdom
/**
 * P3.169a: Billing's Owed by client tab, pinned before its container moves
 * onto useOwedTab() and OwedTabView (P3.169b): what it asks
 * billing.owedByClient for, the table with its ten columns, a row's name and
 * the client's Work tab it opens, Nothing owed, and the problem with Try
 * again. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientBalance } from '@shared/contracts/work'
import { OwedTab } from '@renderer/screens/work/OwedTab'
import { useRouter } from '@renderer/stores/router'
import { callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
  useRouter.getState().reset()
})

const ALDER = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const BIRCH = { id: 2, code: 'CL0002', name: 'Birch Joinery Ltd', noLonger: null }
const NOTHING_AGED = { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 }

function balance(over: Partial<ClientBalance>): ClientBalance {
  return {
    clientId: 1,
    client: ALDER,
    assignee: { id: 3, name: 'Sam Staff' },
    invoicedPence: 120000,
    creditedPence: 0,
    receivedPence: 50000,
    owedPence: 70000,
    overduePence: 40000,
    creditPence: 0,
    aged: { current: 30000, days1to30: 0, days31to60: 40000, days61to90: 0, over90: 0 },
    openInvoices: 2,
    overdueInvoices: 1,
    ...over
  }
}
const alder = balance({})
const birch = balance({ clientId: 2, client: BIRCH, assignee: null, invoicedPence: 20000, receivedPence: 45000, owedPence: 0, overduePence: 0, creditPence: 25000, aged: NOTHING_AGED, openInvoices: 0, overdueInvoices: 0 })
const alderRow = 'Open Alder Bakeries Ltd’s work tab: £700.00 owed'
const birchRow = 'Open Birch Joinery Ltd’s work tab: nothing owed'

/** Each of a row's cells shows the text given, in column order. */
function expectCells(row: HTMLElement, texts: readonly string[]): void {
  const cells = within(row).getAllByRole('cell')
  expect(cells).toHaveLength(texts.length)
  texts.forEach((text, i) => expect(within(cells[i]).getByText(text), `column ${i + 1}: ${text}`).toBeTruthy())
}

describe('the Owed by client tab', () => {
  it('asks once, with nothing, and lists every client with its ten columns', async () => {
    const bridge = installBridge({ 'billing.owedByClient': () => ok([alder, birch]) })
    renderWithApp(<OwedTab />)
    const table = within(await screen.findByRole('table', { name: 'Owed by client' }))
    expect(await table.findByRole('row', { name: alderRow })).toBeTruthy()
    expect(callsTo(bridge, 'billing.owedByClient')).toEqual([undefined])
    const headers = table.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(['Client', 'Looked after by', 'Owed', 'Overdue', 'Not yet due', '1–30 days', '31–60', '61–90', 'Over 90', 'Held'])
    expectCells(table.getByRole('row', { name: alderRow }), ['Alder Bakeries Ltd', 'Sam Staff', '£700.00', '£400.00', '£300.00', '—', '£400.00', '—', '—', '—'])
    expectCells(table.getByRole('row', { name: birchRow }), ['Birch Joinery Ltd', 'Nobody yet', '£0.00', '—', '—', '—', '—', '—', '—', '£250.00'])
    expect(table.getByText('CL0001')).toBeTruthy()
    expect(table.getByText('CL0002')).toBeTruthy()
  })

  it('opens the client file on its Work tab from a row', async () => {
    installBridge({ 'billing.owedByClient': () => ok([alder, birch]) })
    renderWithApp(<OwedTab />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('row', { name: birchRow }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 2, tab: 'work' } })
    await user.click(screen.getByRole('row', { name: alderRow }))
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'work' } })
  })

  it('shows Nothing owed when no client has an invoice or a receipt', async () => {
    installBridge({ 'billing.owedByClient': () => ok([]) })
    renderWithApp(<OwedTab />)
    expect(await screen.findByText('Nothing owed')).toBeTruthy()
    expect(screen.getByText('Clients with issued invoices or money received show here, most owed first, aged from each invoice’s due date.')).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Owed by client' })).toBeTruthy()
    expect(screen.queryByRole('row', { name: /^Open / })).toBeNull()
  })

  it('shows the problem with Try again when what is owed can’t be worked out, then the table', async () => {
    let answered = 0
    const bridge = installBridge({ 'billing.owedByClient': () => (answered++ === 0 ? refuse('unavailable', 'The database is busy.') : ok([alder])) })
    renderWithApp(<OwedTab />)
    const user = userEvent.setup()
    const problem = await screen.findByRole('alert')
    expect(within(problem).getByText('What is owed couldn’t be worked out')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    await user.click(within(problem).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('row', { name: alderRow })).toBeTruthy()
    expect(screen.queryByText('What is owed couldn’t be worked out')).toBeNull()
    expect(callsTo(bridge, 'billing.owedByClient')).toHaveLength(2)
  })
})
