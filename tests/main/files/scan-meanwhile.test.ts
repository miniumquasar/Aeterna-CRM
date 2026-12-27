/**
 * P11.43b: a scan asks the disk again before it believes its own walk
 * against a record (scanLocation(), src/main/files/scan.ts;
 * docs/04_TRD.md §9.19, "The scan").
 *
 * The app adds, renames and moves files while a scan is walking, on this PC
 * and on others, and a folder's records are read after the folder was
 * walked. A record written in between is not called missing, and is not
 * moved back to where the walk saw its file. A file that has gone is still
 * called missing, and so is a record whose place another file has under
 * another spelling of its name.
 *
 * A real database and real files in a scratch place. What the app does
 * meanwhile is done as the app does it: the file on the disk first, then its
 * record through the index. Clients, names and content are made up.
 */
import type * as FsPromises from 'node:fs/promises'
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fileIdOf } from '@main/files/file-id'
import { fileIndex, type FileFacts } from '@main/files/index-store'
import { newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanDeps, type ScanOutcome, type ScanRequest } from '@main/files/scan'
import { modifiedInstant } from '@main/files/walk'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

/**
 * Switches on the disk the scan asks again. `folds` makes a name found
 * however its letters' case is written, as on a Windows or a Mac disk: the
 * disk the tests run on tells 'a.pdf' from 'A.pdf'. `silent` is a file name
 * the disk gives no answer for.
 */
const disk = vi.hoisted(() => ({ folds: false, silent: '' }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const path = await import('node:path')
  const lstat = (async (...args: Parameters<typeof real.lstat>) => {
    const [asked, options] = args
    if (disk.silent !== '' && path.basename(String(asked)) === disk.silent) throw Object.assign(new Error('made-up fault'), { code: 'EIO' })
    try {
      return await real.lstat(...args)
    } catch (err) {
      if (!disk.folds) throw err
      const wanted = path.basename(String(asked)).toLowerCase()
      const spelled = (await real.readdir(path.dirname(String(asked)))).find((name) => name.toLowerCase() === wanted)
      if (spelled === undefined) throw err
      return real.lstat(path.join(path.dirname(String(asked)), spelled), options)
    }
  }) as typeof real.lstat
  return { ...real, lstat }
})

const NOW = new Date('2026-12-27T09:30:00.000Z')
const AN_HOUR_ON = new Date('2026-12-27T10:30:00.000Z')
const TWO_HOURS_ON = new Date('2026-12-27T11:30:00.000Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
/** The file each folder's walk looks at last: what happens then, happens after the walk has seen every other file there. */
const LAST = 'zz walked last.pdf'
const staff = actorFor('staff')

type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>
interface FileRow {
  id: number
  folder: string
  rel_path: string
  state: string
  source: string
  added_by: number | null
  sha256: string | null
}

let scratch = ''
let root = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-meanwhile-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})

afterEach(() => {
  disk.folds = false
  disk.silent = ''
  rmSync(scratch, { recursive: true, force: true })
})

/** A practice with two clients, whose folders are in the place, each with the file its walk looks at last. */
async function practice(): Promise<Db> {
  const { db } = createTestDb()
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd' })
  addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd' })
  for (const folder of [ALDER, BIRCH]) put(folder, `General/${LAST}`)
  return db
}

const at = (folder: string, relPath: string): string => join(root, folder, ...relPath.split('/'))
function put(folder: string, relPath: string, content = `made-up: ${relPath}`): void {
  mkdirSync(dirname(at(folder, relPath)), { recursive: true })
  writeFileSync(at(folder, relPath), content)
}
const factsOf = (folder: string, relPath: string): FileFacts => {
  const stats = lstatSync(at(folder, relPath), { bigint: true })
  return { size: Number(stats.size), modifiedAt: modifiedInstant(stats.mtimeNs), fileId: fileIdOf(stats) }
}
const folderId = (db: Db, folder: string): number => Number(db.prepare('SELECT id FROM file_folders WHERE folder_name = ?').pluck().get(folder))

async function scan(db: Db, now = NOW, deps: ScanDeps = {}, request: Partial<ScanRequest> = {}): Promise<Ran> {
  const outcome = await scanLocation(db, root, { cause: 'hourly', budgetMs: 60_000, ...request }, now, deps)
  if (!outcome.ran) throw new Error(`The scan didn’t run: ${outcome.reason}`)
  return outcome
}

/** A scan during which something happens once: when the walk of `folder` has looked at the last file there. */
function meanwhile(folder: string, act: () => void): { deps: ScanDeps; happened: () => boolean } {
  let done = false
  return {
    happened: () => done,
    deps: {
      walk: {
        lstat: async (path) => {
          const stats = await lstat(path, { bigint: true })
          if (!done && path === at(folder, `General/${LAST}`)) {
            done = true
            act()
          }
          return stats
        }
      }
    }
  }
}

const files = (db: Db): FileRow[] =>
  db.prepare('SELECT f.id, ff.folder_name AS folder, f.rel_path, f.state, f.source, f.added_by, f.sha256 FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id ORDER BY ff.folder_name, f.rel_path, f.id').all() as FileRow[]
