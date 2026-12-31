/**
 * Erasing lost enquiries (src/main/intake/erase.ts): only those whose day has
 * come, whole, and none of one whose folder can't go yet. The place is a
 * scratch folder. Everyone is made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { passEnquiryFolders } from '@main/files/enquiry-folders'
import type { HandOverDeps } from '@main/files/hand-over'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { eraseEnquiry, eraseLostEnquiries } from '@main/intake/erase'
import { saveEnquiry } from '@main/intake/enquiries'
import { giveFolder } from '@main/intake/folders'
import { setMessagesKeeper } from '@main/intake/messages-keeper'
import { setEnquiryStatus } from '@main/intake/status'
import { logEntry } from '@main/intake/timeline'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const LOST_AT = new Date('2026-12-30T10:00:00.000Z')
/** 90 days on: 30 March 2027, in summer time, so its first hour is still the 29th in UTC. */
const DAY_BEFORE = new Date('2027-03-29T22:59:00.000Z')
const THE_DAY = new Date('2027-03-29T23:01:00.000Z')
const PARTNER = actorFor('partner')

let db: Db
let scratch = ''
let root = ''
beforeEach(async () => {
  db = createTestDb().db
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-erase-')))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  const id = newLocationId()
  recordPracticeLocation(db, id, null, LOST_AT)
  await writeMarker(root, id)
})
afterEach(() => {
  setMessagesKeeper(null)
  rmSync(scratch, { recursive: true, force: true })
})

const nowhere = (): Promise<null> => Promise.resolve(null)
const here = (over: Partial<HandOverDeps> = {}) => (): Promise<HandOverDeps> => Promise.resolve({ root, ...over })
function lost(name: string, at = LOST_AT): number {
  const { id } = saveEnquiry(db, PARTNER, { values: { name, email: 'ann.lee@example.com' } }, at)
  logEntry(db, PARTNER, { enquiryId: id, values: { kind: 'note', body: 'Asked about payroll' } }, at)
  setEnquiryStatus(db, PARTNER, { id, status: 'lost', reason: 'price', note: 'Too dear for them' }, at)
  return id
}
/** A lost enquiry whose folder is on the disk with a file in it, which is in the index. */
async function lostWithFolder(name: string): Promise<number> {
  const id = lost(name)
  const folder = giveFolder(db, { id, name, folder_id: null }, PARTNER, LOST_AT)
  await passEnquiryFolders(db, root, LOST_AT)
  writeFileSync(join(root, 'Enquiries', name, 'Incoming', 'Passport.pdf'), 'made up')
  db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) VALUES (?, 'Incoming/Passport.pdf', 'Passport.pdf', 7)").run(folder)
  return id
}
const left = (): number[] => db.prepare('SELECT id FROM enquiries ORDER BY id').pluck().all() as number[]
const count = (table: string): unknown => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()

