/**
 * P11.24: the scan of the client folders (scanLocation(),
 * src/main/files/scan.ts; 08 §5.2; docs/04_TRD.md §9.19).
 *
 * A scan brings the index up to date with the disk and records the run: a
 * new file is recorded once its fingerprint is read, a renamed or moved file
 * keeps its record, a deleted one is shown as missing, and nothing is
 * rewritten when nothing changed. It reads files only for as long as its
 * budget allows, and never two scans at once.
 *
 * A real database and real files in a scratch place; clients, names and
 * content are made up. What the scan does when the place is not there, goes
 * away or can't be read is in scan-gone.test.ts.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashFile } from '@main/backup/crypto'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { KEEP_RUNS, scanLocation, type ScanDeps, type ScanOutcome, type ScanRequest } from '@main/files/scan'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const AN_HOUR_ON = new Date('2026-12-26T10:30:00.000Z')
const TWO_HOURS_ON = new Date('2026-12-26T11:30:00.000Z')
const NEXT_DAY = new Date('2026-12-27T10:31:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
const BIRCH = 'CL0042 Birchwood Dental LLP'

type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>

interface FileRow {
  id: number
  folder: string
  rel_path: string
  file_name: string
  size_bytes: number
  modified_at: string | null
  os_file_id: string | null
  sha256: string | null
  state: string
  missing_since: string | null
  source: string
  added_by: number | null
  last_seen_at: string | null
  updated_at: string
}

let scratch = ''
let root = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** A practice with two clients, whose folders are already in the place as its own would be. */
async function practice(): Promise<Db> {
  const { db } = createTestDb()
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
  mkdirSync(join(root, ALDER))
  mkdirSync(join(root, BIRCH))
  return db
}

const at = (folder: string, relPath: string): string => join(root, folder, ...relPath.split('/'))
const sha = (content: string): string => createHash('sha256').update(content).digest('hex')

/** Writes a made-up file into a client's folder. */
function put(folder: string, relPath: string, content = `made-up: ${relPath}`): void {
  mkdirSync(dirname(at(folder, relPath)), { recursive: true })
  writeFileSync(at(folder, relPath), content)
}

async function scan(db: Db, request: Partial<ScanRequest> = {}, now = NOW, deps: ScanDeps = {}): Promise<Ran> {
  const outcome = await scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000, ...request }, now, deps)
  if (!outcome.ran) throw new Error(`The scan didn’t run: ${outcome.reason}`)
  return outcome
}

/** A scan whose reads are written down, by file name. */
function watched(): { deps: ScanDeps; reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    deps: {
      hashFile: (path) => {
        reads.push(basename(path))
        return hashFile(path)
      }
    }
  }
}

const files = (db: Db): FileRow[] =>
  db.prepare('SELECT f.*, ff.folder_name AS folder FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id ORDER BY ff.folder_name, f.rel_path, f.id').all() as FileRow[]
const file = (db: Db, relPath: string): FileRow => {
  const found = files(db).filter((row) => row.rel_path === relPath)
  if (found.length !== 1) throw new Error(`${found.length} records at ${relPath}`)
  return found[0]
}
/** Each record, shortly: its folder, place and state. */
const shortly = (db: Db): string[] => files(db).map((row) => `${row.folder === ALDER ? 'Alder' : 'Birch'}: ${row.rel_path} (${row.state})`)
const counts = (run: Ran): Record<string, number> => {
  const { folders, files: found, added, changed, moved, missing, back, leftOver } = run
  return { folders, files: found, added, changed, moved, missing, back, leftOver }
}
const NOTHING = { added: 0, changed: 0, moved: 0, missing: 0, back: 0, leftOver: 0 }

