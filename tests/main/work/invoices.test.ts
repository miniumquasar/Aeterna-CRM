import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registeredJobs } from '@main/jobs'
import { matches, words } from '@main/records/work/common'
import { checkCreditNotes, orphanCreditNoteKey } from '@main/records/work/credit-note-check'
import type { InvoiceFilter, InvoiceListQuery, InvoiceRow, InvoiceStanding, ReceiptListQuery, ReceiptRow } from '@shared/contracts/work'
import { INVOICE_FILTERS, INVOICE_STANDINGS } from '@shared/domain/work'
import { TODAY, manager, partner, practice, resetPlatform, staff, fakePlatform, type Practice } from './helpers'

/** The chips as they were worked out in JavaScript before P2.16. */
const inFilter = (standing: InvoiceStanding, filter: InvoiceFilter): boolean => {
  switch (filter) {
    case 'open':
      return standing === 'open' || standing === 'part_paid' || standing === 'overdue' || standing === 'credit'
    case 'overdue':
      return standing === 'overdue'
    case 'draft':
      return standing === 'draft'
    case 'paid':
      return standing === 'paid'
    case 'cancelled':
      return standing === 'cancelled'
    default:
      return true
  }
}

/**
 * The Billing screen's invoices as they were worked out in JavaScript before
 * P2.16, from every invoice the other filters find (newest first), kept here
 * as the rule SQL must agree with.
 */
function listedInJs(all: InvoiceRow[], filter: InvoiceFilter, search: string): { ids: number[]; counts: Record<InvoiceFilter, number> } {
  const query = words(search)
  const base = all.filter((r) => matches([r.number ?? 'draft', r.client.name, r.client.code, r.reference ?? '', r.creditsInvoice?.number ?? ''].join(' '), query))
  const counts = Object.fromEntries(INVOICE_FILTERS.map((f) => [f, base.filter((r) => inFilter(r.standing, f)).length])) as Record<InvoiceFilter, number>
  return { ids: base.filter((r) => inFilter(r.standing, filter)).map((r) => r.id), counts }
}

/**
 * Billing's receipts as they were worked out in JavaScript before P2.17,
 * from every receipt the other filters find (newest first), kept here as the
 * rule SQL must agree with.
 */
function receiptsInJs(all: ReceiptRow[], search: string): { ids: number[]; totalPence: number } {
  const query = words(search)
  const rows = all.filter((r) => matches([r.client.name, r.client.code, r.reference ?? '', r.invoice?.number ?? '', r.notes ?? ''].join(' '), query))
  return { ids: rows.map((r) => r.id), totalPence: rows.reduce((s, r) => s + r.amountPence, 0) }
}

const NOW_CHECK = new Date('2026-10-27T12:00:00Z')

const line =(description: string, netPence: number, vatRate: 'standard' | 'reduced' | 'zero' | 'exempt' = 'standard'): { description: string; netPence: number; vatRate: typeof vatRate } => ({ description, netPence, vatRate })

