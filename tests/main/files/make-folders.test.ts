/**
 * P11.18: the client folders on the disk (makeFolders(),
 * src/main/files/folders.ts; 08 §5.1, §5.2; docs/04_TRD.md §9.19).
 *
 * One pass reads the place's top level once. A folder under a record's own
 * name is the client's; failing that, the one folder that starts with the
 * client's code is, and the record takes the name found; failing that, a
 * record that never had a folder gets one, with its sub-folders. A folder
 * that was made and has gone is recorded as missing and not made again. The
 * app doesn't guess, follows no link, and never renames, moves or deletes.
 *
 * Real folders in a scratch place; clients, codes and file names are made up.
 * What a pass does when the disk refuses, and what it leaves in the audit
 * log and the log, is in make-folders-refused.test.ts.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ensureFolderRow, makeFolders, type FoldersRun } from '@main/files/folders'
import { MARKER_FILE, newLocationId, writeMarker } from '@main/files/location'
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

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-folders-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  await writeMarker(root, newLocationId())
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** The pass, which must have reached the place. */
function reached(run: FoldersRun): Pass {
  if (!run.reached) throw new Error(`The pass didn’t reach the place: ${run.reason}`)
  return run
}

const row = (db: Db, clientId: number): FolderRow => db.prepare('SELECT * FROM file_folders WHERE client_id = ?').get(clientId) as FolderRow
const rowCount = (db: Db): number => (db.prepare('SELECT count(*) AS n FROM file_folders').get() as { n: number }).n
const audits = (db: Db, action = 'files.%'): AuditRow[] => db.prepare('SELECT * FROM audit_log WHERE action LIKE ? ORDER BY id').all(action) as AuditRow[]
/** What stands at the place's top level, the marker aside. */
const top = (): string[] => readdirSync(root).filter((name) => name !== MARKER_FILE).sort()
const inside = (...parts: string[]): string[] => readdirSync(join(root, ...parts)).sort()

/** Everything under a folder: each path with what it is, and a file's content. */
function tree(dir: string, prefix = ''): Map<string, string> {
  const found = new Map<string, string>()
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) found.set(path, 'link')
    else if (entry.isDirectory()) {
      found.set(path, 'folder')
      for (const [inner, what] of tree(join(dir, entry.name), path)) found.set(inner, what)
    } else found.set(path, `file:${readFileSync(join(dir, entry.name), 'utf8')}`)
  }
  return found
}