describe('the first scan', () => {
  it('records each file it finds, with its fingerprint, as found in the folder', async () => {
    const db = await practice()
    put(ALDER, 'Accounts/Accounts 2026.pdf', 'made-up accounts')
    put(BIRCH, 'Payroll summary.pdf', 'made-up payroll')
    const when = new Date('2026-11-02T16:40:12.000Z')
    utimesSync(at(ALDER, 'Accounts/Accounts 2026.pdf'), when, when)
    const onDisk = statSync(at(ALDER, 'Accounts/Accounts 2026.pdf'), { bigint: true })

    const run = await scan(db)

    expect(counts(run)).toEqual({ ...NOTHING, folders: 2, files: 2, added: 2 })
    expect(run.complete).toBe(true)
    expect(run.problem).toBeNull()
    expect(file(db, 'Accounts/Accounts 2026.pdf')).toMatchObject({
      folder: ALDER,
      file_name: 'Accounts 2026.pdf',
      size_bytes: 'made-up accounts'.length,
      modified_at: '2026-11-02T16:40:12.000Z',
      os_file_id: `${onDisk.dev}:${onDisk.ino}`,
      sha256: sha('made-up accounts'),
      state: 'present',
      missing_since: null,
      source: 'folder',
      added_by: null,
      last_seen_at: NOW.toISOString(),
      updated_at: NOW.toISOString()
    })
    expect(file(db, 'Payroll summary.pdf')).toMatchObject({ folder: BIRCH, sha256: sha('made-up payroll'), state: 'present' })
  })

  it('makes a folder for a client that has none, and finds nothing in it', async () => {
    const { db } = createTestDb()
    const id = newLocationId()
    recordPracticeLocation(db, id, null, NOW)
    await writeMarker(root, id)
    addClient(db, { code: 'CL0050', name: 'Cedar Row Ltd' })

    const run = await scan(db)

    expect(counts(run)).toEqual({ ...NOTHING, folders: 1, files: 0 })
    expect(statSync(join(root, 'CL0050 Cedar Row Ltd')).isDirectory()).toBe(true)
    expect(files(db)).toEqual([])
  })

  it('records a file too large to read without a fingerprint, and doesn’t read it', async () => {
    const db = await practice()
    put(ALDER, 'Site survey.mov', '')
    truncateSync(at(ALDER, 'Site survey.mov'), 200 * 1024 * 1024 + 1)
    const { deps, reads } = watched()

    const run = await scan(db, {}, NOW, deps)

    expect(counts(run)).toMatchObject({ added: 1, leftOver: 0 })
    expect(run.complete).toBe(true)
    expect(file(db, 'Site survey.mov')).toMatchObject({ size_bytes: 200 * 1024 * 1024 + 1, sha256: null, state: 'present' })
    expect(reads).toEqual([])
  })

  it('writes nothing to the audit log: what it finds is the disk’s, not a person’s change', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const before = db.prepare('SELECT count(*) FROM audit_log').pluck().get()

    appendFileSync(at(ALDER, 'Accounts 2026.pdf'), ' and more')
    put(ALDER, 'New letter.pdf')
    put(BIRCH, 'To go.pdf')
    await scan(db, {}, AN_HOUR_ON)
    rmSync(at(BIRCH, 'To go.pdf'))
    const last = await scan(db, {}, TWO_HOURS_ON)

    expect(counts(last)).toMatchObject({ missing: 1 })
    expect(db.prepare('SELECT count(*) FROM audit_log').pluck().get()).toBe(before)
  })
})

