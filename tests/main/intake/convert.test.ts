/**
 * Making an enquiry a client (src/main/intake/convert.ts): what the client
 * gets, what the enquiry keeps, and that a refusal, wherever it comes, leaves
 * everything as it was, the folder on the disk included. The place is a
 * scratch folder. Everyone is made up; the numbers are Ofcom's for drama.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EnquiryInput } from '@shared/contracts/intake'
import type { Db } from '@main/db/connection'
import { passEnquiryFolders } from '@main/files/enquiry-folders'
import { folderOfClient } from '@main/files/folders'
import { FOLDER_IN_USE, type HandOverDeps } from '@main/files/hand-over'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { NOT_REACHED } from '@main/files/place'
import { convertEnquiry } from '@main/intake/convert'
import { getEnquiry, saveEnquiry } from '@main/intake/enquiries'
import { giveFolder } from '@main/intake/folders'
import { setMessagesKeeper, type MessagesKeeper } from '@main/intake/messages-keeper'
import { setEnquiryStatus } from '@main/intake/status'
import { enquiryTimeline, logEntry } from '@main/intake/timeline'
import { listContacts } from '@main/records/clients/contacts'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T10:00:00.000Z')
const LATER = new Date('2027-01-04T15:20:00.000Z')
const PARTNER = actorFor('partner')
const STAFF = actorFor('staff')
const WHOLE: EnquiryInput = {
  name: 'Harbour Test Ltd', type: 'company', contactName: 'Ann Lee', email: 'ann.lee@example.com', phone: '07700 900123', companyNumber: '01234567',
  source: 'referral', sourceDetail: 'Birch Bakery Ltd', wants: 'Accounts and payroll for six people', ownerId: STAFF.id
}

let db: Db
let scratch = ''
let root = ''
beforeEach(() => {
  db = createTestDb().db
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-convert-')))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})
afterEach(() => {
  setMessagesKeeper(null)
  rmSync(scratch, { recursive: true, force: true })
})

const nowhere = (): Promise<null> => Promise.resolve(null)
const here = (over: Partial<HandOverDeps> = {}) => (): Promise<HandOverDeps> => Promise.resolve({ root, ...over })
const added = (over: EnquiryInput = {}): number => saveEnquiry(db, PARTNER, { values: { ...WHOLE, ...over } }, NOW).id
/** An enquiry whose folder is on the disk, with a file in it. */
async function withFolder(over: EnquiryInput = {}): Promise<number> {
  const locationId = newLocationId()
  recordPracticeLocation(db, locationId, null, NOW)
  await writeMarker(root, locationId)
  const id = added(over)
  giveFolder(db, { id, name: 'Harbour Test Ltd', folder_id: null }, PARTNER, NOW)
  await passEnquiryFolders(db, root, NOW)
  writeFileSync(join(root, 'Enquiries', 'Harbour Test Ltd', 'Incoming', 'P60 2026.pdf'), 'made up')
  return id
}
/** The messages domain's part, with only its share of a conversion stood in for. */
const keeper = (converting: MessagesKeeper['converting']): MessagesKeeper => ({ dueBy: () => 0, moveTo: () => undefined, erased: () => () => undefined, converting })
const count = (table: string): unknown => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()
/** Everything a refusal must leave alone. */
const everything = (): unknown => ['clients', 'client_contacts', 'communications', 'enquiries', 'enquiry_entries', 'file_folders', 'audit_log', 'app_meta'].map((table) => db.prepare(`SELECT * FROM ${table}`).all())
const place = (): string[] => [...readdirSync(root), ...readdirSync(join(root, 'Enquiries'))].sort()

