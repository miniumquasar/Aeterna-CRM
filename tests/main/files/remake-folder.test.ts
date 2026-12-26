/**
 * P11.18a: making a client's folder when a person asks (remakeFolder(),
 * src/main/files/folders.ts; 08 §5.1; docs/04_TRD.md §9.19).
 *
 * A pass doesn't make a folder again once it has gone, and a folder a pass
 * couldn't make waits for the next one. A person can ask. The same care as a
 * pass: a folder that is there after all is taken and nothing is made; where
 * the app can't tell which folder is the client's, or something has the
 * name, it says so in words and makes nothing. Every change to the record is
 * audited as the person's act, and a record that needs none is not written.
 *
 * Real folders in a scratch place; clients, codes and file names are made up.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConsoleLogger, createMemoryLogger, setAppLogger } from '@main/app/logger'
import { ensureFolderRow, folderOfClient, makeFolders, remakeFolder } from '@main/files/folders'
import { MARKER_FILE, newLocationId, writeMarker } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import { UserFacingError } from '@main/ipc/errors'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const LATER = new Date('2026-12-26T10:30:00.000Z')
const ASKED = new Date('2026-12-26T10:42:00.000Z')
const partner = actorFor('partner')
const staff = actorFor('staff')
const SUBS = SUB_FOLDERS.map((folder) => folder.name).sort()

const NOT_REACHED = 'The client folders can’t be reached just now. Check the drive or the network, then try again.'
const IN_THE_WAY = 'A file or a link already has the name this client’s folder would have. Move it or rename it, then try again.'
const NOT_MADE = 'The folder couldn’t be made. Check that this Windows or Mac account can save into the client folders and that the drive has room, then try again.'

type Db = ReturnType<typeof createTestDb>['db']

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
let logged: string[] = []

beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-remake-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
  await writeMarker(root, newLocationId())
  const memory = createMemoryLogger()
  logged = memory.lines
  setAppLogger(memory)
})

afterEach(() => {
  setAppLogger(createConsoleLogger())
  rmSync(scratch, { recursive: true, force: true })
})

const row = (db: Db, clientId: number): FolderRow => db.prepare('SELECT * FROM file_folders WHERE client_id = ?').get(clientId) as FolderRow
const audits = (db: Db, action = 'files.%'): AuditRow[] => db.prepare('SELECT * FROM audit_log WHERE action LIKE ? ORDER BY id').all(action) as AuditRow[]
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

/** What the call was refused with. */
async function refusal(call: Promise<unknown>): Promise<UserFacingError> {
  try {
    await call
  } catch (err) {
    if (err instanceof UserFacingError) return err
    throw err
  }
  throw new Error('The call was not refused.')
}

/** A practice whose three clients have their folders, made by a pass at NOW. */
async function practice(): Promise<{ db: Db; harbour: number; tideway: number; adeyemi: number }> {
  const { db } = createTestDb()
  const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
  const tideway = addClient(db, { code: 'CL0043', name: 'Tideway Marine LLP' })
  const adeyemi = addClient(db, { code: 'CL0044', name: 'Mr Oluwaseun Adeyemi' })
  await makeFolders(db, root, NOW)
  return { db, harbour, tideway, adeyemi }
}

describe('a folder that was made and has gone', () => {
  it('is made again when a person asks, with the sub-folders a new folder starts with', async () => {
    const { db, harbour } = await practice()
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    expect(top()).not.toContain('CL0042 Harbour Bakery Ltd')

    const folder = await remakeFolder(db, root, harbour, staff, ASKED)

    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS)
    expect(folder).toEqual({ id: row(db, harbour).id, clientId: harbour, folderName: 'CL0042 Harbour Bakery Ltd', madeAt: ASKED.toISOString(), seenAt: ASKED.toISOString(), missingSince: null })
    expect(row(db, harbour)).toMatchObject({ made_at: ASKED.toISOString(), seen_at: ASKED.toISOString(), missing_since: null, updated_at: ASKED.toISOString(), updated_by: staff.id })
  })

  it('is audited as the person’s act, on the client’s history, with when it was first made and when it went', async () => {
    const { db, harbour } = await practice()
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    const before = audits(db).length

    await remakeFolder(db, root, harbour, staff, ASKED)

    const added = audits(db).slice(before)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({
      actor_kind: 'user',
      actor_id: staff.id,
      action: 'files.folder.make',
      entity: 'file_folder',
      entity_id: String(row(db, harbour).id),
      client_id: harbour,
      summary: 'Made the client’s folder again, CL0042 Harbour Bakery Ltd'
    })
    expect(JSON.parse(added[0]!.before_json!)).toEqual({ madeAt: NOW.toISOString(), missingSince: LATER.toISOString() })
    expect(JSON.parse(added[0]!.after_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery Ltd' })
  })

  it('is made again without waiting for a pass to notice it has gone', async () => {
    const { db, harbour } = await practice()
    rmSync(join(root, 'CL0042 Harbour Bakery Ltd'), { recursive: true })

    await remakeFolder(db, root, harbour, partner, ASKED)

    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS)
    expect(row(db, harbour)).toMatchObject({ made_at: ASKED.toISOString(), missing_since: null, updated_by: partner.id })
    expect(audits(db, 'files.folder.make').map((a) => a.summary)).toEqual(['Made the client’s folder again, CL0042 Harbour Bakery Ltd'])
  })

  it('is there for the next pass, which makes nothing and marks nothing', async () => {
    const { db, harbour } = await practice()
    rmSync(join(root, 'CL0042 Harbour Bakery Ltd'), { recursive: true })
    await makeFolders(db, root, LATER)
    await remakeFolder(db, root, harbour, staff, ASKED)

    const run = await makeFolders(db, root, new Date('2026-12-26T11:30:00.000Z'))

    expect(run).toMatchObject({ reached: true, made: 0, adopted: 0, missing: 0, back: 0, problems: [] })
    expect(run.reached && run.present.map((folder) => folder.clientId)).toContain(harbour)
  })
})