describe('a scan after nothing changed', () => {
  it('writes nothing to the index, and reads no file', async () => {
    const db = await practice()
    put(ALDER, 'Accounts/Accounts 2026.pdf')
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    const before = files(db)
    const { deps, reads } = watched()

    const run = await scan(db, {}, AN_HOUR_ON, deps)

    expect(counts(run)).toEqual({ ...NOTHING, folders: 2, files: 2 })
    expect(run.complete).toBe(true)
    expect(files(db)).toEqual(before)
    expect(reads).toEqual([])
  })

  it('writes the sighting again once it is a day old, and nothing else of the record', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const before = file(db, 'Accounts 2026.pdf')

    await scan(db, {}, NEXT_DAY)

    expect(file(db, 'Accounts 2026.pdf')).toEqual({ ...before, last_seen_at: NEXT_DAY.toISOString(), updated_at: NEXT_DAY.toISOString() })
  })

  it('takes the file’s ID for a record that has none', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const id = file(db, 'Accounts 2026.pdf').os_file_id
    db.prepare('UPDATE client_files SET os_file_id = NULL').run()

    await scan(db, {}, AN_HOUR_ON)

    expect(id).not.toBeNull()
    expect(file(db, 'Accounts 2026.pdf').os_file_id).toBe(id)
  })

  it('reads the content of a record an earlier run left without a fingerprint', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf', 'made-up accounts')
    await scan(db)
    db.prepare('UPDATE client_files SET sha256 = NULL').run()

    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject(NOTHING)
    expect(file(db, 'Accounts 2026.pdf').sha256).toBe(sha('made-up accounts'))
  })
})