/** True where the disk keeps 'a' and 'A' as two names (Linux); false where it keeps one (Windows, a Mac as it comes). */
const TELLS_CASE_APART = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-case-'))
  try {
    mkdirSync(join(dir, 'a'))
    return !existsSync(join(dir, 'A'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()

function threeClients(db: Db): { harbour: number; tideway: number; adeyemi: number } {
  return {
    harbour: addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' }),
    tideway: addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' }),
    adeyemi: addClient(db, { code: 'CL0044', name: 'Mr Oluwaseun Adeyemi' })
  }
}

describe('a pass over the client folders', () => {
  it('makes a folder for each client, with the sub-folders a new folder starts with, and records it', async () => {
    const { db } = createTestDb()
    const { harbour, tideway, adeyemi } = threeClients(db)

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ recorded: 3, made: 3, adopted: 0, renamed: 0, missing: 0, back: 0, notRecognised: 0, problems: [], stopped: false })
    expect(top()).toEqual(['CL0042 Harbour Bakery Ltd', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    for (const name of top()) expect(inside(name), name).toEqual(SUBS)
    for (const id of [harbour, tideway, adeyemi]) {
      expect(row(db, id)).toMatchObject({ made_at: NOW.toISOString(), seen_at: NOW.toISOString(), missing_since: null, updated_at: NOW.toISOString(), updated_by: null })
    }
    expect(run.present).toEqual([
      { id: row(db, harbour).id, clientId: harbour, folderName: 'CL0042 Harbour Bakery Ltd', madeAt: NOW.toISOString(), seenAt: NOW.toISOString(), missingSince: null },
      { id: row(db, tideway).id, clientId: tideway, folderName: 'CL0043 Tideway Marine LLP', madeAt: NOW.toISOString(), seenAt: NOW.toISOString(), missingSince: null },
      { id: row(db, adeyemi).id, clientId: adeyemi, folderName: 'CL0044 Mr Oluwaseun Adeyemi', madeAt: NOW.toISOString(), seenAt: NOW.toISOString(), missingSince: null }
    ])
  })

  it('makes nothing the second time, and records that each folder was seen', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Accounts', 'accounts 2026.pdf'), 'made-up accounts')
    const before = tree(root)

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ recorded: 0, made: 0, adopted: 0, renamed: 0, missing: 0, back: 0, notRecognised: 0, problems: [], stopped: false })
    expect(run.present).toHaveLength(3)
    expect(tree(root)).toEqual(before)
    expect(row(db, harbour)).toMatchObject({ made_at: NOW.toISOString(), seen_at: LATER.toISOString(), missing_since: null, updated_at: LATER.toISOString() })
    expect(audits(db, 'files.folders.make')).toHaveLength(1)
  })

  it('leaves who last changed a record alone when all it did was see the folder', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    ensureFolderRow(db, harbour, partner, NOW)

    await makeFolders(db, root, NOW)
    expect(row(db, harbour).updated_by).toBeNull()
    db.prepare('UPDATE file_folders SET updated_by = ? WHERE client_id = ?').run(partner.id, harbour)
    await makeFolders(db, root, LATER)

    expect(row(db, harbour)).toMatchObject({ seen_at: LATER.toISOString(), updated_by: partner.id })
  })

  it('gives a folder to a client added since the last pass, and leaves the others as they are', async () => {
    const { db } = createTestDb()
    threeClients(db)
    await makeFolders(db, root, NOW)
    const newcomer = addClient(db, { code: 'CL0045', name: 'Fenland Growers Co-operative' })

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ recorded: 1, made: 1, adopted: 0 })
    expect(inside('CL0045 Fenland Growers Co-operative')).toEqual(SUBS)
    expect(row(db, newcomer)).toMatchObject({ made_at: LATER.toISOString(), seen_at: LATER.toISOString() })
    expect(run.present).toHaveLength(4)
  })

  it('makes the folder under the record’s name, which a client’s later change of name doesn’t alter', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    ensureFolderRow(db, harbour, partner, NOW)
    db.prepare('UPDATE clients SET name = ? WHERE id = ?').run('Harbour Artisan Bakers Limited', harbour)

    await makeFolders(db, root, NOW)

    expect(top()).toContain('CL0042 Harbour Bakery Ltd')
    expect(top()).not.toContain('CL0042 Harbour Artisan Bakers Limited')
  })

  it('gives a practice’s worth of clients their folders in one pass, and records every one', async () => {
    const { db } = createTestDb()
    const insert = db.prepare("INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')")
    db.transaction(() => {
      for (let i = 1; i <= 230; i++) insert.run(`BK${String(i).padStart(4, '0')}`, `Made-up Client ${i} Ltd`)
    })()

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ recorded: 230, made: 230, problems: [], stopped: false })
    expect(top()).toHaveLength(230)
    expect((db.prepare('SELECT count(*) AS n FROM file_folders WHERE made_at = ? AND seen_at = ?').get(NOW.toISOString(), NOW.toISOString()) as { n: number }).n).toBe(230)
    expect(inside('BK0230 Made-up Client 230 Ltd')).toEqual(SUBS)
    expect(run.present).toHaveLength(230)
  })
})

