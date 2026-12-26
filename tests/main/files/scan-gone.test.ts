/**
 * P11.24: the scan when the place is not there, goes away, or can't be read
 * (scanLocation(), src/main/files/scan.ts; 08 §5.2; docs/04_TRD.md §9.19).
 *
 * A scan only runs against the practice's own place, there and marked, and
 * nothing is ever called missing that it could not look at: not when the
 * drive is pulled out half way, not when another disk stands under the same
 * letter, not when a folder can't be opened. A file that changes, goes, or
 * is swapped for a link between the walk and the read is not recorded as
 * what it was.
 *
 * A real database and real files in a scratch place, with stand-ins for the
 * disk's reads only where this disk can't be made to fail. Clients, names
 * and content are made up. The everyday scan is in scan.test.ts.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashFile } from '@main/backup/crypto'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanDeps, type ScanOutcome, type ScanRequest } from '@main/files/scan'
import type { Listed, WalkStat } from '@main/files/walk'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const AN_HOUR_ON = new Date('2026-12-26T10:30:00.000Z')
const TWO_HOURS_ON = new Date('2026-12-26T11:30:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
const BIRCH = 'CL0042 Birchwood Dental LLP'
const GONE = 'The client folders stopped answering during the scan.'

type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>

let scratch = ''
let root = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-gone-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** A practice with two clients, whose folders are already in the place. */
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

function put(folder: string, relPath: string, content = `made-up: ${relPath}`): void {
  mkdirSync(dirname(at(folder, relPath)), { recursive: true })
  writeFileSync(at(folder, relPath), content)
}

const request = (over: Partial<ScanRequest> = {}): ScanRequest => ({ cause: 'hourly', budgetMs: 60_000, ...over })

async function scan(db: Db, now = NOW, deps: ScanDeps = {}, over: Partial<ScanRequest> = {}): Promise<Ran> {
  const outcome = await scanLocation(db, root, request(over), now, deps)
  if (!outcome.ran) throw new Error(`The scan didn’t run: ${outcome.reason}`)
  return outcome
}

const realList = (path: string): Promise<Listed[]> => readdir(path, { withFileTypes: true })
const realStat = (path: string): Promise<WalkStat> => lstat(path, { bigint: true })
const refusal = (code: string): Error => Object.assign(new Error(`made-up refusal ${code}`), { code })

/** Each record, shortly: its folder, place and state. */
const shortly = (db: Db): string[] =>
  (
    db.prepare('SELECT ff.folder_name AS folder, f.rel_path, f.state FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id ORDER BY ff.folder_name, f.rel_path, f.id').all() as Array<{
      folder: string
      rel_path: string
      state: string
    }>
  ).map((row) => `${row.folder === ALDER ? 'Alder' : 'Birch'}: ${row.rel_path} (${row.state})`)
const runCount = (db: Db): number => Number(db.prepare('SELECT count(*) FROM file_scans').pluck().get())
const fingerprint = (db: Db, relPath: string): string | null => db.prepare('SELECT sha256 FROM client_files WHERE rel_path = ?').pluck().get(relPath) as string | null

/** Whether this account may make a link to a file (Windows asks for a privilege). */
const CAN_LINK_FILES = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-scan-probe-'))
  try {
    writeFileSync(join(dir, 'a'), '')
    symlinkSync(join(dir, 'a'), join(dir, 'b'), 'file')
    return true
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()

/** Whether this disk keeps a name in NFC and the same name in NFD as two files. */
const TELLS_FORMS_APART = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-scan-probe-'))
  try {
    writeFileSync(join(dir, 'e\u0301'), '')
    return !existsSync(join(dir, '\u00e9')) && readdirSync(dir)[0] === 'e\u0301'
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})()

