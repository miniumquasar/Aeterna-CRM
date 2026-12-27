/**
 * P11.35: copying files into a client's folder (src/main/files/add.ts;
 * docs/08_Client_Files_Messages_Onboarding.md §5.4; docs/04_TRD.md §9.19):
 * where a file goes, what name it is given, what its record and its audit
 * entry hold, what is skipped and why, what is refused as a whole, where
 * the same content was already filed, and that nothing is left behind by a
 * copy that fails.
 *
 * Real files in a scratch place and a real database. What a disk here can't
 * be made to do (a copy that fails half way, a name another PC takes
 * meanwhile) is acted by stand-ins. Clients, people, names and content are
 * made up.
 */
import type * as Crypto from 'node:crypto'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { link, open, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AddFilesResult } from '@shared/contracts/files'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '@main/db/connection'
import { DEFAULT_SUB_FOLDER, MOST_FILES_ADDED, SKIPPED, TOO_MANY_FILES, addFiles, type AddDeps, type AddTarget } from '@main/files/add'
import { MARKER_FILE } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import { FOLDER_MISSING, FOLDER_NOT_MADE, NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

type Row = Record<string, unknown>

/** The bytes a working name is made from, when a test fixes them; the real ones otherwise. */
const working = vi.hoisted(() => ({ bytes: null as Buffer | null }))
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof Crypto>()
  return { ...real, randomBytes: (size: number) => working.bytes ?? real.randomBytes(size) }
})

const NOW = new Date('2026-12-27T10:15:30.250Z')
const MADE = '2026-12-01T09:00:00.000Z'
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const partner = actorFor('partner')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let downloads = ''
let dataRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let birchFolder = 0

const sha256Of = (content: string): string => createHash('sha256').update(content).digest('hex')

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-add-')))
  place = join(scratch, 'Client folders')
  downloads = join(scratch, 'Downloads')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  for (const dir of [join(place, ALDER), join(place, BIRCH), downloads, dataRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)')
  alderFolder = Number(folder.run(alder, ALDER, MADE).lastInsertRowid)
  birchFolder = Number(folder.run(birch, BIRCH, MADE).lastInsertRowid)
})

afterEach(() => {
  working.bytes = null
  vi.restoreAllMocks()
  rmSync(scratch, { recursive: true, force: true })
})

/** A file to add, in the scratch Downloads folder. */
function download(name: string, content = `made-up ${name}`): string {
  const path = join(downloads, name)
  writeFileSync(path, content)
  return path
}

const deps = (more: Partial<AddDeps> = {}): AddDeps => ({ root: place, dataRoot, ...more })
const add = (sources: string[], target: Partial<AddTarget> = {}, actor: Actor = staff, more: Partial<AddDeps> = {}): Promise<AddFilesResult> =>
  addFiles(db, actor, { clientId: alder, ...target }, sources, 'app', deps(more), NOW)

const rows = (): Row[] => db.prepare('SELECT * FROM client_files ORDER BY id').all() as Row[]
const audits = (): Array<Row & { after: unknown }> =>
  (db.prepare("SELECT actor_id, action, entity, entity_id, client_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as Row[]).map(({ after_json, ...entry }) => ({
    ...entry,
    after: after_json ? JSON.parse(String(after_json)) : null
  }))