describe('a folder that is already there', () => {
  it('is the client’s when it has the record’s own name, and is left exactly as it was', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Year end 2025'), { recursive: true })
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Year end 2025', 'trial balance.xlsx'), 'made-up figures')

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 2, adopted: 1, renamed: 0, notRecognised: 0, problems: [] })
    // No sub-folders are added to a folder the practice already had.
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(['Year end 2025'])
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Year end 2025', 'trial balance.xlsx'), 'utf8')).toBe('made-up figures')
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery Ltd', made_at: NOW.toISOString(), seen_at: NOW.toISOString() })
    expect(audits(db, 'files.folder.adopt')).toEqual([])
  })

  it('is the client’s when it is the one folder that starts with the client’s code, and the record takes its name', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 - Harbour (2019 onwards)'))
    writeFileSync(join(root, 'CL0042 - Harbour (2019 onwards)', 'accounts 2024.pdf'), 'made-up accounts')

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 2, adopted: 1, renamed: 0, notRecognised: 0, problems: [] })
    expect(top()).toEqual(['CL0042 - Harbour (2019 onwards)', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(inside('CL0042 - Harbour (2019 onwards)')).toEqual(['accounts 2024.pdf'])
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 - Harbour (2019 onwards)', made_at: NOW.toISOString(), seen_at: NOW.toISOString(), missing_since: null })
    expect(run.present.find((folder) => folder.clientId === harbour)?.folderName).toBe('CL0042 - Harbour (2019 onwards)')
  })

  it('is audited on its client’s history when the record takes another name', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 - Harbour (2019 onwards)'))

    await makeFolders(db, root, NOW)

    const [entry, ...others] = audits(db, 'files.folder.adopt')
    expect(others).toEqual([])
    expect(entry).toMatchObject({
      actor_kind: 'system',
      actor_id: null,
      entity: 'file_folder',
      entity_id: String(row(db, harbour).id),
      client_id: harbour,
      summary: 'Took the folder CL0042 - Harbour (2019 onwards), already there, as the client’s folder'
    })
    expect(JSON.parse(entry!.before_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery Ltd' })
    expect(JSON.parse(entry!.after_json!)).toEqual({ folderName: 'CL0042 - Harbour (2019 onwards)' })
  })

  it('is found by its code whatever the case, and whatever follows the code', async () => {
    const { db } = createTestDb()
    const { harbour, tideway, adeyemi } = threeClients(db)
    for (const name of ['cl0042_harbour', 'CL0043.Tideway old name', 'CL0044']) mkdirSync(join(root, name))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 0, adopted: 3, notRecognised: 0, problems: [] })
    expect([harbour, tideway, adeyemi].map((id) => row(db, id).folder_name)).toEqual(['cl0042_harbour', 'CL0043.Tideway old name', 'CL0044'])
    expect(top()).toEqual(['CL0043.Tideway old name', 'CL0044', 'cl0042_harbour'].sort())
  })

  it('is not a client’s for having the code somewhere in its name, or a longer code that only starts with it', async () => {
    const { db } = createTestDb()
    threeClients(db)
    for (const name of ['Old files CL0042', 'CL00420 Another Ltd', 'CL0042x']) mkdirSync(join(root, name))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 3, adopted: 0, notRecognised: 3 })
    expect(top()).toHaveLength(6)
  })

  it('stored with its marks apart, as some disks keep names, is the same folder and no new name', async () => {
    const { db } = createTestDb()
    const zoe = addClient(db, { code: 'ZC1', name: 'Zoë Café Ltd' })
    const apart = 'ZC1 Zoë Café Ltd'.normalize('NFD')
    mkdirSync(join(root, apart))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 0, adopted: 1, renamed: 0, notRecognised: 0 })
    expect(top()).toHaveLength(1)
    expect(row(db, zoe).folder_name.normalize('NFC')).toBe('ZC1 Zoë Café Ltd')
    // The record holds the name as this disk spells it, so the folder opens here.
    expect(existsSync(join(root, row(db, zoe).folder_name))).toBe(true)
    expect(audits(db, 'files.folder.adopt')).toEqual([])
    expect(audits(db, 'files.folder.follow')).toEqual([])
  })
})