describe('what a person did in File Explorer or Finder between two scans', () => {
  it('edited a file: the record is changed, and its content read again', async () => {
    const db = await practice()
    put(ALDER, 'Budget.xlsx', 'made-up budget')
    await scan(db)
    const before = file(db, 'Budget.xlsx')

    appendFileSync(at(ALDER, 'Budget.xlsx'), ', with another line')
    const later = new Date('2026-12-26T10:05:00.000Z')
    utimesSync(at(ALDER, 'Budget.xlsx'), later, later)
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, changed: 1 })
    expect(run.complete).toBe(true)
    expect(file(db, 'Budget.xlsx')).toMatchObject({
      id: before.id,
      size_bytes: 'made-up budget, with another line'.length,
      modified_at: later.toISOString(),
      sha256: sha('made-up budget, with another line'),
      state: 'present'
    })
  })

  it('renamed a file: the record keeps its id and takes the new name, with nothing read', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const before = file(db, 'Accounts 2026.pdf')
    const { deps, reads } = watched()

    renameSync(at(ALDER, 'Accounts 2026.pdf'), at(ALDER, 'Accounts 2026 (signed).pdf'))
    const run = await scan(db, {}, AN_HOUR_ON, deps)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 1 })
    expect(file(db, 'Accounts 2026 (signed).pdf')).toMatchObject({ id: before.id, file_name: 'Accounts 2026 (signed).pdf', sha256: before.sha256, state: 'present' })
    expect(files(db)).toHaveLength(1)
    expect(reads).toEqual([])
  })

  it('moved a file to another sub-folder, and another to another client’s folder', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Payroll summary.pdf')
    await scan(db)
    const ids = [file(db, 'Accounts 2026.pdf').id, file(db, 'Payroll summary.pdf').id]

    mkdirSync(at(ALDER, 'Accounts/2026'), { recursive: true })
    renameSync(at(ALDER, 'Accounts 2026.pdf'), at(ALDER, 'Accounts/2026/Accounts 2026.pdf'))
    renameSync(at(ALDER, 'Payroll summary.pdf'), at(BIRCH, 'Payroll summary.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 2 })
    expect(shortly(db)).toEqual(['Alder: Accounts/2026/Accounts 2026.pdf (present)', 'Birch: Payroll summary.pdf (present)'])
    expect([file(db, 'Accounts/2026/Accounts 2026.pdf').id, file(db, 'Payroll summary.pdf').id]).toEqual(ids)
  })

  it('deleted a file: the record is missing from then, and nothing of it is erased', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Kept.pdf')
    await scan(db)
    const before = file(db, 'Accounts 2026.pdf')

    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)
    const again = await scan(db, {}, TWO_HOURS_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, files: 1, missing: 1 })
    expect(counts(again)).toMatchObject(NOTHING)
    // The time it was first not found is kept by the scans that follow.
    expect(file(db, 'Accounts 2026.pdf')).toEqual({ ...before, state: 'missing', missing_since: AN_HOUR_ON.toISOString(), updated_at: AN_HOUR_ON.toISOString() })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (missing)', 'Alder: Kept.pdf (present)'])
  })

  it('put a deleted file back: where it was, and somewhere else', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf', 'made-up accounts')
    put(ALDER, 'Engagement letter.pdf', 'made-up letter')
    await scan(db)
    const ids = [file(db, 'Accounts 2026.pdf').id, file(db, 'Engagement letter.pdf').id]
    const elsewhere = join(scratch, 'Recycle bin')
    mkdirSync(elsewhere)
    renameSync(at(ALDER, 'Accounts 2026.pdf'), join(elsewhere, 'a'))
    rmSync(at(ALDER, 'Engagement letter.pdf'))
    expect(counts(await scan(db, {}, AN_HOUR_ON))).toMatchObject({ ...NOTHING, missing: 2 })

    // One comes back from the bin as it was; the other is saved again from an e-mail, a new file with the old content, in another place.
    renameSync(join(elsewhere, 'a'), at(ALDER, 'Accounts 2026.pdf'))
    put(ALDER, 'Letters/Engagement letter.pdf', 'made-up letter')
    const run = await scan(db, {}, TWO_HOURS_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, back: 2 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)', 'Alder: Letters/Engagement letter.pdf (present)'])
    expect([file(db, 'Accounts 2026.pdf').id, file(db, 'Letters/Engagement letter.pdf').id]).toEqual(ids)
    expect(file(db, 'Accounts 2026.pdf')).toMatchObject({ missing_since: null, last_seen_at: TWO_HOURS_ON.toISOString() })
  })

  it('copied a file: the copy is a new record, and the original keeps its own', async () => {
    const db = await practice()
    put(ALDER, 'Engagement letter.pdf', 'made-up letter')
    await scan(db)
    const original = file(db, 'Engagement letter.pdf')

    copyFileSync(at(ALDER, 'Engagement letter.pdf'), at(ALDER, 'Engagement letter - Copy.pdf'))
    copyFileSync(at(ALDER, 'Engagement letter.pdf'), at(BIRCH, 'Engagement letter.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, added: 2 })
    expect(shortly(db)).toEqual(['Alder: Engagement letter - Copy.pdf (present)', 'Alder: Engagement letter.pdf (present)', 'Birch: Engagement letter.pdf (present)'])
    expect(files(db).filter((row) => row.id === original.id)).toEqual([original])
    expect(new Set(files(db).map((row) => row.sha256))).toEqual(new Set([sha('made-up letter')]))
  })

  it('renamed and edited a file between two scans: one record missing and one new', async () => {
    const db = await practice()
    put(ALDER, 'Draft.docx', 'made-up draft')
    await scan(db)

    renameSync(at(ALDER, 'Draft.docx'), at(ALDER, 'Final.docx'))
    appendFileSync(at(ALDER, 'Final.docx'), ', finished')
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, added: 1, missing: 1 })
    expect(shortly(db)).toEqual(['Alder: Draft.docx (missing)', 'Alder: Final.docx (present)'])
  })

  it('renamed one file onto the name of a deleted one: the deleted one is missing, and the other keeps its record', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf', 'made-up first draft')
    put(ALDER, 'Accounts 2026 (final).pdf', 'made-up final accounts')
    await scan(db)
    const draft = file(db, 'Accounts 2026.pdf').id
    const final = file(db, 'Accounts 2026 (final).pdf').id

    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    renameSync(at(ALDER, 'Accounts 2026 (final).pdf'), at(ALDER, 'Accounts 2026.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 1, missing: 1 })
    const byState = files(db).sort((x, y) => x.state.localeCompare(y.state))
    expect(byState.map((row) => [row.id, row.rel_path, row.state, row.sha256])).toEqual([
      [draft, 'Accounts 2026.pdf', 'missing', sha('made-up first draft')],
      [final, 'Accounts 2026.pdf', 'present', sha('made-up final accounts')]
    ])
  })

  it('swapped the names of two files: each record goes with its own file', async () => {
    const db = await practice()
    put(ALDER, 'a.pdf', 'made-up content of a')
    put(ALDER, 'b.pdf', 'made-up content of b, which is longer')
    await scan(db)
    const [a, b] = [file(db, 'a.pdf').id, file(db, 'b.pdf').id]

    renameSync(at(ALDER, 'a.pdf'), at(ALDER, 'aside'))
    renameSync(at(ALDER, 'b.pdf'), at(ALDER, 'a.pdf'))
    renameSync(at(ALDER, 'aside'), at(ALDER, 'b.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 2 })
    expect(run.problem).toBeNull()
    expect(files(db).map((row) => [row.id, row.rel_path, row.state, row.sha256, row.missing_since])).toEqual([
      [b, 'a.pdf', 'present', sha('made-up content of b, which is longer'), null],
      [a, 'b.pdf', 'present', sha('made-up content of a'), null]
    ])
  })

  it('passed three names round in a ring, with a fourth file moved into the place one of them left', async () => {
    const db = await practice()
    for (const name of ['a', 'b', 'c', 'd']) put(ALDER, `${name}.pdf`, `made-up content of ${name}${'!'.repeat(name.charCodeAt(0) - 96)}`)
    await scan(db)
    const id = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [name, file(db, `${name}.pdf`).id]))

    // a → b, b → c, c → elsewhere, and d → a.
    renameSync(at(ALDER, 'c.pdf'), at(ALDER, 'c moved.pdf'))
    renameSync(at(ALDER, 'b.pdf'), at(ALDER, 'c.pdf'))
    renameSync(at(ALDER, 'a.pdf'), at(ALDER, 'b.pdf'))
    renameSync(at(ALDER, 'd.pdf'), at(ALDER, 'a.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 4 })
    expect(Object.fromEntries(files(db).map((row) => [row.rel_path, row.id]))).toEqual({ 'a.pdf': id.d, 'b.pdf': id.a, 'c.pdf': id.b, 'c moved.pdf': id.c })
    expect(files(db).every((row) => row.state === 'present')).toBe(true)
  })

  it('turned a ring of three names: every record ends at its file’s new name, and none is left missing', async () => {
    const db = await practice()
    for (const name of ['a', 'b', 'c']) put(ALDER, `${name}.pdf`, `made-up content of ${name}${'!'.repeat(name.charCodeAt(0) - 96)}`)
    await scan(db)
    const id = Object.fromEntries(['a', 'b', 'c'].map((name) => [name, file(db, `${name}.pdf`).id]))

    // a → b, b → c, c → a.
    renameSync(at(ALDER, 'c.pdf'), at(ALDER, 'aside'))
    renameSync(at(ALDER, 'b.pdf'), at(ALDER, 'c.pdf'))
    renameSync(at(ALDER, 'a.pdf'), at(ALDER, 'b.pdf'))
    renameSync(at(ALDER, 'aside'), at(ALDER, 'a.pdf'))
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 3 })
    expect(run.complete).toBe(true)
    expect(Object.fromEntries(files(db).map((row) => [row.rel_path, row.id]))).toEqual({ 'a.pdf': id.c, 'b.pdf': id.a, 'c.pdf': id.b })
    expect(files(db).map((row) => [row.state, row.missing_since])).toEqual(Array(3).fill(['present', null]))
  })

  it('deleted a whole client folder: the folder is recorded as missing, and its files’ records are left as they are', async () => {
    const db = await practice()
    put(BIRCH, 'Payroll summary.pdf')
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const before = files(db)

    rmSync(join(root, BIRCH), { recursive: true })
    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toEqual({ ...NOTHING, folders: 1, files: 1 })
    expect(files(db)).toEqual(before)
    expect(db.prepare('SELECT missing_since FROM file_folders WHERE folder_name = ?').pluck().get(BIRCH)).toBe(AN_HOUR_ON.toISOString())
  })
})

