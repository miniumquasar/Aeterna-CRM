/**
 * What becomes of a letter (block 11H; src/main/intake/letters/course.ts): it
 * is sent, answered or withdrawn, and what follows from that on the client's
 * record, their onboarding checklist and the enquiry. Everyone is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MoveLetterInput } from '@shared/contracts/letters'
import type { LetterLine } from '@shared/domain/letters'
import { convertEnquiry } from '@main/intake/convert'
import { countMadeFor, countWrittenBy } from '@main/intake/letters/letters'
import { moveLetter, putServices } from '@main/intake/letters/course'
import { startOnboarding } from '@main/intake/onboarding/course'
import { clientOnboarding } from '@main/intake/onboarding/list'
import { getEnquiry } from '@main/intake/enquiries'
import { setEnquiryStatus } from '@main/intake/status'
import { getClient } from '@main/records/clients/clients'
import { listServices, saveService } from '@main/records/clients/services'
import { day, letterPractice, line, partner, refusalOf, staff, type LetterPractice } from './kit'

let p: LetterPractice
beforeEach(async () => void (p = await letterPractice()))
afterEach(() => p.done())

const move = (id: number, to: MoveLetterInput['to'], over: Partial<MoveLetterInput> = {}, at = day(1), who = staff): ReturnType<typeof moveLetter> => moveLetter(p.db, who, { id, to, ...over }, at)
/** A file in the folder of whoever a letter is for, as its record. */
function file(party: { clientId?: number; enquiryId?: number }, name = 'Signed.pdf'): number {
  const where = party.clientId ? 'client_id = ?' : 'id = (SELECT folder_id FROM enquiries WHERE id = ?)'
  const folder = p.db.prepare(`SELECT id FROM file_folders WHERE ${where}`).pluck().get(party.clientId ?? party.enquiryId)
  return Number(p.db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, source) VALUES (?, ?, ?, 10, 'email')").run(folder, name, name).lastInsertRowid)
}
const services = (clientId: number): unknown[] => listServices(p.db, partner, clientId).filter((s) => s.active).map((s) => [s.service, s.frequency, s.feePence, s.notes])
const step = (clientId: number, key: string): unknown => clientOnboarding(p.db, partner, clientId, day(1), true)?.steps.find((s) => s.key === key)

describe('a letter that was made', () => {
  it('is sent, then answered, each on its day, and no further', async () => {
    const { id } = await p.made('proposal', { clientId: p.client() })
    expect(await refusalOf(() => move(id, 'accepted'))).toBe('This letter is ready to send, so that can’t be said of it now. Look at it again.')
    expect(move(id, 'sent')).toMatchObject({ state: 'sent', sentOn: '2026-12-31', closedOn: null, next: ['accepted', 'declined', 'withdrawn'] })
    expect(await refusalOf(() => move(id, 'accepted', { on: '2026-12-30' }, day(3)))).toBe('That is before the day it was sent.')
    expect(await refusalOf(() => move(id, 'accepted', { on: '2027-01-03' }, day(3)))).toBe('The day can’t be in the future.')
    expect(move(id, 'accepted', { on: '2027-01-01', note: 'By phone' }, day(3))).toMatchObject({ state: 'accepted', sentOn: '2026-12-31', closedOn: '2027-01-01', answer: { fileId: null, name: null, note: 'By phone' }, next: [] })
    expect(await refusalOf(() => move(id, 'withdrawn'))).toMatch(/^This letter is accepted/)
    expect(p.audits().slice(-2).map((a) => a.summary)).toEqual(['Marked a proposal as sent', 'Marked a proposal as accepted'])
  })

  it('is withdrawn before it goes or after, and a draft is not', async () => {
    const clientId = p.client()
    const [one, two] = [await p.made('engagement', { clientId }), await p.made('engagement', { clientId })]
    expect(move(one.id, 'withdrawn', { note: 'Wrong fee' })).toMatchObject({ state: 'withdrawn', sentOn: null, closedOn: '2026-12-31', answer: { note: 'Wrong fee' } })
    move(two.id, 'sent')
    expect(move(two.id, 'withdrawn')).toMatchObject({ state: 'withdrawn', sentOn: '2026-12-31' })
    expect(await refusalOf(() => move(two.id, 'declined'))).toMatch(/^This letter is withdrawn/)
    expect(await refusalOf(() => move(p.draft('proposal', { clientId }).id, 'withdrawn'))).toBe('Make the letter into a PDF first.')
  })

  it('keeps the client’s and its writer’s records', async () => {
    const clientId = p.client()
    p.draft('proposal', { clientId })
    expect([countMadeFor(p.db, clientId), countWrittenBy(p.db, partner.id), countWrittenBy(p.db, staff.id)]).toEqual([0, 1, 0])
    await p.made('proposal', { clientId })
    expect([countMadeFor(p.db, clientId), countWrittenBy(p.db, partner.id)]).toEqual([1, 2])
  })
})