describe('a folder a person renamed', () => {
  it('is followed by the code it starts with, and nothing is made in its place', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'VAT', 'return Q3.pdf'), 'made-up return')
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 Harbour Bakery (ceased 2026)'))

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ made: 0, adopted: 0, renamed: 1, missing: 0, back: 0, notRecognised: 0, problems: [] })
    expect(top()).toEqual(['CL0042 Harbour Bakery (ceased 2026)', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery (ceased 2026)', 'VAT', 'return Q3.pdf'), 'utf8')).toBe('made-up return')
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery (ceased 2026)', made_at: NOW.toISOString(), seen_at: LATER.toISOString(), missing_since: null, updated_by: null })
  })

  it('is audited on its client’s history, with the name before and after', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 Harbour Bakery (ceased 2026)'))

    await makeFolders(db, root, LATER)

    const [entry, ...others] = audits(db, 'files.folder.follow')
    expect(others).toEqual([])
    expect(entry).toMatchObject({ actor_kind: 'system', client_id: harbour, entity: 'file_folder', summary: 'Found the client’s folder under a new name, CL0042 Harbour Bakery (ceased 2026)' })
    expect(JSON.parse(entry!.before_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery Ltd' })
    expect(JSON.parse(entry!.after_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery (ceased 2026)' })
    // Nothing was made or taken, so the pass itself leaves no line.
    expect(audits(db, 'files.folders.make')).toHaveLength(1)
  })

  it('is followed when only the case of its letters changed', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    // In two steps, since a disk that keeps one name for both cases may not rename in one.
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 temporary'))
    renameSync(join(root, 'CL0042 temporary'), join(root, 'cl0042 harbour bakery ltd'))

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ made: 0, renamed: 1, missing: 0 })
    expect(row(db, harbour).folder_name).toBe('cl0042 harbour bakery ltd')
    expect(audits(db, 'files.folder.follow')).toHaveLength(1)
  })

  it('is followed again and again, each name once', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 Harbour (old)'))
    await makeFolders(db, root, LATER)
    await makeFolders(db, root, LATER)
    renameSync(join(root, 'CL0042 Harbour (old)'), join(root, 'CL0042 Harbour (older)'))

    const run = reached(await makeFolders(db, root, LATER_STILL))

    expect(run.renamed).toBe(1)
    expect(row(db, harbour).folder_name).toBe('CL0042 Harbour (older)')
    expect(audits(db, 'files.folder.follow').map((a) => a.summary)).toEqual([
      'Found the client’s folder under a new name, CL0042 Harbour (old)',
      'Found the client’s folder under a new name, CL0042 Harbour (older)'
    ])
  })
})

