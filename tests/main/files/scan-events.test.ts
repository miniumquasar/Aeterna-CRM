/**
 * P11.25: a scan tells open screens that files changed
 * (`files.changed`, src/shared/ipc/events.ts; scanLocation(),
 * src/main/files/scan.ts; 08 §5.2).
 *
 * Once, at its end, and only when it wrote something a screen shows: with
 * the clients whose files changed, or with nobody named when there are more
 * than fifty. A real database and real files in a scratch place; clients,
 * names and content are made up.
 */
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashFile } from '@main/backup/crypto'
import type { Emit } from '@main/events'
import { fileIdOf } from '@main/files/file-id'
import { fileIndex } from '@main/files/index-store'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { MOST_CLIENTS_NAMED, scanLocation, type ScanDeps, type ScanRequest } from '@main/files/scan'
import { modifiedInstant } from '@main/files/walk'
import { EVENTS } from '@shared/ipc/events'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const AN_HOUR_ON = new Date('2026-12-26T10:30:00.000Z')
const NEXT_DAY = new Date('2026-12-27T10:31:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
const BIRCH = 'CL0042 Birchwood Dental LLP'

type Db = ReturnType<typeof createTestDb>['db']
type Told = [string, { clientIds: number[] | null; at: string }]

let scratch = ''
let root = ''
let alder = 0
let birch = 0

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-events-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

async function practice(): Promise<Db> {
  const { db } = createTestDb()
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  alder = addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  birch = addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
  mkdirSync(join(root, ALDER))
  mkdirSync(join(root, BIRCH))
  return db
}

const at = (folder: string, relPath: string): string => join(root, folder, ...relPath.split('/'))

function put(folder: string, relPath: string, content = `made-up: ${folder} ${relPath}`): void {
  mkdirSync(dirname(at(folder, relPath)), { recursive: true })
  writeFileSync(at(folder, relPath), content)
}

/** A scan, and what it told the screens. */
async function scan(db: Db, now = NOW, request: Partial<ScanRequest> = {}, deps: ScanDeps = {}): Promise<Told[]> {
  const told: Told[] = []
  const emit: Emit = (event, payload) => {
    told.push([event, payload as Told[1]])
  }
  await scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000, ...request }, now, { emit, ...deps })
  return told
}