describe('a place that is not ready is not scanned', () => {
  it('runs nothing, makes nothing and records no run when no place has been chosen', async () => {
    const { db } = createTestDb()
    addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })

    expect(await scanLocation(db, root, request())).toEqual({ ran: false, reason: 'not_ready' })
    expect(readdirSync(root)).toEqual([])
    expect(runCount(db)).toBe(0)
  })

  it('runs nothing when the folder is not there', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    rmSync(root, { recursive: true })

    expect(await scanLocation(db, root, request(), AN_HOUR_ON)).toEqual({ ran: false, reason: 'not_ready' })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)'])
    expect(runCount(db)).toBe(1)
  })

  it('marks nothing missing on an empty disk under the same name: the marker is not there', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    // The drive was unplugged, and an empty folder stands where it was.
    rmSync(root, { recursive: true })
    mkdirSync(root)

    expect(await scanLocation(db, root, request(), AN_HOUR_ON)).toEqual({ ran: false, reason: 'not_ready' })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)', 'Birch: Payroll summary.pdf (present)'])
    expect(readdirSync(root)).toEqual([])
  })

  it('marks nothing missing on another practice’s disk, though it has folders of the same names', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    rmSync(root, { recursive: true })
    mkdirSync(join(root, ALDER), { recursive: true })
    await writeMarker(root, newLocationId())

    expect(await scanLocation(db, root, request(), AN_HOUR_ON)).toEqual({ ran: false, reason: 'not_ready' })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)'])
  })

  it('runs nothing when the place stops answering while the folders are being made', async () => {
    const db = await practice()
    addClient(db, { code: 'CL0050', name: 'Cedar Row Ltd' })
    const pulledOut = async (): Promise<never> => {
      rmSync(join(root, MARKER_FILE), { force: true })
      throw refusal('ENOENT')
    }

    expect(await scanLocation(db, root, request(), NOW, { mkdir: pulledOut })).toEqual({ ran: false, reason: 'not_ready' })
    expect(runCount(db)).toBe(0)
  })
})

describe('a place that goes away during the scan', () => {
  it('stops, and marks nothing missing, when the drive is pulled out between two folders', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    const pulledOut = (path: string): Promise<Listed[]> => {
      if (!path.endsWith(BIRCH)) return realList(path)
      rmSync(join(root, MARKER_FILE), { force: true })
      return Promise.reject(refusal('EIO'))
    }

    const run = await scan(db, AN_HOUR_ON, { walk: { readdir: pulledOut } })

    expect(run).toMatchObject({ complete: false, problem: GONE, missing: 0, folders: 1 })
    // Not even the file that really was deleted: the next scan of a place that answers decides.
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)', 'Birch: Payroll summary.pdf (present)'])
    expect(db.prepare('SELECT complete, problem FROM file_scans ORDER BY id DESC LIMIT 1').get()).toEqual({ complete: 0, problem: GONE })
  })

  it('reads the marker again before calling anything missing: an empty listing from a disk that has gone marks nothing', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Tax/SA100.pdf')
    await scan(db)
    // The listing answers, and is empty, and the marker is no longer there.
    const emptied = (path: string): Promise<Listed[]> => {
      if (!path.endsWith(ALDER)) return realList(path)
      rmSync(join(root, MARKER_FILE), { force: true })
      return Promise.resolve([])
    }

    const run = await scan(db, AN_HOUR_ON, { walk: { readdir: emptied } })

    expect(run).toMatchObject({ complete: false, problem: GONE, missing: 0 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)', 'Alder: Tax/SA100.pdf (present)'])
  })

  it('carries on when one folder can’t be read and the place still answers', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(BIRCH, 'Payroll summary.pdf')
    await scan(db)
    rmSync(at(BIRCH, 'Payroll summary.pdf'))
    const locked = (path: string): Promise<Listed[]> => (path.endsWith(ALDER) ? Promise.reject(refusal('EACCES')) : realList(path))

    const run = await scan(db, AN_HOUR_ON, { walk: { readdir: locked } })

    expect(run).toMatchObject({ complete: false, problem: '1 place in the client folders could not be read.', missing: 1, folders: 2 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)', 'Birch: Payroll summary.pdf (missing)'])
  })
})