describe('where the app can’t tell whose a folder is', () => {
  it('takes neither of two folders that start with one client’s code, and makes no third', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 Harbour (old)'))
    mkdirSync(join(root, 'CL0042 Harbour (new)'))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 2, adopted: 0, notRecognised: 2, stopped: false })
    expect(run.problems).toEqual([{ folderId: row(db, harbour).id, clientId: harbour, reason: 'two_folders' }])
    expect(top()).toEqual(['CL0042 Harbour (new)', 'CL0042 Harbour (old)', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery Ltd', made_at: null, seen_at: null, missing_since: null })
    expect(run.present.map((folder) => folder.clientId)).not.toContain(harbour)
  })

  it('takes the one that is left once a person has renamed the other, on the next pass', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    mkdirSync(join(root, 'CL0042 Harbour (old)'))
    mkdirSync(join(root, 'CL0042 Harbour (new)'))
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour (old)'), join(root, 'Archive - Harbour to 2019'))

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ made: 0, adopted: 1, notRecognised: 1, problems: [] })
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour (new)', made_at: LATER.toISOString() })
  })

  it('keeps to the folder under the record’s own name when another starts with the same code', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    mkdirSync(join(root, 'CL0042 Harbour - scans to sort'))

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ made: 0, adopted: 0, renamed: 0, notRecognised: 1, problems: [] })
    expect(row(db, harbour).folder_name).toBe('CL0042 Harbour Bakery Ltd')
  })

  it('records a folder as missing, not as renamed, when two others start with its code', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 one'))
    mkdirSync(join(root, 'CL0042 two'))

    const run = reached(await makeFolders(db, root, LATER))

    expect(run).toMatchObject({ made: 0, renamed: 0, missing: 1, notRecognised: 2 })
    expect(run.problems).toEqual([{ folderId: row(db, harbour).id, clientId: harbour, reason: 'two_folders' }])
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery Ltd', missing_since: LATER.toISOString() })
  })

  it('takes a folder for neither of two clients whose codes stand the same in a name, and gives each its own', async () => {
    const { db } = createTestDb()
    const slash = addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    const under = addClient(db, { code: 'AB_1', name: 'Smith & Co' })
    mkdirSync(join(root, 'AB_1 Jones (from the old system)'))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 2, adopted: 0, notRecognised: 1, problems: [] })
    expect(top()).toEqual(['AB_1 Jones (from the old system)', 'AB_1 Smith & Co', 'AB_1 Smith & Co (AB_1)'])
    expect(row(db, slash).folder_name).toBe('AB_1 Smith & Co')
    expect(row(db, under).folder_name).toBe('AB_1 Smith & Co (AB_1)')

    // And each is found again under its own name, the stray folder still nobody's.
    const again = reached(await makeFolders(db, root, LATER))
    expect(again).toMatchObject({ made: 0, adopted: 0, renamed: 0, missing: 0, notRecognised: 1, problems: [] })
  })

  it.skipIf(!TELLS_CASE_APART)('takes neither of two spellings of the record’s own name on a disk that tells case apart, unless one is exact', async () => {
    const { db } = createTestDb()
    const { harbour, tideway } = threeClients(db)
    mkdirSync(join(root, 'cl0042 harbour bakery ltd'))
    mkdirSync(join(root, 'CL0042 HARBOUR BAKERY LTD'))
    mkdirSync(join(root, 'cl0043 tideway marine llp'))
    mkdirSync(join(root, 'CL0043 Tideway Marine LLP'))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 1, adopted: 1, notRecognised: 3 })
    expect(run.problems).toEqual([{ folderId: row(db, harbour).id, clientId: harbour, reason: 'two_folders' }])
    expect(row(db, harbour).made_at).toBeNull()
    expect(row(db, tideway)).toMatchObject({ folder_name: 'CL0043 Tideway Marine LLP', made_at: NOW.toISOString() })
  })
})

describe('what is no client’s', () => {
  it('is left alone and counted, and what the system or block 11C keeps there is not counted at all', async () => {
    const { db } = createTestDb()
    threeClients(db)
    for (const name of ['Old archive', 'Templates', '.hidden', '$RECYCLE.BIN', 'System Volume Information', join('Enquiries', 'E0001 Someone asking')]) {
      mkdirSync(join(root, name), { recursive: true })
    }
    for (const name of ['notes for the team.txt', 'Thumbs.db', '.DS_Store', join('Old archive', 'ledger 2011.pdf')]) writeFileSync(join(root, name), `made-up ${name}`)
    const before = tree(root)

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 3, adopted: 0, notRecognised: 2, problems: [] })
    const after = tree(root)
    for (const [path, what] of before) expect(after.get(path), path).toBe(what)
    expect(inside('Enquiries')).toEqual(['E0001 Someone asking'])
    expect(inside('Old archive')).toEqual(['ledger 2011.pdf'])
  })

  it('is never taken for a client whose code is the very word Enquiries', async () => {
    const { db } = createTestDb()
    const client = addClient(db, { code: 'ENQUIRIES', name: 'Made-up Research Ltd' })
    mkdirSync(join(root, 'Enquiries'))

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 1, adopted: 0, notRecognised: 0 })
    expect(row(db, client).folder_name).toBe('ENQUIRIES Made-up Research Ltd')
    expect(inside('Enquiries')).toEqual([])
  })

  it('is a link, whatever its name: it is never followed, and nothing is made through it', async () => {
    const { db } = createTestDb()
    const { harbour, tideway } = threeClients(db)
    const elsewhere = join(scratch, 'somewhere else entirely')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'not the practice’s.txt'), 'made-up, outside the place')
    symlinkSync(elsewhere, join(root, 'CL0042 linked folder'), 'junction')
    symlinkSync(elsewhere, join(root, 'CL0043 Tideway Marine LLP'), 'junction')

    const run = reached(await makeFolders(db, root, NOW))

    // The link that starts with a code is not that client's folder: the client gets a real one.
    expect(run).toMatchObject({ made: 2, adopted: 0, notRecognised: 0 })
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery Ltd', made_at: NOW.toISOString() })
    // The link that has a client's folder's very name is in the way, and stays.
    expect(run.problems).toEqual([{ folderId: row(db, tideway).id, clientId: tideway, reason: 'in_the_way' }])
    expect(row(db, tideway).made_at).toBeNull()
    expect(readdirSync(elsewhere)).toEqual(['not the practice’s.txt'])
    expect(run.present.map((folder) => folder.clientId)).not.toContain(tideway)
  })

  it('is a file with the name a client’s folder would have: it is in the way, and is not touched', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd'), 'made-up: somebody saved a file under this name')

    const run = reached(await makeFolders(db, root, NOW))

    expect(run).toMatchObject({ made: 2, adopted: 0 })
    expect(run.problems).toEqual([{ folderId: row(db, harbour).id, clientId: harbour, reason: 'in_the_way' }])
    expect(statSync(join(root, 'CL0042 Harbour Bakery Ltd')).isFile()).toBe(true)
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd'), 'utf8')).toBe('made-up: somebody saved a file under this name')
    expect(row(db, harbour)).toMatchObject({ made_at: null, missing_since: null })
  })
})

