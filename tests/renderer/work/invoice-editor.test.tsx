// @vitest-environment jsdom
/**
 * The invoice editor with a fake main process: Save and issue refreshes
 * the Billing list and switches an issued draft to its details, a retry
 * after the issue step is refused changes the draft already saved rather
 * than making another and can't switch the draft's kind, Save draft is
 * held while issuing, and a line whose amount box shows a typing mistake
 * is never saved at its last good amount; the shared invoice rules stop a
 * line with no description or amount and a due date before the invoice date
 * in main's words before anything is sent, and an empty extra line is left out.
 * Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BillingSettings, InvoiceDetail, InvoiceList, ReceivablesSummary } from '@shared/contracts/work'
import BillingScreen from '@renderer/screens/work/BillingScreen'
import { InvoiceDialog } from '@renderer/screens/work/InvoiceDialog'
import { useBillingState } from '@renderer/screens/work/billingState'
import { useRouter } from '@renderer/stores/router'
import { Toaster } from '@renderer/components/layout/Toaster'
import { callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd', noLonger: null }
const ME = { id: 1, name: 'Pat Partner' }

const settings: BillingSettings = {
  invoicePrefix: 'INV-',
  nextInvoiceNumber: 7,
  creditNotePrefix: 'CN-',
  nextCreditNoteNumber: 1,
  defaultDueDays: 30,
  defaultVatRate: 'standard',
  highestInvoiceNumber: 6,
  highestCreditNoteNumber: 0,
  nextInvoicePreview: 'INV-0007',
  nextCreditNotePreview: 'CN-0001',
  canChange: true
}

const draft: InvoiceDetail = {
  id: 7,
  number: null,
  kind: 'invoice',
  status: 'draft',
  standing: 'draft',
  client: CLIENT,
  invoiceDate: null,
  dueDate: null,
  daysOverdue: null,
  netPence: 100000,
  vatPence: 20000,
  grossPence: 120000,
  owedPence: 0,
  reference: null,
  creditsInvoice: null,
  paidOn: null,
  issuedAt: null,
  updatedAt: '2026-10-20T10:00:00.000Z',
  can: { editLines: true, editDetails: true, issue: true, markPaid: false, reopen: false, cancel: false, delete: true, creditNote: false },
  lines: [{ id: 1, position: 1, description: 'Annual accounts', service: 'accounts', netPence: 100000, vatRate: 'standard', vatPence: 20000, grossPence: 120000 }],
  notes: null,
  cancelledReason: null,
  cancelledAt: null,
  issuedBy: null,
  createdBy: ME,
  createdAt: '2026-10-20T10:00:00.000Z',
  clientAddressLines: [],
  receipts: [],
  creditNotes: [],
  creditedPence: 0,
  wipEntries: 0,
  firm: { name: 'Alder & Birch LLP', addressLines: [], email: null, phone: null, website: null, vatNumber: null, companyNumber: null },
  licenceHolder: null
}
const issued: InvoiceDetail = {
  ...draft,
  number: 'INV-0007',
  status: 'open',
  standing: 'open',
  invoiceDate: TODAY,
  dueDate: '2026-11-26',
  owedPence: 120000,
  issuedAt: '2026-10-27T10:00:00.000Z',
  issuedBy: ME,
  can: { ...draft.can, editLines: false, issue: false, markPaid: true, cancel: true, creditNote: true }
}
const summary: ReceivablesSummary = {
  invoicedPence: 0,
  creditedPence: 0,
  receivedPence: 0,
  owedPence: 0,
  overduePence: 0,
  creditPence: 0,
  aged: { current: 0, days1to30: 0, days31to60: 0, days61to90: 0, over90: 0 },
  openInvoices: 0,
  overdueInvoices: 0,
  clientsOwing: 0,
  draftInvoices: 1,
  unbilledWipPence: 0,
  today: TODAY
}
const list = (rows: InvoiceDetail[]): InvoiceList => ({ rows, total: rows.length, counts: { open: 0, overdue: 0, draft: 1, paid: 0, cancelled: 0, all: rows.length }, today: TODAY, canDelete: true })

/** A promise the test settles when it chooses. */
function deferred(): { promise: Promise<unknown>; resolve: (v: unknown) => void } {
  let resolve: (v: unknown) => void = () => undefined
  const promise = new Promise<unknown>((r) => (resolve = r))
  return { promise, resolve }
}

const base = (extra: Record<string, Answer>): Record<string, Answer> => ({
  'billing.settings': () => ok(settings),
  'clients.get': () => ok({ id: 1, name: 'Alder Bakeries Ltd', code: 'CL0001' }),
  ...extra
})

async function issueAfterAsking(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByTestId('invoice-issue'))
  const question = await screen.findByRole('alertdialog')
  await user.click(within(question).getByRole('button', { name: 'Issue' }))
}

beforeEach(() => {
  useRouter.getState().reset()
  useBillingState.getState().reset()
})