describe('what the scan could not look at', () => {
  it('leaves the records under a folder it could not open, and under a file it could not ask about, and says how many', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    put(ALDER, 'Private/Payroll.pdf')
    put(ALDER, 'Private/2026/March.pdf')
    put(ALDER, 'Locked by Excel.xlsx')
    await scan(db)
    // All four go; the scan can only see that one of them has.
    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    const deps: ScanDeps = {
      walk: {
        readdir: (path) => (path.endsWith('Private') ? Promise.reject(refusal('EACCES')) : realList(path)),
        lstat: (path) => (path.endsWith('.xlsx') ? Promise.reject(refusal('EBUSY')) : realStat(path))
      }
    }

    const run = await scan(db, AN_HOUR_ON, deps)

    expect(run).toMatchObject({ complete: false, problem: '2 places in the client folders could not be read.', missing: 1 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (missing)', 'Alder: Locked by Excel.xlsx (present)', 'Alder: Private/2026/March.pdf (present)', 'Alder: Private/Payroll.pdf (present)'])
  })

  it('calls nothing missing in a folder with more files than it indexes, and says so', async () => {
    const db = await practice()
    for (const name of ['a', 'b', 'c']) put(ALDER, `${name}.pdf`)
    put(BIRCH, 'Payroll summary.pdf')

    const first = await scan(db, NOW, { walk: { mostFiles: 2 } })
    rmSync(at(ALDER, 'a.pdf'))
    rmSync(at(BIRCH, 'Payroll summary.pdf'))
    const second = await scan(db, AN_HOUR_ON, { walk: { mostFiles: 1 } })

    expect(first).toMatchObject({ complete: false, problem: 'A client folder holds more files than AETERNA CRM indexes.', added: 3 })
    expect(second).toMatchObject({ complete: false, problem: 'A client folder holds more files than AETERNA CRM indexes.', missing: 1 })
    expect(shortly(db)).toEqual(['Alder: a.pdf (present)', 'Alder: b.pdf (present)', 'Birch: Payroll summary.pdf (missing)'])
  })

  it('scans the other clients when one client’s folder can’t be told from another folder, and says so', async () => {
    const db = await practice()
    mkdirSync(join(root, 'CL0041 Alder old papers'))
    rmSync(join(root, ALDER), { recursive: true })
    mkdirSync(join(root, 'CL0041 Alder and Finch'))
    put(BIRCH, 'Payroll summary.pdf')

    const run = await scan(db)

    expect(run).toMatchObject({ complete: false, problem: '1 client folder could not be made or matched to a client.', folders: 1, added: 1 })
    expect(shortly(db)).toEqual(['Birch: Payroll summary.pdf (present)'])
  })

  it('leaves a sealed record alone, though no plain file is where it was', async () => {
    const db = await practice()
    put(ALDER, 'Passport.pdf')
    await scan(db)
    const document = db
      .prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (1, 'Passport.pdf', 'CL0041/1-passport.pdf.enc', 'identity', 2048, 1)")
      .run().lastInsertRowid
    db.prepare("UPDATE client_files SET state = 'sealed', document_id = ?").run(document)
    rmSync(at(ALDER, 'Passport.pdf'))
    const before = db.prepare('SELECT * FROM client_files').all()

    const run = await scan(db, AN_HOUR_ON)

    expect(run).toMatchObject({ complete: true, missing: 0, changed: 0 })
    expect(db.prepare('SELECT * FROM client_files').all()).toEqual(before)
  })
})

describe('a file between the walk and the read', () => {
  it('is not recorded when it changed while it was read, and is at the next scan', async () => {
    const db = await practice()
    put(ALDER, 'Still being written.pdf', 'made-up: half')
    const stillWriting: ScanDeps = {
      hashFile: async (path) => {
        const read = await hashFile(path)
        appendFileSync(path, ' and the rest')
        return read
      }
    }

    const first = await scan(db, NOW, stillWriting)
    expect(first).toMatchObject({ complete: false, added: 0, leftOver: 1, problem: null })
    expect(shortly(db)).toEqual([])

    const second = await scan(db, AN_HOUR_ON)
    expect(second).toMatchObject({ complete: true, added: 1 })
    expect(fingerprint(db, 'Still being written.pdf')).toBe(sha('made-up: half and the rest'))
  })

  it('is not recorded when it was deleted before it could be read', async () => {
    const db = await practice()
    put(ALDER, 'a.pdf')
    put(ALDER, 'b.pdf')
    const deletesTheNext: ScanDeps = {
      hashFile: (path) => {
        if (basename(path) === 'a.pdf') rmSync(at(ALDER, 'b.pdf'))
        return hashFile(path)
      }
    }

    const run = await scan(db, NOW, deletesTheNext)

    expect(run).toMatchObject({ complete: false, added: 1, leftOver: 1 })
    expect(shortly(db)).toEqual(['Alder: a.pdf (present)'])
    expect(await scan(db, AN_HOUR_ON)).toMatchObject({ complete: true, added: 0, missing: 0 })
  })

  it.skipIf(!CAN_LINK_FILES)('is never read once a link stands in its place: nothing outside the place is opened', async () => {
    const db = await practice()
    put(ALDER, 'a.pdf')
    put(ALDER, 'b.pdf')
    const outside = join(scratch, 'Another practice.pdf')
    writeFileSync(outside, 'made-up: not this practice’s')
    const read: string[] = []
    const swapsTheNext: ScanDeps = {
      hashFile: (path) => {
        read.push(path)
        if (basename(path) === 'a.pdf') {
          rmSync(at(ALDER, 'b.pdf'))
          symlinkSync(outside, at(ALDER, 'b.pdf'), 'file')
        }
        return hashFile(path)
      }
    }

    const run = await scan(db, NOW, swapsTheNext)

    expect(read.map((path) => basename(path))).toEqual(['a.pdf'])
    expect(run).toMatchObject({ added: 1, leftOver: 1 })
    expect(shortly(db)).toEqual(['Alder: a.pdf (present)'])
  })

  it('gives up on a read that doesn’t answer, and the next scan is not held up by it', async () => {
    const db = await practice()
    put(ALDER, 'On a share that hangs.pdf')
    put(ALDER, 'Readable.pdf')
    const hangs: ScanDeps = {
      readLimitMs: () => 40,
      hashFile: (path) => (basename(path).startsWith('On a share') ? new Promise(() => undefined) : hashFile(path))
    }

    const first = await scan(db, NOW, hangs)
    const second = await scan(db, AN_HOUR_ON)

    expect(first).toMatchObject({ complete: false, added: 1, leftOver: 1 })
    expect(second).toMatchObject({ complete: true, added: 1 })
  })
})

describe('disks that differ', () => {
  it('follows a rename by the content where the disk gives no file IDs', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf', 'made-up accounts')
    const reads: string[] = []
    const noIds: ScanDeps = {
      walk: { lstat: async (path) => Object.assign(await realStat(path), { ino: 0n }) },
      hashFile: (path) => {
        reads.push(basename(path))
        return hashFile(path)
      }
    }
    await scan(db, NOW, noIds)
    const id = db.prepare('SELECT id, os_file_id FROM client_files').get() as { id: number; os_file_id: string | null }
    expect(id.os_file_id).toBeNull()

    renameSync(at(ALDER, 'Accounts 2026.pdf'), at(ALDER, 'Accounts 2026 (signed).pdf'))
    const run = await scan(db, AN_HOUR_ON, noIds)

    expect(run).toMatchObject({ complete: true, moved: 1, added: 0, missing: 0 })
    expect(db.prepare('SELECT id, rel_path, state FROM client_files').all()).toEqual([{ id: id.id, rel_path: 'Accounts 2026 (signed).pdf', state: 'present' }])
    expect(reads).toEqual(['Accounts 2026.pdf', 'Accounts 2026 (signed).pdf'])
  })

  it.skipIf(!TELLS_FORMS_APART)('indexes a name a Mac wrote in NFD under its NFC form, and reads the file by the name the disk has', async () => {
    const db = await practice()
    put(ALDER, 'Re\u0301sume\u0301.pdf', 'made-up cv')

    const run = await scan(db)

    expect(run).toMatchObject({ complete: true, added: 1 })
    expect(fingerprint(db, 'R\u00e9sum\u00e9.pdf')).toBe(sha('made-up cv'))
  })

  it.skipIf(process.platform === 'win32')('says so when a name can’t be kept in the index, and records the rest', async () => {
    const db = await practice()
    put(ALDER, '   ')
    put(ALDER, 'Accounts 2026.pdf')

    const run = await scan(db)

    expect(run).toMatchObject({ complete: false, added: 1, problem: '1 file’s record could not be written.' })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)'])
  })
})

