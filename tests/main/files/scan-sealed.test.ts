/**
 * P11.47a: a full scan brings the index into line with the documents store
 * (scanLocation(), src/main/files/scan.ts; reconcileSealed(),
 * src/main/files/sealed-index.ts; 08 §5.5; docs/04_TRD.md §9.19), and
 * `files.list` writes a stored document's record at the app's own time
 * (src/main/ipc/files.ts).
 *
 * A real database, real files in a scratch place, and the documents store's
 * own steps to store and rename (with the app's own encryption). Clients,
 * names and content are made up.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/domain/roles'
import { dataPathsFor, setDataPaths, type DataPaths } from '@main/app/paths'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import type { Emit } from '@main/events'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanRequest } from '@main/files/scan'
import { setFilesSwitches } from '@main/files/switch'
import { bindSession } from '@main/ipc/context'
import { clearClientChangeListeners, clearClientDeleteChecks } from '@main/records/clients'
import { addDocuments, setDocumentsKey, updateDocument, type DocumentDeps } from '@main/records/comms/documents'
import { setCommsPlatform, type CommsPlatform } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'
import { createTestIpc } from '../../helpers/ipc'
import { fakePlatform } from '../comms/helpers'

type Row = Record<string, unknown>
type Told = [string, { clientIds: number[] | null; at: string }]

const STORED = new Date('2026-12-10T11:30:00.000Z')
const NOW = new Date('2026-12-27T20:05:10.000Z')
const AN_HOUR_ON = new Date('2026-12-27T21:05:10.000Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const partner = actorFor('partner')

let scratch = ''
let place = ''
let paths: DataPaths
let db: Db
let alder = 0
let birch = 0
let chosen = 0

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-scan-sealed-')))
  place = join(scratch, 'Client folders')
  paths = dataPathsFor(join(scratch, 'AppData', 'AETERNA CRM'), undefined, { pcFolder: join(scratch, 'this-pc') })
  for (const dir of [place, join(scratch, 'this-pc'), join(scratch, 'inbox'), paths.root, paths.documents]) mkdirSync(dir, { recursive: true })
  setDataPaths(paths)
  setFilesSwitches({ clientFolders: true })
  db = createTestDb().db
  const id = newLocationId()
  recordPracticeLocation(db, id, null, STORED)
  await writeMarker(place, id)
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: actorFor('staff').id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  setFilesSwitches(null)
  setCommsPlatform(null)
  setDocumentsKey(undefined)
  clearClientChangeListeners()
  clearClientDeleteChecks()
  rmSync(scratch, { recursive: true, force: true })
})

const own = (platform: Partial<CommsPlatform> = {}): DocumentDeps => ({ documentsRoot: paths.documents, dataRoot: paths.root, platform: platform as CommsPlatform })
/** A document a partner stores through the Documents tab: its id. */
async function storedDocument(name: string, clientId = alder): Promise<number> {
  const source = join(scratch, 'inbox', `${++chosen}`, name)
  mkdirSync(join(scratch, 'inbox', `${chosen}`))
  writeFileSync(source, `made-up content of ${name}`)
  const answer = await addDocuments(db, partner, { clientId, category: 'general' }, own({ chooseDocuments: async () => [source] }), STORED)
  return answer.added[0]?.id as number
}
/** A scan, and what it told the screens. */
async function scan(now = NOW, request: Partial<ScanRequest> = {}): Promise<{ ran: boolean; told: Told[] }> {
  const told: Told[] = []
  const emit: Emit = (event, payload) => void told.push([event, payload as Told[1]])
  const outcome = await scanLocation(db, place, { cause: 'hourly', budgetMs: 60_000, ...request }, now, { emit })
  return { ran: outcome.ran, told }
}
const sealedRecords = (): Row[] => db.prepare("SELECT document_id, file_name, state, source, updated_at FROM client_files WHERE state = 'sealed' ORDER BY document_id").all() as Row[]