describe('an engagement letter that is signed', () => {
  it('needs the signed copy or where it is, and writes the day on the record and the copy on the checklist', async () => {
    const clientId = p.client()
    startOnboarding(p.db, clientId, partner, day(0))
    const { id } = await p.made('engagement', { clientId })
    move(id, 'sent')
    expect(await refusalOf(() => move(id, 'accepted'))).toBe('Choose the signed copy, or say where it is kept.')
    const other = p.client('Cy Moss')
    await p.made('proposal', { clientId: other })
    expect(await refusalOf(() => move(id, 'accepted', { fileId: file({ clientId: other }) }))).toBe('Choose one of their own files.')
    expect(getClient(p.db, partner, clientId).engagementLetterOn).toBeNull()
    const signed = file({ clientId })
    expect(move(id, 'accepted', { fileId: signed, on: '2027-01-02' }, day(5)).answer).toEqual({ fileId: signed, name: 'Signed.pdf', note: null })
    expect(getClient(p.db, partner, clientId).engagementLetterOn).toBe('2027-01-02')
    expect(step(clientId, 'engagement_letter')).toMatchObject({ state: 'verified', files: [{ fileId: signed, name: 'Signed.pdf' }] })
  })

  it('may be on paper, for a client with no checklist', async () => {
    const clientId = p.client()
    const { id } = await p.made('engagement', { clientId })
    move(id, 'sent')
    move(id, 'accepted', { note: 'In the safe' })
    expect(getClient(p.db, partner, clientId).engagementLetterOn).toBe('2026-12-31')
  })
})

describe('a clearance letter', () => {
  it('settles its step of the checklist when it goes, and the reply is received', async () => {
    const clientId = p.client()
    startOnboarding(p.db, clientId, partner, day(0))
    const { id } = await p.made('clearance', { clientId })
    move(id, 'sent')
    expect(step(clientId, 'clearance_asked')).toMatchObject({ state: 'verified', settledBy: 'Sam Staff' })
    expect(step(clientId, 'clearance_reply')).toMatchObject({ state: 'outstanding' })
    move(id, 'accepted', { fileId: file({ clientId }, 'Reply.pdf') })
    expect(step(clientId, 'clearance_reply')).toMatchObject({ state: 'received', files: [{ name: 'Reply.pdf' }] })
  })

  it('leaves a step that was settled before, and does without one', async () => {
    const clientId = p.client()
    startOnboarding(p.db, clientId, partner, day(0))
    p.db.prepare("UPDATE client_onboarding_steps SET state = 'not_needed', reason = 'None before', settled_at = ? WHERE key = 'clearance_asked'").run(day(0).toISOString())
    p.db.prepare("DELETE FROM client_onboarding_steps WHERE key = 'clearance_reply'").run()
    const { id } = await p.made('clearance', { clientId })
    move(id, 'sent')
    move(id, 'accepted', { note: 'By phone' })
    expect(step(clientId, 'clearance_asked')).toMatchObject({ state: 'not_needed', reason: 'None before' })
  })

  it('makes the reply received without a file too', async () => {
    const clientId = p.client()
    startOnboarding(p.db, clientId, partner, day(0))
    const { id } = await p.made('clearance', { clientId })
    move(id, 'sent')
    move(id, 'accepted', { note: 'By phone' })
    expect(step(clientId, 'clearance_reply')).toMatchObject({ state: 'received', files: [] })
  })
})