/** The records but the walked-last files': [folder, place, state]. */
const others = (db: Db): unknown[] => files(db).filter((row) => basename(row.rel_path) !== LAST).map((row) => [row.folder, row.rel_path, row.state])
const idOf = (db: Db, relPath: string): number => (files(db).find((row) => row.rel_path === relPath) as FileRow).id
const wrote = (run: Ran): unknown => ({ added: run.added, changed: run.changed, moved: run.moved, missing: run.missing, back: run.back })
const NOTHING = { added: 0, changed: 0, moved: 0, missing: 0, back: 0 }

describe('a file the app adds while a scan is walking', () => {
  it('is not called missing, and the next scan finds it where its record says', async () => {
    const db = await practice()
    await scan(db)
    const during = meanwhile(ALDER, () => {
      // As addFiles() does: the file, then its record, with nothing waited for in between.
      put(ALDER, 'General/Added by the app.pdf', 'added while the scan walked')
      fileIndex(db, staff.id).insertAdded({ folderId: folderId(db, ALDER), relPath: 'General/Added by the app.pdf' }, factsOf(ALDER, 'General/Added by the app.pdf'), 'ab'.repeat(32), 'app', AN_HOUR_ON)
    })

    const run = await scan(db, AN_HOUR_ON, during.deps)
    expect(during.happened()).toBe(true)
    expect(wrote(run)).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/Added by the app.pdf', 'present']])
    expect(files(db).find((row) => row.rel_path === 'General/Added by the app.pdf')).toMatchObject({ source: 'app', added_by: staff.id, sha256: 'ab'.repeat(32) })

    const next = await scan(db, TWO_HOURS_ON)
    expect(wrote(next)).toEqual(NOTHING)
    expect(next.files).toBe(3)
    expect(others(db)).toEqual([[ALDER, 'General/Added by the app.pdf', 'present']])
  })
})

describe('a file the app renames or moves while a scan is walking', () => {
  it('keeps the place its record was given, and is not moved back to where the walk saw it', async () => {
    const db = await practice()
    put(ALDER, 'General/Old name.pdf')
    await scan(db)
    const id = idOf(db, 'General/Old name.pdf')
    const during = meanwhile(ALDER, () => {
      // As updateFile() does: the rename, then the record.
      renameSync(at(ALDER, 'General/Old name.pdf'), at(ALDER, 'General/New name.pdf'))
      fileIndex(db, staff.id).markMoved(id, { folderId: folderId(db, ALDER), relPath: 'General/New name.pdf' }, factsOf(ALDER, 'General/New name.pdf'), AN_HOUR_ON)
    })

    const run = await scan(db, AN_HOUR_ON, during.deps)
    expect(during.happened()).toBe(true)
    expect(wrote(run)).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/New name.pdf', 'present']])
    expect(idOf(db, 'General/New name.pdf')).toBe(id)

    expect(wrote(await scan(db, TWO_HOURS_ON))).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/New name.pdf', 'present']])
  })

  it('stays in the other client’s folder it was moved to, though that folder was walked before the move', async () => {
    const db = await practice()
    put(BIRCH, 'General/Misfiled.pdf')
    await scan(db)
    const id = idOf(db, 'General/Misfiled.pdf')
    // Alder's folder is walked first; the file leaves Birch's while Birch's is being walked.
    const during = meanwhile(BIRCH, () => {
      renameSync(at(BIRCH, 'General/Misfiled.pdf'), at(ALDER, 'General/Misfiled.pdf'))
      fileIndex(db, staff.id).markMoved(id, { folderId: folderId(db, ALDER), relPath: 'General/Misfiled.pdf' }, factsOf(ALDER, 'General/Misfiled.pdf'), AN_HOUR_ON)
    })

    const run = await scan(db, AN_HOUR_ON, during.deps)
    expect(during.happened()).toBe(true)
    expect(wrote(run)).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/Misfiled.pdf', 'present']])

    expect(wrote(await scan(db, TWO_HOURS_ON))).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/Misfiled.pdf', 'present']])
  })

  it('is still followed when it was moved outside the app, and is there when the scan asks', async () => {
    const db = await practice()
    put(ALDER, 'General/Old name.pdf')
    await scan(db)
    const id = idOf(db, 'General/Old name.pdf')
    renameSync(at(ALDER, 'General/Old name.pdf'), at(ALDER, 'General/Renamed in Explorer.pdf'))
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, moved: 1 })
    expect(idOf(db, 'General/Renamed in Explorer.pdf')).toBe(id)
  })

  it('is followed under the name its disk spells, where that is not the form the index keeps', async () => {
    const db = await practice()
    put(ALDER, 'General/Old name.pdf')
    await scan(db)
    const id = idOf(db, 'General/Old name.pdf')
    // Renamed on a Mac, which may store an accented letter as two characters.
    renameSync(at(ALDER, 'General/Old name.pdf'), at(ALDER, 'General/Re\u0301sume\u0301.pdf'))
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, moved: 1 })
    expect(idOf(db, 'General/R\u00e9sum\u00e9.pdf')).toBe(id)
  })

  it('is left where its record says while the disk gives no answer for where the walk saw it', async () => {
    const db = await practice()
    put(ALDER, 'General/Old name.pdf')
    await scan(db)
    const id = idOf(db, 'General/Old name.pdf')
    renameSync(at(ALDER, 'General/Old name.pdf'), at(ALDER, 'General/Renamed in Explorer.pdf'))
    // The walk sees the file; the share then stops answering for it.
    const during = meanwhile(ALDER, () => {
      disk.silent = 'Renamed in Explorer.pdf'
    })
    expect(wrote(await scan(db, AN_HOUR_ON, during.deps))).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/Old name.pdf', 'present']])
    disk.silent = ''
    expect(wrote(await scan(db, TWO_HOURS_ON))).toEqual({ ...NOTHING, moved: 1 })
    expect(idOf(db, 'General/Renamed in Explorer.pdf')).toBe(id)
  })
})