/** A file's record as a scan would have left it, for a file already in a folder. */
const recorded = (folderId: number, relPath: string, more: Row = {}): number => {
  const row: Row = { folder_id: folderId, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: 1024, ...more }
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO client_files (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
const inFolder = (folderName: string, ...parts: string[]): string => join(place, folderName, ...parts)

/** What a call was refused with. */
async function refusal(run: () => Promise<unknown>): Promise<{ code: string; message: string; field?: string }> {
  try {
    await run()
  } catch (err) {
    const { code, message, field } = err as { code: string; message: string; field?: string }
    return field === undefined ? { code, message } : { code, message, field }
  }
  throw new Error('The call was not refused.')
}

const errorWith = (code: string): Error => Object.assign(new Error(`made-up ${code} at ${scratch}`), { code })

describe('adding a file to a client’s folder', () => {
  it('copies it into General, records it as added through the app by the person, and leaves the file it was given alone', async () => {
    const source = download('Engagement letter.pdf', 'made-up engagement letter')
    const before = statSync(source)

    const answer = await add([source])

    const placed = inFolder(ALDER, 'General', 'Engagement letter.pdf')
    expect(readFileSync(placed, 'utf8')).toBe('made-up engagement letter')
    expect(readFileSync(source, 'utf8')).toBe('made-up engagement letter')
    expect(statSync(source).mtimeMs).toBe(before.mtimeMs)
    // Nothing else in the sub-folder: the working copy is gone.
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual(['Engagement letter.pdf'])

    const [row] = rows()
    expect(answer).toEqual({ added: [{ id: row?.id, fileName: 'Engagement letter.pdf', subFolder: 'General', sizeBytes: 25, already: null }], skipped: [], cancelled: false })
    const onDisk = statSync(placed, { bigint: true })
    expect(row).toMatchObject({
      folder_id: alderFolder,
      rel_path: 'General/Engagement letter.pdf',
      file_name: 'Engagement letter.pdf',
      size_bytes: 25,
      modified_at: new Date(Number(onDisk.mtimeNs / 1_000_000n)).toISOString(),
      os_file_id: `${onDisk.dev}:${onDisk.ino}`,
      sha256: sha256Of('made-up engagement letter'),
      state: 'present',
      source: 'app',
      added_by: staff.id,
      created_by: staff.id,
      last_seen_at: NOW.toISOString(),
      created_at: NOW.toISOString()
    })
    expect(DEFAULT_SUB_FOLDER).toBe('General')
    expect(SUB_FOLDERS.map((sub) => sub.name)).toContain(DEFAULT_SUB_FOLDER)
  })

  it('writes an audit entry for each file on the client’s history, with no path in it', async () => {
    const answer = await add([download('Accounts 2026.pdf'), download('Trial balance.xlsx')], { subFolder: 'Accounts' })
    expect(audits()).toEqual([
      {
        actor_id: staff.id,
        action: 'files.add',
        entity: 'client_file',
        entity_id: String(answer.added[0]?.id),
        client_id: alder,
        summary: 'Added the file Accounts 2026.pdf to Accounts',
        before_json: null,
        after: { fileName: 'Accounts 2026.pdf', subFolder: 'Accounts', sizeBytes: 25, source: 'app' }
      },
      {
        actor_id: staff.id,
        action: 'files.add',
        entity: 'client_file',
        entity_id: String(answer.added[1]?.id),
        client_id: alder,
        summary: 'Added the file Trial balance.xlsx to Accounts',
        before_json: null,
        after: { fileName: 'Trial balance.xlsx', subFolder: 'Accounts', sizeBytes: 26, source: 'app' }
      }
    ])
    const written = JSON.stringify([audits(), answer])
    expect(written).not.toContain(scratch)
    expect(written).not.toContain('Downloads')
  })

  it('puts it in the sub-folder asked for, as the folder spells it', async () => {
    mkdirSync(inFolder(ALDER, 'ACCOUNTS'))
    const answer = await add([download('Accounts 2026.pdf')], { subFolder: 'Accounts' })
    expect(answer.added[0]).toMatchObject({ fileName: 'Accounts 2026.pdf', subFolder: 'ACCOUNTS' })
    expect(rows()[0]).toMatchObject({ rel_path: 'ACCOUNTS/Accounts 2026.pdf' })
    expect(readdirSync(inFolder(ALDER))).toEqual(['ACCOUNTS'])
    expect(existsSync(inFolder(ALDER, 'ACCOUNTS', 'Accounts 2026.pdf'))).toBe(true)
  })

  it('makes again a sub-folder a new folder starts with, and adds to one a person made', async () => {
    mkdirSync(inFolder(ALDER, 'Board minutes'))
    await add([download('VAT return Q3.pdf')], { subFolder: 'VAT' })
    await add([download('Minutes March.docx')], { subFolder: 'Board minutes' })
    expect(readdirSync(inFolder(ALDER, 'VAT'))).toEqual(['VAT return Q3.pdf'])
    expect(readdirSync(inFolder(ALDER, 'Board minutes'))).toEqual(['Minutes March.docx'])
    expect(rows().map((row) => row.rel_path)).toEqual(['VAT/VAT return Q3.pdf', 'Board minutes/Minutes March.docx'])
  })

  it('keeps the name’s characters a disk can hold, in one form however they were stored', async () => {
    const odd = download('Fee: note? 2026.pdf')
    const accented = download('Re\u0301sume\u0301.docx')
    const answer = await add([odd, accented])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Fee_ note_ 2026.pdf', 'R\u00e9sum\u00e9.docx'])
    expect(readdirSync(inFolder(ALDER, 'General')).sort()).toEqual(['Fee_ note_ 2026.pdf', 'R\u00e9sum\u00e9.docx'])
  })

  it('gives the copy to this account to change, whatever the file it came from allowed', async () => {
    const source = download('Read only.pdf')
    chmodSync(source, 0o444)
    await add([source])
    expect(statSync(inFolder(ALDER, 'General', 'Read only.pdf')).mode & 0o777).toBe(0o644)
    expect(statSync(source).mode & 0o777).toBe(0o444)
  })

  it('adds for a manager and a partner too, whoever the client is assigned to', async () => {
    const answer = await addFiles(db, partner, { clientId: alder }, [download('From the partner.pdf')], 'app', deps({ limitMs: 2_000 }), NOW)
    expect(answer.added).toHaveLength(1)
    expect(rows()[0]).toMatchObject({ added_by: partner.id })
  })

  it('copies a file that is in another client’s folder: it is a copy, and the other stays', async () => {
    mkdirSync(inFolder(BIRCH, 'General'))
    writeFileSync(inFolder(BIRCH, 'General', 'Shared template.docx'), 'made-up template')
    const answer = await add([inFolder(BIRCH, 'General', 'Shared template.docx')], {}, partner)
    expect(answer.added).toHaveLength(1)
    expect(readFileSync(inFolder(ALDER, 'General', 'Shared template.docx'), 'utf8')).toBe('made-up template')
    expect(existsSync(inFolder(BIRCH, 'General', 'Shared template.docx'))).toBe(true)
  })
})

describe('a name the folder already has', () => {
  it('is never replaced: the new file gets a number', async () => {
    mkdirSync(inFolder(ALDER, 'General'))
    writeFileSync(inFolder(ALDER, 'General', 'Letter.pdf'), 'the letter already there')
    writeFileSync(inFolder(ALDER, 'General', 'Letter (2).pdf'), 'the second letter already there')

    const answer = await add([download('Letter.pdf', 'a third letter')])

    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter (3).pdf'])
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter.pdf'), 'utf8')).toBe('the letter already there')
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter (2).pdf'), 'utf8')).toBe('the second letter already there')
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter (3).pdf'), 'utf8')).toBe('a third letter')
    expect(rows().map((row) => row.rel_path)).toEqual(['General/Letter (3).pdf'])
  })

  it('is taken however its letters are written', async () => {
    mkdirSync(inFolder(ALDER, 'General'))
    writeFileSync(inFolder(ALDER, 'General', 'LETTER.PDF'), 'the letter already there')
    const answer = await add([download('Letter.pdf')])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter (2).pdf'])
  })

  it('is one name for two files added together whose names differ only by how their letters are written', async () => {
    // A disk that tells the two apart would hold both; the folder then reads differently on a PC whose disk doesn't.
    const answer = await add([download('report.pdf', 'the first report'), download('REPORT.PDF', 'the second report')])
    expect(answer.added.map((file) => file.fileName)).toEqual(['report.pdf', 'REPORT (2).PDF'])
    expect(readFileSync(inFolder(ALDER, 'General', 'REPORT (2).PDF'), 'utf8')).toBe('the second report')
  })

  it('is taken by a file the index still has there, though it has gone from the disk', async () => {
    mkdirSync(inFolder(ALDER, 'General'))
    recorded(alderFolder, 'General/Letter.pdf')
    // Deeper in, and in another sub-folder (one with a name as long), the same name takes nothing.
    recorded(alderFolder, 'General/Old/Notes.pdf')
    recorded(alderFolder, 'Payroll/Notes.pdf')
    // Nor does the record of a file that has gone missing.
    recorded(alderFolder, 'General/Gone.pdf', { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z' })
    const answer = await add([download('Letter.pdf'), download('Notes.pdf'), download('Gone.pdf')])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter (2).pdf', 'Notes.pdf', 'Gone.pdf'])
  })

  it('is taken by a file of the same request', async () => {
    mkdirSync(join(downloads, 'Other'))
    writeFileSync(join(downloads, 'Other', 'Letter.pdf'), 'another letter of the same name')
    const answer = await add([download('Letter.pdf'), join(downloads, 'Other', 'Letter.pdf')])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter.pdf', 'Letter (2).pdf'])
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter (2).pdf'), 'utf8')).toBe('another letter of the same name')
  })

  it('gets the next number when another PC takes the name while the file is being copied', async () => {
    let calls = 0
    const steps = {
      link: async (from: string, to: string): Promise<void> => {
        // The first time, a file appears under the name just before it is taken.
        if (++calls === 1) writeFileSync(to, 'put there by another PC')
        await link(from, to)
      }
    }
    const answer = await add([download('Letter.pdf', 'this PC’s letter')], {}, staff, { steps })
    expect(answer.added.map((file) => file.fileName)).toEqual(['Letter (2).pdf'])
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter.pdf'), 'utf8')).toBe('put there by another PC')
    expect(readFileSync(inFolder(ALDER, 'General', 'Letter (2).pdf'), 'utf8')).toBe('this PC’s letter')
    expect(readdirSync(inFolder(ALDER, 'General')).sort()).toEqual(['Letter (2).pdf', 'Letter.pdf'])
    expect(rows().map((row) => row.rel_path)).toEqual(['General/Letter (2).pdf'])
  })
})

describe('what is skipped, with why', () => {
  it('skips what can’t be added and adds the rest', async () => {
    mkdirSync(join(downloads, 'A folder'))
    symlinkSync(download('Target.pdf'), join(downloads, 'A link.pdf'))
    const large = join(downloads, 'Large scan.pdf')
    writeFileSync(large, '')
    truncateSync(large, MAX_DOCUMENT_BYTES + 1)
    writeFileSync(join(dataRoot, 'aeterna.db'), 'the app’s own')
    mkdirSync(inFolder(ALDER, 'Accounts'))
    writeFileSync(inFolder(ALDER, 'Accounts', 'Already here.pdf'), 'in the folder')

    const answer = await add([
      join(downloads, 'No such file.pdf'),
      join(downloads, 'A folder'),
      join(downloads, 'A link.pdf'),
      large,
      join(dataRoot, 'aeterna.db'),
      inFolder(ALDER, 'Accounts', 'Already here.pdf'),
      download('Shortcut.lnk'),
      download('~$Letter.docx'),
      download('Thumbs.db'),
      download('Half done.pdf.partial'),
      download('.hidden notes'),
      download('Good one.pdf')
    ])

    expect(answer.skipped).toEqual([
      { name: 'No such file.pdf', reason: SKIPPED.notFound },
      { name: 'A folder', reason: SKIPPED.notAFile },
      { name: 'A link.pdf', reason: SKIPPED.notAFile },
      { name: 'Large scan.pdf', reason: SKIPPED.tooLarge },
      { name: 'aeterna.db', reason: SKIPPED.appData },
      { name: 'Already here.pdf', reason: SKIPPED.alreadyHere },
      { name: 'Shortcut.lnk', reason: SKIPPED.notKept },
      { name: '~$Letter.docx', reason: SKIPPED.notKept },
      { name: 'Thumbs.db', reason: SKIPPED.notKept },
      { name: 'Half done.pdf.partial', reason: SKIPPED.notKept }
    ])
    // A name that starts with a dot is given one that doesn't, as a stored document's is, so the file is seen and indexed.
    expect(answer.added.map((file) => file.fileName)).toEqual(['_hidden notes', 'Good one.pdf'])
    expect(readdirSync(inFolder(ALDER, 'General')).sort()).toEqual(['Good one.pdf', '_hidden notes'])
    expect(rows()).toHaveLength(2)
    expect(SKIPPED.tooLarge).toContain('200 MB')
  })

  it('takes a file of exactly 200 MB by its size, and one inside a data folder that isn’t there for a file like any other', async () => {
    // Nothing is copied here: the stand-in only shows the size was let through.
    const exact = join(downloads, 'Exactly.pdf')
    writeFileSync(exact, '')
    truncateSync(exact, MAX_DOCUMENT_BYTES)
    const answer = await add([exact], {}, staff, { dataRoot: join(scratch, 'No such data folder'), copyFile: () => Promise.reject(errorWith('ENOSPC')) })
    expect(answer.skipped).toEqual([{ name: 'Exactly.pdf', reason: 'The file couldn’t be copied in (ENOSPC).' }])
  })

  it('leaves nothing behind when a copy fails, and says so by the fault’s code alone', async () => {
    const copied: string[] = []
    const copyFile = (from: string, to: string): Promise<void> => {
      copied.push(to)
      // Half a file is written before the disk gives up.
      writeFileSync(to, readFileSync(from).subarray(0, 4))
      return Promise.reject(errorWith('EIO'))
    }
    const answer = await add([download('Letter.pdf')], {}, staff, { copyFile })
    expect(answer).toEqual({ added: [], skipped: [{ name: 'Letter.pdf', reason: 'The file couldn’t be copied in (EIO).' }], cancelled: false })
    // The working copy is made where the file will be, under a name the scan passes over.
    expect(copied).toHaveLength(1)
    expect(dirname(copied[0] ?? '')).toBe(inFolder(ALDER, 'General'))
    expect(copied[0]).toMatch(/Letter\.pdf\.[0-9a-f]{8}\.partial$/)
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual([])
    expect(rows()).toEqual([])
    expect(audits()).toEqual([])
    expect(JSON.stringify(answer)).not.toContain(scratch)
  })

  it('leaves nothing behind when the copy can’t be read back, and gives no code where the fault has none', async () => {
    const read: string[] = []
    const answer = await add([download('Letter.pdf'), download('Second.pdf')], {}, staff, {
      hashFile: (path) => {
        read.push(path)
        return path.includes('Letter') ? Promise.reject(new Error('made-up fault with no code')) : Promise.resolve({ sha256: sha256Of('stand-in'), bytes: 18 })
      }
    })
    expect(answer.skipped).toEqual([{ name: 'Letter.pdf', reason: 'The file couldn’t be copied in.' }])
    expect(answer.added.map((file) => file.fileName)).toEqual(['Second.pdf'])
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual(['Second.pdf'])
    // It is the copy that is read back, never the file it was copied from.
    expect(read.map((path) => dirname(path))).toEqual([inFolder(ALDER, 'General'), inFolder(ALDER, 'General')])
  })

  it('makes each copy durable before it is given its name, and leaves nothing behind when it can’t', async () => {
    const probe = await open(download('Probe.txt'), 'r')
    const handles = Object.getPrototypeOf(probe) as { sync(): Promise<void> }
    await probe.close()
    const sync = vi.spyOn(handles, 'sync')

    expect((await add([download('Letter.pdf'), download('Second.pdf')])).added).toHaveLength(2)
    expect(sync).toHaveBeenCalledTimes(2)

    sync.mockRejectedValueOnce(errorWith('EIO'))
    const answer = await add([download('Third.pdf')])
    expect(answer.skipped).toEqual([{ name: 'Third.pdf', reason: 'The file couldn’t be copied in (EIO).' }])
    expect(readdirSync(inFolder(ALDER, 'General')).sort()).toEqual(['Letter.pdf', 'Second.pdf'])
  })

  // Open files are counted where the system lists them, which only Linux does this way.
  it.skipIf(process.platform !== 'linux')('closes every copy it opened, whether or not it could be made durable', async () => {
    const openFiles = (): number => readdirSync('/proc/self/fd').length
    const probe = await open(download('Probe.txt'), 'r')
    const handles = Object.getPrototypeOf(probe) as { sync(): Promise<void> }
    await probe.close()
    const before = openFiles()

    const sources = Array.from({ length: 40 }, (_, n) => download(`File ${n}.pdf`))
    expect((await add(sources.slice(0, 20))).added).toHaveLength(20)
    vi.spyOn(handles, 'sync').mockRejectedValue(errorWith('EIO'))
    expect((await add(sources.slice(20))).skipped).toHaveLength(20)

    // Forty copies were opened; a file left open for each would show here.
    expect(openFiles()).toBeLessThan(before + 10)
  })

  it('never writes over, or removes, a working file that is already there', async () => {
    working.bytes = Buffer.from('3f2a3f2a', 'hex')
    mkdirSync(inFolder(ALDER, 'General'))
    const theirs = inFolder(ALDER, 'General', 'Letter.pdf.3f2a3f2a.partial')
    writeFileSync(theirs, 'another PC’s copy, half way')

    const answer = await add([download('Letter.pdf')])

    expect(answer.skipped).toEqual([{ name: 'Letter.pdf', reason: 'The file couldn’t be copied in (EEXIST).' }])
    expect(readFileSync(theirs, 'utf8')).toBe('another PC’s copy, half way')
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual(['Letter.pdf.3f2a3f2a.partial'])
  })

  it('leaves nothing behind when the file can’t be given its name', async () => {
    const steps = { link: () => Promise.reject(errorWith('EPERM')), rename: () => Promise.reject(errorWith('EROFS')) }
    const answer = await add([download('Letter.pdf')], {}, staff, { steps })
    expect(answer.skipped).toEqual([{ name: 'Letter.pdf', reason: 'The file couldn’t be copied in (EROFS).' }])
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual([])
    expect(rows()).toEqual([])
  })

  it('takes the copy out again when it can’t be recorded, and writes no audit entry', async () => {
    db.exec("CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'made-up fault in the database'); END")
    const answer = await add([download('Letter.pdf')])
    expect(answer).toEqual({ added: [], skipped: [{ name: 'Letter.pdf', reason: SKIPPED.notRecorded }], cancelled: false })
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual([])
    expect(rows()).toEqual([])
    expect(audits()).toEqual([])

    db.exec('DROP TRIGGER made_up_fault')
    expect((await add([download('Letter.pdf')])).added.map((file) => file.fileName)).toEqual(['Letter.pdf'])
  })
})

describe('a file that can’t be recorded and can’t be taken out again', () => {
  it('is still reported as not added, and is left for a scan to find', async () => {
    db.exec("CREATE TRIGGER made_up_fault BEFORE INSERT ON client_files BEGIN SELECT RAISE(ABORT, 'made-up fault in the database'); END")
    let renames = 0
    const steps = {
      link: () => Promise.reject(errorWith('EPERM')),
      // The rename into place works; the rename back does not.
      rename: (from: string, to: string): Promise<void> => (++renames === 1 ? rename(from, to) : Promise.reject(errorWith('EBUSY')))
    }
    const answer = await add([download('Letter.pdf')], {}, staff, { steps })
    expect(answer).toEqual({ added: [], skipped: [{ name: 'Letter.pdf', reason: SKIPPED.notRecorded }], cancelled: false })
    expect(readdirSync(inFolder(ALDER, 'General'))).toEqual(['Letter.pdf'])
    expect(rows()).toEqual([])
    expect(audits()).toEqual([])
  })
})

describe('what is refused as a whole, before any file is looked at', () => {
  it('refuses a member of staff a client that isn’t theirs', async () => {
    expect((await refusal(() => add([download('Letter.pdf')], { clientId: birch }, staff))).code).toBe('forbidden')
    expect(readdirSync(inFolder(BIRCH))).toEqual([])
    expect(rows()).toEqual([])
  })

  it('refuses a sub-folder that can’t be one, and one the folder doesn’t have', async () => {
    for (const subFolder of ['../Outside', 'Accounts/2026', '', 7, '.hidden']) {
      expect(await refusal(() => add([download('Letter.pdf')], { subFolder }))).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    }
    expect(await refusal(() => add([download('Letter.pdf')], { subFolder: 'Board minutes' }))).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(readdirSync(inFolder(ALDER))).toEqual([])
    expect(readdirSync(scratch).sort()).toEqual(['AppData', 'Client folders', 'Downloads'])
  })

  it('refuses a folder that was never made, and one that has gone, with what to do', async () => {
    db.prepare('UPDATE file_folders SET made_at = NULL WHERE id = ?').run(alderFolder)
    expect(await refusal(() => add([download('Letter.pdf')]))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
    db.prepare("UPDATE file_folders SET made_at = ?, missing_since = '2026-12-20T09:00:00.000Z' WHERE id = ?").run(MADE, alderFolder)
    expect(await refusal(() => add([download('Letter.pdf')]))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
    expect(FOLDER_MISSING).toContain('Make the folder again first')
  })

  it('refuses more files than one request adds, and says how to add more', async () => {
    const many = Array.from({ length: MOST_FILES_ADDED + 1 }, (_, n) => join(downloads, `File ${n}.pdf`))
    expect(await refusal(() => add(many))).toEqual({ code: 'invalid', message: TOO_MANY_FILES })
    // Exactly as many as one request adds is let through: none of these is there, so each is skipped.
    expect((await add(many.slice(1))).skipped).toHaveLength(MOST_FILES_ADDED)
    rmSync(inFolder(ALDER, 'General'), { recursive: true })
    expect(MOST_FILES_ADDED).toBe(500)
    expect(TOO_MANY_FILES).toContain('500')
    expect(readdirSync(inFolder(ALDER))).toEqual([])
  })
})

describe('where the same content was already filed', () => {
  it('names the client’s files that hold it, and files under other clients as far as the person may be told', async () => {
    const content = 'made-up standard terms'
    const here = recorded(alderFolder, 'Engagement and letters/Terms.pdf', { sha256: sha256Of(content) })
    const theirs = recorded(birchFolder, 'General/Terms of business.pdf', { sha256: sha256Of(content) })

    const forStaff = await add([download('Standard terms.pdf', content)])
    expect(forStaff.added[0]?.already).toEqual({ here: [{ id: here, fileName: 'Terms.pdf', subFolder: 'Engagement and letters' }], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 1 })

    const forPartner = await add([download('Standard terms again.pdf', content)], {}, partner)
    expect(forPartner.added[0]?.already).toEqual({
      here: [
        { id: here, fileName: 'Terms.pdf', subFolder: 'Engagement and letters' },
        { id: forStaff.added[0]?.id, fileName: 'Standard terms.pdf', subFolder: 'General' }
      ],
      hereMore: 0,
      elsewhere: [{ id: theirs, fileName: 'Terms of business.pdf', subFolder: 'General', client: { id: birch, code: 'CL0042', name: 'Birch Bakery Ltd' } }],
      elsewhereMore: 0,
      hidden: 0
    })
  })

  it('says so when the content is filed only under another client, by a count when the person may not see that client', async () => {
    const content = 'made-up content filed under another client'
    recorded(birchFolder, 'General/Theirs.pdf', { sha256: sha256Of(content) })
    const [file] = (await add([download('Ours.pdf', content)])).added
    expect(file?.already).toEqual({ here: [], hereMore: 0, elsewhere: [], elsewhereMore: 0, hidden: 1 })
  })

  it('says nothing for a content filed nowhere else, for files added together, and for an empty file', async () => {
    recorded(alderFolder, 'General/Empty before.txt', { size_bytes: 0, sha256: sha256Of('') })
    const answer = await add([download('One.pdf', 'the same made-up content'), download('Two.pdf', 'the same made-up content'), download('Empty.txt', ''), download('Alone.pdf')])
    expect(answer.added.map((file) => [file.fileName, file.already])).toEqual([
      ['One.pdf', null],
      ['Two.pdf', null],
      ['Empty.txt', null],
      ['Alone.pdf', null]
    ])
  })

  it('names the first ten of the client’s files that hold it and counts the rest, a sealed one without a sub-folder', async () => {
    const content = 'made-up content filed many times'
    const document = Number(
      db.prepare("INSERT INTO documents (client_id, file_name, rel_path, category, size_bytes, added_by) VALUES (?, 'Sealed copy.pdf', 'CL0041/1-sealed.pdf.enc', 'identity', 2048, ?)").run(alder, partner.id).lastInsertRowid
    )
    const sealed = recorded(alderFolder, 'Accounts/A sealed copy.pdf', { state: 'sealed', document_id: document, sha256: sha256Of(content) })
    for (let n = 1; n <= 11; n++) recorded(alderFolder, `Accounts/Copy ${String(n).padStart(2, '0')}.pdf`, { sha256: sha256Of(content) })
    const [file] = (await add([download('Another copy.pdf', content)])).added
    expect(file?.already?.here).toHaveLength(10)
    expect(file?.already?.here[0]).toEqual({ id: sealed, fileName: 'A sealed copy.pdf', subFolder: null })
    expect(file?.already?.here[1]).toMatchObject({ fileName: 'Copy 01.pdf', subFolder: 'Accounts' })
    expect(file?.already?.hereMore).toBe(2)
  })
})