describe('erasing lost enquiries', () => {
  it('has the messages domain let go of its messages in the same change, and of their files once it is made', async () => {
    const id = lost('Harbour Test Ltd')
    const said: string[] = []
    const there = (): string => (left().length ? 'the enquiry there' : 'the enquiry gone')
    setMessagesKeeper({
      dueBy: () => 0,
      moveTo: () => undefined,
      converting: () => Promise.reject(new Error('not asked for here')),
      erased: (_db, enquiryId) => {
        said.push(`messages of ${enquiryId}, ${there()}`)
        return () => void said.push(`files, ${there()}`)
      }
    })
    expect(await eraseLostEnquiries(db, nowhere, THE_DAY)).toEqual({ erased: 1, waiting: 0 })
    expect(said).toEqual([`messages of ${id}, the enquiry there`, 'files, the enquiry gone'])
  })

  it('waits for the day in London, and then takes everything of them', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    expect(await eraseLostEnquiries(db, here(), DAY_BEFORE)).toEqual({ erased: 0, waiting: 0 })
    expect(left()).toEqual([id])
    expect(await eraseLostEnquiries(db, here(), THE_DAY)).toEqual({ erased: 1, waiting: 0 })
    expect([left(), count('enquiry_entries'), count('file_folders'), count('client_files')]).toEqual([[], 0, 0, 0])
    expect(readdirSync(join(root, 'Enquiries'))).toEqual([])
  })

  it('never takes one that is open, or a client now', async () => {
    const open = saveEnquiry(db, PARTNER, { values: { name: 'Quay Test LLP' } }, LOST_AT).id
    const again = lost('Mole Test Ltd')
    setEnquiryStatus(db, PARTNER, { id: again, status: 'contacted' }, LOST_AT)
    expect(await eraseLostEnquiries(db, here(), new Date('2030-01-01T12:00:00.000Z'))).toEqual({ erased: 0, waiting: 0 })
    expect(left()).toEqual([open, again])
  })

  it('leaves the whole of one whose folder can’t go yet, takes the others, and takes it another day', async () => {
    const held = await lostWithFolder('Harbour Test Ltd')
    lost('Quay Test LLP')
    expect(await eraseLostEnquiries(db, nowhere, THE_DAY)).toEqual({ erased: 1, waiting: 1 })
    expect(await eraseLostEnquiries(db, here({ remove: () => Promise.reject(Object.assign(new Error('no'), { code: 'EBUSY' })) }), THE_DAY)).toEqual({ erased: 0, waiting: 1 })
    expect([left(), count('enquiry_entries'), count('client_files')]).toEqual([[held], 2, 1])
    expect(existsSync(join(root, 'Enquiries', 'Harbour Test Ltd', 'Incoming', 'Passport.pdf'))).toBe(true)
    expect(await eraseLostEnquiries(db, here(), THE_DAY)).toEqual({ erased: 1, waiting: 0 })
    expect(left()).toEqual([])
  })

  it('looks for the place once, and only when a folder has to go', async () => {
    lost('Quay Test LLP')
    let looked = 0
    const find = (): Promise<HandOverDeps> => (looked++, Promise.resolve({ root }))
    await eraseLostEnquiries(db, find, THE_DAY)
    expect(looked).toBe(0)
    await lostWithFolder('Harbour Test Ltd')
    await lostWithFolder('Mole Test Ltd')
    expect(await eraseLostEnquiries(db, find, THE_DAY)).toEqual({ erased: 2, waiting: 0 })
    expect(looked).toBe(1)
  })

  it('keeps one, folder and all, that somebody opens again while the place is looked for', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    const opened = async (): Promise<HandOverDeps> => (setEnquiryStatus(db, PARTNER, { id, status: 'new' }, THE_DAY), { root })
    expect(await eraseLostEnquiries(db, opened, THE_DAY)).toEqual({ erased: 0, waiting: 0 })
    expect([left(), existsSync(join(root, 'Enquiries', 'Harbour Test Ltd', 'Incoming', 'Passport.pdf'))]).toEqual([[id], true])
  })

  it('opens none again, and erases none twice, while its folder is being removed', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    const refused: unknown[] = []
    const remove = async (path: string): Promise<void> => {
      expect(() => setEnquiryStatus(db, PARTNER, { id, status: 'new' }, THE_DAY)).toThrow('This enquiry is being erased just now.')
      refused.push(await eraseEnquiry(db, PARTNER, { id }, here(), THE_DAY).catch((err: Error) => err.message), await eraseLostEnquiries(db, here(), THE_DAY))
      rmSync(path, { recursive: true })
    }
    expect(await eraseLostEnquiries(db, here({ remove }), THE_DAY)).toEqual({ erased: 1, waiting: 0 })
    expect(refused).toEqual(['This enquiry is being erased just now.', { erased: 0, waiting: 0 }])
    expect(left()).toEqual([])
    // One that couldn't be erased can be opened again.
    const held = await lostWithFolder('Quay Test LLP')
    await eraseLostEnquiries(db, here({ remove: () => Promise.reject(Object.assign(new Error('no'), { code: 'EBUSY' })) }), new Date('2028-01-01T10:00:00.000Z'))
    expect(setEnquiryStatus(db, PARTNER, { id: held, status: 'new' }, THE_DAY).status).toBe('new')
  })

  it('leaves one entry in the audit log that says nothing of whose it was, and nothing of them anywhere else in it', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    await eraseLostEnquiries(db, here(), THE_DAY)
    expect(db.prepare("SELECT actor_id, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action = 'enquiries.erase'").all()).toEqual([
      { actor_id: null, entity_id: String(id), client_id: null, summary: 'Erased a lost enquiry', before_json: JSON.stringify({ lostOn: '2026-12-30', entries: 2, files: 1 }), after_json: null }
    ])
    const whole = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    for (const word of ['Harbour', 'ann.lee', 'payroll', 'Too dear', 'Passport']) expect(whole).not.toContain(word)
  })
})

describe('erasing one now', () => {
  it('is a partner’s, of a lost enquiry, before its day', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    for (const role of ['manager', 'staff'] as const) await expect(eraseEnquiry(db, actorFor(role), { id }, here(), LOST_AT)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await eraseEnquiry(db, PARTNER, { id }, here(), LOST_AT)).toBe(id)
    expect([left(), count('enquiry_entries'), count('file_folders'), count('client_files'), readdirSync(join(root, 'Enquiries'))]).toEqual([[], 0, 0, 0, []])
    expect(db.prepare("SELECT actor_id FROM audit_log WHERE action = 'enquiries.erase'").pluck().all()).toEqual([PARTNER.id])
    await expect(eraseEnquiry(db, PARTNER, { id }, here(), LOST_AT)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('is refused for one that is open or a client now', async () => {
    const { id } = saveEnquiry(db, PARTNER, { values: { name: 'Quay Test LLP' } }, LOST_AT)
    await expect(eraseEnquiry(db, PARTNER, { id }, here(), LOST_AT)).rejects.toThrow('Mark it as lost first')
    db.prepare("UPDATE enquiries SET status = 'won', client_id = ?, won_at = ? WHERE id = ?").run(addClient(db, { name: 'Quay Test LLP' }), LOST_AT.toISOString(), id)
    await expect(eraseEnquiry(db, PARTNER, { id }, here(), LOST_AT)).rejects.toThrow('kept with the client')
    expect(left()).toEqual([id])
  })

  it('says why it is still there when its folder can’t go', async () => {
    const id = await lostWithFolder('Harbour Test Ltd')
    const held = here({ remove: () => Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' })) })
    const opens = async (): Promise<HandOverDeps> => (setEnquiryStatus(db, PARTNER, { id, status: 'new' }, LOST_AT), { root })
    await expect(eraseEnquiry(db, PARTNER, { id }, nowhere, LOST_AT)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('can’t be reached') })
    await expect(eraseEnquiry(db, PARTNER, { id }, held, LOST_AT)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('open in another program') })
    await expect(eraseEnquiry(db, PARTNER, { id }, opens, LOST_AT)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('opened this enquiry again') })
    expect(left()).toEqual([id])
  })
})