describe('reading within the budget', () => {
  /** A clock that moves on a hundred milliseconds with every file read. */
  function slowReads(): ScanDeps {
    let elapsed = 0
    return {
      monotonicMs: () => elapsed,
      hashFile: async (path) => {
        elapsed += 100
        return hashFile(path)
      }
    }
  }

  it('records the files it had time to read, leaves the rest, and says the run is not complete', async () => {
    const db = await practice()
    for (let n = 1; n <= 8; n++) put(ALDER, `Document ${n}.pdf`)

    const run = await scan(db, { budgetMs: 250 }, NOW, slowReads())

    expect(counts(run)).toEqual({ ...NOTHING, folders: 2, files: 8, added: 3, leftOver: 5 })
    expect(run.complete).toBe(false)
    expect(run.problem).toBeNull()
    expect(shortly(db)).toEqual(['Alder: Document 1.pdf (present)', 'Alder: Document 2.pdf (present)', 'Alder: Document 3.pdf (present)'])
  })

  it('carries on where it stopped at the next run', async () => {
    const db = await practice()
    for (let n = 1; n <= 8; n++) put(ALDER, `Document ${n}.pdf`)
    await scan(db, { budgetMs: 250 }, NOW, slowReads())

    const second = await scan(db, { budgetMs: 250 }, AN_HOUR_ON, slowReads())
    const third = await scan(db, { budgetMs: 250 }, TWO_HOURS_ON, slowReads())

    expect(counts(second)).toMatchObject({ added: 3, leftOver: 2 })
    expect(counts(third)).toMatchObject({ added: 2, leftOver: 0 })
    expect(third.complete).toBe(true)
    expect(files(db)).toHaveLength(8)
  })

  it('reads nothing with no time to read in, and still records what needs no read', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'To delete.pdf')
    await scan(db)
    renameSync(at(ALDER, 'Accounts 2026.pdf'), at(ALDER, 'Renamed.pdf'))
    rmSync(at(ALDER, 'To delete.pdf'))
    put(ALDER, 'New.pdf')
    const { deps, reads } = watched()

    const run = await scan(db, { budgetMs: 0 }, AN_HOUR_ON, deps)

    expect(counts(run)).toMatchObject({ ...NOTHING, moved: 1, missing: 1, leftOver: 1 })
    expect(run.complete).toBe(false)
    expect(reads).toEqual([])
    expect(shortly(db)).toEqual(['Alder: Renamed.pdf (present)', 'Alder: To delete.pdf (missing)'])
  })

  it('reads new files before the content of changed ones, and counts a changed one it didn’t reach', async () => {
    const db = await practice()
    put(ALDER, 'Budget.xlsx', 'made-up budget')
    await scan(db)
    appendFileSync(at(ALDER, 'Budget.xlsx'), ', edited')
    put(ALDER, 'New 1.pdf')
    put(ALDER, 'New 2.pdf')

    const run = await scan(db, { budgetMs: 150 }, AN_HOUR_ON, slowReads())

    expect(counts(run)).toMatchObject({ ...NOTHING, changed: 1, added: 2, leftOver: 1 })
    expect(run.complete).toBe(false)
    expect(file(db, 'Budget.xlsx').sha256).toBeNull()
  })

  it('holds a record back from missing while a file it could be is unread, and settles it once read', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf', 'made-up accounts')
    put(ALDER, 'Engagement letter.pdf', 'made-up letter, a little longer')
    await scan(db)
    const ids = [file(db, 'Accounts 2026.pdf').id, file(db, 'Engagement letter.pdf').id]
    // Each saved again as a new file under another name, and the old one deleted: only the content says it is the same.
    put(ALDER, 'Accounts 2026 (signed).pdf', 'made-up accounts')
    put(ALDER, 'Engagement letter (signed).pdf', 'made-up letter, a little longer')
    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    rmSync(at(ALDER, 'Engagement letter.pdf'))

    const first = await scan(db, { budgetMs: 100 }, AN_HOUR_ON, slowReads())
    expect(counts(first)).toMatchObject({ ...NOTHING, moved: 1, leftOver: 1 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026 (signed).pdf (present)', 'Alder: Engagement letter.pdf (present)'])

    const second = await scan(db, {}, TWO_HOURS_ON)
    expect(counts(second)).toMatchObject({ ...NOTHING, moved: 1 })
    expect(files(db).map((row) => [row.id, row.rel_path, row.state])).toEqual([
      [ids[0], 'Accounts 2026 (signed).pdf', 'present'],
      [ids[1], 'Engagement letter (signed).pdf', 'present']
    ])
  })

  it('doesn’t read again a changed file that is too large to read', async () => {
    const db = await practice()
    put(ALDER, 'Site survey.mov', '')
    truncateSync(at(ALDER, 'Site survey.mov'), 200 * 1024 * 1024 + 1)
    await scan(db)
    const { deps, reads } = watched()

    truncateSync(at(ALDER, 'Site survey.mov'), 200 * 1024 * 1024 + 2)
    const run = await scan(db, {}, AN_HOUR_ON, deps)

    expect(counts(run)).toMatchObject({ ...NOTHING, changed: 1 })
    expect(run.complete).toBe(true)
    expect(reads).toEqual([])
    expect(file(db, 'Site survey.mov')).toMatchObject({ size_bytes: 200 * 1024 * 1024 + 2, sha256: null })
  })

  it('records a long run of new files in parts, as it reads them', async () => {
    const db = await practice()
    for (let n = 1; n <= 130; n++) put(ALDER, `Year ${n % 3}/Document ${String(n).padStart(3, '0')}.pdf`)

    const run = await scan(db)

    expect(counts(run)).toEqual({ ...NOTHING, folders: 2, files: 130, added: 130 })
    expect(run.complete).toBe(true)
    expect(files(db)).toHaveLength(130)
    expect(files(db).every((row) => row.sha256 === sha(`made-up: ${row.rel_path}`))).toBe(true)
  })
})