describe('a write the database refuses', () => {
  it.skipIf(process.platform === 'win32')('says so when a file was renamed to a name the index can’t keep, and leaves its record where it was', async () => {
    const db = await practice()
    put(ALDER, 'Accounts 2026.pdf')
    await scan(db)
    const before = db.prepare('SELECT * FROM client_files').all()

    renameSync(at(ALDER, 'Accounts 2026.pdf'), at(ALDER, '   '))
    const run = await scan(db, AN_HOUR_ON)

    expect(run).toMatchObject({ complete: false, moved: 0, missing: 0, problem: '1 file’s record could not be written.' })
    expect(db.prepare('SELECT * FROM client_files').all()).toEqual(before)
  })

  it('stops on a fault that is not about a place, and the run’s record says it stopped', async () => {
    for (const [change, fault] of [
      ['a rename', 'CREATE TRIGGER made_up_fault BEFORE UPDATE OF rel_path ON client_files BEGIN SELECT RAISE(ABORT, \'made-up fault\'); END'],
      ['a new file', 'CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, \'made-up fault\'); END']
    ] as const) {
      const db = await practice()
      put(ALDER, 'a.pdf')
      await scan(db)
      if (change === 'a rename') renameSync(at(ALDER, 'a.pdf'), at(ALDER, 'b.pdf'))
      else put(ALDER, 'New.pdf')
      db.exec(fault)

      await expect(scanLocation(db, root, request(), AN_HOUR_ON), change).rejects.toThrow('made-up fault')

      expect(db.prepare('SELECT finished_at, complete, problem FROM file_scans ORDER BY id DESC LIMIT 1').get(), change).toEqual({ finished_at: null, complete: 0, problem: 'The scan stopped on an error.' })
      rmSync(join(root, ALDER), { recursive: true })
      rmSync(join(root, BIRCH), { recursive: true })
    }
  })
})