describe('a folder that was made and has gone', () => {
  it('is recorded as missing from the first pass that doesn’t find it, and is not made again', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))

    const first = reached(await makeFolders(db, root, LATER))
    const second = reached(await makeFolders(db, root, LATER_STILL))

    expect(first).toMatchObject({ made: 0, missing: 1, back: 0, problems: [] })
    expect(second).toMatchObject({ made: 0, missing: 1, back: 0, problems: [] })
    expect(top()).toEqual(['CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(row(db, harbour)).toMatchObject({ made_at: NOW.toISOString(), seen_at: NOW.toISOString(), missing_since: LATER.toISOString(), updated_at: LATER.toISOString() })
    expect(second.present.map((folder) => folder.clientId)).not.toContain(harbour)
    expect(second.present).toHaveLength(2)
  })

  it('is back when it is there again, with what it held', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Payroll', 'P60s.pdf'), 'made-up P60s')
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    renameSync(join(scratch, 'dragged out of the place'), join(root, 'CL0042 Harbour Bakery Ltd'))

    const run = reached(await makeFolders(db, root, LATER_STILL))

    expect(run).toMatchObject({ made: 0, adopted: 0, renamed: 0, missing: 0, back: 1 })
    expect(row(db, harbour)).toMatchObject({ made_at: NOW.toISOString(), seen_at: LATER_STILL.toISOString(), missing_since: null })
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Payroll', 'P60s.pdf'), 'utf8')).toBe('made-up P60s')
    expect(run.present).toHaveLength(3)
  })

  it('is back, and followed, when it comes back under another name', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    renameSync(join(scratch, 'dragged out of the place'), join(root, 'CL0042 Harbour Bakery (restored)'))

    const run = reached(await makeFolders(db, root, LATER_STILL))

    expect(run).toMatchObject({ made: 0, renamed: 1, missing: 0, back: 1 })
    expect(row(db, harbour)).toMatchObject({ folder_name: 'CL0042 Harbour Bakery (restored)', missing_since: null })
  })

  it('is not audited: what the disk holds is the record’s own state', async () => {
    const { db } = createTestDb()
    threeClients(db)
    await makeFolders(db, root, NOW)
    const before = audits(db).length
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    renameSync(join(scratch, 'dragged out of the place'), join(root, 'CL0042 Harbour Bakery Ltd'))
    await makeFolders(db, root, LATER_STILL)

    expect(audits(db)).toHaveLength(before)
  })
})