describe('a large folder', () => {
  it('is recorded and, when it is emptied, marked missing in parts, giving way between them', async () => {
    const db = await practice()
    for (let n = 1; n <= 2_100; n++) put(ALDER, `Year ${n % 9}/Document ${n}.pdf`, `made-up ${n}`)
    let turns = 0
    const ticking = setInterval(() => turns++, 1)

    const first = await scan(db)
    rmSync(join(root, ALDER), { recursive: true })
    mkdirSync(join(root, ALDER))
    const second = await scan(db, {}, AN_HOUR_ON)
    clearInterval(ticking)

    expect(counts(first)).toEqual({ ...NOTHING, folders: 2, files: 2_100, added: 2_100 })
    expect(counts(second)).toEqual({ ...NOTHING, folders: 2, files: 0, missing: 2_100 })
    expect(db.prepare("SELECT count(*) FROM client_files WHERE state = 'missing' AND missing_since = ?").pluck().get(AN_HOUR_ON.toISOString())).toBe(2_100)
    // Other work was let in while the two scans ran.
    expect(turns).toBeGreaterThan(10)
  })

  it('reads again, in parts, the content of many records left without a fingerprint', async () => {
    const db = await practice()
    for (let n = 1; n <= 60; n++) put(BIRCH, `Document ${n}.pdf`, `made-up ${n}`)
    await scan(db)
    db.prepare('UPDATE client_files SET sha256 = NULL').run()

    const run = await scan(db, {}, AN_HOUR_ON)

    expect(counts(run)).toMatchObject(NOTHING)
    expect(run.complete).toBe(true)
    expect(db.prepare('SELECT count(*) FROM client_files WHERE sha256 IS NULL').pluck().get()).toBe(0)
  })
})