describe('invoices', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id, address: { line1: '1 Mill Lane', town: 'Leeds', postcode: 'LS1 4AP' } })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })
  afterEach(resetPlatform)

  it('starts as a draft with lines and VAT to the penny, then is numbered when issued', async () => {
    const draft = await p.ok('staff', 'invoices.save', { values: { clientId: alder, lines: [line('Annual accounts', 120000), line('Payroll', 3, 'standard'), line('Disbursements', 5000, 'exempt')], reference: 'PO 77' } })
    expect(draft.invoice).toMatchObject({ status: 'draft', standing: 'draft', number: null, netPence: 125003, vatPence: 24001, grossPence: 149004, owedPence: 0, reference: 'PO 77' })
    expect(draft.invoice.lines.map((l) => [l.position, l.vatPence])).toEqual([
      [1, 24000],
      [2, 1],
      [3, 0]
    ])
    expect(draft.invoice.can).toMatchObject({ editLines: true, issue: true, markPaid: false, delete: true })
    const issued = await p.ok('staff', 'invoices.issue', { id: draft.invoice.id })
    expect(issued.invoice).toMatchObject({ status: 'open', standing: 'open', number: 'INV-0001', invoiceDate: TODAY, dueDate: '2026-11-26', owedPence: 149004, issuedBy: { id: staff.id } })
    expect(issued.note).toBe('Invoice INV-0001 is issued, due 26 Nov 2026.')
    expect(issued.invoice.clientAddressLines).toEqual(['1 Mill Lane', 'Leeds', 'LS1 4AP'])
    expect(issued.invoice.firm?.name).toBe('Test Practice LLP')
    expect((await p.refused('staff', 'invoices.issue', { id: draft.invoice.id })).code).toBe('conflict')
    // Issued: lines are fixed, details still change.
    expect((await p.refused('staff', 'invoices.save', { id: draft.invoice.id, values: { lines: [line('x', 1)] } })).code).toBe('conflict')
    const later = await p.ok('staff', 'invoices.save', { id: draft.invoice.id, values: { dueDate: '2026-12-01', notes: 'Thank you' } })
    expect(later.invoice).toMatchObject({ dueDate: '2026-12-01', notes: 'Thank you' })
    expect(p.audit('invoices.issue')[0].summary).toBe('Issued invoice INV-0001 to Alder Bakeries Ltd for £1,490.04, due 26 Nov 2026')
    expect(p.audit('invoices.update')[0].summary).toBe('Changed INV-0001 for Alder Bakeries Ltd (due date, notes)')
  })

  it('numbers invoices in order, never reusing one, from the practice’s prefix and next number', async () => {
    const one = await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('A', 100)] } })
    const two = await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('B', 100)] } })
    expect((await p.ok('manager', 'invoices.issue', { id: two.invoice.id })).invoice.number).toBe('INV-0001')
    expect((await p.ok('manager', 'invoices.issue', { id: one.invoice.id })).invoice.number).toBe('INV-0002')
    expect((await p.refused('staff', 'billing.saveSettings', { invoicePrefix: 'AB-' })).code).toBe('forbidden')
    expect((await p.refused('manager', 'billing.saveSettings', { nextInvoiceNumber: 2 })).message).toMatch(/must be above 2/)
    expect((await p.refused('manager', 'billing.saveSettings', { invoicePrefix: 'CN-' })).field).toBe('creditNotePrefix')
    expect((await p.refused('manager', 'billing.saveSettings', { invoicePrefix: '' })).field).toBe('invoicePrefix')
    const s = await p.ok('manager', 'billing.saveSettings', { invoicePrefix: 'AB/', nextInvoiceNumber: 100, defaultDueDays: 14, defaultVatRate: 'zero' })
    expect(s).toMatchObject({ invoicePrefix: 'AB/', nextInvoiceNumber: 100, highestInvoiceNumber: 2, nextInvoicePreview: 'AB/0100', defaultDueDays: 14, canChange: true })
    const three = await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('C', 100)] } })
    expect((await p.ok('manager', 'invoices.issue', { id: three.invoice.id, invoiceDate: '2026-10-01' })).invoice).toMatchObject({ number: 'AB/0100', dueDate: '2026-10-15' })
    // Deleting an issued invoice (partners) leaves a gap: the number is never given again.
    await p.ok('partner', 'invoices.delete', { id: three.invoice.id })
    const four = await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('D', 100)] } })
    expect((await p.ok('manager', 'invoices.issue', { id: four.invoice.id })).invoice.number).toBe('AB/0101')
    expect((await p.ok('staff', 'billing.settings', undefined)).canChange).toBe(false)
  })

  it('works out what is owed one way: receipts, credit notes, paid as settled, and ageing', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('A', 100000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id, invoiceDate: '2026-07-01', dueDate: '2026-07-31' }) // 88 days late
    const b = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('B', 50000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: b.id, invoiceDate: '2026-10-01', dueDate: '2026-10-31' })
    const receipt = await p.ok('manager', 'receipts.save', { values: { clientId: cedar, invoiceId: a.id, receivedOn: '2026-08-15', amountPence: 60000, method: 'bank_transfer', reference: 'BACS 123' } })
    expect(receipt).toMatchObject({ amountPence: 60000, invoice: { id: a.id, number: 'INV-0001' }, recordedBy: { id: manager.id }, can: { edit: true, delete: false } })
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Overcharged', 10000, 'zero')] } })).invoice
    expect(cn.creditsInvoice).toEqual({ id: a.id, number: 'INV-0001' })
    const issuedCn = await p.ok('manager', 'invoices.issue', { id: cn.id })
    expect(issuedCn.invoice).toMatchObject({ number: 'CN-0001', standing: 'credit', kind: 'credit_note' })
    const list = await p.ok('manager', 'invoices.list', { filter: 'all' })
    const byNumber = Object.fromEntries(list.rows.map((r) => [r.number, r]))
    expect(byNumber['INV-0001']).toMatchObject({ owedPence: 30000, standing: 'overdue', daysOverdue: 88 })
    expect(byNumber['INV-0002']).toMatchObject({ owedPence: 50000, standing: 'open' })
    expect(byNumber['CN-0001']).toMatchObject({ owedPence: 0, standing: 'credit' })
    expect(list.counts).toMatchObject({ open: 3, overdue: 1, draft: 0, paid: 0, cancelled: 0, all: 3 })
    const summary = await p.ok('manager', 'billing.summary', undefined)
    expect(summary).toMatchObject({ invoicedPence: 150000, creditedPence: 10000, receivedPence: 60000, owedPence: 80000, overduePence: 30000, creditPence: 0, openInvoices: 2, overdueInvoices: 1, clientsOwing: 1, aged: { current: 50000, days61to90: 30000 } })
    const detail = await p.ok('manager', 'invoices.get', { id: a.id })
    expect(detail.receipts.map((r) => r.amountPence)).toEqual([60000])
    expect(detail.creditNotes.map((c) => c.number)).toEqual(['CN-0001'])
    // Marked paid counts as settled whatever the receipts say.
    const paid = await p.ok('manager', 'invoices.markPaid', { id: a.id, paidOn: '2026-10-20' })
    expect(paid.invoice).toMatchObject({ status: 'paid', standing: 'paid', owedPence: 0, paidOn: '2026-10-20' })
    expect((await p.ok('manager', 'billing.summary', undefined)).owedPence).toBe(50000)
    // Fully covered by receipts reads as paid too, without being marked.
    await p.ok('manager', 'receipts.save', { values: { clientId: cedar, invoiceId: b.id, receivedOn: TODAY, amountPence: 50000 } })
    expect(await p.ok('manager', 'invoices.get', { id: b.id })).toMatchObject({ status: 'open', standing: 'paid', owedPence: 0 })
    const owed = await p.ok('manager', 'billing.owedByClient', undefined)
    expect(owed.map((c) => [c.client.name, c.owedPence, c.creditPence])).toEqual([['Cedar Consulting Ltd', 0, 0]])
    // The client file reads the same balance.
    const work = await p.ok('manager', 'work.forClient', { clientId: cedar })
    expect(work.balance).toMatchObject({ owedPence: 0, invoicedPence: 150000 })
    expect(work.invoices.map((i) => i.number)).toEqual(['CN-0001', 'INV-0002', 'INV-0001'])
  })

  it('checks credit notes against their invoice', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('A', 10000, 'zero')] } })).invoice
    expect((await p.refused('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [] } })).code).toBe('conflict')
    await p.ok('manager', 'invoices.issue', { id: a.id })
    expect((await p.refused('manager', 'invoices.save', { values: { clientId: cedar, kind: 'invoice', creditsInvoiceId: a.id, lines: [] } })).field).toBe('creditsInvoiceId')
    expect((await p.refused('manager', 'invoices.save', { values: { clientId: alder, kind: 'credit_note', creditsInvoiceId: a.id, lines: [] } })).message).toBe('That invoice isn’t one of this client’s.')
    expect((await p.refused('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Too much', 12000, 'zero')] } })).message).toMatch(/more than the invoice \(£100\.00\)/)
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Some', 6000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    expect((await p.refused('manager', 'invoices.markPaid', { id: cn.id })).code).toBe('conflict')
    expect((await p.refused('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('More', 5000, 'zero')] } })).message).toMatch(/would come to £110\.00/)
    expect((await p.ok('manager', 'invoices.get', { id: a.id })).owedPence).toBe(4000)
  })

  it('works out an invoice’s credited total in main: issued credit notes count, cancelled and draft ones don’t', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 100000)] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    expect((await p.ok('manager', 'invoices.get', { id: a.id })).creditedPence).toBe(0)
    const credit = async (netPence: number): Promise<number> => (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Credit', netPence)] } })).invoice.id
    const issued = await credit(10000) // £120.00 with VAT
    await p.ok('manager', 'invoices.issue', { id: issued })
    const second = await credit(2500) // £30.00 with VAT
    await p.ok('manager', 'invoices.issue', { id: second })
    const cancelled = await credit(5000)
    await p.ok('manager', 'invoices.issue', { id: cancelled })
    await p.ok('manager', 'invoices.cancel', { id: cancelled, reason: 'Duplicate' })
    await credit(2000) // left as a draft
    const detail = await p.ok('manager', 'invoices.get', { id: a.id })
    expect(detail.creditNotes.map((c) => c.status)).toEqual(['open', 'open', 'cancelled', 'draft'])
    // The sum the invoice dialog made in the renderer before P2.22, kept here as the rule main must agree with.
    const inDialog = detail.creditNotes.filter((c) => c.status !== 'cancelled' && c.status !== 'draft').reduce((s, c) => s + c.grossPence, 0)
    expect(detail.creditedPence).toBe(15000)
    expect(detail.creditedPence).toBe(inDialog)
    // A credit note itself has nothing credited against it.
    expect((await p.ok('manager', 'invoices.get', { id: issued })).creditedPence).toBe(0)
  })

  it('cancels with a reason (freeing billed work), reopens, and lets only partners delete issued invoices', async () => {
    const e = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-20', kind: 'time', description: 'Bookkeeping', service: 'bookkeeping', minutes: 60, ratePence: 10000 } })
    const f = await p.ok('staff', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-21', kind: 'time', description: 'More bookkeeping', service: 'bookkeeping', minutes: 30, ratePence: 10000 } })
    const billed = await p.ok('staff', 'wip.bill', { clientId: alder, entryIds: [e.id, f.id], groupBy: 'service' })
    expect(billed.invoice.lines.map((l) => [l.description, l.netPence])).toEqual([['Bookkeeping', 15000]])
    expect(billed.invoice.wipEntries).toBe(2)
    expect(billed.note).toBe('2 entries are on the draft. Check the lines, then issue it.')
    expect((await p.refused('staff', 'wip.bill', { clientId: alder, entryIds: [e.id] })).code).toBe('conflict')
    expect((await p.refused('staff', 'invoices.cancel', { id: billed.invoice.id, reason: 'x' })).code).toBe('conflict')
    await p.ok('staff', 'invoices.issue', { id: billed.invoice.id })
    expect((await p.refused('staff', 'invoices.cancel', { id: billed.invoice.id, reason: ' ' })).field).toBe('reason')
    const cancelled = await p.ok('staff', 'invoices.cancel', { id: billed.invoice.id, reason: 'Raised to the wrong client' })
    expect(cancelled.invoice).toMatchObject({ status: 'cancelled', standing: 'cancelled', number: 'INV-0001', owedPence: 0, cancelledReason: 'Raised to the wrong client' })
    expect(cancelled.note).toBe('2 work in progress entries are unbilled again.')
    expect((await p.ok('staff', 'wip.get', { id: e.id })).invoice).toBeNull()
    expect((await p.ok('staff', 'billing.summary', undefined)).owedPence).toBe(0)
    const reopened = await p.ok('staff', 'invoices.reopen', { id: billed.invoice.id })
    expect(reopened.invoice).toMatchObject({ status: 'open', cancelledReason: null })
    expect((await p.refused('staff', 'invoices.delete', { id: billed.invoice.id })).message).toBe('Only a partner can delete an issued invoice.')
    expect((await p.refused('manager', 'invoices.delete', { id: billed.invoice.id })).message).toBe('Only a partner can delete an issued invoice.')
    const check = await p.ok('partner', 'clients.deleteCheck', { id: alder })
    expect(check.blockers.map((b) => b.label)).toEqual(expect.arrayContaining(['1 invoice', '2 work in progress entries']))
    await p.ok('partner', 'invoices.delete', { id: billed.invoice.id })
    expect((await p.refused('partner', 'invoices.get', { id: billed.invoice.id })).code).toBe('not_found')
  })

  it('checks lines, dates and the client, scoped to the person', async () => {
    expect((await p.refused('staff', 'invoices.save', { values: { clientId: cedar, lines: [] } })).code).toBe('forbidden')
    expect((await p.refused('staff', 'invoices.save', { values: { clientId: alder, lines: [{ description: '', netPence: 100, vatRate: 'standard' }] } })).field).toBe('lines.0.description')
    expect((await p.refused('staff', 'invoices.save', { values: { clientId: alder, lines: [{ description: 'x', netPence: -1, vatRate: 'standard' }] } })).field).toBe('lines.0.netPence')
    expect((await p.refused('staff', 'invoices.save', { values: { clientId: alder, lines: [{ description: 'x', netPence: 100, vatRate: 'lots' as never }] } })).field).toBe('lines.0.vatRate')
    expect((await p.refused('staff', 'invoices.save', { values: { clientId: alder, invoiceDate: '2026-10-10', dueDate: '2026-10-01', lines: [] } })).field).toBe('dueDate')
    const empty = (await p.ok('staff', 'invoices.save', { values: { clientId: alder } })).invoice
    expect((await p.refused('staff', 'invoices.issue', { id: empty.id })).field).toBe('lines')
    expect((await p.ok('manager', 'invoices.list', { filter: 'draft' })).total).toBe(1)
    expect((await p.refused('staff', 'invoices.list', { clientId: cedar })).code).toBe('forbidden')
  })

  it('saves and prints the invoice with the firm’s details and the licence holder', async () => {
    const draft = (await p.ok('manager', 'invoices.save', { values: { clientId: alder, lines: [line('Annual accounts <2026>', 120000)], notes: 'Pay by BACS' } })).invoice
    await p.ok('manager', 'invoices.issue', { id: draft.id })
    const fake = fakePlatform('/tmp/aeterna-test-invoice.pdf')
    const printed = await p.ok('manager', 'invoices.print', { id: draft.id })
    expect(printed).toEqual({ printed: true })
    const html = fake.html[0]
    expect(html).toContain('INV-0001')
    expect(html).toContain('Test Practice LLP')
    expect(html).toContain('Alder Bakeries Ltd')
    expect(html).toContain('Annual accounts &lt;2026&gt;')
    expect(html).toContain('£1,440.00')
    expect(html).toContain('Pay by BACS')
    expect(html).toContain('AETERNA CRM')
    expect(p.audit('invoices.print')[0].summary).toBe('Printed INV-0001 for Alder Bakeries Ltd')
    const cancelled = fakePlatform(null)
    expect(await p.ok('manager', 'invoices.savePdf', { id: draft.id })).toEqual({ saved: false, path: null })
    expect(cancelled.html).toEqual([])
    // Saving the PDF is an export: still allowed when read-only.
    const ro = practice({ readOnly: true })
    expect((await ro.refused('partner', 'invoices.save', { values: { clientId: 1, lines: [] } })).code).toBe('read_only')
    expect((await ro.refused('partner', 'invoices.savePdf', { id: 999 })).code).toBe('not_found')
  })
  it('won’t cancel an invoice that still has a credit note against it, so the credit isn’t counted twice', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Raised in error', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    const refused = await p.refused('manager', 'invoices.cancel', { id: a.id, reason: 'Tidying up' })
    expect(refused).toMatchObject({ code: 'conflict', message: 'Credit note CN-0001 is against INV-0001. Cancel CN-0001 first, or leave the invoice as it is: it is already credited.' })
    expect((await p.ok('manager', 'invoices.get', { id: a.id })).status).toBe('open')
    const b = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts, corrected', 50000, 'zero')] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: b.id })).invoice).toMatchObject({ number: 'INV-0002', standing: 'open', owedPence: 50000 })
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ owedPence: 50000, creditPence: 0 })
    // With the credit note cancelled first, the invoice can be cancelled.
    await p.ok('manager', 'invoices.cancel', { id: cn.id, reason: 'Not needed' })
    expect((await p.ok('manager', 'invoices.cancel', { id: a.id, reason: 'Tidying up' })).invoice.status).toBe('cancelled')
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ owedPence: 50000, creditPence: 0 })
  })

  it('won’t delete an invoice that has a credit note against it, so the credit isn’t left against nothing', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Raised in error', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    expect(await p.refused('partner', 'invoices.delete', { id: a.id })).toMatchObject({
      code: 'conflict',
      message: 'Credit note CN-0001 is against INV-0001, so INV-0001 can’t be deleted: the credit would be left against nothing and count as money on account. Delete CN-0001 first, or keep the invoice.'
    })
    expect((await p.ok('manager', 'invoices.get', { id: a.id })).status).toBe('open')
    const b = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts, corrected', 50000, 'zero')] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: b.id })).invoice).toMatchObject({ number: 'INV-0002', standing: 'open', owedPence: 50000 })
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ owedPence: 50000, creditPence: 0 })
    // A cancelled credit note still holds it (reopened against nothing it would go on account), and so does a draft one.
    await p.ok('manager', 'invoices.cancel', { id: cn.id, reason: 'Not needed' })
    expect((await p.refused('partner', 'invoices.delete', { id: a.id })).message).toMatch(/^Credit note CN-0001 is against INV-0001/)
    await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Part', 100, 'zero')] } })
    expect((await p.refused('partner', 'invoices.delete', { id: a.id })).message).toMatch(/^Credit notes CN-0001 and a draft credit note are against INV-0001, so INV-0001 can’t be deleted: .* Delete them first, or keep the invoice\.$/)
    // With them gone, the invoice can be deleted.
    for (const c of (await p.ok('manager', 'invoices.get', { id: a.id })).creditNotes) await p.ok('partner', 'invoices.delete', { id: c.id })
    await p.ok('partner', 'invoices.delete', { id: a.id })
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ owedPence: 50000, creditPence: 0 })
  })

  it('doesn’t count a credit note against an invoice already cancelled before this check, in a database left that way', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Raised in error', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    // As an older version allowed: the invoice cancelled with its credit note still open.
    p.db.prepare("UPDATE invoices SET status = 'cancelled', cancelled_reason = 'Tidying up', cancelled_at = '2026-10-01T09:00:00.000Z' WHERE id = ?").run(a.id)
    const b = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts, corrected', 50000, 'zero')] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: b.id })).invoice).toMatchObject({ number: 'INV-0002', standing: 'open', owedPence: 50000 })
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ invoicedPence: 50000, creditedPence: 0, owedPence: 50000, creditPence: 0, clientsOwing: 1 })
    expect((await p.ok('manager', 'billing.owedByClient', undefined)).find((c) => c.client.id === cedar)).toMatchObject({ owedPence: 50000, creditPence: 0 })
    // Reopening the invoice puts the credit back against it.
    await p.ok('manager', 'invoices.reopen', { id: a.id })
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ invoicedPence: 110000, creditedPence: 60000, owedPence: 50000, creditPence: 0 })
  })

  it('raises one data issue per issued credit note whose invoice an older version deleted, and nothing new when run again', async () => {
    const issues = (): Array<{ dedupe_key: string; source: string; kind: string; status: string; title: string; detail: string; client_id: number; entity: string; entity_id: string }> =>
      p.db.prepare("SELECT dedupe_key, source, kind, status, title, detail, client_id, entity, entity_id FROM data_issues WHERE source = 'work' ORDER BY id").all() as never
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Raised in error', 60000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id, invoiceDate: '2026-10-01' })
    // A credit note still against its invoice, and a draft one against nothing, raise nothing.
    const kept = (await p.ok('manager', 'invoices.save', { values: { clientId: alder, lines: [line('Payroll', 10000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: kept.id })
    await p.ok('manager', 'invoices.issue', { id: (await p.ok('manager', 'invoices.save', { values: { clientId: alder, kind: 'credit_note', creditsInvoiceId: kept.id, lines: [line('Part', 100, 'zero')] } })).invoice.id })
    await p.ok('manager', 'invoices.save', { values: { clientId: alder, kind: 'credit_note', lines: [line('Not yet issued', 100, 'zero')] } })
    expect(checkCreditNotes(p.db, NOW_CHECK)).toEqual({ found: 0, raised: 0, resolved: 0 })
    // As an older version allowed: the invoice deleted from under its credit note, so the link is cleared.
    p.db.prepare('DELETE FROM invoices WHERE id = ?').run(a.id)
    expect((p.db.prepare('SELECT credits_invoice_id FROM invoices WHERE id = ?').get(cn.id) as { credits_invoice_id: number | null }).credits_invoice_id).toBeNull()
    expect(checkCreditNotes(p.db, NOW_CHECK)).toEqual({ found: 1, raised: 1, resolved: 0 })
    expect(issues()).toEqual([
      {
        dedupe_key: orphanCreditNoteKey(cn.id),
        source: 'work',
        kind: 'credit_note_without_invoice',
        status: 'open',
        title: 'Credit note CN-0001 for Cedar Consulting Ltd isn’t against an invoice',
        detail: expect.stringMatching(/^Credit note CN-0001 of 1 Oct 2026 for £600\.00 points at no invoice, so it counts as money on account\. /) as unknown as string,
        client_id: cedar,
        entity: 'invoice',
        entity_id: String(cn.id)
      }
    ])
    // Running again raises nothing new: the one issue is refreshed.
    expect(checkCreditNotes(p.db, NOW_CHECK)).toEqual({ found: 1, raised: 0, resolved: 0 })
    expect(issues()).toHaveLength(1)
    // Once the credit note is cancelled it counts for nothing, and its issue resolves itself.
    await p.ok('manager', 'invoices.cancel', { id: cn.id, reason: 'Its invoice is gone' })
    expect(checkCreditNotes(p.db, NOW_CHECK)).toEqual({ found: 0, raised: 0, resolved: 1 })
    expect(issues().map((i) => i.status)).toEqual(['resolved'])
    expect(registeredJobs()).toContain('work.creditNotes')
  })

  it('checks a credit note again when it is reopened', async () => {
    const a = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('Accounts', 10000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: a.id })
    const one = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Credit', 10000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: one.id })
    await p.ok('manager', 'invoices.cancel', { id: one.id, reason: 'Duplicate' })
    const two = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: a.id, lines: [line('Credit', 10000, 'zero')] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: two.id })
    const refused = await p.refused('manager', 'invoices.reopen', { id: one.id })
    expect(refused).toMatchObject({ code: 'invalid', message: 'Credit notes against INV-0001 would come to £200.00, more than the invoice (£100.00).' })
    expect((await p.ok('manager', 'invoices.get', { id: one.id })).status).toBe('cancelled')
    expect(await p.ok('manager', 'billing.summary', undefined)).toMatchObject({ creditedPence: 10000, creditPence: 0 })
    // Nor is one reopened against an invoice that has since been cancelled.
    await p.ok('manager', 'invoices.cancel', { id: two.id, reason: 'Not needed' })
    await p.ok('manager', 'invoices.cancel', { id: a.id, reason: 'Raised in error' })
    expect(await p.refused('manager', 'invoices.reopen', { id: two.id })).toMatchObject({ code: 'conflict', message: 'INV-0001 is cancelled, so there is nothing to credit.' })
    // A credit note within the invoice reopens as before.
    await p.ok('manager', 'invoices.reopen', { id: a.id })
    expect((await p.ok('manager', 'invoices.reopen', { id: two.id })).invoice.status).toBe('open')
  })

  it('keeps billed work in progress with its own client: the draft’s client can’t then change', async () => {
    const e = await p.ok('manager', 'wip.save', { values: { clientId: alder, entryDate: '2026-10-01', kind: 'fee', description: 'Alder bookkeeping', valuePence: 20000 } })
    const billed = (await p.ok('manager', 'wip.bill', { clientId: alder, entryIds: [e.id] })).invoice
    const refused = await p.refused('manager', 'invoices.save', { id: billed.id, values: { clientId: cedar } })
    expect(refused).toMatchObject({ code: 'conflict', field: 'clientId', message: 'This draft has Alder Bakeries Ltd’s work in progress on it, so its client can’t change. Delete the draft to put that work back as unbilled, then start a new invoice for the other client.' })
    const after = await p.ok('manager', 'invoices.get', { id: billed.id })
    expect(after).toMatchObject({ client: { id: alder }, wipEntries: 1 })
    // The same client, or other details, still save.
    expect((await p.ok('manager', 'invoices.save', { id: billed.id, values: { clientId: alder, reference: 'PO 9' } })).invoice.reference).toBe('PO 9')
    // A draft with no work on it can still move.
    const plain = (await p.ok('manager', 'invoices.save', { values: { clientId: alder, lines: [line('Advice', 100)] } })).invoice
    expect((await p.ok('manager', 'invoices.save', { id: plain.id, values: { clientId: cedar } })).invoice.client.id).toBe(cedar)
  })

  it('never gives a number again, even after a partner deletes the latest invoice and the setting is wound back', async () => {
    const ids: number[] = []
    for (const d of ['A', 'B', 'C']) {
      const draft = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line(d, 100)] } })).invoice
      await p.ok('manager', 'invoices.issue', { id: draft.id })
      ids.push(draft.id)
    }
    await p.ok('partner', 'invoices.delete', { id: ids[2] })
    expect((await p.ok('manager', 'billing.settings', undefined)).highestInvoiceNumber).toBe(3)
    expect(await p.refused('manager', 'billing.saveSettings', { nextInvoiceNumber: 3 })).toMatchObject({ field: 'nextInvoiceNumber', message: 'The next invoice number must be above 3, the highest already used or set aside: a number is never reused.' })
    const next = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('D', 100)] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: next.id })).invoice.number).toBe('INV-0004')
    // Credit notes keep the same mark.
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: ids[0], lines: [line('Credit', 100)] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    await p.ok('partner', 'invoices.delete', { id: cn.id })
    expect(await p.refused('manager', 'billing.saveSettings', { nextCreditNoteNumber: 1 })).toMatchObject({ field: 'nextCreditNoteNumber' })
    const cn2 = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: ids[0], lines: [line('Credit', 100)] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: cn2.id })).invoice.number).toBe('CN-0002')
  })

  it('takes the numbers given before the mark was kept from the next number stored, so a deletion then is still never reused', async () => {
    const ids: number[] = []
    for (const d of ['A', 'B', 'C']) {
      const draft = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line(d, 100)] } })).invoice
      await p.ok('manager', 'invoices.issue', { id: draft.id })
      ids.push(draft.id)
    }
    const cn = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: ids[0], lines: [line('Credit', 100)] } })).invoice
    await p.ok('manager', 'invoices.issue', { id: cn.id })
    await p.ok('partner', 'invoices.delete', { id: cn.id })
    await p.ok('partner', 'invoices.delete', { id: ids[2] })
    // As a database from before the mark was kept: only the next numbers (4 and 2) remember INV-0003 and CN-0001.
    p.db.prepare("DELETE FROM settings WHERE \"group\" = 'billing' AND key IN ('highestInvoiceIssued', 'highestCreditNoteIssued')").run()
    expect(await p.ok('manager', 'billing.settings', undefined)).toMatchObject({ highestInvoiceNumber: 3, nextInvoiceNumber: 4, highestCreditNoteNumber: 1, nextCreditNoteNumber: 2 })
    expect(await p.refused('manager', 'billing.saveSettings', { nextInvoiceNumber: 3 })).toMatchObject({ field: 'nextInvoiceNumber', message: 'The next invoice number must be above 3, the highest already used or set aside: a number is never reused.' })
    expect(await p.refused('manager', 'billing.saveSettings', { nextCreditNoteNumber: 1 })).toMatchObject({ field: 'nextCreditNoteNumber' })
    // Raising the next number keeps the mark where it was, so it can be brought back down to it.
    await p.ok('manager', 'billing.saveSettings', { nextInvoiceNumber: 50 })
    expect(await p.ok('manager', 'billing.saveSettings', { nextInvoiceNumber: 4 })).toMatchObject({ nextInvoiceNumber: 4, highestInvoiceNumber: 3 })
    const next = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, lines: [line('D', 100)] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: next.id })).invoice.number).toBe('INV-0004')
    const cn2 = (await p.ok('manager', 'invoices.save', { values: { clientId: cedar, kind: 'credit_note', creditsInvoiceId: ids[0], lines: [line('Credit', 100)] } })).invoice
    expect((await p.ok('manager', 'invoices.issue', { id: cn2.id })).invoice.number).toBe('CN-0002')
  })

  it('searches, filters and counts in SQL exactly as the old JavaScript did: number, client, reference, credited invoice and standing', async () => {
    const elan = await p.client('Café Élan & Co (No. 2)', { assignedToId: staff.id })
    const draft = async (clientId: number, values: Record<string, unknown>): Promise<number> => (await p.ok('manager', 'invoices.save', { values: { clientId, ...values } })).invoice.id
    const issued = async (clientId: number, values: Record<string, unknown>, dates: { invoiceDate?: string; dueDate?: string } = {}): Promise<number> => {
      const id = await draft(clientId, values)
      await p.ok('manager', 'invoices.issue', { id, ...dates })
      return id
    }
    const received = (clientId: number, invoiceId: number | null, amountPence: number): Promise<unknown> => p.ok('manager', 'receipts.save', { values: { clientId, invoiceId, receivedOn: '2026-10-01', amountPence } })
    const late = { invoiceDate: '2026-07-01', dueDate: '2026-07-31' }

    await draft(alder, { lines: [line('Payroll', 5000)], reference: 'PO 77 – café' })
    await issued(alder, { lines: [line('Annual accounts', 100000)], reference: 'Q3 fees' })
    await issued(alder, { lines: [line('Tax return', 30000, 'zero')] }, late)
    const part = await issued(alder, { lines: [line('Bookkeeping', 20000, 'zero')], reference: 'Bookkeeping (Oct)' })
    await received(alder, part, 5000)
    const paid = await issued(alder, { lines: [line('Payroll', 8000, 'zero')] })
    await p.ok('manager', 'invoices.markPaid', { id: paid, paidOn: '2026-10-20' })
    const covered = await issued(alder, { lines: [line('Advice', 10000)] })
    await received(alder, covered, 12000)
    const gone = await issued(alder, { lines: [line('Duplicate', 4000, 'zero')] })
    await p.ok('manager', 'invoices.cancel', { id: gone, reason: 'Raised twice' })
    const advice = await issued(cedar, { lines: [line('Advice', 50000, 'zero')] }, { invoiceDate: '2026-09-01', dueDate: '2026-12-01' })
    await issued(cedar, { kind: 'credit_note', creditsInvoiceId: advice, lines: [line('Overcharged', 10000, 'zero')], reference: 'Overcharged (R&D)' })
    const withdrawn = await issued(cedar, { kind: 'credit_note', creditsInvoiceId: advice, lines: [line('Withdrawn', 1000, 'zero')] })
    await p.ok('manager', 'invoices.cancel', { id: withdrawn, reason: 'Not needed' })
    await draft(cedar, { kind: 'credit_note', creditsInvoiceId: advice, lines: [line('Part', 500, 'zero')] })
    const behind = await issued(cedar, { lines: [line('Accounts', 30000, 'zero')] }, late)
    await received(cedar, behind, 10000)
    await issued(cedar, { lines: [line('Payroll', 7000, 'zero')] })
    await received(cedar, null, 15000)
    await issued(elan, { lines: [line('Accounts', 60000, 'zero')], reference: 'Café – Q3 (No. 2)' }, { invoiceDate: '2026-08-15', dueDate: '2026-09-14' })
    await draft(elan, { lines: [line('Advice', 2500, 'zero')] })

    const everything = (await p.ok('manager', 'invoices.list', { filter: 'all', limit: 2000 })).rows
    expect(new Set(everything.map((r) => r.standing))).toEqual(new Set(INVOICE_STANDINGS))
    const codes = [...new Set(everything.map((r) => r.client.code))]
    const searches = ['', '  –  ', 'draft', 'inv', 'inv 0001', 'INV-0002', 'cn', 'cn 0001', '0001', 'café', 'CAFÉ', 'cafe', 'élan', 'no 2', 'po 77', 'r&d', 'r d', 'q3', 'alder', 'cedar ltd', 'bookkeeping oct', 'oct bookkeeping', 'ltd', 'zzz', ...codes]
    const options: InvoiceListQuery[] = [{}, { kind: 'invoice' }, { kind: 'credit_note' }, { from: '2026-08-01' }, { to: '2026-09-30' }, { clientId: alder }]
    let found = 0
    for (const role of ['manager', 'staff'] as const) {
      for (const o of options) {
        const all = (await p.ok(role, 'invoices.list', { ...o, filter: 'all', limit: 2000 })).rows
        for (const filter of INVOICE_FILTERS) {
          for (const search of searches) {
            const got = await p.ok(role, 'invoices.list', { ...o, filter, search })
            const want = listedInJs(all, filter, search)
            const label = JSON.stringify({ role, ...o, filter, search })
            expect(got.rows.map((r) => r.id), label).toEqual(want.ids)
            expect(got.total, label).toBe(want.ids.length)
            expect(got.counts, label).toEqual(want.counts)
            found += got.total
          }
        }
      }
    }
    expect(found).toBeGreaterThan(1000)
    // Not vacuous: each part of an invoice is found, each chip holds its standings, and the scope holds.
    const numbers = async (q: InvoiceListQuery, role: 'manager' | 'staff' = 'manager'): Promise<Array<string | null>> => (await p.ok(role, 'invoices.list', q)).rows.map((r) => r.number)
    expect(await numbers({ filter: 'all', search: 'draft' })).toEqual([null, null, null])
    expect(await numbers({ filter: 'all', search: 'café' })).toEqual([null, null, 'INV-0010'])
    expect(await numbers({ filter: 'all', search: 'overcharged r&d' })).toEqual(['CN-0001'])
    // A credit note is found by the invoice it is against, and the same day sorts by number, a draft last.
    expect(await numbers({ filter: 'all', search: 'inv 0007' })).toEqual(['CN-0002', 'CN-0001', null, 'INV-0007'])
    expect((await p.ok('manager', 'invoices.list', { filter: 'all', search: 'inv 0007' })).rows.map((r) => r.standing)).toEqual(['cancelled', 'credit', 'draft', 'part_paid'])
    expect(await numbers({ filter: 'open', search: 'inv 0007' })).toEqual(['CN-0001', 'INV-0007'])
    expect(await numbers({ filter: 'open', search: 'cedar' })).toEqual(['INV-0009', 'CN-0001', 'INV-0007', 'INV-0008'])
    // Money on account pays the oldest first: INV-0008 is still behind, INV-0009 untouched.
    expect(await numbers({ filter: 'overdue' })).toEqual(['INV-0010', 'INV-0008', 'INV-0002'])
    expect(await numbers({ filter: 'paid' })).toEqual(['INV-0005', 'INV-0004'])
    expect(await numbers({ filter: 'overdue' }, 'staff')).toEqual(['INV-0010', 'INV-0002'])
    expect(await numbers({ filter: 'all', to: '2026-09-30' })).toEqual(['INV-0007', 'INV-0010', 'INV-0008', 'INV-0002'])
  })

  it('counts and pages in SQL: 20,050 matching invoices total 20,050, and page 2 starts where page 1 ends', async () => {
    // Invoice i: a draft (i % 5 = 0), open (1; part paid when i % 10 = 1, paid by a receipt when 6), overdue (2), paid (3) or cancelled (4).
    const fill = p.db.prepare(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO invoices (client_id, kind, status, number, prefix, sequence, invoice_date, due_date, reference, net_pence, gross_pence, paid_on, cancelled_reason, cancelled_at, issued_at, created_at)
      SELECT ?, 'invoice',
        CASE i % 5 WHEN 0 THEN 'draft' WHEN 3 THEN 'paid' WHEN 4 THEN 'cancelled' ELSE 'open' END,
        CASE WHEN i % 5 = 0 THEN NULL ELSE ? || printf('%05d', i) END,
        CASE WHEN i % 5 = 0 THEN NULL ELSE ? END,
        CASE WHEN i % 5 = 0 THEN NULL ELSE i END,
        CASE WHEN i % 15 = 0 THEN NULL ELSE date('2026-10-27', '-' || (i % 400) || ' days') END,
        CASE i % 5 WHEN 0 THEN NULL WHEN 2 THEN '2026-10-26' ELSE '2026-12-31' END,
        ? || ' ' || i, 10000 + i, 10000 + i,
        CASE WHEN i % 5 = 3 THEN '2026-10-20' END,
        CASE WHEN i % 5 = 4 THEN 'Raised twice' END,
        CASE WHEN i % 5 = 4 THEN '2026-10-21T09:00:00.000Z' END,
        CASE WHEN i % 5 = 0 THEN NULL ELSE '2026-10-01T09:00:00.000Z' END,
        '2026-' || printf('%02d', 1 + i % 10) || '-15T09:00:00.000Z'
      FROM n`)
    fill.run(20_050, alder, 'BK-', 'BK-', 'Monthly bookkeeping')
    fill.run(30, cedar, 'AD-', 'AD-', 'Advice call')
    p.db
      .prepare(
        `INSERT INTO receipts (client_id, invoice_id, received_on, amount_pence)
         SELECT client_id, id, '2026-10-01', CASE WHEN sequence % 10 = 6 THEN gross_pence ELSE 5000 END
         FROM invoices WHERE number LIKE 'BK-%' AND sequence % 10 IN (1, 6, 7)`
      )
      .run()
    type Stored = { id: number; i: number; listedOn: string; sequence: number | null }
    const stored = p.db
      .prepare("SELECT id, CAST(substr(reference, 21) AS INTEGER) AS i, coalesce(invoice_date, substr(created_at, 1, 10)) AS listedOn, sequence FROM invoices WHERE reference LIKE 'Monthly bookkeeping %'")
      .all() as Stored[]
    expect(stored).toHaveLength(20_050)
    const standingOf = (i: number): InvoiceStanding => (['draft', i % 10 === 1 ? 'part_paid' : 'paid', 'overdue', 'paid', 'cancelled'] as const)[i % 5]
    // Newest first, then by number (drafts, with none, after), then the order they were added.
    const newest = [...stored].sort((a, b) => (a.listedOn < b.listedOn ? 1 : a.listedOn > b.listedOn ? -1 : 0) || (b.sequence ?? 0) - (a.sequence ?? 0) || b.id - a.id)
    const page = (rows: Stored[], offset: number, limit: number): number[] => rows.slice(offset, offset + limit).map((r) => r.id)

    const first = await p.ok('manager', 'invoices.list', { filter: 'all', search: 'bookkeeping', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.rows.map((r) => r.id)).toEqual(page(newest, 0, 2000))
    const second = await p.ok('manager', 'invoices.list', { filter: 'all', search: 'bookkeeping', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.rows.map((r) => r.id)).toEqual(page(newest, 2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'invoices.list', { filter: 'all', search: 'bookkeeping', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(page(newest, 20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'invoices.list', { filter: 'all', search: 'bookkeeping', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050 })

    // Every chip's count is over every match, not the page, and each standing is the one the row shows.
    const count = (test: (s: InvoiceStanding) => boolean): number => stored.filter((r) => test(standingOf(r.i))).length
    expect(first.counts).toEqual(Object.fromEntries(INVOICE_FILTERS.map((f) => [f, count((s) => inFilter(s, f))])))
    expect(first.counts).toEqual({ open: 6015, overdue: 4010, draft: 4010, paid: 6015, cancelled: 4010, all: 20_050 })
    for (const r of [...first.rows, ...second.rows]) expect(r.standing).toBe(standingOf(stored.find((s) => s.id === r.id)?.i ?? 0))

    // A chip's page is SQL too: the open chip (part paid and overdue here), page 2.
    const openOnes = newest.filter((r) => inFilter(standingOf(r.i), 'open'))
    const open = await p.ok('manager', 'invoices.list', { search: 'bookkeeping', limit: 1000, offset: 1000 })
    expect(open.total).toBe(6015)
    expect(open.rows.map((r) => r.id)).toEqual(page(openOnes, 1000, 1000))
    const paid = await p.ok('manager', 'invoices.list', { filter: 'paid', search: 'monthly', limit: 500, offset: 5500 })
    expect(paid.total).toBe(6015)
    expect(paid.rows.map((r) => r.id)).toEqual(page(newest.filter((r) => standingOf(r.i) === 'paid'), 5500, 500))
    expect(paid.rows.map((r) => r.standing)).toEqual(Array(paid.rows.length).fill('paid'))

    // The scope still holds, and a page can't start before the first.
    expect((await p.ok('manager', 'invoices.list', { filter: 'all' })).total).toBe(20_080)
    expect((await p.ok('manager', 'invoices.list', { filter: 'all', search: 'advice' })).total).toBe(30)
    expect((await p.ok('staff', 'invoices.list', { filter: 'all', search: 'advice' })).total).toBe(0)
    expect((await p.ok('staff', 'invoices.list', { filter: 'all' })).total).toBe(20_050)
    expect((await p.refused('manager', 'invoices.list', { offset: -1 })).field).toBe('offset')
  })
})

describe('receipts', () => {
  let p: Practice
  let alder: number
  let cedar: number
  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { assignedToId: staff.id })
    cedar = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
  })

  it('records money received, refunds and money on account, checking the invoice', async () => {
    const draft = (await p.ok('staff', 'invoices.save', { values: { clientId: alder, lines: [line('A', 10000, 'zero')] } })).invoice
    expect((await p.refused('staff', 'receipts.save', { values: { clientId: alder, invoiceId: draft.id, receivedOn: TODAY, amountPence: 100 } })).code).toBe('conflict')
    await p.ok('staff', 'invoices.issue', { id: draft.id })
    expect((await p.refused('staff', 'receipts.save', { values: { clientId: alder, receivedOn: TODAY, amountPence: 0 } })).field).toBe('amountPence')
    expect((await p.refused('staff', 'receipts.save', { values: { clientId: alder, receivedOn: '2026-10-28', amountPence: 100 } })).message).toBe('The date received can’t be in the future.')
    expect((await p.refused('manager', 'receipts.save', { values: { clientId: cedar, invoiceId: draft.id, receivedOn: TODAY, amountPence: 100 } })).message).toBe('That invoice isn’t one of this client’s.')
    expect((await p.refused('staff', 'receipts.save', { values: { clientId: cedar, receivedOn: TODAY, amountPence: 100 } })).code).toBe('forbidden')
    const r = await p.ok('staff', 'receipts.save', { values: { clientId: alder, invoiceId: draft.id, receivedOn: '2026-10-20', amountPence: 12000, method: 'card' } })
    const refund = await p.ok('staff', 'receipts.save', { values: { clientId: alder, receivedOn: TODAY, amountPence: -2000, notes: 'Overpaid' } })
    expect(refund.amountPence).toBe(-2000)
    expect(p.audit('receipts.create').map((a) => a.summary)).toEqual(['Recorded £120.00 received from Alder Bakeries Ltd for INV-0001', 'Recorded a refund of £20.00 to Alder Bakeries Ltd'])
    const list = await p.ok('staff', 'receipts.list', {})
    expect(list.rows.map((x) => x.amountPence)).toEqual([-2000, 12000])
    expect(list.totalPence).toBe(10000)
    expect((await p.ok('staff', 'receipts.list', { invoiceId: draft.id })).total).toBe(1)
    expect((await p.ok('staff', 'receipts.list', { search: 'inv-0001' })).total).toBe(1)
    expect((await p.ok('staff', 'billing.summary', undefined)).owedPence).toBe(0)
    const changed = await p.ok('staff', 'receipts.save', { id: r.id, values: { reference: 'CARD 9' } })
    expect(changed.reference).toBe('CARD 9')
    expect(p.audit('receipts.update')[0].summary).toBe('Changed the receipt of £120.00 from Alder Bakeries Ltd (reference)')
  })

  it('searches and filters in SQL exactly as the old JavaScript did: client, reference, invoice number and notes', async () => {
    const elan = await p.client('Café Élan & Co (No. 2)', { assignedToId: staff.id })
    const issued = async (clientId: number, description: string, netPence: number): Promise<number> => {
      const id = (await p.ok('manager', 'invoices.save', { values: { clientId, lines: [line(description, netPence, 'zero')] } })).invoice.id
      await p.ok('manager', 'invoices.issue', { id })
      return id
    }
    const received = (clientId: number, invoiceId: number | null, receivedOn: string, amountPence: number, more: { reference?: string; notes?: string; method?: 'card' | 'cheque' } = {}): Promise<unknown> =>
      p.ok('manager', 'receipts.save', { values: { clientId, invoiceId, receivedOn, amountPence, ...more } })
    const accounts = await issued(alder, 'Annual accounts', 100000)
    const advice = await issued(cedar, 'Advice', 50000)
    const elanAccounts = await issued(elan, 'Accounts', 60000)
    await received(alder, accounts, '2026-10-20', 40000, { reference: 'BACS 123 – café', notes: 'Part payment (Oct)' })
    await received(alder, null, '2026-09-01', 15000, { reference: 'PO 77' })
    await received(alder, null, TODAY, -2000, { notes: 'Overpaid R&D' })
    await received(alder, accounts, '2026-10-20', 10000, { method: 'cheque' })
    await received(cedar, advice, '2026-10-01', 20000, { method: 'card', reference: 'CARD 9' })
    await received(cedar, null, '2026-08-15', 5000, { notes: 'Café float' })
    await received(elan, elanAccounts, TODAY, 60000, { reference: 'Élan – Q3 (No. 2)' })
    await received(elan, null, '2026-07-01', 2500)

    const everything = (await p.ok('manager', 'receipts.list', { limit: 2000 })).rows
    expect(everything).toHaveLength(8)
    const codes = [...new Set(everything.map((r) => r.client.code))]
    const searches = ['', '  –  ', 'inv', 'inv 0001', 'INV-0002', '0003', 'café', 'CAFÉ', 'cafe', 'élan', 'no 2', 'po 77', 'r&d', 'r d', 'q3', 'bacs', 'card 9', 'overpaid', 'part payment oct', 'oct part', 'alder', 'cedar ltd', 'ltd', 'zzz', ...codes]
    const options: ReceiptListQuery[] = [{}, { clientId: alder }, { invoiceId: accounts }, { from: '2026-09-01' }, { to: '2026-10-01' }, { from: '2026-08-01', to: '2026-10-20' }]
    let found = 0
    for (const role of ['manager', 'staff'] as const) {
      for (const o of options) {
        const all = (await p.ok(role, 'receipts.list', { ...o, limit: 2000 })).rows
        for (const search of searches) {
          const got = await p.ok(role, 'receipts.list', { ...o, search })
          const want = receiptsInJs(all, search)
          const label = JSON.stringify({ role, ...o, search })
          expect(got.rows.map((r) => r.id), label).toEqual(want.ids)
          expect(got.total, label).toBe(want.ids.length)
          expect(got.totalPence, label).toBe(want.totalPence)
          found += got.total
        }
      }
    }
    expect(found).toBeGreaterThan(300)
    // Not vacuous: each part of a receipt is found, newest first (the same day in the order recorded, latest first), and the scope holds.
    const amounts = async (q: ReceiptListQuery, role: 'manager' | 'staff' = 'manager'): Promise<number[]> => (await p.ok(role, 'receipts.list', q)).rows.map((r) => r.amountPence)
    expect(await amounts({})).toEqual([60000, -2000, 10000, 40000, 20000, 15000, 5000, 2500])
    expect(await amounts({ search: 'café' })).toEqual([60000, 40000, 5000, 2500])
    expect(await amounts({ search: 'inv 0001' })).toEqual([10000, 40000])
    expect(await amounts({ search: 'overpaid r&d' })).toEqual([-2000])
    expect(await amounts({ search: 'oct part' })).toEqual([40000])
    expect(await amounts({ search: 'café' }, 'staff')).toEqual([60000, 40000, 2500])
    expect(await amounts({ from: '2026-08-01', to: '2026-10-01' })).toEqual([20000, 15000, 5000])
    expect((await p.ok('staff', 'receipts.list', { search: 'ltd' })).totalPence).toBe(63000)
  })

  it('counts, adds up and pages in SQL: 20,050 matching receipts total 20,050, and page 2 starts where page 1 ends', async () => {
    // Receipt i: received up to 399 days before today, a refund when i % 7 = 0, notes on every eleventh.
    const fill = p.db.prepare(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
      INSERT INTO receipts (client_id, received_on, amount_pence, method, reference, notes)
      SELECT ?, date('2026-10-27', '-' || (i % 400) || ' days'),
        CASE WHEN i % 7 = 0 THEN -(100 + i) ELSE 1000 + i END,
        CASE WHEN i % 3 = 0 THEN 'bank_transfer' END,
        ? || ' ' || i,
        CASE WHEN i % 11 = 0 THEN 'Paid late' END
      FROM n`)
    fill.run(20_050, alder, 'Monthly standing order')
    fill.run(30, cedar, 'Advice fee')
    type Stored = { id: number; receivedOn: string; pence: number; notes: string | null }
    const stored = p.db.prepare("SELECT id, received_on AS receivedOn, amount_pence AS pence, notes FROM receipts WHERE reference LIKE 'Monthly standing order %'").all() as Stored[]
    expect(stored).toHaveLength(20_050)
    // Newest first, then the order they were recorded, latest first.
    const newest = [...stored].sort((a, b) => (a.receivedOn < b.receivedOn ? 1 : a.receivedOn > b.receivedOn ? -1 : 0) || b.id - a.id)
    const page = (rows: Stored[], offset: number, limit: number): number[] => rows.slice(offset, offset + limit).map((r) => r.id)
    const sum = (rows: Stored[]): number => rows.reduce((s, r) => s + r.pence, 0)

    const first = await p.ok('manager', 'receipts.list', { search: 'standing order', limit: 2000 })
    expect(first.total).toBe(20_050)
    expect(first.totalPence).toBe(sum(stored))
    expect(first.rows.map((r) => r.id)).toEqual(page(newest, 0, 2000))
    const second = await p.ok('manager', 'receipts.list', { search: 'standing order', limit: 2000, offset: 2000 })
    expect(second.total).toBe(20_050)
    expect(second.totalPence).toBe(sum(stored))
    expect(second.rows.map((r) => r.id)).toEqual(page(newest, 2000, 2000))
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4000)
    const last = await p.ok('manager', 'receipts.list', { search: 'standing order', limit: 2000, offset: 20_000 })
    expect(last.rows.map((r) => r.id)).toEqual(page(newest, 20_000, 2000))
    expect(last.rows).toHaveLength(50)
    expect(await p.ok('manager', 'receipts.list', { search: 'standing order', offset: 20_050 })).toMatchObject({ rows: [], total: 20_050, totalPence: sum(stored) })

    // A narrower search and date range is counted, added up and paged in SQL too.
    const late = newest.filter((r) => r.notes !== null && r.receivedOn >= '2026-01-01' && r.receivedOn <= '2026-06-30')
    const lateList = await p.ok('manager', 'receipts.list', { search: 'monthly late', from: '2026-01-01', to: '2026-06-30', limit: 100, offset: 100 })
    expect(lateList.total).toBe(late.length)
    expect(lateList.totalPence).toBe(sum(late))
    expect(lateList.rows.map((r) => r.id)).toEqual(page(late, 100, 100))

    // The scope still holds, and a page can't start before the first.
    expect((await p.ok('manager', 'receipts.list', {})).total).toBe(20_080)
    expect((await p.ok('manager', 'receipts.list', { search: 'advice' })).total).toBe(30)
    expect((await p.ok('staff', 'receipts.list', { search: 'advice' })).total).toBe(0)
    expect((await p.ok('staff', 'receipts.list', {})).total).toBe(20_050)
    expect((await p.refused('manager', 'receipts.list', { offset: -1 })).field).toBe('offset')
  })

  it('lets only a partner delete a receipt, and keeps the client while receipts exist', async () => {
    const r = await p.ok('staff', 'receipts.save', { values: { clientId: alder, receivedOn: TODAY, amountPence: 5000 } })
    expect((await p.refused('staff', 'receipts.delete', { id: r.id })).message).toBe('Only a partner can delete a receipt.')
    expect((await p.refused('manager', 'receipts.delete', { id: r.id })).message).toBe('Only a partner can delete a receipt.')
    expect((await p.ok('partner', 'clients.deleteCheck', { id: alder })).blockers.map((b) => b.label)).toContain('1 receipt')
    expect((await p.ok('partner', 'people.removalCheck', { id: staff.id })).links.map((l) => l.label)).toContain('1 receipt they recorded')
    await p.ok('partner', 'receipts.delete', { id: r.id })
    expect(p.audit('receipts.delete')[0].actor_name).toBe(partner.name)
    expect((await p.refused('partner', 'receipts.get', { id: r.id })).code).toBe('not_found')
  })
})