describe('when the place is not there', () => {
  it('writes nothing when the folder can’t be read: no record, nothing missing', async () => {
    const { db } = createTestDb()
    threeClients(db)

    const run = await makeFolders(db, join(scratch, 'no such folder'), NOW)

    expect(run).toEqual({ reached: false, reason: 'unreachable' })
    expect(rowCount(db)).toBe(0)
    expect(audits(db)).toEqual([])
  })

  it('marks no folder missing when the drive has gone', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    renameSync(root, join(scratch, 'the drive, unplugged'))

    const run = await makeFolders(db, root, LATER)

    expect(run).toEqual({ reached: false, reason: 'unreachable' })
    expect(row(db, harbour)).toMatchObject({ made_at: NOW.toISOString(), seen_at: NOW.toISOString(), missing_since: null, updated_at: NOW.toISOString() })
  })

  it('marks no folder missing, and makes none, when an empty folder stands where the drive was', async () => {
    const { db } = createTestDb()
    const { harbour } = threeClients(db)
    await makeFolders(db, root, NOW)
    const newcomer = addClient(db, { code: 'CL0045', name: 'Fenland Growers Co-operative' })
    renameSync(root, join(scratch, 'the drive, unplugged'))
    mkdirSync(root)

    const run = await makeFolders(db, root, LATER)

    expect(run).toEqual({ reached: false, reason: 'no_marker' })
    expect(readdirSync(root)).toEqual([])
    expect(row(db, harbour)).toMatchObject({ seen_at: NOW.toISOString(), missing_since: null })
    expect(row(db, newcomer)).toBeUndefined()
  })

  it('doesn’t take a folder that has the marker’s name for the marker', async () => {
    const { db } = createTestDb()
    threeClients(db)
    const other = join(scratch, 'another folder')
    mkdirSync(join(other, MARKER_FILE), { recursive: true })

    expect(await makeFolders(db, other, NOW)).toEqual({ reached: false, reason: 'no_marker' })
    expect(readdirSync(other)).toEqual([MARKER_FILE])
  })

  it('reaches the place through a link to it, and makes the folders in the place itself', async () => {
    const { db } = createTestDb()
    threeClients(db)
    const shortcut = join(scratch, 'a link to the place')
    symlinkSync(root, shortcut, 'junction')

    const run = reached(await makeFolders(db, shortcut, NOW))

    expect(run.made).toBe(3)
    expect(top()).toHaveLength(3)
  })
})

describe('nothing is ever renamed, moved or deleted', () => {
  it('leaves everything a person put in the place exactly where and as it was, pass after pass', async () => {
    const { db } = createTestDb()
    threeClients(db)
    addClient(db, { code: 'AB/1', name: 'Smith & Co' })
    addClient(db, { code: 'AB_1', name: 'Smith & Co' })
    const folders = [
      'CL0042 Harbour Bakery Ltd/Their own sub-folder',
      'CL0043 - Tideway (since 2018)/Accounts/2024',
      'CL0044 one',
      'CL0044 two/kept',
      'AB_1 Jones',
      'Templates/Letters',
      'Enquiries/E0007 Someone',
      '.scratch'
    ]
    for (const folder of folders) mkdirSync(join(root, ...folder.split('/')), { recursive: true })
    const files = [
      'CL0042 Harbour Bakery Ltd/Their own sub-folder/notes.txt',
      'CL0043 - Tideway (since 2018)/Accounts/2024/accounts.pdf',
      'CL0044 two/kept/passport scan.jpg',
      'AB_1 Jones/letter.docx',
      'Templates/Letters/engagement.docx',
      'loose file.txt'
    ]
    for (const file of files) writeFileSync(join(root, ...file.split('/')), `made-up content of ${file}`)
    const before = tree(root)

    await makeFolders(db, root, NOW)
    await makeFolders(db, root, LATER)
    await makeFolders(db, root, LATER_STILL)

    const after = tree(root)
    for (const [path, what] of before) expect(after.get(path), path).toBe(what)
    // What was added: the two folders made for the clients whose codes stand the same, and nothing else.
    const added = [...after.keys()].filter((path) => !before.has(path) && !path.includes('/'))
    expect(added.sort()).toEqual(['AB_1 Smith & Co', 'AB_1 Smith & Co (AB_1)'])
  })
})