describe('the run’s record', () => {
  interface RunRow {
    id: number
    cause: string
    started_at: string
    finished_at: string | null
    complete: number
    folders: number
    files: number
    added: number
    changed: number
    moved: number
    missing: number
    back: number
    left_over: number
    problem: string | null
    pc_name: string | null
    started_by: number | null
  }
  const runs = (db: Db): RunRow[] => db.prepare('SELECT * FROM file_scans ORDER BY id').all() as RunRow[]

  it('says why it ran, when, on which PC, what it found and that it finished', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Engagement letter.pdf')

    const run = await scan(db, { cause: 'startup' }, NOW, { pcName: 'FRONT-DESK' })

    const found = { folders: 2, files: 2, added: 2, changed: 0, moved: 0, missing: 0, back: 0, left_over: 0 }
    expect(runs(db)).toEqual([expect.objectContaining({ id: run.scanId, cause: 'startup', started_at: NOW.toISOString(), complete: 1, ...found, problem: null, pc_name: 'FRONT-DESK', started_by: null })])
    expect(runs(db)[0].finished_at).not.toBeNull()
    expect(String(runs(db)[0].finished_at) >= NOW.toISOString()).toBe(true)
  })

  it('names who pressed Scan now, and nobody for a job’s run', async () => {
    const db = await practice()
    const manager = actorFor('manager')

    await scan(db, { cause: 'manual', startedBy: manager.id })
    await scan(db, { cause: 'hourly', startedBy: manager.id }, AN_HOUR_ON)

    expect(runs(db).map((row) => [row.cause, row.started_by])).toEqual([
      ['manual', manager.id],
      ['hourly', null]
    ])
  })

  it(`keeps the newest ${KEEP_RUNS} runs`, async () => {
    const db = await practice()
    const old = db.prepare("INSERT INTO file_scans (cause, started_at, finished_at, complete) VALUES ('hourly', ?, ?, 1)")
    for (let hour = 0; hour < KEEP_RUNS + 5; hour++) {
      const when = new Date(Date.UTC(2026, 10, 1, hour)).toISOString()
      old.run(when, when)
    }

    const run = await scan(db)

    expect(runs(db)).toHaveLength(KEEP_RUNS)
    expect(runs(db).at(-1)?.id).toBe(run.scanId)
    // The six oldest went: five to make room, and one for this run.
    expect(runs(db)[0].started_at).toBe(new Date(Date.UTC(2026, 10, 1, 6)).toISOString())
  })

  it('names no client, no file and no path', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)

    const text = JSON.stringify(runs(db))
    for (const word of ['Alder', 'CL0041', 'Accounts 2026', scratch]) expect(text).not.toContain(word)
  })
})

