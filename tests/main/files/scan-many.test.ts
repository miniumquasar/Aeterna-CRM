/**
 * P11.24c: the scan's own work on many files (scanLocation(),
 * src/main/files/scan.ts; 08 §5.2, §5.7; 04_TRD GAP-TRD-10).
 *
 * A practice that points the app at folders it already keeps starts with a
 * scan of tens of thousands of files the index has never seen, and a folder
 * renamed while the app was closed leaves thousands of records to be found
 * again by their content. The scan matches what it found once and settles
 * the files it reads lot by lot, so what it does itself grows with their
 * number and not with its square: everything in the main process shares one
 * thread with the screens.
 *
 * Real files in a scratch place and a real database. The reading of a file's
 * content is stood in for, so that the time measured is the scan's own.
 * Made-up clients and names.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanDeps, type ScanOutcome } from '@main/files/scan'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const AN_HOUR_ON = new Date('2026-12-26T10:30:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
const AN_HOUR = 60 * 60_000

type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>

let scratch = ''
let root = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-many-'))
  root = join(scratch, 'Client folders')
  mkdirSync(join(root, ALDER), { recursive: true })
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

async function practice(): Promise<Db> {
  const { db } = createTestDb()
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  return db
}

/** Every made-up file is sixteen bytes, and its content is told by its name: a renamed folder's files keep theirs. */
const BYTES = 16
const stoodIn: ScanDeps = { hashFile: async (path) => ({ sha256: createHash('sha256').update(basename(path)).digest('hex'), bytes: BYTES }) }

function save(folder: string, count: number, name = 'Paper'): void {
  mkdirSync(join(root, ALDER, folder), { recursive: true })
  for (let n = 1; n <= count; n++) writeFileSync(join(root, ALDER, folder, `${name} ${n}.txt`), `made-up ${String(n).padStart(8, '0')}`)
}

/** Scans, with the reading stood in for, and says how long the scan itself took. */
async function scan(db: Db, now = NOW): Promise<{ run: Ran; took: number }> {
  const started = performance.now()
  const run = await scanLocation(db, root, { cause: 'manual', budgetMs: AN_HOUR }, now, stoodIn)
  const took = performance.now() - started
  if (!run.ran) throw new Error(`The scan didn’t run: ${run.reason}`)
  return { run, took }
}

const recorded = (db: Db): number => db.prepare("SELECT count(*) FROM client_files WHERE state = 'present'").pluck().get() as number

const states = (db: Db): Record<string, number> =>
  Object.fromEntries((db.prepare('SELECT state, count(*) AS n FROM client_files GROUP BY state').all() as Array<{ state: string; n: number }>).map((r) => [r.state, r.n]))

describe('the files a scan reads', () => {
  it('are recorded fifty at a time as they are read, so a long scan shows as it goes and keeps what it read if it is cut short', async () => {
    const db = await practice()
    save('Year 2026', 120)
    /** How many files were on record as each one's content was about to be read. */
    const onRecord: number[] = []

    const run = await scanLocation(db, root, { cause: 'manual', budgetMs: AN_HOUR }, NOW, {
      hashFile: async (path) => {
        onRecord.push(recorded(db))
        return stoodIn.hashFile?.(path) as Promise<{ sha256: string; bytes: number }>
      }
    })

    expect(run).toMatchObject({ ran: true, complete: true, added: 120 })
    expect(onRecord).toHaveLength(120)
    expect(onRecord.slice(0, 50)).toEqual(Array(50).fill(0))
    expect(onRecord.slice(50, 100)).toEqual(Array(50).fill(50))
    expect(onRecord.slice(100)).toEqual(Array(20).fill(100))
    expect(recorded(db)).toBe(120)
  })

  it('call no record missing when the place goes while they are being read', async () => {
    const db = await practice()
    save('Year 2026', 1)
    await scan(db)
    // The file on record is deleted, and another of its size is saved: only reading it can say it is not the same one.
    rmSync(join(root, ALDER, 'Year 2026', 'Paper 1.txt'))
    save('Year 2026', 1, 'Letter')

    const run = await scanLocation(db, root, { cause: 'manual', budgetMs: AN_HOUR }, AN_HOUR_ON, {
      hashFile: async (path) => {
        // The marker goes as the file is read: another disk has come up under the same name.
        rmSync(join(root, MARKER_FILE))
        return stoodIn.hashFile?.(path) as Promise<{ sha256: string; bytes: number }>
      }
    })

    expect(run).toMatchObject({ ran: true, complete: false, added: 0, missing: 0, problem: 'The client folders stopped answering during the scan.' })
    expect(states(db)).toEqual({ present: 1 })
    expect(db.prepare('SELECT rel_path FROM client_files').pluck().all()).toEqual(['Year 2026/Paper 1.txt'])
  })
})

describe('the scan’s own work', () => {
  it('takes a first scan of twenty thousand new files in one folder in a few seconds', async () => {
    const db = await practice()
    save('Year 2026', 20_000)

    const first = await scan(db)

    expect(first.run).toMatchObject({ complete: true, files: 20_000, added: 20_000, leftOver: 0, problem: null })
    expect(states(db)).toEqual({ present: 20_000 })
    // Matching every unread file again after each fifty read took 51 s of the scan's own work here; settling lot by lot takes about three.
    expect(first.took).toBeLessThan(25_000)

    // And nothing is written, or read, when nothing has changed.
    const second = await scan(db, AN_HOUR_ON)
    expect(second.run).toMatchObject({ complete: true, files: 20_000, added: 0, changed: 0, moved: 0, missing: 0, back: 0, leftOver: 0 })
  }, 120_000)

  it('finds five thousand records again by their content when their folder was renamed and every file saved again', async () => {
    const db = await practice()
    save('Year 2025', 5_000)
    await scan(db)

    // Renamed while the app was closed, and each file touched, so that neither its place nor its ID with its time says whose it is.
    renameSync(join(root, ALDER, 'Year 2025'), join(root, ALDER, 'Year 2025 (archive)'))
    const touched = new Date('2026-12-26T10:00:00.000Z')
    for (let n = 1; n <= 5_000; n++) utimesSync(join(root, ALDER, 'Year 2025 (archive)', `Paper ${n}.txt`), touched, touched)
    // With them, some files nobody has seen before, of the same size.
    save('Year 2026', 500, 'Letter')

    const again = await scan(db, AN_HOUR_ON)

    expect(again.run).toMatchObject({ complete: true, files: 5_500, moved: 5_000, added: 500, missing: 0, back: 0, leftOver: 0, problem: null })
    expect(states(db)).toEqual({ present: 5_500 })
    const kept = db.prepare("SELECT count(*) FROM client_files WHERE rel_path LIKE 'Year 2025 (archive)/%' AND id <= 5000").pluck().get()
    expect(kept).toBe(5_000)
    expect(again.took).toBeLessThan(25_000)
  }, 120_000)
})