describe('the event files.changed', () => {
  it('is declared for the bridge', () => {
    expect(EVENTS).toContain('files.changed')
  })

  it('is sent once at the end of a scan, with the clients whose files changed', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Engagement letter.pdf')

    const told = await scan(db)

    expect(told).toEqual([['files.changed', { clientIds: [alder], at: expect.any(String) }]])
    expect(told[0][1].at >= NOW.toISOString()).toBe(true)
    expect(new Date(told[0][1].at).toISOString()).toBe(told[0][1].at)
  })

  it('is not sent when the scan wrote nothing, nor for a sighting written again', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const seenBefore = db.prepare('SELECT last_seen_at FROM client_files').pluck().get()

    expect(await scan(db, AN_HOUR_ON)).toEqual([])
    expect(await scan(db, NEXT_DAY)).toEqual([])
    // The sighting was written again on the second day, and that alone is told to nobody.
    expect(db.prepare('SELECT last_seen_at FROM client_files').pluck().get()).not.toBe(seenBefore)
  })

  it('is sent for a file edited, deleted and put back, each time for its client alone', async () => {
    const db = await practice()
    put(ALDER, 'Budget.xlsx', 'made-up budget')
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)

    appendFileSync(at(ALDER, 'Budget.xlsx'), ', edited')
    expect((await scan(db, AN_HOUR_ON)).map(([, payload]) => payload.clientIds)).toEqual([[alder]])

    renameSync(at(BIRCH, 'Payroll summary.pdf'), join(scratch, 'aside'))
    expect((await scan(db, new Date('2026-12-26T11:30:00.000Z'))).map(([, payload]) => payload.clientIds)).toEqual([[birch]])

    renameSync(join(scratch, 'aside'), at(BIRCH, 'Payroll summary.pdf'))
    expect((await scan(db, new Date('2026-12-26T12:30:00.000Z'))).map(([, payload]) => payload.clientIds)).toEqual([[birch]])
  })

  it('names both clients when a file was moved from one’s folder to the other’s', async () => {
    const db = await practice()
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    renameSync(at(BIRCH, 'Payroll summary.pdf'), at(ALDER, 'Payroll summary.pdf'))

    expect((await scan(db, AN_HOUR_ON)).map(([, payload]) => payload.clientIds)).toEqual([[alder, birch]])
  })

  it('names the client a file was moved away from, though that client’s folder was not walked', async () => {
    const db = await practice()
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    renameSync(at(BIRCH, 'Payroll summary.pdf'), at(ALDER, 'Payroll summary.pdf'))

    expect((await scan(db, AN_HOUR_ON, { cause: 'change', only: [ALDER] })).map(([, payload]) => payload.clientIds)).toEqual([[alder, birch]])
  })

  it('is sent when the content of a record left without a fingerprint is read: what holds the same content may have changed', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    db.prepare('UPDATE client_files SET sha256 = NULL').run()

    expect((await scan(db, AN_HOUR_ON)).map(([, payload]) => payload.clientIds)).toEqual([[alder]])
  })

  it('names only clients: a file moved in from a folder that is no client’s adds nobody', async () => {
    const db = await practice()
    put(ALDER, 'Enquiry form.pdf', 'made-up enquiry')
    const onDisk = statSync(at(ALDER, 'Enquiry form.pdf'), { bigint: true })
    // The file's record was in an enquiry's folder (block 11C), which has no client, before it was moved here.
    const enquiry = Number(db.prepare("INSERT INTO file_folders (kind, folder_name, made_at) VALUES ('enquiry', 'Enquiries', ?)").run(NOW.toISOString()).lastInsertRowid)
    const facts = { size: Number(onDisk.size), modifiedAt: modifiedInstant(onDisk.mtimeNs), fileId: fileIdOf(onDisk) }
    fileIndex(db).insertFound({ folderId: enquiry, relPath: 'Enquiry form.pdf' }, facts, null, NOW)

    const told = await scan(db, AN_HOUR_ON)

    expect(told.map(([, payload]) => payload.clientIds)).toEqual([[alder]])
    expect(db.prepare('SELECT ff.kind FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id').pluck().all()).toEqual(['client'])
  })

  it('is not sent for a fingerprint that was not written, the record having gone missing meanwhile', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    db.prepare('UPDATE client_files SET sha256 = NULL').run()
    const goesMeanwhile: ScanDeps = {
      hashFile: async (path) => {
        db.prepare("UPDATE client_files SET state = 'missing', missing_since = ?").run(AN_HOUR_ON.toISOString())
        return hashFile(path)
      }
    }

    expect(await scan(db, AN_HOUR_ON, {}, goesMeanwhile)).toEqual([])
    expect(db.prepare('SELECT sha256 FROM client_files').pluck().get()).toBeNull()
  })

  it(`names nobody when more than ${MOST_CLIENTS_NAMED} clients’ files changed, and still says that files changed`, async () => {
    const { db } = createTestDb()
    const id = newLocationId()
    recordPracticeLocation(db, id, null, NOW)
    await writeMarker(root, id)
    const clients: number[] = []
    for (let n = 1; n <= MOST_CLIENTS_NAMED + 1; n++) {
      clients.push(addClient(db, { code: `CL${String(1000 + n)}`, name: `Made-up Client ${n}` }))
      mkdirSync(join(root, `CL${String(1000 + n)} Made-up Client ${n}`))
    }
    await scan(db)

    // Fifty clients are named; fifty-one are not.
    for (let n = 1; n <= MOST_CLIENTS_NAMED; n++) writeFileSync(join(root, `CL${String(1000 + n)} Made-up Client ${n}`, 'Letter.pdf'), `made-up ${n}`)
    expect((await scan(db, AN_HOUR_ON)).map(([, payload]) => payload.clientIds)).toEqual([clients.slice(0, MOST_CLIENTS_NAMED)])

    for (let n = 1; n <= MOST_CLIENTS_NAMED + 1; n++) writeFileSync(join(root, `CL${String(1000 + n)} Made-up Client ${n}`, 'Second letter.pdf'), `made-up second ${n}`)
    expect(await scan(db, new Date('2026-12-26T11:30:00.000Z'))).toEqual([['files.changed', { clientIds: null, at: expect.any(String) }]])
  })

  it('is sent for what was written before a fault stopped the scan', async () => {
    const db = await practice()
    put(ALDER, 'To delete.pdf')
    await scan(db)
    rmSync(at(ALDER, 'To delete.pdf'))
    put(BIRCH, 'New.pdf')
    db.exec("CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'made-up fault'); END")
    const told: Told[] = []
    const emit: Emit = (event, payload) => {
      told.push([event, payload as Told[1]])
    }

    await expect(scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000 }, AN_HOUR_ON, { emit })).rejects.toThrow('made-up fault')

    // The deleted file's record was marked missing before the new one's refused; the second client's was never written.
    expect(told.map(([, payload]) => payload.clientIds)).toEqual([[alder]])
  })

  it('is told to nobody when the scan is given nothing to tell with', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')

    await expect(scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000 }, NOW)).resolves.toMatchObject({ ran: true, added: 1 })
  })
})
