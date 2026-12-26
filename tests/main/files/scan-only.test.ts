/**
 * P11.24a: a scan of only the folders named (scanLocation() with `only`,
 * src/main/files/scan.ts; clientFoldersNamed(), src/main/files/folders.ts;
 * 08 §5.2).
 *
 * Between the hourly scans the app scans the folders a change was noticed in
 * and no other. The records of the folders it did not walk are left exactly
 * as they are; a file moved in from one is still followed, and a copy from
 * one is a new file.
 *
 * A real database and real files in a scratch place; clients, names and
 * content are made up.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clientFoldersNamed } from '@main/files/folders'
import { MARKER_FILE, newLocationId, recordPracticeLocation, writeMarker } from '@main/files/location'
import { scanLocation, type ScanOutcome, type ScanRequest } from '@main/files/scan'
import { addClient, createTestDb } from '../../helpers/db'

const NOW = new Date('2026-12-26T09:30:00.000Z')
const A_MINUTE_ON = new Date('2026-12-26T09:31:00.000Z')
const TWO_MINUTES_ON = new Date('2026-12-26T09:32:00.000Z')
const ALDER = 'CL0041 Alder & Finch Ltd'
const BIRCH = 'CL0042 Birchwood Dental LLP'

type Db = ReturnType<typeof createTestDb>['db']
type Ran = Extract<ScanOutcome, { ran: true }>

let scratch = ''
let root = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-scan-only-'))
  root = join(scratch, 'Client folders')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** A practice with two clients, whose folders are in the place and have been scanned once. */
async function practice(files: Record<string, string[]> = {}): Promise<Db> {
  const { db } = createTestDb()
  const id = newLocationId()
  recordPracticeLocation(db, id, null, NOW)
  await writeMarker(root, id)
  addClient(db, { code: 'CL0041', name: 'Alder & Finch Ltd' })
  addClient(db, { code: 'CL0042', name: 'Birchwood Dental LLP' })
  mkdirSync(join(root, ALDER))
  mkdirSync(join(root, BIRCH))
  for (const [folder, places] of Object.entries(files)) for (const place of places) put(folder, place)
  await scan(db, { cause: 'startup' })
  return db
}

const at = (folder: string, relPath: string): string => join(root, folder, ...relPath.split('/'))

function put(folder: string, relPath: string, content = `made-up: ${folder} ${relPath}`): void {
  mkdirSync(dirname(at(folder, relPath)), { recursive: true })
  writeFileSync(at(folder, relPath), content)
}

async function scan(db: Db, request: Partial<ScanRequest> = {}, now = NOW): Promise<Ran> {
  const outcome = await scanLocation(db, root, { cause: 'change', budgetMs: 20_000, ...request }, now)
  if (!outcome.ran) throw new Error(`The scan didn’t run: ${outcome.reason}`)
  return outcome
}

interface FileRow {
  id: number
  folder: string
  rel_path: string
  state: string
}
const files = (db: Db): FileRow[] =>
  db.prepare('SELECT f.id, ff.folder_name AS folder, f.rel_path, f.state FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id ORDER BY ff.folder_name, f.rel_path, f.id').all() as FileRow[]
const shortly = (db: Db): string[] => files(db).map((row) => `${row.folder === ALDER ? 'Alder' : 'Birch'}: ${row.rel_path} (${row.state})`)
const idOf = (db: Db, relPath: string): number => files(db).filter((row) => row.rel_path === relPath)[0].id