describe('a client’s proposal that is accepted', () => {
  it('puts its services and fees on the record only when asked to', async () => {
    const clientId = p.client()
    const [one, two] = [await p.made('proposal', { clientId }), await p.made('proposal', { clientId })]
    for (const { id } of [one, two]) move(id, 'sent')
    move(one.id, 'accepted')
    expect(services(clientId)).toEqual([])
    move(two.id, 'accepted', { putServices: true })
    expect(services(clientId)).toEqual([['accounts', 'annual', 60_000, null]])
  })

  it('gives a running service its new fee, and puts down what is charged once as other work', () => {
    const clientId = p.client()
    const lines: LetterLine[] = [
      line({ service: 'payroll', label: 'Setting up payroll', frequency: 'one_off', feePence: 9_900 }), line({ service: 'payroll', label: 'Payroll', frequency: 'monthly', feePence: 4_000 }),
      line({ service: 'accounts', label: 'Accounts and tax' })
    ]
    putServices(p.db, partner, clientId, [line({ feePence: 50_000 })], day(0))
    expect(putServices(p.db, partner, clientId, lines, day(0))).toEqual(['Setting up payroll', 'Payroll', 'Accounts and tax'])
    expect(services(clientId)).toHaveLength(3)
    expect(services(clientId)).toEqual(expect.arrayContaining([['payroll', 'monthly', 4_000, null], ['accounts', 'annual', 60_000, 'Accounts and tax'], ['other', 'one_off', 9_900, 'Setting up payroll']]))
  })
})

describe('a service that is on the record already', () => {
  it('keeps the note somebody wrote on it, and one that has ended is left as it ended', () => {
    const clientId = p.client()
    const running = saveService(p.db, partner, { clientId, values: { service: 'accounts', frequency: 'annual', feePence: 50_000, notes: 'Books by March' } }, day(0))
    const ended = saveService(p.db, partner, { clientId, values: { service: 'payroll', frequency: 'monthly', feePence: 3_000 } }, day(0))
    p.db.prepare('UPDATE client_services SET active = 0 WHERE service = ?').run('payroll')
    putServices(p.db, partner, clientId, [line({ label: 'Accounts and tax' }), line({ service: 'payroll', label: 'Payroll', frequency: 'monthly', feePence: 4_000 })], day(1))
    expect([running, ended].every(Boolean)).toBe(true)
    expect(listServices(p.db, partner, clientId).map((s) => [s.service, s.active, s.feePence, s.notes]).sort()).toEqual([['accounts', true, 60_000, 'Books by March'], ['payroll', false, 3_000, null], ['payroll', true, 4_000, null]])
  })
})

