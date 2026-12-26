/**
 * P11.18: a pass over the client folders when the disk refuses, and what
 * the pass leaves behind (makeFolders(), src/main/files/folders.ts;
 * docs/04_TRD.md §9.19). The matching and the making are in
 * make-folders.test.ts.
 *
 * A folder that can't be made is recorded and the rest carry on; a place
 * that has gone, or refuses one folder after another, stops the pass, and
 * nothing is marked missing for it. The audit log gets one line for what a
 * pass made and took; the log gets counts and the system's codes, and
 * neither ever holds a path.
 *
 * Real folders in a scratch place, with a disk that refuses stood in for
 * the system's own where a test needs one; clients and codes are made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { createConsoleLogger, createMemoryLogger, setAppLogger } from '@main/app/logger'
import { ensureFolderRow, makeFolders, type FoldersRun } from '@main/files/folders'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const LATER = new Date('2026-12-26T10:30:00.000Z')
const LATER_STILL = new Date('2026-12-26T11:30:00.000Z')
const partner = actorFor('partner')
const SUBS = SUB_FOLDERS.map((folder) => folder.name).sort()

type Db = ReturnType<typeof createTestDb>['db']
type Pass = Extract<FoldersRun, { reached: true }>

interface FolderRow {
  id: number
  client_id: number
  folder_name: string
  made_at: string | null
  seen_at: string | null
  missing_since: string | null
  updated_at: string
  updated_by: number | null
}

interface AuditRow {
  actor_kind: string
  actor_id: number | null
  action: string
  entity: string
  entity_id: string | null
  client_id: number | null
  summary: string | null
  before_json: string | null
  after_json: string | null
}

let scratch = ''
let root = ''
let place = ''
let logged: string[] = []

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-folders-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  place = newLocationId()
  await writeMarker(root, place)
  const memory = createMemoryLogger()
  logged = memory.lines
  setAppLogger(memory)
})

afterEach(() => {
  setAppLogger(createConsoleLogger())
  rmSync(scratch, { recursive: true, force: true })
})

/** The pass, which must have reached the place. */
function reached(run: FoldersRun): Pass {
  if (!run.reached) throw new Error(`The pass didn’t reach the place: ${run.reason}`)
  return run
}

const row = (db: Db, clientId: number): FolderRow => db.prepare('SELECT * FROM file_folders WHERE client_id = ?').get(clientId) as FolderRow
const audits = (db: Db, action = 'files.%'): AuditRow[] => db.prepare('SELECT * FROM audit_log WHERE action LIKE ? ORDER BY id').all(action) as AuditRow[]
/** What stands at the place's top level, the marker aside. */
const top = (): string[] => readdirSync(root).filter((name) => name !== MARKER_FILE).sort()
const inside = (...parts: string[]): string[] => readdirSync(join(root, ...parts)).sort()

/** A disk that refuses the folders `refused` picks, with the system's own code, and makes the rest. */
function refusing(refused: (name: string, path: string) => string | null): (path: string) => Promise<unknown> {
  return async (path) => {
    const code = refused(basename(path), path)
    if (code) throw Object.assign(new Error(`${code}: made-up refusal`), { code })
    return mkdir(path)
  }
}

function threeClients(db: Db): { harbour: number; tideway: number; adeyemi: number } {
  return {
    harbour: addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' }),
    tideway: addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' }),
    adeyemi: addClient(db, { code: 'CL0044', name: 'Mr Oluwaseun Adeyemi' })
  }
}