describe('one scan at a time', () => {
  it('makes a second scan wait for the first', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    let letGo: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      letGo = resolve
    })
    const order: string[] = []
    const held: ScanDeps = {
      hashFile: async (path) => {
        order.push('first is reading')
        await gate
        return hashFile(path)
      }
    }

    const first = scanLocation(db, root, { cause: 'startup', budgetMs: 60_000 }, NOW, held).then((outcome) => {
      order.push('first ended')
      return outcome
    })
    const second = scanLocation(db, root, { cause: 'manual', budgetMs: 60_000 }, AN_HOUR_ON).then((outcome) => {
      order.push('second ended')
      return outcome
    })
    // Long enough for the first to reach its read, and for the second to have started if nothing held it.
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(order).toEqual(['first is reading'])
    expect(db.prepare('SELECT count(*) FROM file_scans').pluck().get()).toBe(1)

    letGo()
    const outcomes = await Promise.all([first, second])

    expect(order).toEqual(['first is reading', 'first ended', 'second ended'])
    expect(outcomes.map((outcome) => outcome.ran && outcome.added)).toEqual([1, 0])
  })

  it('runs the next scan after one that stopped on an error, and says in the run’s record that it stopped', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    let calls = 0
    const broken: ScanDeps = {
      monotonicMs: () => {
        if (++calls > 2) throw new Error('made-up fault')
        return 0
      }
    }

    await expect(scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000 }, NOW, broken)).rejects.toThrow('made-up fault')
    const next = await scan(db, {}, AN_HOUR_ON)

    expect(counts(next)).toMatchObject({ added: 1 })
    expect(db.prepare('SELECT finished_at, complete, problem FROM file_scans ORDER BY id').all()).toEqual([
      { finished_at: null, complete: 0, problem: 'The scan stopped on an error.' },
      expect.objectContaining({ complete: 1, problem: null })
    ])
  })
})
