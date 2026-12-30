/**
 * The enquiry screens' test kit: the files domain's stand-in bridge and
 * render (tests/renderer/files/kit.tsx), with made-up enquiries. Everyone is
 * made up; the numbers are Ofcom's for drama.
 */
import type { Enquiry, EnquiryDuplicates, EnquiryEntry, EnquiryListItem, EnquiryPage } from '@shared/contracts/intake'

export { callsTo, hearEvents, installBridge, ok, refuse, renderWithApp, type Answer, type FakeBridge } from '../files/kit'

export const SAM = { id: 3, name: 'Sam Staff' }
export const MORGAN = { id: 2, name: 'Morgan Manager' }

/** Sam Staff's enquiry, new, with every detail filled in. */
export function enquiry(over: Partial<Enquiry> = {}): Enquiry {
  return {
    id: 5, name: 'Harbour Test Ltd', type: 'company', contactName: 'Ann Lee', email: 'ann.lee@example.com', phone: '07700 900123', companyNumber: '01234567', companyNumberNote: null,
    source: 'referral', sourceDetail: 'Birch Bakery Ltd', wants: 'Accounts and payroll for six people', status: 'new', lost: null, lostDays: 90, owner: SAM, client: null, wonAt: null,
    addedAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z', ...over
  }
}
export const LOST = { status: 'lost' as const, lost: { reason: 'price' as const, note: 'Too dear for them', on: '2026-12-30', eraseOn: '2999-03-30' } }
export const WON = { status: 'won' as const, client: { id: 41, code: 'CL0101', name: 'Harbour Test Ltd' }, wonAt: '2026-12-30T10:00:00.000Z' }

export function row(over: Partial<EnquiryListItem> = {}): EnquiryListItem {
  return { id: 5, name: 'Harbour Test Ltd', contactName: 'Ann Lee', type: 'company', source: 'referral', wants: 'Accounts and payroll', status: 'new', owner: SAM, eraseOn: null, updatedAt: '2026-12-02T10:00:00.000Z', ...over }
}
export const page = (rows: EnquiryListItem[], over: Partial<EnquiryPage> = {}): EnquiryPage => ({
  rows, total: rows.length, page: 1, pageSize: 50, pages: 1, sort: { by: 'updated', dir: 'desc' }, counts: { new: 2, contacted: 1, proposal_sent: 0, won: 4, lost: 1 }, ...over
})

export function entry(over: Partial<EnquiryEntry> = {}): EnquiryEntry {
  return { id: 1, kind: 'call', direction: 'incoming', subject: null, body: 'Asked about payroll', movedTo: null, happenedAt: '2026-12-01T09:30:00.000Z', durationMinutes: 12, author: SAM, mayChange: true, ...over }
}

export const NOBODY: EnquiryDuplicates = { matches: [], more: 0, hidden: 0 }