describe('making an enquiry a client', () => {
  it('gives the client what the enquiry holds, and whoever owned it to look after it', async () => {
    const id = added()
    const { client, enquiry, notes } = await convertEnquiry(db, STAFF, { id }, nowhere, LATER)
    expect(client).toEqual({ id: client.id, code: 'CL0001', name: 'Harbour Test Ltd' })
    expect(notes).toEqual([])
    expect(db.prepare('SELECT type, status, email, phone, company_number, notes, assigned_to FROM clients WHERE id = ?').get(client.id)).toEqual({
      type: 'company', status: 'onboarding', email: 'ann.lee@example.com', phone: '07700 900123', company_number: '01234567', notes: 'Accounts and payroll for six people', assigned_to: STAFF.id
    })
    expect(listContacts(db, STAFF, client.id)).toEqual([expect.objectContaining({ name: 'Ann Lee', role: 'contact', email: 'ann.lee@example.com', phone: '07700 900123', isPrimary: true })])
    expect(enquiry).toMatchObject({ status: 'won', client, wonAt: LATER.toISOString(), lost: null })
  })

  it('makes its messages, calls, meetings and notes the client’s communications, as they were, and keeps its steps', async () => {
    const id = added()
    logEntry(db, STAFF, { enquiryId: id, values: { kind: 'call', direction: 'incoming', subject: 'First call', body: 'Asked about payroll', happenedAt: '2026-12-29T09:00:00.000Z', durationMinutes: 12 } }, NOW)
    setEnquiryStatus(db, STAFF, { id, status: 'contacted' }, NOW)
    logEntry(db, PARTNER, { enquiryId: id, values: { kind: 'note', body: 'Send the proposal' } }, NOW)
    const { client } = await convertEnquiry(db, STAFF, { id }, nowhere, LATER)
    const written = (by: number): { created_at: string; created_by: number } => ({ created_at: NOW.toISOString(), created_by: by })
    expect(db.prepare('SELECT channel, direction, subject, body, status, happened_at, duration_minutes, author_id, created_at, created_by FROM communications WHERE client_id = ? ORDER BY happened_at').all(client.id)).toEqual([
      { channel: 'call', direction: 'incoming', subject: 'First call', body: 'Asked about payroll', status: 'logged', happened_at: '2026-12-29T09:00:00.000Z', duration_minutes: 12, author_id: STAFF.id, ...written(STAFF.id) },
      { channel: 'note', direction: null, subject: null, body: 'Send the proposal', status: 'logged', happened_at: NOW.toISOString(), duration_minutes: null, author_id: PARTNER.id, ...written(PARTNER.id) }
    ])
    expect(enquiryTimeline(db, STAFF, id).map((entry) => [entry.kind, entry.movedTo, entry.happenedAt])).toEqual([['step', 'won', LATER.toISOString()], ['step', 'contacted', NOW.toISOString()]])
  })

  it('has what was kept encrypted given to the client in the same change, and tidied once it is made', async () => {
    const id = added()
    const said: string[] = []
    setMessagesKeeper(keeper(async (_db, _actor, enquiryId, code) => {
      said.push(`asked for ${enquiryId}, ${code}, ${count('clients')} clients`)
      return {
        notes: ['“old.pdf” was kept with the enquiry and can’t be read, so it isn’t among the client’s files.'],
        give: (clientId) => said.push(`given to ${clientId}, in ${db.inTransaction ? 'the change' : 'no change'}`),
        done: () => void said.push(`done, enquiry ${getEnquiry(db, PARTNER, id).status}`),
        discard: () => void said.push('discarded')
      }
    }))
    const { client, notes } = await convertEnquiry(db, STAFF, { id }, nowhere, LATER)
    expect(said).toEqual([`asked for ${id}, CL0001, 0 clients`, `given to ${client.id}, in the change`, 'done, enquiry won'])
    expect(notes).toEqual(['“old.pdf” was kept with the enquiry and can’t be read, so it isn’t among the client’s files.'])
  })

  it('makes its folder the client’s, with every file in it', async () => {
    const id = await withFolder()
    const { client } = await convertEnquiry(db, PARTNER, { id }, here(), LATER)
    expect(place()).toEqual([MARKER_FILE, 'CL0001 Harbour Test Ltd', 'Enquiries'])
    expect(existsSync(join(root, 'CL0001 Harbour Test Ltd', 'Incoming', 'P60 2026.pdf'))).toBe(true)
    expect(folderOfClient(db, client.id)).toMatchObject({ folderName: 'CL0001 Harbour Test Ltd', missingSince: null })
    expect(db.prepare('SELECT folder_id FROM enquiries WHERE id = ?').pluck().get(id)).toBeNull()
  })

  it('takes the type and the code it is given', async () => {
    const id = added({ type: null, contactName: null, name: 'Ann Lee', companyNumber: null })
    await expect(convertEnquiry(db, PARTNER, { id }, nowhere, LATER)).rejects.toMatchObject({ code: 'invalid', field: 'type' })
    const { client } = await convertEnquiry(db, PARTNER, { id, type: 'sole_trader', code: ' lee01 ' }, nowhere, LATER)
    expect(client.code).toBe('LEE01')
    expect(db.prepare('SELECT type FROM clients WHERE id = ?').pluck().get(client.id)).toBe('sole_trader')
    expect(listContacts(db, PARTNER, client.id)).toEqual([])
    // The type chosen now is the one it gets, whatever the enquiry said.
    const other = await convertEnquiry(db, PARTNER, { id: added(), type: 'llp' }, nowhere, LATER)
    expect(db.prepare('SELECT type FROM clients WHERE id = ?').pluck().get(other.client.id)).toBe('llp')
  })

  it('leaves the client with nobody when the owner can’t sign in any more, or there is none', async () => {
    const gone = added()
    db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(STAFF.id)
    const nobodys = added({ ownerId: null, companyNumber: null })
    for (const id of [gone, nobodys]) {
      const { client } = await convertEnquiry(db, PARTNER, { id }, nowhere, LATER)
      expect(db.prepare('SELECT assigned_to FROM clients WHERE id = ?').pluck().get(client.id)).toBeNull()
    }
  })

  it('says in the log that it was done, and not whose enquiry it was', async () => {
    const id = added()
    const { client } = await convertEnquiry(db, PARTNER, { id }, nowhere, LATER)
    const said = db.prepare("SELECT client_id, summary, after_json FROM audit_log WHERE action = 'enquiries.convert'").all()
    expect(said).toEqual([{ client_id: client.id, summary: 'Made an enquiry a client', after_json: JSON.stringify({ entries: 0, folder: false, keptFiles: 0 }) }])
  })
})