describe('a folder a pass couldn’t make', () => {
  it('is made when a person asks, and audited as made, not made again', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    await makeFolders(db, root, NOW, { mkdir: refusing(() => 'EACCES') })
    expect(row(db, harbour).made_at).toBeNull()

    const folder = await remakeFolder(db, root, harbour, staff, ASKED)

    expect(folder).toMatchObject({ folderName: 'CL0042 Harbour Bakery Ltd', madeAt: ASKED.toISOString(), missingSince: null })
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS)
    const [entry, ...others] = audits(db, 'files.folder.make')
    expect(others).toEqual([])
    expect(entry).toMatchObject({ actor_id: staff.id, client_id: harbour, summary: 'Made the client’s folder CL0042 Harbour Bakery Ltd', before_json: null })
  })

  it('gets its record first when the client has none, both as the person’s', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const folder = await remakeFolder(db, root, harbour, partner, ASKED)

    expect(folder).toEqual(folderOfClient(db, harbour))
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS)
    expect(audits(db).map((a) => [a.action, a.actor_id, a.client_id])).toEqual([
      ['files.folder.record', partner.id, harbour],
      ['files.folder.make', partner.id, harbour]
    ])
  })

  it('is made under the record’s name, which the client’s later change of name doesn’t alter', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    ensureFolderRow(db, harbour, partner, NOW)
    db.prepare('UPDATE clients SET name = ? WHERE id = ?').run('Harbour Artisan Bakers Limited', harbour)

    await remakeFolder(db, root, harbour, staff, ASKED)

    expect(top()).toEqual(['CL0042 Harbour Bakery Ltd'])
  })

  it('counts as made when a sub-folder was refused, and the log says which code', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const folder = await remakeFolder(db, root, harbour, staff, ASKED, { mkdir: refusing((name) => (name === 'VAT' ? 'ENOSPC' : null)) })

    expect(folder.madeAt).toBe(ASKED.toISOString())
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(SUBS.filter((name) => name !== 'VAT'))
    expect(audits(db, 'files.folder.make')).toHaveLength(1)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('A client folder was made without every sub-folder.')
    expect(logged[0]).toContain('"code":"ENOSPC"')
  })
})