describe('an enquiry’s proposal', () => {
  const convert = (id: number): ReturnType<typeof convertEnquiry> => convertEnquiry(p.db, partner, { id }, () => Promise.resolve({ root: p.root }), day(6))

  it('moves the enquiry on when it goes, and no other way', async () => {
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    expect(getEnquiry(p.db, partner, enquiryId).status).toBe('new')
    move(id, 'sent')
    expect(getEnquiry(p.db, partner, enquiryId).status).toBe('proposal_sent')
    move((await p.made('proposal', { enquiryId })).id, 'sent')
    expect(p.db.prepare("SELECT count(*) FROM enquiry_entries WHERE enquiry_id = ? AND kind = 'step' AND moved_to = 'proposal_sent'").pluck().get(enquiryId)).toBe(1)
    expect(await refusalOf(() => move(id, 'accepted', { fileId: 9_999 }))).toBe('Choose one of their own files.')
    const other = p.enquiry({ name: 'Second Test Ltd' })
    await p.made('proposal', { enquiryId: other })
    expect(await refusalOf(() => move(id, 'accepted', { fileId: file({ enquiryId: other }) }))).toBe('Choose one of their own files.')
    expect(move(id, 'accepted', { fileId: file({ enquiryId }, 'Yes.pdf') }).answer?.name).toBe('Yes.pdf')
  })

  it('moves on one that was contacted too, and keeps no note of being sent', async () => {
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    setEnquiryStatus(p.db, partner, { id: enquiryId, status: 'contacted' }, day(0))
    expect(move(id, 'sent', { note: 'Not asked for' }).answer).toBeNull()
    expect(getEnquiry(p.db, partner, enquiryId).status).toBe('proposal_sent')
    expect(p.db.prepare('SELECT answer_note FROM letters WHERE id = ?').pluck().get(id)).toBeNull()
  })

  it('that was accepted last is the one whose services go on the record', async () => {
    const enquiryId = p.enquiry()
    const [older, newer] = [await p.made('proposal', { enquiryId }, { lines: [line({ feePence: 70_000 })] }), await p.made('proposal', { enquiryId }, { lines: [line({ feePence: 45_000 })] })]
    for (const { id } of [older, newer]) move(id, 'sent')
    // The one written first is accepted last.
    move(newer.id, 'accepted', {}, day(2))
    move(older.id, 'accepted', {}, day(4))
    expect(services((await convert(enquiryId)).client.id)).toEqual([['accounts', 'annual', 70_000, null]])
  })

  it('isn’t sent or accepted once the enquiry is lost, and can be withdrawn', async () => {
    const enquiryId = p.enquiry()
    const { id } = await p.made('proposal', { enquiryId })
    setEnquiryStatus(p.db, partner, { id: enquiryId, status: 'lost', reason: 'price' }, day(1))
    expect(await refusalOf(() => move(id, 'sent'))).toMatch(/lost/i)
    expect(move(id, 'withdrawn').state).toBe('withdrawn')
  })

  it('goes with it when it becomes a client, whose record gets the services they accepted', async () => {
    const enquiryId = p.enquiry()
    const [first, second] = [await p.made('proposal', { enquiryId }), await p.made('proposal', { enquiryId }, { lines: [line({ feePence: 45_000 })] })]
    for (const { id } of [first, second]) move(id, 'sent')
    move(first.id, 'declined')
    move(second.id, 'accepted', {}, day(2))
    const { client, notes } = await convert(enquiryId)
    expect(notes).toContain('The services and fees of the proposal they accepted are on their record.')
    expect(services(client.id)).toEqual([['accounts', 'annual', 45_000, null]])
    expect(p.get(second.id)).toMatchObject({ party: { kind: 'client', id: client.id, name: 'Harbour Test Ltd' }, state: 'accepted' })
    expect(p.db.prepare('SELECT d.client_id FROM client_files f JOIN file_folders d ON d.id = f.folder_id WHERE f.id = ?').pluck().get(second.file?.id)).toBe(client.id)
  })

  it('that nobody marked as accepted is said when it becomes a client, and a draft isn’t', async () => {
    const [one, two, three] = [p.enquiry(), p.enquiry({ name: 'Second Test Ltd' }), p.enquiry({ name: 'Third Test Ltd' })]
    move((await p.made('proposal', { enquiryId: one })).id, 'sent')
    p.draft('proposal', { enquiryId: two })
    const said = await convert(one)
    expect(said.notes).toContain('Their proposal isn’t marked as accepted, so its services aren’t on their record yet.')
    expect(services(said.client.id)).toEqual([])
    for (const id of [two, three]) expect((await convert(id)).notes.filter((n) => /proposal/i.test(n))).toEqual([])
  })
})
