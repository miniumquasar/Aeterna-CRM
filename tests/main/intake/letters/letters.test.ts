/**
 * Writing proposals and letters (block 11H; src/main/intake/letters/letters.ts
 * and values.ts): what one starts with, how its fields are filled, who reaches
 * it, and what is kept of a draft. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FEES_MARK } from '@shared/domain/letters'
import { listLetters, previewLetter, removeLetter, saveLetter, startLetter } from '@main/intake/letters/letters'
import { saveLetterSettings } from '@main/intake/letters/settings'
import { setEnquiryStatus } from '@main/intake/status'
import { saveService } from '@main/records/clients/services'
import { day, letterPractice, line, manager, partner, refusalOf, staff, type LetterPractice } from './kit'

let p: LetterPractice
beforeEach(async () => void (p = await letterPractice()))
afterEach(() => p.done())

describe('a new letter', () => {
  it('starts with the practice’s wording, and a proposal with the day it is open until', () => {
    const start = startLetter(p.db, staff, { kind: 'proposal', enquiryId: p.enquiry() }, day(0))
    expect(start).toMatchObject({ title: 'Proposal for {client_name}', lines: [], plusVat: false, validUntil: '2027-01-29', to: null })
  })

  it('starts, for an engagement letter, with the services on the record, as the fee table words them', () => {
    const clientId = p.client()
    saveLetterSettings(p.db, partner, { fees: [{ key: 'a', ...line({ label: 'Yearly accounts', feePence: 99_900 }), on: true }] }, day(0))
    const onRecord = [{ service: 'accounts', frequency: 'annual', feePence: 55_000 }, { service: 'vat', frequency: 'quarterly' }, { service: 'payroll', frequency: 'monthly', active: false }]
    for (const values of onRecord) saveService(p.db, partner, { clientId, values } as never, day(0))
    const { lines, validUntil } = startLetter(p.db, staff, { kind: 'engagement', clientId }, day(0))
    expect(lines).toEqual([
      { service: 'accounts', label: 'Yearly accounts', about: 'Accounts for Companies House', frequency: 'annual', feePence: 55_000 },
      { service: 'vat', label: 'VAT returns', about: '', frequency: 'quarterly', feePence: null }
    ])
    expect(validUntil).toBeNull()
  })

  it('starts, for a clearance letter, with the previous accountant it last went to', () => {
    const clientId = p.client()
    expect(startLetter(p.db, staff, { kind: 'clearance', clientId }, day(0)).to).toEqual({ name: '', email: null, address: null })
    p.draft('clearance', { clientId })
    expect(startLetter(p.db, staff, { kind: 'clearance', clientId }, day(0)).to).toEqual({ name: 'Old & Co', email: 'office@old.example', address: '1 High Street, Leeds' })
    p.draft('clearance', { clientId }, { to: { name: 'New & Co', email: null, address: null } }, day(1))
    expect(startLetter(p.db, staff, { kind: 'clearance', clientId }, day(1)).to?.name).toBe('New & Co')
  })

  it('is for a client, but for a proposal, and an enquiry has to be open', async () => {
    const enquiryId = p.enquiry()
    for (const kind of ['engagement', 'clearance'] as const) expect(await refusalOf(() => p.draft(kind, { enquiryId }))).toMatch(/Make the enquiry a client first/)
    setEnquiryStatus(p.db, partner, { id: enquiryId, status: 'lost', reason: 'price' }, day(0))
    expect(await refusalOf(() => p.draft('proposal', { enquiryId }))).toMatch(/lost/i)
    expect(await refusalOf(() => startLetter(p.db, partner, { kind: 'proposal' }, day(0)))).toMatch(/The client/)
  })
})

describe('how a letter would read', () => {
  const preview = (kind: 'proposal' | 'clearance', party: object, over: object = {}): ReturnType<typeof previewLetter> => previewLetter(p.db, partner, { kind, ...party, values: { ...p.start(kind, party), ...over } }, day(0))

  it('fills in a client’s from their record', () => {
    const { title, body, missing } = preview('proposal', { clientId: p.client() })
    expect([title, missing]).toEqual(['Proposal for Ann Lee', []])
    expect(body).toMatch(/^Ann Lee\n\nDear Ann\n\n\{services_and_fees\}\n[\s\S]*\{signature\}\n\nOpen until 29 January 2027\.$/)
  })

  it('takes a client’s name with brackets in it for a name', () => {
    expect(preview('proposal', { clientId: p.client('Alder [Leeds] Ltd') })).toMatchObject({ title: 'Proposal for Alder [Leeds] Ltd', missing: [] })
  })

  it('fills in an enquiry’s from what is known of it, and says what is missing', () => {
    expect(preview('proposal', { enquiryId: p.enquiry() }).body).toMatch(/^Harbour Test Ltd\n\nDear Bo\n/)
    expect(preview('proposal', { enquiryId: p.enquiry({ contactName: null }) }).body).toMatch(/\n\nDear Sir or Madam\n/)
    expect(preview('proposal', { enquiryId: p.enquiry({ name: 'Cy Moss', type: 'individual', contactName: null }) }).body).toMatch(/\n\nDear Cy\n/)
    const text = `{client_address} {company_number} {contact_email} {client_phone}\n${FEES_MARK}\n[Your own wording]`
    expect(preview('proposal', { enquiryId: p.enquiry() }, { body: text })).toMatchObject({
      body: `{client_address} {company_number} bo.reed@example.com 07700 900123\n${FEES_MARK}\n[Your own wording]`, missing: ['{client_address}', '{company_number}', '[Your own wording]']
    })
  })

  it('writes a clearance letter to nobody by name, about the client', () => {
    const { title, body } = preview('clearance', { clientId: p.client() }, { body: '{previous_accountant}\n{previous_accountant_address}\n{greeting}\n{client_name}' })
    expect([title, body]).toEqual(['Clearance: Ann Lee', 'Old & Co\n1 High Street, Leeds\nDear Sir or Madam\nAnn Lee'])
  })
})

describe('a draft', () => {
  it('keeps what was written, with its fields, and changes until it is made', () => {
    const clientId = p.client()
    const first = p.draft('proposal', { clientId }, { lines: [line(), line({ service: 'payroll', label: 'Payroll', about: '', frequency: 'monthly', feePence: null })], plusVat: true })
    expect(first).toMatchObject({
      kind: 'proposal', party: { kind: 'client', id: clientId, name: 'Ann Lee' }, state: 'draft', title: 'Proposal for {client_name}', plusVat: true, validUntil: '2027-01-29',
      file: null, answer: null, past: false, next: [], addedBy: 'Pat Partner'
    })
    expect(first.lines.map((l) => l.label)).toEqual([line().label, 'Payroll'])
    const changed = saveLetter(p.db, staff, { id: first.id, values: { ...p.start('proposal', { clientId }), title: 'For Ann', lines: [line({ feePence: 70_000 })], validUntil: null } }, day(1))
    expect(changed).toMatchObject({ id: first.id, title: 'For Ann', plusVat: false, validUntil: null, lines: [{ feePence: 70_000 }] })
    expect(p.audits().map((a) => a.summary)).toEqual(['Wrote the draft of a proposal', 'Changed the draft of a proposal'])
  })

  it('refuses what a letter can’t hold', async () => {
    const clientId = p.client()
    const said = (kind: 'proposal' | 'clearance', over: object): Promise<string> => refusalOf(() => p.draft(kind, { clientId }, over))
    expect(await said('proposal', { title: ' ' })).toMatch(/title/i)
    expect(await said('proposal', { title: 'Two\nlines' })).toBe('The title is one line.')
    expect(await said('proposal', { body: '{amount_owed}' })).toMatch(/isn’t a field/)
    expect(await said('proposal', { lines: Array.from({ length: 41 }, () => line()) })).toBe('A letter has at most 40 services.')
    expect(await said('clearance', { to: { name: 'Old & Co', email: 'not an address', address: null } })).toBe('“not an address” isn’t an email address.')
    // A clearance letter has no fees and no day, whatever is sent.
    expect(p.draft('clearance', { clientId }, { lines: [line()], validUntil: '2027-01-29' })).toMatchObject({ lines: [], validUntil: null })
  })

  it('can be removed, and nothing else can', async () => {
    const clientId = p.client()
    const draft = p.draft('engagement', { clientId })
    expect(removeLetter(p.db, staff, draft.id, day(0))).toEqual({ kind: 'client', id: clientId })
    expect(await refusalOf(() => p.get(draft.id))).toBe('That letter is no longer there.')
    const made = await p.made('engagement', { clientId })
    expect(await refusalOf(() => removeLetter(p.db, staff, made.id, day(0)))).toMatch(/Withdraw this one instead/)
    expect(await refusalOf(() => saveLetter(p.db, staff, { id: made.id, values: p.start('engagement', { clientId }) }, day(0)))).toMatch(/no longer changes/)
    expect(p.audits().map((a) => a.summary)).toContain('Removed the draft of an engagement letter')
  })

  it('names no enquirer in the audit log', () => {
    p.draft('proposal', { enquiryId: p.enquiry() })
    const row = p.db.prepare("SELECT client_id, summary, coalesce(before_json, '') || coalesce(after_json, '') AS details FROM audit_log WHERE action = 'letters.write'").get() as { client_id: null; summary: string; details: string }
    expect([row.client_id, row.summary]).toEqual([null, 'Wrote the draft of a proposal'])
    expect(row.details).toMatch(/"enquiry_id":\d+/)
    expect(row.details).not.toMatch(/Harbour|Bo Reed|example\.com/)
  })
})

describe('the list of letters', () => {
  it('shows staff their own clients’ and enquiries’, and the open ones unless asked', async () => {
    const [mine, theirs] = [p.client(), p.client('Cy Moss', { assignedToId: null })]
    const [ours, others] = [p.enquiry(), p.enquiry({ name: 'Other Test Ltd', ownerId: partner.id })]
    for (const party of [{ clientId: mine }, { clientId: theirs }, { enquiryId: ours }, { enquiryId: others }]) p.draft('proposal', party)
    const names = (who: typeof staff, q = {}): string[] => listLetters(p.db, who, q, day(0)).map((r) => r.party.name).sort()
    expect(names(staff)).toEqual(['Ann Lee', 'Harbour Test Ltd'])
    expect(names(manager)).toEqual(['Ann Lee', 'Cy Moss', 'Harbour Test Ltd', 'Other Test Ltd'])
    expect(names(manager, { clientId: theirs })).toEqual(['Cy Moss'])
    expect(names(staff, { clientId: theirs })).toEqual([])
    expect(names(manager, { enquiryId: ours })).toEqual(['Harbour Test Ltd'])
    expect(names(manager, { kind: 'engagement' })).toEqual([])
    p.db.prepare("UPDATE letters SET state = 'withdrawn', made_at = ?, closed_on = '2026-12-30' WHERE client_id = ?").run(day(0).toISOString(), mine)
    expect(names(staff)).toEqual(['Harbour Test Ltd'])
    expect(names(staff, { state: 'all' })).toEqual(['Ann Lee', 'Harbour Test Ltd'])
    expect(names(staff, { state: 'withdrawn' })).toEqual(['Ann Lee'])
    // One client's are all shown, whatever became of them.
    expect(names(staff, { clientId: mine })).toEqual(['Ann Lee'])
  })

  it('says what each comes to in a year, and which has passed its day', () => {
    const clientId = p.client()
    p.draft('proposal', { clientId }, { lines: [line(), line({ service: 'payroll', label: 'Payroll', frequency: 'monthly', feePence: 3_000 }), line({ service: 'vat', label: 'VAT', feePence: null })] })
    p.draft('clearance', { clientId }, {}, day(1))
    expect(listLetters(p.db, staff, {}, day(1)).map((r) => [r.kind, r.yearlyPence, r.past])).toEqual([['clearance', null, false], ['proposal', 96_000, false]])
    p.db.prepare("UPDATE letters SET state = 'sent', made_at = ?, sent_on = '2026-12-30' WHERE kind = 'proposal'").run(day(0).toISOString())
    expect(listLetters(p.db, staff, { kind: 'proposal' }, day(31))[0].past).toBe(true)
  })

  it('is reached only by those who may see whom a letter is for', async () => {
    const letter = p.draft('proposal', { clientId: p.client('Cy Moss', { assignedToId: null }) })
    const enquiry = p.draft('proposal', { enquiryId: p.enquiry({ ownerId: partner.id }) })
    for (const { id } of [letter, enquiry]) for (const work of [() => removeLetter(p.db, staff, id, day(0)), () => saveLetter(p.db, staff, { id, values: letter }, day(0))]) expect(await refusalOf(work)).toMatch(/isn’t (assigned to you|yours)/)
    // Nor does one start for them.
    const party = { kind: 'proposal', clientId: letter.party.id, enquiryId: null }
    expect(await refusalOf(() => startLetter(p.db, staff, party, day(0)))).toMatch(/isn’t assigned to you/)
    expect(await refusalOf(() => startLetter(p.db, staff, { kind: 'proposal', enquiryId: enquiry.party.id }, day(0)))).toMatch(/isn’t yours/)
  })
})