describe('a folder that is there after all', () => {
  it('is left exactly as it is, and nothing is written, when the record already says it is there', async () => {
    const { db, harbour } = await practice()
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'VAT', 'return Q3.pdf'), 'made-up return')
    const before = row(db, harbour)
    const audited = audits(db).length
    const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n

    const folder = await remakeFolder(db, root, harbour, staff, ASKED)

    expect(folder).toMatchObject({ folderName: 'CL0042 Harbour Bakery Ltd', madeAt: NOW.toISOString(), seenAt: NOW.toISOString(), missingSince: null })
    expect(row(db, harbour)).toEqual(before)
    expect(audits(db)).toHaveLength(audited)
    // Not one row written: a write with no audit entry is what the registry reports.
    expect((db.prepare('SELECT total_changes() AS n').get() as { n: number }).n).toBe(changes)
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'VAT', 'return Q3.pdf'), 'utf8')).toBe('made-up return')
  })

  it('is taken, not made, when a person put it back after a pass recorded it missing', async () => {
    const { db, harbour } = await practice()
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Payroll', 'P60s.pdf'), 'made-up P60s')
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(scratch, 'dragged out of the place'))
    await makeFolders(db, root, LATER)
    renameSync(join(scratch, 'dragged out of the place'), join(root, 'CL0042 Harbour Bakery Ltd'))
    const before = audits(db).length

    const folder = await remakeFolder(db, root, harbour, staff, ASKED)

    expect(folder).toMatchObject({ madeAt: NOW.toISOString(), seenAt: ASKED.toISOString(), missingSince: null })
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Payroll', 'P60s.pdf'), 'utf8')).toBe('made-up P60s')
    const added = audits(db).slice(before)
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ action: 'files.folder.find', actor_id: staff.id, client_id: harbour, summary: 'Found the client’s folder again, CL0042 Harbour Bakery Ltd', before_json: null })
    expect(row(db, harbour).updated_by).toBe(staff.id)
  })

  it('is adopted, with nothing added to it, when it was there before the app ever made one', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    mkdirSync(join(root, 'CL0042 Harbour Bakery Ltd', 'Year end 2025'), { recursive: true })

    const folder = await remakeFolder(db, root, harbour, partner, ASKED)

    expect(folder).toMatchObject({ folderName: 'CL0042 Harbour Bakery Ltd', madeAt: ASKED.toISOString() })
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual(['Year end 2025'])
    expect(audits(db).map((a) => [a.action, a.summary])).toEqual([
      ['files.folder.record', 'Named the client’s folder CL0042 Harbour Bakery Ltd'],
      ['files.folder.adopt', 'Took the folder CL0042 Harbour Bakery Ltd, already there, as the client’s folder']
    ])
  })

  it('is adopted under its own name when it is the one folder that starts with the client’s code', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    mkdirSync(join(root, 'CL0042 - Harbour (2019 onwards)'))

    const folder = await remakeFolder(db, root, harbour, partner, ASKED)

    expect(folder.folderName).toBe('CL0042 - Harbour (2019 onwards)')
    expect(top()).toEqual(['CL0042 - Harbour (2019 onwards)'])
    const entry = audits(db, 'files.folder.adopt')[0]!
    expect(entry).toMatchObject({ actor_id: partner.id, summary: 'Took the folder CL0042 - Harbour (2019 onwards), already there, as the client’s folder' })
    expect(JSON.parse(entry.before_json!)).toEqual({ folderName: 'CL0042 Harbour Bakery Ltd' })
  })

  it('is followed when a person renamed it, and no second folder is made', async () => {
    const { db, harbour } = await practice()
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 Harbour Bakery (ceased 2026)'))

    const folder = await remakeFolder(db, root, harbour, staff, ASKED)

    expect(folder).toMatchObject({ folderName: 'CL0042 Harbour Bakery (ceased 2026)', madeAt: NOW.toISOString(), seenAt: ASKED.toISOString() })
    expect(top()).toEqual(['CL0042 Harbour Bakery (ceased 2026)', 'CL0043 Tideway Marine LLP', 'CL0044 Mr Oluwaseun Adeyemi'])
    expect(audits(db, 'files.folder.follow').map((a) => [a.actor_id, a.summary])).toEqual([[staff.id, 'Found the client’s folder under a new name, CL0042 Harbour Bakery (ceased 2026)']])
    expect(audits(db, 'files.folder.make')).toEqual([])
  })

  it('is taken when another PC made it between the reading and the making', async () => {
    const { db, harbour } = await practice()
    rmSync(join(root, 'CL0042 Harbour Bakery Ltd'), { recursive: true })
    await makeFolders(db, root, LATER)
    const raced = refusing((name, path) => {
      if (name !== 'CL0042 Harbour Bakery Ltd') return null
      mkdirSync(path)
      return 'EEXIST'
    })

    const folder = await remakeFolder(db, root, harbour, staff, ASKED, { mkdir: raced })

    expect(folder).toMatchObject({ madeAt: NOW.toISOString(), seenAt: ASKED.toISOString(), missingSince: null })
    expect(inside('CL0042 Harbour Bakery Ltd')).toEqual([])
    expect(audits(db, 'files.folder.find')).toHaveLength(1)
    expect(audits(db, 'files.folder.make')).toEqual([])
  })
})

