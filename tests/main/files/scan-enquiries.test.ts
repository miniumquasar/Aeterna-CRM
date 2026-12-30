/**
 * The scan of the enquiries' folders (src/main/files/scan.ts; block 11C):
 * their files are indexed as clients' files are, a file moved between an
 * enquiry's folder and a client's keeps its record, and screens are told that
 * enquiries' files changed without being told whose. The place is a scratch
 * folder and everyone is made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import type { Emit } from '@main/events'
import { enquiryFolder, ensureEnquiryFolder } from '@main/files/enquiry-folders'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanRequest } from '@main/files/scan'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-30T09:30:00.000Z')
const LATER = new Date('2026-12-30T10:30:00.000Z')
const HARBOUR = 'Enquiries/Harbour Test Ltd'
const ALDER = 'CL0041 Alder & Finch Ltd'

type Db = ReturnType<typeof createTestDb>['db']
let root = ''
let db: Db
let alder = 0
let told: unknown[] = []

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-scan-enquiries-')))
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  told = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function put(place: string, content = `made-up: ${place}`): void {
  mkdirSync(dirname(join(root, place)), { recursive: true })
  writeFileSync(join(root, place), content)
}
const emit: Emit = (event, payload) => void (event === 'files.changed' && told.push(payload))
async function scan(request: Partial<ScanRequest> = {}, now = NOW) {
  const outcome = await scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000, ...request }, now, { emit })
  if (!outcome.ran) throw new Error('The scan didn’t run.')
  return outcome
}
const files = (): string[] =>
  db.prepare("SELECT f.id || ' ' || ff.kind || ': ' || f.rel_path || ' (' || f.state || ')' FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id ORDER BY f.id").pluck().all() as string[]

describe('a scan of the enquiries’ folders', () => {
  it('makes an enquiry’s folder, and then finds what is put in it, after the clients’', async () => {
    const folder = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW)
    expect(await scan()).toMatchObject({ complete: true, folders: 2, files: 0 })
    expect(readdirSync(join(root, HARBOUR)).sort()).toEqual(['General', 'Incoming'])
    put(`${HARBOUR}/Incoming/P60 2026.pdf`)
    put(`${ALDER}/General/Letter.pdf`)
    expect(await scan({}, LATER)).toMatchObject({ files: 2, added: 2 })
    expect(files()).toEqual(['1 client: General/Letter.pdf (present)', '2 enquiry: Incoming/P60 2026.pdf (present)'])
    expect(told).toEqual([{ clientIds: [alder], enquiries: true, at: expect.any(String) }])
    expect(enquiryFolder(db, folder.id)?.missingSince).toBeNull()
  })

  it('keeps the record of a file moved from an enquiry’s folder to a client’s, and says so of both', async () => {
    ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW)
    await scan()
    put(`${HARBOUR}/Incoming/P60 2026.pdf`)
    await scan({}, LATER)
    told = []
    renameSync(join(root, HARBOUR, 'Incoming/P60 2026.pdf'), join(root, ALDER, 'Payroll/P60 2026.pdf'))
    expect(await scan({}, LATER)).toMatchObject({ moved: 1, added: 0, missing: 0 })
    expect(files()).toEqual(['1 client: Payroll/P60 2026.pdf (present)'])
    expect(told).toEqual([{ clientIds: [alder], enquiries: true, at: expect.any(String) }])
  })

  it('walks them all when a change is noticed under Enquiries, and none when it is elsewhere', async () => {
    ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW)
    await scan()
    put(`${HARBOUR}/General/Notes.txt`)
    expect(await scan({ cause: 'change', only: [ALDER] }, LATER)).toMatchObject({ folders: 1, added: 0 })
    expect(await scan({ cause: 'change', only: ['enquiries'] }, LATER)).toMatchObject({ folders: 1, added: 1 })
    expect(told).toEqual([{ clientIds: [], enquiries: true, at: expect.any(String) }])
  })

  it('passes over a folder there that is no enquiry’s, and makes nothing while there is no enquiry', async () => {
    put('Enquiries/Somebody Else/Letter.pdf')
    expect(await scan()).toMatchObject({ folders: 1, files: 0 })
    expect(files()).toEqual([])
    rmSync(join(root, 'Enquiries'), { recursive: true })
    await scan({}, LATER)
    expect(readdirSync(root)).not.toContain('Enquiries')
  })

  it('calls an enquiry’s folder that has gone missing, and leaves the records of its files', async () => {
    const folder = ensureEnquiryFolder(db, 'Harbour Test Ltd', SYSTEM_ACTOR, NOW)
    await scan()
    put(`${HARBOUR}/General/Notes.txt`)
    await scan({}, LATER)
    renameSync(join(root, HARBOUR), join(root, 'Enquiries/Harbour'))
    expect(await scan({}, LATER)).toMatchObject({ folders: 1, missing: 0 })
    expect(enquiryFolder(db, folder.id)?.missingSince).toBe(LATER.toISOString())
    expect(files()).toEqual(['1 enquiry: General/Notes.txt (present)'])
  })
})