describe('a full scan', () => {
  it('gives every client’s stored documents their records, and tells the screens of those clients', async () => {
    const ours = await storedDocument('Accounts 2026.pdf')
    const theirs = await storedDocument('Bank letter.pdf', birch)

    const first = await scan()

    expect(first.ran).toBe(true)
    expect(sealedRecords()).toEqual([
      { document_id: ours, file_name: 'Accounts 2026.pdf', state: 'sealed', source: 'app', updated_at: NOW.toISOString() },
      { document_id: theirs, file_name: 'Bank letter.pdf', state: 'sealed', source: 'app', updated_at: NOW.toISOString() }
    ])
    expect(first.told).toEqual([['files.changed', { clientIds: [alder, birch], at: expect.any(String) }]])
    // The scan made each client's folder as it always does; a sealed file lies in none of them.
    expect(db.prepare('SELECT count(*) FROM client_files').pluck().get()).toBe(2)

    // Nothing has changed since: the next scan writes nothing and tells nobody.
    const second = await scan(AN_HOUR_ON)
    expect(second.told).toEqual([])
    expect(sealedRecords().map((row) => row.updated_at)).toEqual([NOW.toISOString(), NOW.toISOString()])
  })

  it('follows a document renamed since, and tells that client’s screens alone', async () => {
    const ours = await storedDocument('Scan 0001.pdf')
    await storedDocument('Bank letter.pdf', birch)
    await scan()
    updateDocument(db, partner, { id: ours, values: { fileName: 'Engagement letter.pdf' } }, own(), STORED)

    const { told } = await scan(AN_HOUR_ON)

    expect(sealedRecords().map((row) => [row.file_name, row.updated_at])).toEqual([
      ['Engagement letter.pdf', AN_HOUR_ON.toISOString()],
      ['Bank letter.pdf', NOW.toISOString()]
    ])
    expect(told).toEqual([['files.changed', { clientIds: [alder], at: expect.any(String) }]])
  })
})

describe('a scan that is not a full one', () => {
  it('of the folders a change was noticed in leaves the stored documents to the next full scan', async () => {
    await scan()
    await storedDocument('Accounts 2026.pdf')

    const { ran, told } = await scan(AN_HOUR_ON, { cause: 'change', only: [ALDER] })

    expect(ran).toBe(true)
    expect(sealedRecords()).toEqual([])
    expect(told).toEqual([])
  })

  it('in a place that is not ready runs nothing, and gives no document a record', async () => {
    await storedDocument('Accounts 2026.pdf')
    rmSync(join(place, MARKER_FILE))

    const { ran, told } = await scan()

    expect(ran).toBe(false)
    expect(sealedRecords()).toEqual([])
    expect(told).toEqual([])
  })
})

describe('files.list', () => {
  it('writes a stored document’s record at the app’s own time, and shows it sealed', async () => {
    const id = await storedDocument('Accounts 2026.pdf')
    const ipc = createTestIpc(db, { now: () => NOW })
    fakePlatform()
    const as = (role: Role): typeof ipc => {
      bindSession(ipc.senderId, createSession(db, actorFor(role).id, NOW))
      return ipc
    }

    const listed = await as('staff').ok('files.list', { clientId: alder })

    expect(listed.files.map((file) => [file.fileName, file.state, file.documentId])).toEqual([['Accounts 2026.pdf', 'sealed', id]])
    expect(sealedRecords()).toEqual([{ document_id: id, file_name: 'Accounts 2026.pdf', state: 'sealed', source: 'app', updated_at: NOW.toISOString() }])
    // A list is a read: it sends nothing, and it is refused for someone who may not see the client before anything is written.
    expect(ipc.events).toEqual([])
    await storedDocument('Bank letter.pdf', birch)
    const refused = await as('staff').call('files.list', { clientId: birch })
    expect(refused.ok ? 'served' : refused.error.code).toBe('forbidden')
    expect(sealedRecords()).toHaveLength(1)
  })
})