describe('a scan of only the folders named', () => {
  it('walks those folders and sees nothing of the others', async () => {
    const db = await practice({ [ALDER]: ['Accounts 2026.pdf'], [BIRCH]: ['Payroll summary.pdf'] })
    put(ALDER, 'New letter.pdf')
    rmSync(at(ALDER, 'Accounts 2026.pdf'))
    put(BIRCH, 'New in the other.pdf')
    rmSync(at(BIRCH, 'Payroll summary.pdf'))

    const run = await scan(db, { only: [ALDER] }, A_MINUTE_ON)

    expect(run).toMatchObject({ complete: true, folders: 1, files: 1, added: 1, missing: 1, problem: null })
    // The other folder's record is as it was: neither missing nor seen again, and its new file is not yet known.
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (missing)', 'Alder: New letter.pdf (present)', 'Birch: Payroll summary.pdf (present)'])
  })

  it('walks several folders named, in one run', async () => {
    const db = await practice()
    put(ALDER, 'One.pdf')
    put(BIRCH, 'Two.pdf')

    const run = await scan(db, { only: [BIRCH, ALDER] }, A_MINUTE_ON)

    expect(run).toMatchObject({ folders: 2, files: 2, added: 2 })
  })

  it('takes a name whatever the case of its letters or the form of its accents, as folder names are compared', async () => {
    const { db } = createTestDb()
    const id = newLocationId()
    recordPracticeLocation(db, id, null, NOW)
    await writeMarker(root, id)
    addClient(db, { code: 'CL0060', name: 'Café Résumé Ltd' })
    await scan(db, { cause: 'startup' })
    const [made] = readdirSync(root).filter((name) => name !== MARKER_FILE)
    writeFileSync(join(root, made, 'Menu.pdf'), 'made-up menu')

    expect(clientFoldersNamed(db, [made.toUpperCase()]).map((folder) => folder.folderName)).toEqual([made])
    expect(clientFoldersNamed(db, [made.normalize('NFD')]).map((folder) => folder.folderName)).toEqual([made])
    expect(await scan(db, { only: [made.normalize('NFD').toUpperCase()] }, A_MINUTE_ON)).toMatchObject({ folders: 1, added: 1 })
  })

  it('passes over a name that is no client’s folder, and a list with nothing in it', async () => {
    const db = await practice({ [ALDER]: ['Accounts 2026.pdf'] })
    mkdirSync(join(root, 'Office templates'))
    rmSync(at(ALDER, 'Accounts 2026.pdf'))

    expect(await scan(db, { only: ['Office templates', 'Never there'] }, A_MINUTE_ON)).toMatchObject({ complete: true, folders: 0, files: 0, missing: 0 })
    expect(await scan(db, { only: [] }, TWO_MINUTES_ON)).toMatchObject({ complete: true, folders: 0, files: 0, missing: 0 })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)'])
    expect(clientFoldersNamed(db, [])).toEqual([])
  })

  it('makes and adopts no folder', async () => {
    const db = await practice()
    addClient(db, { code: 'CL0050', name: 'Cedar Row Ltd' })
    addClient(db, { code: 'CL0051', name: 'Dunmore Farm' })
    mkdirSync(join(root, 'CL0051 Dunmore'))
    const before = readdirSync(root).sort()

    const run = await scan(db, { only: [ALDER, 'CL0050 Cedar Row Ltd', 'CL0051 Dunmore'] }, A_MINUTE_ON)

    expect(run).toMatchObject({ folders: 1, problem: null })
    expect(readdirSync(root).sort()).toEqual(before)
    // Neither new client has a folder record: the next scan of the whole place makes one and adopts the other.
    expect(db.prepare('SELECT count(*) FROM file_folders').pluck().get()).toBe(2)
  })

  it('doesn’t walk a folder that is recorded as missing', async () => {
    const db = await practice({ [BIRCH]: ['Payroll summary.pdf'] })
    db.prepare('UPDATE file_folders SET missing_since = ? WHERE folder_name = ?').run(NOW.toISOString(), BIRCH)

    expect(clientFoldersNamed(db, [ALDER, BIRCH]).map((folder) => folder.folderName)).toEqual([ALDER])
    expect(await scan(db, { only: [BIRCH] }, A_MINUTE_ON)).toMatchObject({ folders: 0 })
  })

  it('records the run with why it ran', async () => {
    const db = await practice()

    await scan(db, { only: [ALDER], cause: 'change' }, A_MINUTE_ON)

    expect(db.prepare('SELECT cause, complete, folders FROM file_scans ORDER BY id').all()).toEqual([
      { cause: 'startup', complete: 1, folders: 2 },
      { cause: 'change', complete: 1, folders: 1 }
    ])
  })

  it('reads the marker as any scan does: nothing is walked on a disk that is not the practice’s', async () => {
    const db = await practice({ [ALDER]: ['Accounts 2026.pdf'] })
    rmSync(join(root, MARKER_FILE))
    rmSync(at(ALDER, 'Accounts 2026.pdf'))

    expect(await scanLocation(db, root, { cause: 'change', budgetMs: 20_000, only: [ALDER] }, A_MINUTE_ON)).toEqual({ ran: false, reason: 'not_ready' })
    expect(shortly(db)).toEqual(['Alder: Accounts 2026.pdf (present)'])
  })
})