describe('a disk that refuses', () => {
  it('records the folder it couldn’t make, carries on with the rest, and makes it on a later pass', async () => {
    const { db } = createTestDb()
    const { harbour, tideway, adeyemi } = threeClients(db)

    const run = reached(await makeFolders(db, root, NOW, { mkdir: refusing((name) => (name === 'CL0043 Tideway Marine LLP' ? 'EACCES' : null)) }))

    expect(run).toMatchObject({ made: 2, stopped: false })
    expect(run.problems).toEqual([{ folderId: row(db, tideway).id, clientId: tideway, reason: 'not_made' }])
    expect(top()).toEqual(['CL0042 Harbour Bakery Ltd', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(row(db, harbour).made_at).toBe(NOW.toISOString())
    expect(row(db, adeyemi).made_at).toBe(NOW.toISOString())
    expect(row(db, tideway)).toMatchObject({ made_at: null, seen_at: null, missing_since: null })

    const next = reached(await makeFolders(db, root, LATER))
    expect(next).toMatchObject({ made: 1, problems: [] })
    expect(row(db, tideway).made_at).toBe(LATER.toISOString())
  })

  it('stops when the place itself has gone, keeps what it made, and marks nothing missing', async () => {
    const { db } = createTestDb()
    const { harbour, tideway, adeyemi } = threeClients(db)
    const unplugged = join(scratch, 'the drive, unplugged')
    const mkdirUntilUnplugged = refusing((name) => {
      if (name !== 'CL0043 Tideway Marine LLP') return null
      renameSync(root, unplugged)
      return 'ENOENT'
    })

    const run = reached(await makeFolders(db, root, NOW, { mkdir: mkdirUntilUnplugged }))

    expect(run).toMatchObject({ made: 1, missing: 0, stopped: true })
    expect(run.problems).toEqual([{ folderId: row(db, tideway).id, clientId: tideway, reason: 'not_made' }])
    expect(row(db, harbour)).toMatchObject({ made_at: NOW.toISOString(), missing_since: null })
    expect(row(db, tideway)).toMatchObject({ made_at: null, missing_since: null })
    expect(row(db, adeyemi)).toMatchObject({ made_at: null, missing_since: null })
    expect(readdirSync(unplugged).filter((name) => name !== MARKER_FILE)).toEqual(['CL0042 Harbour Bakery Ltd'])
  })

  it('carries on when the system’s word for a gone place was about one folder, and the place still answers', async () => {
    const { db } = createTestDb()
    const { tideway } = threeClients(db)

    const run = reached(await makeFolders(db, root, NOW, { mkdir: refusing((name) => (name === 'CL0043 Tideway Marine LLP' ? 'ENOENT' : null)) }))

    expect(run).toMatchObject({ made: 2, stopped: false })
    expect(run.problems).toEqual([{ folderId: row(db, tideway).id, clientId: tideway, reason: 'not_made' }])
  })

  it('stops after ten folders refused one after another, and leaves the rest for the next pass', async () => {
    const { db } = createTestDb()
    for (let i = 1; i <= 14; i++) addClient(db, { code: `RF${String(i).padStart(2, '0')}`, name: `Refused Client ${i}` })
    let asked = 0

    const run = reached(
      await makeFolders(db, root, NOW, {
        mkdir: refusing(() => {
          asked++
          return 'EROFS'
        })
      })
    )

    expect(run).toMatchObject({ made: 0, stopped: true })
    expect(run.problems).toHaveLength(10)
    expect(asked).toBe(10)
    expect(top()).toEqual([])
    expect((db.prepare('SELECT count(*) AS n FROM file_folders WHERE made_at IS NULL').get() as { n: number }).n).toBe(14)
  })

  it('doesn’t stop for refusals that aren’t one after another', async () => {
    const { db } = createTestDb()
    for (let i = 1; i <= 24; i++) addClient(db, { code: `RF${String(i).padStart(2, '0')}`, name: `Refused Client ${i}` })

    // Every third folder is made, so no ten are refused one after another.
    const run = reached(
      await makeFolders(db, root, NOW, { mkdir: refusing((name) => (!name.startsWith('RF') || Number(name.slice(2, 4)) % 3 === 0 ? null : 'EACCES')) })
    )

    expect(run).toMatchObject({ made: 8, stopped: false })
    expect(run.problems).toHaveLength(16)
    expect(top()).toHaveLength(8)
  })

  it('counts a folder as made when one of its sub-folders was refused, and says so in the log', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)

    const run = reached(await makeFolders(db, root, NOW, { mkdir: refusing((name, path) => (name === 'Payroll' && path.includes('CL0042') ? 'ENOSPC' : null)) }))

    expect(run).toMatchObject({ made: 3, problems: [], stopped: false })
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS.filter((name) => name !== 'Payroll'))
    expect(inside('CL0043 Tideway Marine LLP')).toEqual(SUBS)
    expect(row(db, harbour).made_at).toBe(NOW.toISOString())
    expect(logged.filter((line) => line.includes('WARN'))).toHaveLength(1)
    expect(logged.join('\n')).toContain('"withoutEverySubFolder":1')
    expect(logged.join('\n')).toContain('"codes":["ENOSPC"]')
  })

  it('takes a folder another PC made between the reading and the making, and adds nothing to it', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    const raced = refusing((name, path) => {
      if (name !== 'CL0042 Harbour Bakery Ltd') return null
      mkdirSync(path)
      writeFileSync(join(path, 'saved by the other PC.txt'), 'made-up')
      return 'EEXIST'
    })

    const run = reached(await makeFolders(db, root, NOW, { mkdir: raced }))

    expect(run).toMatchObject({ made: 2, adopted: 1, problems: [] })
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(['saved by the other PC.txt'])
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery Ltd', made_at: NOW.toISOString(), seen_at: NOW.toISOString() })
  })

  it('finds a file in the way when one took the name between the reading and the making', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    const raced = refusing((name, path) => {
      if (name !== 'CL0042 Harbour Bakery Ltd') return null
      writeFileSync(path, 'made-up: a file saved under the name a moment ago')
      return 'EEXIST'
    })

    const run = reached(await makeFolders(db, root, NOW, { mkdir: raced }))

    expect(run.problems).toEqual([{ folderId: row(db, harbour).id, clientId: harbour, reason: 'in_the_way' }])
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd'), 'utf8')).toBe('made-up: a file saved under the name a moment ago')
    expect(row(db, harbour).made_at).toBeNull()
  })

  it('writes the records of the folders it made as it goes, so a pass cut short loses none', async () => {
    const { db } = createTestDb()
    const insert = db.prepare("INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')")
    db.transaction(() => {
      for (let i = 1; i <= 130; i++) insert.run(`BK${String(i).padStart(4, '0')}`, `Made-up Client ${i} Ltd`)
    })()
    let recordedWhenTheLastWasAsked = -1
    const watching = refusing((name) => {
      if (name.startsWith('BK0130 ')) recordedWhenTheLastWasAsked = (db.prepare('SELECT count(*) AS n FROM file_folders WHERE made_at IS NOT NULL').get() as { n: number }).n
      return null
    })

    await makeFolders(db, root, NOW, { mkdir: watching })

    // The first hundred were written before the pass ended.
    expect(recordedWhenTheLastWasAsked).toBe(100)
    expect((db.prepare('SELECT count(*) AS n FROM file_folders WHERE made_at IS NOT NULL').get() as { n: number }).n).toBe(130)
  })
})