describe('what it won’t do', () => {
  it('is refused in words when the place can’t be reached, and writes nothing', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const refused = await refusal(remakeFolder(db, join(scratch, 'no such folder'), harbour, staff, ASKED))

    expect(refused).toMatchObject({ code: 'conflict', message: NOT_REACHED })
    expect(folderOfClient(db, harbour)).toBeNull()
    expect(audits(db)).toEqual([])
  })

  it('is refused the same way when an empty folder stands where the drive was, and makes nothing in it', async () => {
    const { db, harbour } = await practice()
    renameSync(root, join(scratch, 'the drive, unplugged'))
    mkdirSync(root)
    const before = row(db, harbour)

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED))

    expect(refused).toMatchObject({ code: 'conflict', message: NOT_REACHED })
    expect(readdirSync(root)).toEqual([])
    expect(row(db, harbour)).toEqual(before)
  })

  it('picks neither of two folders that start with the client’s code, and says what to do', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    mkdirSync(join(root, 'CL0042 Harbour (old)'))
    mkdirSync(join(root, 'CL0042 Harbour (new)'))

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED))

    expect(refused.code).toBe('conflict')
    expect(refused.message).toBe(
      'More than one folder in the client folders starts with CL0042, so AETERNA CRM can’t tell which is this client’s. Rename the others so that they don’t start with CL0042, then try again.'
    )
    expect(top()).toEqual(['CL0042 Harbour (new)', 'CL0042 Harbour (old)'])
    // Nothing is kept of the attempt: not even the record it would have made first.
    expect(folderOfClient(db, harbour)).toBeNull()
    expect(audits(db)).toEqual([])
  })

  it('doesn’t record a folder as missing for being unable to tell which it is', async () => {
    const { db, harbour } = await practice()
    renameSync(join(root, 'CL0042 Harbour Bakery Ltd'), join(root, 'CL0042 one'))
    mkdirSync(join(root, 'CL0042 two'))
    const before = row(db, harbour)

    await refusal(remakeFolder(db, root, harbour, staff, ASKED))

    expect(row(db, harbour)).toEqual(before)
  })

  it('leaves a file that has the folder’s name where it is, and says it is in the way', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    writeFileSync(join(root, 'CL0042 Harbour Bakery Ltd'), 'made-up: a file saved under the name')

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED))

    expect(refused).toMatchObject({ code: 'conflict', message: IN_THE_WAY })
    expect(readFileSync(join(root, 'CL0042 Harbour Bakery Ltd'), 'utf8')).toBe('made-up: a file saved under the name')
    expect(row(db, harbour).made_at).toBeNull()
    expect(audits(db, 'files.folder.make')).toEqual([])
  })

  it('says the same of a file that took the name between the reading and the making', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const raced = refusing((_name, path) => {
      writeFileSync(path, 'made-up: saved a moment ago')
      return 'EEXIST'
    })

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED, { mkdir: raced }))

    expect(refused).toMatchObject({ code: 'conflict', message: IN_THE_WAY })
    expect(row(db, harbour).made_at).toBeNull()
  })

  it('says the folder couldn’t be made when the disk refuses, with the system’s code in the log and nothing else', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED, { mkdir: refusing(() => 'EACCES') }))

    expect(refused).toMatchObject({ code: 'conflict', message: NOT_MADE })
    expect(top()).toEqual([])
    expect(row(db, harbour)).toMatchObject({ made_at: null, missing_since: null })
    expect(audits(db, 'files.folder.make')).toEqual([])
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('A client folder couldn’t be made when a person asked.')
    expect(logged[0]).toContain('"code":"EACCES"')
    for (const word of ['CL0042', 'Harbour', scratch, 'Client folders']) expect(logged[0], word).not.toContain(word)
  })

  it('says the place can’t be reached when it went between the reading and the making', async () => {
    const { db } = createTestDb()
    const harbour = addClient(db, { code: 'CL0042', name: 'Harbour Bakery Ltd' })
    const unplugged = refusing(() => {
      renameSync(root, join(scratch, 'the drive, unplugged'))
      return 'ENOENT'
    })

    const refused = await refusal(remakeFolder(db, root, harbour, staff, ASKED, { mkdir: unplugged }))

    expect(refused).toMatchObject({ code: 'conflict', message: NOT_REACHED })
    expect(row(db, harbour)).toMatchObject({ made_at: null, missing_since: null })
  })

  it('is not found for a client that isn’t there, and makes nothing', async () => {
    const { db } = await practice()

    const refused = await refusal(remakeFolder(db, root, 4_242, staff, ASKED))

    expect(refused).toMatchObject({ code: 'not_found', message: 'That client no longer exists.' })
    expect(top()).toHaveLength(3)
  })

  it('never puts the place’s path in the audit log, the log or its words', async () => {
    const { db, harbour, tideway } = await practice()
    rmSync(join(root, 'CL0042 Harbour Bakery Ltd'), { recursive: true })
    rmSync(join(root, 'CL0043 Tideway Marine LLP'), { recursive: true })
    await remakeFolder(db, root, harbour, staff, ASKED)
    const refused = await refusal(remakeFolder(db, root, tideway, staff, ASKED, { mkdir: refusing(() => 'EPERM') }))

    const audited = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    for (const text of [audited, logged.join('\n'), refused.message]) {
      expect(text).not.toContain(scratch)
      expect(text).not.toContain(join('Client folders', 'CL00'))
    }
  })
})