afterEach(() => {
  cleanup()
  delete window.aeterna
})

describe('Save and issue', () => {
  it('refreshes the Billing list and shows the issued invoice’s details, not the draft editor', async () => {
    let isIssued = false
    const bridge = installBridge(
      base({
        'billing.summary': () => ok(summary),
        'invoices.list': () => ok(list([isIssued ? issued : draft])),
        'invoices.get': () => ok(isIssued ? issued : draft),
        'invoices.save': () => ok({ invoice: draft, note: null }),
        'invoices.issue': () => {
          isIssued = true
          return ok({ invoice: issued, note: null })
        }
      })
    )
    const user = userEvent.setup()
    renderWithApp(
      <>
        <BillingScreen params={{ tab: 'invoices', invoice: 7 }} />
        <Toaster />
      </>
    )
    await screen.findByRole('dialog', { name: 'Draft invoice' })
    await waitFor(() => expect(callsTo(bridge, 'invoices.list').length).toBeGreaterThan(0))
    const listReads = callsTo(bridge, 'invoices.list').length
    const summaryReads = callsTo(bridge, 'billing.summary').length
    await issueAfterAsking(user)
    expect(await screen.findByText('Invoice INV-0007 issued')).toBeTruthy()
    expect(await screen.findByRole('dialog', { name: 'Invoice INV-0007' })).toBeTruthy()
    expect(screen.queryByTestId('invoice-issue')).toBeNull()
    await waitFor(() => expect(callsTo(bridge, 'invoices.list').length).toBeGreaterThan(listReads))
    expect(callsTo(bridge, 'billing.summary').length).toBeGreaterThan(summaryReads)
    expect(callsTo(bridge, 'invoices.issue')).toHaveLength(1)
  })

  it('stops a new invoice with no date and a due date before today before anything is saved', async () => {
    const bridge = installBridge(base({ 'invoices.save': () => ok({ invoice: draft, note: null }) }))
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: description' }), 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    fireEvent.change(screen.getByLabelText(/^Due/), { target: { value: '2020-01-01' } })
    await user.click(screen.getByTestId('invoice-issue'))
    expect(await screen.findByText(/The due date can’t be before today/)).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(0)
  })

  it('after the issue step is refused, a retry changes the draft already saved instead of making a second one', async () => {
    let issueTries = 0
    const bridge = installBridge(
      base({
        'invoices.save': (req) => ok({ invoice: { ...draft, id: (req as { id?: number }).id ?? 7 }, note: null }),
        'invoices.issue': () => {
          issueTries += 1
          return issueTries === 1 ? refuse('conflict', 'The invoice numbers are being changed. Try again in a moment.') : ok({ invoice: issued, note: null })
        },
        'invoices.get': () => ok(issued)
      })
    )
    const user = userEvent.setup()
    renderWithApp(
      <>
        <InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />
        <Toaster />
      </>
    )
    await screen.findByRole('dialog', { name: 'New invoice' })
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: description' }), 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    await issueAfterAsking(user)
    expect(await screen.findByText('The invoice numbers are being changed. Try again in a moment.')).toBeTruthy()
    expect(await screen.findByText('Saved as a draft invoice, not issued')).toBeTruthy()
    await issueAfterAsking(user)
    await waitFor(() => expect(callsTo(bridge, 'invoices.issue')).toHaveLength(2))
    expect(await screen.findByRole('dialog', { name: 'Invoice INV-0007' })).toBeTruthy()
    const saves = callsTo(bridge, 'invoices.save') as Array<{ id?: number }>
    expect(saves).toHaveLength(2)
    expect(saves[0].id).toBeUndefined()
    expect(saves[1].id).toBe(7)
  })

  it('once the save step has made a draft, its kind can no longer be switched, so a retry can’t issue a different kind', async () => {
    let issueTries = 0
    const bridge = installBridge(
      base({
        'invoices.save': (req) => ok({ invoice: { ...draft, id: (req as { id?: number }).id ?? 7 }, note: null }),
        'invoices.issue': () => {
          issueTries += 1
          return issueTries === 1 ? refuse('conflict', 'The invoice numbers are being changed. Try again in a moment.') : ok({ invoice: issued, note: null })
        },
        'invoices.get': () => ok(issued)
      })
    )
    const user = userEvent.setup()
    renderWithApp(
      <>
        <InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />
        <Toaster />
      </>
    )
    await screen.findByRole('dialog', { name: 'New invoice' })
    // Before anything is saved, the kind can still be chosen.
    expect(await screen.findByRole('radiogroup', { name: 'Kind' })).toBeTruthy()
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: description' }), 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    await issueAfterAsking(user)
    expect(await screen.findByText('The invoice numbers are being changed. Try again in a moment.')).toBeTruthy()
    // Draft 7 is an invoice now: the Kind switch is gone, so a credit note can't be confirmed for it.
    expect(screen.queryByRole('radiogroup', { name: 'Kind' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'Credit note' })).toBeNull()
    await user.click(screen.getByTestId('invoice-issue'))
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText('Issue this invoice for £1,200.00?')).toBeTruthy()
    await user.click(within(question).getByRole('button', { name: 'Issue' }))
    await waitFor(() => expect(callsTo(bridge, 'invoices.issue')).toHaveLength(2))
    const saves = callsTo(bridge, 'invoices.save') as Array<{ id?: number; values: { kind: string } }>
    expect(saves).toHaveLength(2)
    expect(saves[1].id).toBe(7)
    expect(saves.map((s) => s.values.kind)).toEqual(['invoice', 'invoice'])
  })

  it('holds Save draft and Enter while the invoice is being issued', async () => {
    const issuing = deferred()
    const bridge = installBridge(
      base({
        'invoices.save': () => ok({ invoice: draft, note: null }),
        'invoices.issue': () => issuing.promise,
        'invoices.get': () => ok(issued)
      })
    )
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    const description = await screen.findByRole('textbox', { name: 'Line 1: description' })
    await user.type(description, 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    await issueAfterAsking(user)
    await waitFor(() => expect(callsTo(bridge, 'invoices.issue')).toHaveLength(1))
    await user.click(screen.getByTestId('invoice-save-draft'))
    await user.type(description, '{Enter}')
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(1)
    issuing.resolve(ok({ invoice: issued, note: null }))
    expect(await screen.findByRole('dialog', { name: 'Invoice INV-0007' })).toBeTruthy()
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(1)
  })
})