describe('a file that has gone', () => {
  it('is still called missing once the disk has been asked and says nothing is there', async () => {
    const db = await practice()
    put(ALDER, 'General/Deleted in Explorer.pdf')
    await scan(db)
    rmSync(at(ALDER, 'General/Deleted in Explorer.pdf'))
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, missing: 1 })
    expect(others(db)).toEqual([[ALDER, 'General/Deleted in Explorer.pdf', 'missing']])
  })

  it('is called missing when a folder or a link now has its name', async () => {
    const db = await practice()
    put(ALDER, 'General/Now a folder.pdf')
    await scan(db)
    rmSync(at(ALDER, 'General/Now a folder.pdf'))
    mkdirSync(at(ALDER, 'General/Now a folder.pdf'))
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, missing: 1 })
  })

  it('is left as it is while the disk gives no answer for it, and called missing when it does', async () => {
    const db = await practice()
    put(ALDER, 'General/Deleted in Explorer.pdf')
    await scan(db)
    rmSync(at(ALDER, 'General/Deleted in Explorer.pdf'))
    disk.silent = 'Deleted in Explorer.pdf'
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual(NOTHING)
    expect(others(db)).toEqual([[ALDER, 'General/Deleted in Explorer.pdf', 'present']])
    disk.silent = ''
    expect(wrote(await scan(db, TWO_HOURS_ON))).toEqual({ ...NOTHING, missing: 1 })
  })

  it('is called missing though the disk shows a file under another spelling of its name: that file is another record’s', async () => {
    const db = await practice()
    put(ALDER, 'General/REPORT.pdf', 'the report that was deleted')
    await scan(db)
    // Outside the app: the file is deleted, and another is saved under the same name in small letters.
    rmSync(at(ALDER, 'General/REPORT.pdf'))
    put(ALDER, 'General/report.pdf', 'another report altogether, saved later')
    disk.folds = true

    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, missing: 1, added: 1 })
    expect(others(db)).toEqual([
      [ALDER, 'General/REPORT.pdf', 'missing'],
      [ALDER, 'General/report.pdf', 'present']
    ])
  })
})

describe('a missing file that is put back', () => {
  /** Writes Alder's file again as it was, with the time its record has, to the millisecond. */
  function putBack(db: Db, relPath: string): void {
    put(ALDER, relPath)
    const when = new Date(String(db.prepare('SELECT modified_at FROM client_files WHERE rel_path = ?').pluck().get(relPath)))
    utimesSync(at(ALDER, relPath), when, when)
  }


  it('is not brought back when it has gone again by the time the scan asks', async () => {
    const db = await practice()
    put(ALDER, 'General/Comes and goes.pdf')
    await scan(db)
    rmSync(at(ALDER, 'General/Comes and goes.pdf'))
    expect(wrote(await scan(db, AN_HOUR_ON))).toEqual({ ...NOTHING, missing: 1 })

    // Put back as it was, with the time its record has: the walk finds it, and it is the record's file without being read. Then it is deleted again before anything is written.
    putBack(db, 'General/Comes and goes.pdf')
    const during = meanwhile(ALDER, () => rmSync(at(ALDER, 'General/Comes and goes.pdf')))
    const reads: string[] = []
    const run = await scan(db, TWO_HOURS_ON, { ...during.deps, hashFile: (path) => Promise.reject(new Error(`No file is read: ${reads.push(path)}`)) })
    expect(during.happened()).toBe(true)
    expect(wrote(run)).toEqual(NOTHING)
    expect(reads).toEqual([])
    expect(others(db)).toEqual([[ALDER, 'General/Comes and goes.pdf', 'missing']])
  })

  it('is brought back when it is there', async () => {
    const db = await practice()
    put(ALDER, 'General/Comes back.pdf')
    await scan(db)
    rmSync(at(ALDER, 'General/Comes back.pdf'))
    await scan(db, AN_HOUR_ON)
    putBack(db, 'General/Comes back.pdf')
    expect(wrote(await scan(db, TWO_HOURS_ON))).toEqual({ ...NOTHING, back: 1 })
    expect(others(db)).toEqual([[ALDER, 'General/Comes back.pdf', 'present']])
  })
})