describe('another PC wrote to the index while this one scanned', () => {
  /** Runs `meanwhile` once, when the second client's folder is listed: after the first folder's records were read, before anything is written. */
  const duringTheWalk = (meanwhile: () => void): ScanDeps => {
    let done = false
    return {
      walk: {
        readdir: (path) => {
          if (path.endsWith(BIRCH) && !done) {
            done = true
            meanwhile()
          }
          return realList(path)
        }
      }
    }
  }

  it('leaves a record the other PC marked missing as that PC left it', async () => {
    const db = await practice()
    put(ALDER, 'Budget.xlsx', 'made-up budget')
    await scan(db)
    appendFileSync(at(ALDER, 'Budget.xlsx'), ', edited')
    const other = (): void => {
      db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE rel_path = 'Budget.xlsx'").run(AN_HOUR_ON.toISOString())
    }

    const run = await scan(db, TWO_HOURS_ON, duringTheWalk(other))

    expect(run).toMatchObject({ changed: 0, missing: 0 })
    expect(db.prepare('SELECT state, missing_since, sha256 FROM client_files').get()).toEqual({ state: 'missing', missing_since: AN_HOUR_ON.toISOString(), sha256: sha('made-up budget') })
  })

  it('counts nothing for a deleted file the other PC had already marked missing, and keeps that PC’s time', async () => {
    const db = await practice()
    put(ALDER, 'Gone.pdf')
    await scan(db)
    rmSync(at(ALDER, 'Gone.pdf'))
    const other = (): void => {
      db.prepare("UPDATE client_files SET state = 'missing', missing_since = ?").run(AN_HOUR_ON.toISOString())
    }

    const run = await scan(db, TWO_HOURS_ON, duringTheWalk(other))

    expect(run).toMatchObject({ complete: true, missing: 0 })
    expect(db.prepare('SELECT state, missing_since FROM client_files').get()).toEqual({ state: 'missing', missing_since: AN_HOUR_ON.toISOString() })
  })

  it('counts nothing for a renamed file whose record the other PC sealed meanwhile, and leaves the record sealed', async () => {
    const db = await practice()
    put(ALDER, 'Passport.pdf')
    await scan(db)
    renameSync(at(ALDER, 'Passport.pdf'), at(ALDER, 'Passport (copy for the bank).pdf'))
    const other = (): void => {
      const document = db
        .prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (1, 'Passport.pdf', 'CL0041/1-passport.pdf.enc', 'identity', 2048, 1)")
        .run().lastInsertRowid
      db.prepare("UPDATE client_files SET state = 'sealed', document_id = ?").run(document)
    }

    const run = await scan(db, AN_HOUR_ON, duringTheWalk(other))

    expect(run).toMatchObject({ moved: 0, missing: 0, problem: null })
    expect(db.prepare('SELECT rel_path, state FROM client_files').all()).toEqual([{ rel_path: 'Passport.pdf', state: 'sealed' }])
  })

  it('says so when the place a renamed file has now was given to another record meanwhile', async () => {
    const db = await practice()
    put(ALDER, 'a.pdf')
    await scan(db)
    const before = db.prepare('SELECT * FROM client_files').all()
    renameSync(at(ALDER, 'a.pdf'), at(ALDER, 'b.pdf'))
    const other = (): void => {
      db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) SELECT folder_id, 'b.pdf', 'b.pdf', 5 FROM client_files").run()
    }

    const run = await scan(db, AN_HOUR_ON, duringTheWalk(other))

    expect(run).toMatchObject({ complete: false, moved: 0, problem: '1 file’s record could not be written.' })
    expect(db.prepare("SELECT * FROM client_files WHERE rel_path = 'a.pdf'").all()).toEqual(before)
  })

  it('says so when the place a new file has was given to another record meanwhile', async () => {
    const db = await practice()
    put(ALDER, 'a.pdf')
    await scan(db)
    put(ALDER, 'New 1.pdf')
    put(ALDER, 'New 2.pdf')
    const other = (): void => {
      db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes) SELECT folder_id, 'New 1.pdf', 'New 1.pdf', 5 FROM client_files").run()
    }

    const run = await scan(db, AN_HOUR_ON, duringTheWalk(other))

    expect(run).toMatchObject({ complete: false, added: 1, problem: '1 file’s record could not be written.' })
    expect(shortly(db)).toEqual(['Alder: New 1.pdf (present)', 'Alder: New 2.pdf (present)', 'Alder: a.pdf (present)'])
  })
})