describe('a line’s amount', () => {
  it('is not saved at its last good value while the box shows a typing mistake', async () => {
    const bridge = installBridge(base({ 'invoices.save': () => ok({ invoice: draft, note: null }) }))
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    const description = await screen.findByRole('textbox', { name: 'Line 1: description' })
    await user.type(description, 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1250.505')
    expect(await screen.findByText(/can’t have more than two decimal places/)).toBeTruthy()
    // Changing the description must not hide the amount's mistake.
    await user.type(description, ' and tax return')
    expect(screen.getByText(/can’t have more than two decimal places/)).toBeTruthy()
    await user.click(screen.getByTestId('invoice-save-draft'))
    await user.click(screen.getByTestId('invoice-issue'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(0)
  })
})

describe('the rules main keeps, checked before anything is sent (P3.24)', () => {
  it('names the line with no description and the line with no amount in main’s words, and saves nothing', async () => {
    const bridge = installBridge(base({ 'invoices.save': () => ok({ invoice: draft, note: null }) }))
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    await user.click(screen.getByRole('button', { name: /Add a line/ }))
    await user.type(await screen.findByRole('textbox', { name: 'Line 2: description' }), 'Payroll')
    await user.click(screen.getByTestId('invoice-save-draft'))
    expect(await screen.findByText('Enter line 1’s description.')).toBeTruthy()
    expect(screen.getByText('Enter line 2’s amount.')).toBeTruthy()
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(0)
  })

  it('stops a due date before the invoice date with main’s sentence', async () => {
    const bridge = installBridge(base({ 'invoices.save': () => ok({ invoice: draft, note: null }) }))
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: description' }), 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    fireEvent.change(screen.getByLabelText(/^Invoice date/), { target: { value: '2026-10-20' } })
    fireEvent.change(screen.getByLabelText(/^Due/), { target: { value: '2026-10-19' } })
    await user.click(screen.getByTestId('invoice-save-draft'))
    expect(await screen.findByText('The due date can’t be before the invoice date.')).toBeTruthy()
    expect(callsTo(bridge, 'invoices.save')).toHaveLength(0)
  })

  it('leaves an empty extra line out and saves the rest', async () => {
    const bridge = installBridge(base({ 'invoices.save': () => ok({ invoice: draft, note: null }) }))
    const user = userEvent.setup()
    renderWithApp(<InvoiceDialog invoiceId={null} prefill={{ clientId: 1 }} onClose={() => undefined} />)
    await screen.findByRole('dialog', { name: 'New invoice' })
    await user.type(await screen.findByRole('textbox', { name: 'Line 1: description' }), 'Annual accounts')
    await user.type(screen.getByRole('textbox', { name: 'Line 1: amount before VAT' }), '1000')
    await user.click(screen.getByRole('button', { name: /Add a line/ }))
    await screen.findByRole('textbox', { name: 'Line 2: description' })
    await user.click(screen.getByTestId('invoice-save-draft'))
    await waitFor(() => expect(callsTo(bridge, 'invoices.save')).toHaveLength(1))
    const sent = callsTo(bridge, 'invoices.save')[0] as { values: { lines: { description: string; netPence: number }[] } }
    expect(sent.values.lines).toEqual([expect.objectContaining({ description: 'Annual accounts', netPence: 100000 })])
  })
})
