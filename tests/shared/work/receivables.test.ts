import { describe, expect, it } from 'vitest'
import { agedBucketFor, computeReceivables, invoiceTotals, sumReceivables, timeValue, type ReceivableInvoice, type ReceivableReceipt } from '@shared/domain/money'

const TODAY = '2026-10-08'
let nextId = 1
const inv = (o: Partial<ReceivableInvoice>): ReceivableInvoice => ({ id: nextId++, clientId: 1, kind: 'invoice', status: 'open', invoiceDate: null, dueDate: null, grossPence: 0, creditsInvoiceId: null, ...o })
const rec = (o: Partial<ReceivableReceipt>): ReceivableReceipt => ({ id: nextId++, clientId: 1, invoiceId: null, receivedOn: '2026-01-01', amountPence: 0, ...o })

describe('what clients owe', () => {
  it('pays the oldest invoices first with money on account, and ages what is left', () => {
    const a = inv({ dueDate: '2026-06-01', grossPence: 120000 }) // 129 days late
    const b = inv({ dueDate: '2026-09-20', grossPence: 50000 }) // 18 days late
    const c = inv({ dueDate: '2026-10-30', grossPence: 30000 }) // not due
    const ar = computeReceivables([c, b, a], [rec({ amountPence: 130000 })], TODAY).get(1)!
    expect(ar).toMatchObject({
      invoicedPence: 200000,
      receivedPence: 130000,
      owedPence: 70000,
      creditPence: 0,
      overduePence: 40000,
      aged: { current: 30000, days1to30: 40000, days31to60: 0, days61to90: 0, over90: 0 },
      openInvoices: 2,
      overdueInvoices: 1
    })
  })

  it('applies a receipt for an invoice to that invoice first', () => {
    const old = inv({ dueDate: '2026-01-01', grossPence: 10000 })
    const recent = inv({ dueDate: '2026-10-01', grossPence: 10000 })
    const ar = computeReceivables([old, recent], [rec({ invoiceId: recent.id, amountPence: 15000 })], TODAY).get(1)!
    expect(ar).toMatchObject({ owedPence: 5000, overduePence: 5000, aged: { over90: 5000 }, creditPence: 0 })
  })

  it('treats an invoice marked paid as settled, and gives it no share of money on account', () => {
    const paid = inv({ dueDate: '2026-01-01', grossPence: 10000, status: 'paid' })
    const open = inv({ dueDate: '2026-09-01', grossPence: 10000 })
    expect(computeReceivables([paid, open], [], TODAY).get(1)).toMatchObject({ owedPence: 10000, openInvoices: 1 })
    expect(computeReceivables([paid, open], [rec({ amountPence: 10000 })], TODAY).get(1)).toMatchObject({ owedPence: 0, creditPence: 0 })
    // Money recorded against the paid invoice stays with it, so the open one is still owed.
    expect(computeReceivables([paid, open], [rec({ invoiceId: paid.id, amountPence: 10000 })], TODAY).get(1)).toMatchObject({ owedPence: 10000, creditPence: 0, openInvoices: 1 })
  })

  it('does not let a large invoice marked paid swallow the money for a smaller one', () => {
    const big = inv({ invoiceDate: '2026-03-01', dueDate: '2026-03-31', grossPence: 180000, status: 'paid' })
    const small = inv({ invoiceDate: '2026-05-01', dueDate: '2026-05-31', grossPence: 50000 })
    const owed = new Map<number, number>()
    const ar = computeReceivables([big, small], [rec({ amountPence: 50000 })], TODAY, owed).get(1)!
    expect(ar).toMatchObject({ owedPence: 0, overduePence: 0, creditPence: 0, openInvoices: 0, overdueInvoices: 0 })
    expect([owed.get(big.id), owed.get(small.id)]).toEqual([0, 0])
  })

  it('puts a refund back on the invoice it is for, else on the newest open invoices', () => {
    const a = inv({ dueDate: '2026-08-01', grossPence: 10000 })
    const b = inv({ dueDate: '2026-09-01', grossPence: 10000 })
    const paidUp = [rec({ invoiceId: a.id, amountPence: 10000 }), rec({ invoiceId: b.id, amountPence: 10000 })]
    const owed = new Map<number, number>()
    // Even when the refund was typed in before the payment.
    expect(computeReceivables([a, b], [rec({ invoiceId: a.id, amountPence: -4000 }), ...paidUp], TODAY, owed).get(1)).toMatchObject({ receivedPence: 16000, owedPence: 4000, creditPence: 0 })
    expect([owed.get(a.id), owed.get(b.id)]).toEqual([4000, 0])
    owed.clear()
    expect(computeReceivables([a, b], [...paidUp, rec({ amountPence: -3000 })], TODAY, owed).get(1)).toMatchObject({ owedPence: 3000, creditPence: 0 })
    expect([owed.get(a.id), owed.get(b.id)]).toEqual([0, 3000])
    // A refund of money held as a credit just uses up the credit.
    expect(computeReceivables([a], [rec({ amountPence: 15000 }), rec({ amountPence: -5000 })], TODAY).get(1)).toMatchObject({ owedPence: 0, creditPence: 0 })
    // A refund of an overpayment on a paid invoice clears the credit and nothing else.
    const settled = inv({ dueDate: '2026-07-01', grossPence: 10000, status: 'paid' })
    expect(computeReceivables([settled, b], [rec({ invoiceId: settled.id, amountPence: 11000 }), rec({ invoiceId: settled.id, amountPence: -1000 })], TODAY).get(1)).toMatchObject({ owedPence: 10000, creditPence: 0 })
  })

  it('reports what is still owed on each invoice, and nothing on cancelled ones or drafts', () => {
    const a = inv({ dueDate: '2026-08-01', grossPence: 12000 })
    const b = inv({ dueDate: '2026-09-01', grossPence: 5000 })
    const gone = inv({ dueDate: '2026-09-01', grossPence: 7000, status: 'cancelled' })
    const draft = inv({ status: 'draft', grossPence: 99999 })
    const owed = new Map<number, number>()
    const ar = computeReceivables([a, b, gone, draft], [rec({ amountPence: 13000 })], TODAY, owed).get(1)!
    expect([owed.get(a.id), owed.get(b.id), owed.get(gone.id), owed.get(draft.id)]).toEqual([0, 4000, 0, 0])
    expect(ar.invoicedPence).toBe(17000)
  })

  it('shows money received beyond everything as a credit, even with no invoices', () => {
    const one = inv({ dueDate: '2026-11-01', grossPence: 1000 })
    expect(computeReceivables([one], [rec({ amountPence: 2500 })], TODAY).get(1)).toMatchObject({ invoicedPence: 1000, receivedPence: 2500, owedPence: 0, creditPence: 1500 })
    expect(computeReceivables([], [rec({ clientId: 9, amountPence: 100 })], TODAY).get(9)).toMatchObject({ creditPence: 100 })
  })

  it('takes a credit note off the invoice it is against first, and off the oldest otherwise', () => {
    const a = inv({ dueDate: '2026-08-01', grossPence: 10000 })
    const b = inv({ dueDate: '2026-09-01', grossPence: 10000 })
    const owed = new Map<number, number>()
    const against = inv({ kind: 'credit_note', invoiceDate: '2026-09-10', grossPence: 4000, creditsInvoiceId: b.id })
    expect(computeReceivables([a, b, against], [], TODAY, owed).get(1)).toMatchObject({ invoicedPence: 20000, creditedPence: 4000, owedPence: 16000 })
    expect([owed.get(a.id), owed.get(b.id), owed.get(against.id)]).toEqual([10000, 6000, 0])
    const loose = inv({ kind: 'credit_note', grossPence: 3000 })
    owed.clear()
    computeReceivables([a, b, loose], [], TODAY, owed)
    expect([owed.get(a.id), owed.get(b.id)]).toEqual([7000, 10000])
    // A draft or cancelled credit note counts for nothing.
    expect(computeReceivables([a, inv({ kind: 'credit_note', status: 'draft', grossPence: 5000 })], [], TODAY).get(1)).toMatchObject({ owedPence: 10000, creditedPence: 0 })
  })

  it('counts a credit note against an invoice that is cancelled or gone for nothing: it credited an invoice that no longer counts', () => {
    const withdrawn = inv({ status: 'cancelled', dueDate: '2026-08-01', grossPence: 60000 })
    const corrected = inv({ dueDate: '2026-09-01', grossPence: 50000 })
    const cn = inv({ kind: 'credit_note', invoiceDate: '2026-08-05', grossPence: 60000, creditsInvoiceId: withdrawn.id })
    const owed = new Map<number, number>()
    // Neither reduces another invoice nor sits as money on account.
    expect(computeReceivables([withdrawn, corrected, cn], [], TODAY, owed).get(1)).toMatchObject({ invoicedPence: 50000, creditedPence: 0, owedPence: 50000, creditPence: 0, openInvoices: 1 })
    expect([owed.get(withdrawn.id), owed.get(corrected.id), owed.get(cn.id)]).toEqual([0, 50000, 0])
    // The same for one whose invoice isn't there at all, or is another client's.
    const missing = inv({ kind: 'credit_note', grossPence: 7000, creditsInvoiceId: 99999 })
    const elsewhere = inv({ clientId: 2, grossPence: 7000 })
    const crossed = inv({ kind: 'credit_note', grossPence: 7000, creditsInvoiceId: elsewhere.id })
    const all = computeReceivables([corrected, missing, elsewhere, crossed], [], TODAY)
    expect(all.get(1)).toMatchObject({ creditedPence: 0, owedPence: 50000, creditPence: 0 })
    expect(all.get(2)).toMatchObject({ owedPence: 7000 })
    // Money received still pays the open invoice as before, and a credit note against nothing still goes on account.
    const loose = inv({ kind: 'credit_note', grossPence: 1000 })
    expect(computeReceivables([withdrawn, corrected, cn, loose], [rec({ amountPence: 20000 })], TODAY).get(1)).toMatchObject({ creditedPence: 1000, owedPence: 29000, creditPence: 0 })
    // Reopened, the invoice is credited again.
    expect(computeReceivables([{ ...withdrawn, status: 'open' }, corrected, cn], [], TODAY).get(1)).toMatchObject({ invoicedPence: 110000, creditedPence: 60000, owedPence: 50000, creditPence: 0 })
  })

  it('ages by the full 30/60/90-day brackets, and an invoice with no due date as not yet due', () => {
    const due = (days: number): string => new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
    const lines = [0, 1, 30, 31, 60, 61, 90, 91].map((d) => inv({ dueDate: due(d), grossPence: 100 }))
    lines.push(inv({ dueDate: null, grossPence: 100 }))
    expect(computeReceivables(lines, [], TODAY).get(1)).toMatchObject({ aged: { current: 200, days1to30: 200, days31to60: 200, days61to90: 200, over90: 100 }, overdueInvoices: 7 })
    expect([0, 1, 30, 31, 60, 61, 90, 91].map(agedBucketFor)).toEqual(['current', 'days1to30', 'days1to30', 'days31to60', 'days31to60', 'days61to90', 'days61to90', 'over90'])
  })

  it('adds every client up', () => {
    const all = computeReceivables([inv({ clientId: 1, dueDate: '2026-01-01', grossPence: 500 }), inv({ clientId: 2, dueDate: '2026-12-01', grossPence: 700 })], [rec({ clientId: 3, amountPence: 50 })], TODAY)
    expect(sumReceivables(all.values())).toMatchObject({ invoicedPence: 1200, owedPence: 1200, overduePence: 500, creditPence: 50, clientsOwing: 2, openInvoices: 2 })
  })
})

describe('invoice arithmetic', () => {
  it('adds lines exactly and values time to the penny', () => {
    expect(invoiceTotals([{ netPence: 100000, vatPence: 20000 }, { netPence: 5, vatPence: 1 }])).toEqual({ netPence: 100005, vatPence: 20001, grossPence: 120006 })
    expect(timeValue(90, 12000)).toBe(18000)
    expect(timeValue(45, 12000)).toBe(9000)
    expect(timeValue(1, 100)).toBe(2) // 1.67p rounds up
    expect(timeValue(0, 12000)).toBe(0)
  })
})