describe('what a pass leaves in the audit log and the log', () => {
  it('is one line for the folders it made and took, on no client’s history', async () => {
    const { db } = createTestDb()
    threeClients(db)
    recordPracticeLocation(db, place, partner.id, NOW)
    mkdirSync(join(root, 'CL0044 Adeyemi (their own name for it)'))

    await makeFolders(db, root, NOW)

    const [entry, ...others] = audits(db, 'files.folders.make')
    expect(others).toEqual([])
    expect(entry).toMatchObject({
      actor_kind: 'system',
      actor_id: null,
      entity: 'file_location',
      entity_id: place,
      client_id: null,
      summary: 'Made 2 client folders and took 1 already there as a client’s folder',
      before_json: null
    })
    expect(JSON.parse(entry!.after_json!)).toEqual({ made: 2, adopted: 1 })
  })

  it('says what it did in words that fit the numbers', async () => {
    const { db } = createTestDb()
    addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    await makeFolders(db, root, NOW)
    addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })
    addClient(db, { code: 'CL0044', name: 'Mr Oluwaseun Adeyemi' })
    mkdirSync(join(root, 'CL0043 Tideway'))
    mkdirSync(join(root, 'CL0044 Adeyemi'))
    await makeFolders(db, root, LATER)
    addClient(db, { code: 'CL0045', name: 'Fenland Growers Co-operative' })
    mkdirSync(join(root, 'CL0045 Fenland'))
    await makeFolders(db, root, LATER_STILL)

    expect(audits(db, 'files.folders.make').map((a) => a.summary)).toEqual([
      'Made 1 client folder',
      'Took 2 folders already there as clients’ folders',
      'Took 1 folder already there as a client’s folder'
    ])
  })

  it('is nothing at all for a pass that made and took nothing', async () => {
    const { db } = createTestDb()
    threeClients(db)
    await makeFolders(db, root, NOW)
    const before = audits(db).length

    await makeFolders(db, root, LATER)
    await makeFolders(db, root, LATER_STILL)

    expect(audits(db)).toHaveLength(before)
    expect(logged).toEqual([])
  })

  it('never holds the place’s path, in the audit log or the log', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 Harbour (old)'))
    mkdirSync(join(root, 'CL0042 Harbour (new)'))
    writeFileSync(join(root, 'CL0043 Tideway Marine LLP'), 'made-up file in the way')
    mkdirSync(join(root, 'CL0044 Adeyemi (their own name for it)'))

    const run = reached(await makeFolders(db, root, NOW, { mkdir: refusing(() => 'EACCES') }))

    expect(run.problems.map((problem) => problem.reason).sort()).toEqual(['in_the_way', 'two_folders'])
    const audited = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    for (const text of [audited, logged.join('\n')]) {
      expect(text).not.toContain(scratch)
      expect(text).not.toContain('Client folders')
    }
    // The log has counts and the system's codes, and no client's code or name.
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('Some client folders couldn’t be made or matched.')
    expect(logged[0]).toContain('"inTheWay":1')
    expect(logged[0]).toContain('"twoFolders":1')
    for (const word of ['CL0042', 'CL0043', 'Harbour', 'Tideway', 'Adeyemi']) expect(logged[0], word).not.toContain(word)
    expect(row(db, harbour).made_at).toBeNull()
  })

  it('is the app’s own, whoever made the records', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    ensureFolderRow(db, harbour, partner, NOW)

    await makeFolders(db, root, NOW)

    expect(audits(db, 'files.folders.make')[0]).toMatchObject({ actor_kind: 'system', actor_id: null })
    expect(audits(db, 'files.folder.record').map((a) => a.actor_kind)).toEqual(['user', 'system', 'system'])
    expect(SYSTEM_ACTOR.kind).toBe('system')
  })
})