describe('a file that crossed between a folder walked and one that was not', () => {
  it('keeps its record when it was moved in: its ID says it is that very file', async () => {
    const db = await practice({ [BIRCH]: ['Payroll summary.pdf'] })
    const id = idOf(db, 'Payroll summary.pdf')
    renameSync(at(BIRCH, 'Payroll summary.pdf'), at(ALDER, 'Payroll summary.pdf'))

    const run = await scan(db, { only: [ALDER] }, A_MINUTE_ON)

    expect(run).toMatchObject({ moved: 1, added: 0, missing: 0 })
    expect(files(db)).toEqual([{ id, folder: ALDER, rel_path: 'Payroll summary.pdf', state: 'present' }])
  })

  it('is a new file when it was copied in: the original, in the folder not walked, keeps its record', async () => {
    const db = await practice({ [BIRCH]: ['Engagement letter.pdf'] })
    const id = idOf(db, 'Engagement letter.pdf')
    copyFileSync(at(BIRCH, 'Engagement letter.pdf'), at(ALDER, 'Engagement letter.pdf'))

    const run = await scan(db, { only: [ALDER] }, A_MINUTE_ON)

    expect(run).toMatchObject({ added: 1, moved: 0 })
    expect(shortly(db)).toEqual(['Alder: Engagement letter.pdf (present)', 'Birch: Engagement letter.pdf (present)'])
    expect(files(db).filter((row) => row.folder === BIRCH)[0].id).toBe(id)
  })

  it('is missing when it was moved out, until the folder it went to is scanned: then it is back, with its record', async () => {
    const db = await practice({ [ALDER]: ['Payroll summary.pdf'] })
    const id = idOf(db, 'Payroll summary.pdf')
    renameSync(at(ALDER, 'Payroll summary.pdf'), at(BIRCH, 'Payroll summary.pdf'))

    const first = await scan(db, { only: [ALDER] }, A_MINUTE_ON)
    expect(first).toMatchObject({ missing: 1, moved: 0 })
    expect(shortly(db)).toEqual(['Alder: Payroll summary.pdf (missing)'])

    const second = await scan(db, { only: [BIRCH] }, TWO_MINUTES_ON)
    expect(second).toMatchObject({ back: 1, added: 0 })
    expect(files(db)).toEqual([{ id, folder: BIRCH, rel_path: 'Payroll summary.pdf', state: 'present' }])
  })

  it('is simply moved when both folders are named in the one run', async () => {
    const db = await practice({ [ALDER]: ['Payroll summary.pdf'] })
    const id = idOf(db, 'Payroll summary.pdf')
    renameSync(at(ALDER, 'Payroll summary.pdf'), at(BIRCH, 'Payroll summary.pdf'))

    const run = await scan(db, { only: [ALDER, BIRCH] }, A_MINUTE_ON)

    expect(run).toMatchObject({ moved: 1, missing: 0, back: 0 })
    expect(files(db)).toEqual([{ id, folder: BIRCH, rel_path: 'Payroll summary.pdf', state: 'present' }])
  })
})