describe('an enquiry that can’t be made a client', () => {
  it('is refused when it is one already, is lost, or is somebody else’s', async () => {
    const id = added()
    await convertEnquiry(db, PARTNER, { id }, nowhere, LATER)
    const lost = added({ companyNumber: null })
    setEnquiryStatus(db, PARTNER, { id: lost, status: 'lost', reason: 'price' }, NOW)
    const theirs = added({ companyNumber: null, ownerId: PARTNER.id })
    const before = everything()
    await expect(convertEnquiry(db, PARTNER, { id }, nowhere, LATER)).rejects.toThrow(/client now/)
    await expect(convertEnquiry(db, PARTNER, { id: lost }, nowhere, LATER)).rejects.toThrow(/Open it again/)
    await expect(convertEnquiry(db, STAFF, { id: theirs }, nowhere, LATER)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(convertEnquiry(db, PARTNER, { id: 999 }, nowhere, LATER)).rejects.toMatchObject({ code: 'not_found' })
    expect(everything()).toEqual(before)
  })

  it('is refused before its folder is looked for, where the enquiry alone says so', async () => {
    const [lost, untyped] = [await withFolder(), added({ type: null, name: 'Quay Test LLP', companyNumber: null })]
    setEnquiryStatus(db, PARTNER, { id: lost, status: 'lost', reason: 'price' }, NOW)
    giveFolder(db, { id: untyped, name: 'Quay Test LLP', folder_id: null }, PARTNER, NOW)
    let looked = 0
    const looking = (): Promise<HandOverDeps> => (looked++, Promise.resolve({ root }))
    await expect(convertEnquiry(db, PARTNER, { id: lost }, looking, LATER)).rejects.toThrow(/Open it again/)
    await expect(convertEnquiry(db, PARTNER, { id: untyped }, looking, LATER)).rejects.toMatchObject({ message: 'Choose the type of client.', field: 'type' })
    expect(looked).toBe(0)
  })

  it('is left as it was, on the disk and in the database, when the code or the company number is another client’s', async () => {
    const id = await withFolder()
    addClient(db, { code: 'CL0007', name: 'Quay Test LLP' })
    db.prepare("UPDATE clients SET company_number = '01234567'").run()
    const before = [everything(), place()]
    const moves: string[] = []
    const rename = async (from: string, to: string): Promise<void> => (moves.push(to), renameSync(from, to))
    await expect(convertEnquiry(db, PARTNER, { id, code: 'cl0007' }, here({ rename }), LATER)).rejects.toMatchObject({ code: 'conflict', field: 'code' })
    expect(moves).toEqual([])
    await expect(convertEnquiry(db, PARTNER, { id }, here({ rename }), LATER)).rejects.toMatchObject({ code: 'conflict', field: 'companyNumber', message: expect.stringContaining('Quay Test LLP') })
    expect(moves).toEqual([join(root, 'CL0008 Harbour Test Ltd'), join(root, 'Enquiries', 'Harbour Test Ltd')])
    expect([everything(), place()]).toEqual(before)
  })

  it('is left as it was when a file in its folder is open, or the client folders can’t be reached', async () => {
    const id = await withFolder()
    const before = [everything(), place()]
    const held = (): Promise<never> => Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' }))
    await expect(convertEnquiry(db, PARTNER, { id }, here({ rename: held }), LATER)).rejects.toThrow(FOLDER_IN_USE)
    await expect(convertEnquiry(db, PARTNER, { id }, nowhere, LATER)).rejects.toThrow(NOT_REACHED)
    expect([everything(), place()]).toEqual(before)
  })

  it('has what was made ready of the kept files taken back, wherever the refusal comes from', async () => {
    addClient(db, { name: 'Quay Test LLP', code: 'CL0007' })
    db.prepare("UPDATE clients SET company_number = '01234567' WHERE code = 'CL0007'").run()
    const said: string[] = []
    setMessagesKeeper(keeper(async () => ({ notes: [], give: () => said.push('given'), done: () => void said.push('done'), discard: () => void said.push('discarded') })))
    // The records refuse it: the company number is another client's.
    await expect(convertEnquiry(db, PARTNER, { id: added() }, nowhere, LATER)).rejects.toMatchObject({ code: 'conflict' })
    // The disk refuses it: its folder can't be reached.
    const withOne = await withFolder({ companyNumber: null })
    await expect(convertEnquiry(db, PARTNER, { id: withOne }, nowhere, LATER)).rejects.toMatchObject({ message: NOT_REACHED })
    expect(said).toEqual(['discarded', 'discarded'])
    // Making them ready is itself refused: nothing has moved.
    setMessagesKeeper(keeper(() => Promise.reject(new Error('the disk is full'))))
    const before = [everything(), place()]
    await expect(convertEnquiry(db, PARTNER, { id: withOne }, here(), LATER)).rejects.toThrow('the disk is full')
    expect([everything(), place()]).toEqual(before)
  })

  it('gives the reason it was refused even when the folder can’t be put back', async () => {
    const id = await withFolder()
    addClient(db, { code: 'CL0007', name: 'Quay Test LLP' })
    db.prepare("UPDATE clients SET company_number = '01234567'").run()
    let moves = 0
    const once = async (from: string, to: string): Promise<void> => {
      if (++moves > 1) throw Object.assign(new Error('no'), { code: 'EIO' })
      renameSync(from, to)
    }
    await expect(convertEnquiry(db, PARTNER, { id }, here({ rename: once }), LATER)).rejects.toMatchObject({ field: 'companyNumber' })
    expect(getEnquiry(db, PARTNER, id).status).toBe('new')
  })

  it('is made a client once when it is asked for twice at once, or is lost while the disk is waited for', async () => {
    const id = await withFolder()
    const both = await Promise.allSettled([convertEnquiry(db, PARTNER, { id }, here(), LATER), convertEnquiry(db, PARTNER, { id }, here(), LATER)])
    expect(both).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: { message: 'This enquiry is being made a client already.' } }])
    expect(db.prepare('SELECT count(*) FROM clients').pluck().get()).toBe(1)

    const other = added({ companyNumber: null })
    giveFolder(db, { id: other, name: 'Quay Test LLP', folder_id: null }, PARTNER, NOW)
    const lostMeanwhile = async (): Promise<HandOverDeps> => (setEnquiryStatus(db, PARTNER, { id: other, status: 'lost', reason: 'no_reply' }, NOW), { root })
    await expect(convertEnquiry(db, PARTNER, { id: other }, lostMeanwhile, LATER)).rejects.toThrow(/Open it again/)
    // It can be asked for again: nothing is held.
    setEnquiryStatus(db, PARTNER, { id: other, status: 'new' }, NOW)
    expect((await convertEnquiry(db, PARTNER, { id: other }, here(), LATER)).enquiry.status).toBe('won')
  })
})
