/**
 * P11.39: renaming a client's file and keeping a note on it
 * (src/main/files/change.ts; docs/04_TRD.md §9.19, "Renaming and notes"): a
 * file is named by its record, takes the name a person typed or is refused
 * in words, keeps its type, replaces nothing, and its record is written the
 * moment the file has its name.
 *
 * Real files in a scratch place and a real database. Clients, people, names
 * and content are made up.
 */
import type * as FsPromises from 'node:fs/promises'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@main/db/connection'
import {
  CHANGED_MEANWHILE,
  MOST_NOTE,
  NAME_REFUSED,
  NOT_RECORDED,
  NOT_UNDONE,
  missingWords,
  nameFrom,
  stillRecordedWords,
  takenWords,
  updateFile,
  type ChangeDeps
} from '@main/files/change'
import { MARKER_FILE } from '@main/files/location'
import { goneWords, notAFileWords } from '@main/files/open'
import { FOLDER_MISSING, NOT_REACHED, type PlaceSteps } from '@main/files/place'
import { modifiedInstant } from '@main/files/walk'
import { conflict } from '@main/ipc/errors'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

/**
 * Switches on the disk. `fails` makes the listing of a folder fail, as a share
 * that stopped answering would. `after` runs once, straight after a listing
 * has been read. `folds` makes a name found however its letters' case is
 * written, as on a Windows or a Mac disk: the disk the tests run on tells
 * 'a.pdf' from 'A.pdf'.
 */
const disk = vi.hoisted(() => ({ fails: false, after: null as (() => void) | null, folds: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const path = await import('node:path')
  const readdir = (async (...args: Parameters<typeof real.readdir>) => {
    if (disk.fails) throw Object.assign(new Error('made-up fault'), { code: 'EIO' })
    const names = await real.readdir(...args)
    const then = disk.after
    disk.after = null
    then?.()
    return names
  }) as typeof real.readdir
  const lstat = (async (...args: Parameters<typeof real.lstat>) => {
    try {
      return await real.lstat(...args)
    } catch (err) {
      if (!disk.folds) throw err
      const [asked, options] = args
      const wanted = path.basename(String(asked)).toLowerCase()
      const spelled = (await real.readdir(path.dirname(String(asked)))).find((name) => name.toLowerCase() === wanted)
      if (spelled === undefined) throw err
      return real.lstat(path.join(path.dirname(String(asked)), spelled), options)
    }
  }) as typeof real.lstat
  return { ...real, readdir, lstat }
})

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const NOW = new Date('2026-12-27T10:15:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const partner = actorFor('partner')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let documentsRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let placeAsked = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-change-')))
  place = join(scratch, 'Client folders')
  documentsRoot = join(scratch, 'AppData', 'AETERNA CRM', 'documents')
  for (const dir of [join(place, ALDER), documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  alderFolder = Number(db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)').run(alder, ALDER, MADE).lastInsertRowid)
  placeAsked = 0
})

afterEach(() => {
  disk.fails = false
  disk.after = null
  disk.folds = false
  rmSync(scratch, { recursive: true, force: true })
})

const deps = (steps: Partial<PlaceSteps> = {}, more: Partial<ChangeDeps> = {}): ChangeDeps => ({
  place: async () => {
    placeAsked++
    return { root: place, steps }
  },
  documents: () => ({ documentsRoot, dataRoot: dirname(documentsRoot), platform: {} as never }),
  ...more
})

const insert = (table: string, row: Row): number => {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
/** A file's record, and the file itself unless told otherwise. The record has the file's own size and time, as a scan would have left them. */
function file(relPath: string, options: { content?: string | null; row?: Row } = {}): number {
  const content = options.content === undefined ? 'made-up content' : options.content
  let modifiedAt: string | null = null
  if (content !== null) {
    const onDisk = join(place, ALDER, ...relPath.split('/'))
    mkdirSync(dirname(onDisk), { recursive: true })
    writeFileSync(onDisk, content)
    modifiedAt = modifiedInstant(lstatSync(onDisk, { bigint: true }).mtimeNs)
  }
  const row = { folder_id: alderFolder, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: (content ?? '').length, modified_at: modifiedAt, ...options.row }
  return insert('client_files', row)
}
const inAlder = (...parts: string[]): string => join(place, ALDER, ...parts)
const namesIn = (...parts: string[]): string[] => readdirSync(inAlder(...parts)).sort()
const rowOf = (id: number): Row => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Row
const audits = (): Row[] => db.prepare("SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'files.%' OR action LIKE 'documents.%' ORDER BY id").all() as Row[]
const rename$ = (id: number, fileName: unknown, steps: Partial<PlaceSteps> = {}): Promise<unknown> => updateFile(db, staff, { id, values: { fileName } }, deps(steps), NOW)

/** What a call was refused with. */
async function refusal(run: () => Promise<unknown> | unknown): Promise<{ code: string; message: string; field?: string }> {
  try {
    await run()
  } catch (err) {
    const { code, message, field } = err as { code: string; message: string; field?: string }
    return field === undefined ? { code, message } : { code, message, field }
  }
  throw new Error('The call was not refused.')
}
const nameRefused = (typed: unknown, current: string): { code: string; message: string; field?: string } => {
  try {
    nameFrom(typed, current)
  } catch (err) {
    const { code, message, field } = err as { code: string; message: string; field?: string }
    return { code, message, field }
  }
  throw new Error(`${String(typed)} was not refused.`)
}

describe('the name a file is to have', () => {
  it('is the name typed, when it ends as the file does, in any case', () => {
    expect(nameFrom('Engagement letter.pdf', 'Scan 0001.pdf')).toBe('Engagement letter.pdf')
    expect(nameFrom('  Engagement letter.PDF  ', 'Scan 0001.pdf')).toBe('Engagement letter.PDF')
    expect(nameFrom('Setup.exe', 'Installer.EXE')).toBe('Setup.exe')
  })

  it('is given the file’s own ending when it was typed without it', () => {
    expect(nameFrom('Engagement letter', 'Scan 0001.pdf')).toBe('Engagement letter.pdf')
    expect(nameFrom('Engagement letter v1.2', 'Scan 0001.pdf')).toBe('Engagement letter v1.2.pdf')
    expect(nameFrom('pdf', 'Scan 0001.pdf')).toBe('pdf.pdf')
    expect(nameFrom('Year end 31.12.2026', 'Accounts.XLSX')).toBe('Year end 31.12.2026.XLSX')
  })

  it('takes the ending of a type the app opens, so a file saved under the wrong ending can be put right', () => {
    expect(nameFrom('Bank statement.pdf', 'winmail.dat')).toBe('Bank statement.pdf')
    expect(nameFrom('Bank statement.pdf', 'statement')).toBe('Bank statement.pdf')
    expect(nameFrom('Budget.xlsx', 'Budget.csv')).toBe('Budget.xlsx')
  })

  it('never makes a program, a script or a shortcut of a file', () => {
    expect(nameFrom('Invoice.exe', 'Invoice.pdf')).toBe('Invoice.exe.pdf')
    expect(nameFrom('Invoice.pdf.bat', 'Invoice.pdf')).toBe('Invoice.pdf.bat.pdf')
    expect(nameFrom('Invoice.lnk', 'Invoice.docx')).toBe('Invoice.lnk.docx')
    expect(nameFrom('Macro.js', 'Notes.txt')).toBe('Macro.js.txt')
  })

  it('lets a file with no ending keep none or take one the app opens, and no other', () => {
    expect(nameFrom('Statement March', 'statement')).toBe('Statement March')
    expect(nameFrom('Statement.docx', 'statement')).toBe('Statement.docx')
    for (const typed of ['run.bat', 'Statement v1.2', 'Statement.final']) expect(nameRefused(typed, 'statement')).toEqual({ code: 'invalid', message: NAME_REFUSED.ending, field: 'fileName' })
  })

  it('is kept in NFC, however it was typed', () => {
    expect(nameFrom('Cafe\u0301 receipts.pdf', 'Scan.pdf')).toBe('Caf\u00e9 receipts.pdf')
  })

  it('is refused when nothing was typed', () => {
    for (const typed of ['', '   ', null, undefined, 12, {}, ['Letter.pdf']]) expect(nameRefused(typed, 'Scan.pdf')).toEqual({ code: 'invalid', message: NAME_REFUSED.empty, field: 'fileName' })
  })

  it('is refused, not quietly changed, when a disk can’t hold it as typed', () => {
    const typed = ['Accounts/2026.pdf', 'Accounts\\2026.pdf', 'Which year?.pdf', 'A: draft.pdf', 'Draft*.pdf', '"Final".pdf', '<Final>.pdf', 'A|B.pdf', '.hidden.pdf', 'Tab\there.pdf', `${'a'.repeat(177)}.pdf`]
    for (const name of typed) expect(nameRefused(name, 'Scan.pdf')).toEqual({ code: 'invalid', message: NAME_REFUSED.notSafe, field: 'fileName' })
    // 180 characters with its ending is the longest.
    expect(nameFrom('a'.repeat(176), 'Scan.pdf')).toBe(`${'a'.repeat(176)}.pdf`)
    expect(nameRefused('a'.repeat(177), 'Scan.pdf').message).toBe(NAME_REFUSED.notSafe)
    // A file with no ending can't end in a dot either, and a name that is only a way into a folder is no name.
    for (const name of ['statement.', '/', '\\', 'Accounts/con']) expect(nameRefused(name, 'statement').message).toBe(NAME_REFUSED.notSafe)
  })

  it('is refused when Windows keeps the name for itself', () => {
    for (const typed of ['CON', 'nul.pdf', 'Aux', 'com1', 'LPT9.pdf']) expect(nameRefused(typed, 'Scan.pdf')).toEqual({ code: 'invalid', message: NAME_REFUSED.reserved, field: 'fileName' })
    expect(nameFrom('Console', 'Scan.pdf')).toBe('Console.pdf')
  })

  it('is refused when the scan would pass it over, so the file would lose its record', () => {
    expect(nameRefused('~$Letter.docx', 'Letter.docx')).toEqual({ code: 'invalid', message: NAME_REFUSED.notKept, field: 'fileName' })
    expect(nameRefused('desktop.ini', 'settings.ini').message).toBe(NAME_REFUSED.notKept)
    expect(nameRefused('Thumbs.db', 'Clients.db').message).toBe(NAME_REFUSED.notKept)
  })
})

describe('renaming a file', () => {
  it('renames the file where it is and its record with it, on the client’s history', async () => {
    const tag = insert('file_tags', { name: 'Made-up pack' })
    const id = file('Accounts/Scan 0001.pdf', { row: { sha256: 'ab'.repeat(32), note: 'Signed copy', source: 'app', added_by: partner.id } })
    insert('client_file_tags', { file_id: id, tag_id: tag })

    expect(await updateFile(db, staff, { id, values: { fileName: 'Accounts 2026' } }, deps(), NOW)).toEqual({ id, fileName: 'Accounts 2026.pdf', note: 'Signed copy' })

    expect(namesIn('Accounts')).toEqual(['Accounts 2026.pdf'])
    expect(readFileSync(inAlder('Accounts', 'Accounts 2026.pdf'), 'utf8')).toBe('made-up content')
    // Its place and its name change; its tags, its note, who added it, where it came from and its fingerprint stay.
    expect(rowOf(id)).toMatchObject({ rel_path: 'Accounts/Accounts 2026.pdf', file_name: 'Accounts 2026.pdf', state: 'present', updated_by: staff.id, updated_at: NOW.toISOString() })
    expect(rowOf(id)).toMatchObject({ sha256: 'ab'.repeat(32), note: 'Signed copy', source: 'app', added_by: partner.id })
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([tag])
    expect(audits()).toEqual([
      {
        action: 'files.update',
        entity: 'client_file',
        entity_id: String(id),
        client_id: alder,
        actor_id: staff.id,
        summary: 'Renamed the file Scan 0001.pdf to Accounts 2026.pdf',
        before_json: JSON.stringify({ fileName: 'Scan 0001.pdf' }),
        after_json: JSON.stringify({ fileName: 'Accounts 2026.pdf' })
      }
    ])
    expect(JSON.stringify(audits())).not.toContain(scratch)
  })

  it('keeps a file’s folders, however deep it lies, and renames one at the top of the client’s folder', async () => {
    const deep = file('Accounts/2026/Drafts/Draft.docx')
    const top = file('Loose.txt')
    await rename$(deep, 'Final')
    await rename$(top, 'Read me first')
    expect(rowOf(deep)).toMatchObject({ rel_path: 'Accounts/2026/Drafts/Final.docx', file_name: 'Final.docx' })
    expect(rowOf(top)).toMatchObject({ rel_path: 'Read me first.txt', file_name: 'Read me first.txt' })
    expect(namesIn('Accounts', '2026', 'Drafts')).toEqual(['Final.docx'])
    expect(namesIn()).toEqual(['Accounts', 'Read me first.txt'])
  })

  it('writes nothing, and asks nothing of the disk, when the name is the one the file has', async () => {
    const id = file('General/Letter.pdf', { row: { note: 'As sent' } })
    expect(await updateFile(db, staff, { id, values: { fileName: 'Letter.pdf', note: ' As sent ' } }, deps(), NOW)).toEqual({ id, fileName: 'Letter.pdf', note: 'As sent' })
    expect(await updateFile(db, staff, { id, values: { fileName: 'Letter' } }, deps(), NOW)).toEqual({ id, fileName: 'Letter.pdf', note: 'As sent' })
    expect(await updateFile(db, staff, { id, values: {} }, deps(), NOW)).toEqual({ id, fileName: 'Letter.pdf', note: 'As sent' })
    expect(await updateFile(db, staff, { id }, deps(), NOW)).toEqual({ id, fileName: 'Letter.pdf', note: 'As sent' })
    expect(audits()).toEqual([])
    expect(placeAsked).toBe(0)
    expect(rowOf(id).updated_by).toBeNull()
  })

  it('changes the way a name’s letters are written, which is the file’s own name still', async () => {
    const id = file('General/letter to hmrc.pdf')
    expect(await rename$(id, 'Letter to HMRC.pdf')).toMatchObject({ fileName: 'Letter to HMRC.pdf' })
    expect(namesIn('General')).toEqual(['Letter to HMRC.pdf'])
    expect(rowOf(id).rel_path).toBe('General/Letter to HMRC.pdf')

    // On a disk that keeps one file for both spellings, a look for the new name finds the file itself: that is not a name taken.
    disk.folds = true
    expect(await rename$(id, 'LETTER TO HMRC.PDF')).toMatchObject({ fileName: 'LETTER TO HMRC.PDF' })
    expect(namesIn('General')).toEqual(['LETTER TO HMRC.PDF'])
    expect(rowOf(id).rel_path).toBe('General/LETTER TO HMRC.PDF')
  })

  it('never takes a name something in the folder has, however its letters are written', async () => {
    const id = file('General/Scan 0001.pdf')
    file('General/Letter.pdf', { content: 'another letter' })
    mkdirSync(inAlder('General', 'Receipts.pdf'))
    writeFileSync(inAlder('General', 'INVOICE.PDF'), 'found by no scan yet')

    for (const typed of ['Letter', 'LETTER.pdf', 'Receipts', 'invoice']) {
      const name = nameFrom(typed, 'Scan 0001.pdf')
      expect(await refusal(() => rename$(id, typed))).toEqual({ code: 'conflict', message: takenWords(name), field: 'fileName' })
    }
    expect(namesIn('General')).toEqual(['INVOICE.PDF', 'Letter.pdf', 'Receipts.pdf', 'Scan 0001.pdf'])
    expect(readFileSync(inAlder('General', 'Letter.pdf'), 'utf8')).toBe('another letter')
    expect(rowOf(id).rel_path).toBe('General/Scan 0001.pdf')
    expect(audits()).toEqual([])
  })

  it('never replaces a file whose name differs from the file’s own only by its letters’ case', async () => {
    // A disk that tells the two apart can hold both; the app still keeps one name for both spellings.
    const id = file('General/letter.pdf')
    writeFileSync(inAlder('General', 'Letter.pdf'), 'the other letter')
    if (namesIn('General').length === 2) {
      expect(await refusal(() => rename$(id, 'Letter.pdf'))).toEqual({ code: 'conflict', message: takenWords('Letter.pdf'), field: 'fileName' })
      expect(readFileSync(inAlder('General', 'Letter.pdf'), 'utf8')).toBe('the other letter')
      expect(readFileSync(inAlder('General', 'letter.pdf'), 'utf8')).toBe('made-up content')
    }
  })

  it('never takes a name another file is still recorded under, and takes one a missing file had', async () => {
    const id = file('General/Scan 0001.pdf')
    file('General/Deleted yesterday.pdf', { content: null })
    file('General/Long gone.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    // The same name in another sub-folder, and one deeper in, take nothing here.
    file('Accounts/Free.pdf')
    file('General/Old/Free.pdf')

    expect(await refusal(() => rename$(id, 'DELETED YESTERDAY'))).toEqual({ code: 'conflict', message: stillRecordedWords('DELETED YESTERDAY.pdf'), field: 'fileName' })
    expect(namesIn('General')).toEqual(['Old', 'Scan 0001.pdf'])

    expect(await rename$(id, 'Free')).toMatchObject({ fileName: 'Free.pdf' })
    expect(await rename$(id, 'Long gone')).toMatchObject({ fileName: 'Long gone.pdf' })
    expect(namesIn('General')).toEqual(['Long gone.pdf', 'Old'])
  })

  it('says a file is missing when it has gone, and opens nothing through a link', async () => {
    const gone = file('General/Deleted.pdf', { content: null })
    expect(await refusal(() => rename$(gone, 'Kept'))).toEqual({ code: 'not_found', message: goneWords('Deleted.pdf') })

    const linked = file('General/Linked.pdf', { content: null })
    mkdirSync(inAlder('General'))
    writeFileSync(join(scratch, 'elsewhere.pdf'), 'outside the place')
    symlinkSync(join(scratch, 'elsewhere.pdf'), inAlder('General', 'Linked.pdf'))
    expect(await refusal(() => rename$(linked, 'Kept'))).toEqual({ code: 'conflict', message: notAFileWords('Linked.pdf') })
    expect(namesIn('General')).toEqual(['Linked.pdf'])
    expect(existsSync(join(scratch, 'elsewhere.pdf'))).toBe(true)
    expect(audits()).toEqual([])
  })

  it('is refused in the folder’s own words when the client’s folder has gone', async () => {
    const id = file('General/Letter.pdf')
    renameSync(inAlder(), join(place, 'Moved away'))
    expect(await refusal(() => rename$(id, 'Kept'))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
  })

  it('is refused, with nothing changed, while the place is not ready on this PC', async () => {
    const id = file('General/Letter.pdf')
    const notReady = deps({}, { place: () => Promise.reject(conflict('The client folders have no place yet.')) })
    expect(await refusal(() => updateFile(db, staff, { id, values: { fileName: 'Kept' } }, notReady, NOW))).toEqual({ code: 'conflict', message: 'The client folders have no place yet.' })
    expect(namesIn('General')).toEqual(['Letter.pdf'])
    expect(audits()).toEqual([])
  })

  it('says the folders can’t be reached when the folder can’t be listed', async () => {
    const id = file('General/Letter.pdf')
    disk.fails = true
    expect(await refusal(() => rename$(id, 'Kept'))).toEqual({ code: 'conflict', message: NOT_REACHED })
    disk.fails = false
    expect(namesIn('General')).toEqual(['Letter.pdf'])
  })

  it('records what the file is now, when it has changed since it was last looked at', async () => {
    // Saved again since the last scan: one at another time, one at another size.
    const later = file('General/Later.pdf', { row: { sha256: 'cd'.repeat(32), modified_at: '2026-11-30T08:00:00.000Z' } })
    const grown = file('General/Grown.pdf', { row: { sha256: 'ef'.repeat(32), size_bytes: 3 } })
    const steady = file('General/Steady.pdf', { row: { sha256: 'aa'.repeat(32) } })
    const time = (id: number): unknown => modifiedInstant(lstatSync(inAlder(...String(rowOf(id).rel_path).split('/')), { bigint: true }).mtimeNs)
    await rename$(later, 'Later still')
    await rename$(grown, 'Grown since')
    await rename$(steady, 'Steady as ever')

    // Recorded as changed, with what was read of the file, and to be read again; a file as its record had it keeps its fingerprint.
    expect(rowOf(later)).toMatchObject({ rel_path: 'General/Later still.pdf', size_bytes: 15, modified_at: time(later), sha256: null })
    expect(rowOf(grown)).toMatchObject({ rel_path: 'General/Grown since.pdf', size_bytes: 15, modified_at: time(grown), sha256: null })
    expect(rowOf(steady)).toMatchObject({ rel_path: 'General/Steady as ever.pdf', size_bytes: 15, modified_at: time(steady), sha256: 'aa'.repeat(32) })
    // The system's own ID for the file is kept as last read.
    expect(rowOf(steady).os_file_id).toMatch(/^\d+:\d+$/)
  })

  it('says why in words when the disk refuses the rename, and waits out a brief lock', async () => {
    const id = file('General/Open in Word.docx')
    const refused = await refusal(() => rename$(id, 'Closed', { rename: () => Promise.reject(Object.assign(new Error(`made-up fault at ${place}`), { code: 'EROFS' })) }))
    expect(refused).toEqual({ code: 'conflict', message: 'Open in Word.docx couldn’t be renamed (EROFS). If it is open in a program, close it there, then try again.' })
    const noCode = await refusal(() => rename$(id, 'Closed', { rename: () => Promise.reject(new Error('made-up fault')) }))
    expect(noCode.message).toBe('Open in Word.docx couldn’t be renamed. If it is open in a program, close it there, then try again.')
    expect(rowOf(id).rel_path).toBe('General/Open in Word.docx')
    expect(audits()).toEqual([])

    let tries = 0
    const held = (from: string, to: string): Promise<void> => (++tries < 3 ? Promise.reject(Object.assign(new Error('made-up lock'), { code: 'EBUSY' })) : rename(from, to))
    expect(await rename$(id, 'Closed', { rename: held })).toMatchObject({ fileName: 'Closed.docx' })
    expect(tries).toBe(3)
    expect(namesIn('General')).toEqual(['Closed.docx'])
  })

  it('refuses a name taken between the listing and the rename', async () => {
    const id = file('General/Scan 0001.pdf')
    // Another PC puts a file there once the folder has been listed.
    disk.after = () => writeFileSync(inAlder('General', 'Letter.pdf'), 'from another PC')
    expect(await refusal(() => rename$(id, 'Letter'))).toEqual({ code: 'conflict', message: takenWords('Letter.pdf'), field: 'fileName' })
    expect(readFileSync(inAlder('General', 'Letter.pdf'), 'utf8')).toBe('from another PC')
    expect(rowOf(id).rel_path).toBe('General/Scan 0001.pdf')
  })

  it('writes the record the moment the file has its name, before anything else can run', async () => {
    const id = file('General/Scan 0001.pdf')
    const seen: unknown[] = []
    const watched = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      // What a scan started by the change would find, were it to run as soon as anything is waited for.
      setImmediate(() => seen.push(rowOf(id).rel_path))
    }
    await rename$(id, 'Letter', { rename: watched })
    await new Promise((resolve) => setImmediate(resolve))
    expect(seen).toEqual(['General/Letter.pdf'])
  })

  it('gives the file its old name back when its record can’t be written', async () => {
    const id = file('General/Scan 0001.pdf', { row: { note: 'Before' } })
    db.exec("CREATE TRIGGER made_up_fault BEFORE UPDATE ON client_files WHEN NEW.rel_path LIKE '%Blocked%' BEGIN SELECT RAISE(ABORT, 'made-up fault'); END")
    expect(await refusal(() => updateFile(db, staff, { id, values: { fileName: 'Blocked', note: 'After' } }, deps(), NOW))).toEqual({ code: 'conflict', message: NOT_RECORDED })
    expect(namesIn('General')).toEqual(['Scan 0001.pdf'])
    expect(rowOf(id)).toMatchObject({ rel_path: 'General/Scan 0001.pdf', note: 'Before' })
    expect(audits()).toEqual([])
  })

  it('gives the file its old name back when its record is no longer a present file’s', async () => {
    const id = file('General/Scan 0001.pdf')
    // A scan on another PC calls the file missing while this one renames it.
    const meanwhile = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ?").run(MADE, id)
    }
    expect(await refusal(() => rename$(id, 'Letter', { rename: meanwhile }))).toEqual({ code: 'conflict', message: NOT_RECORDED })
    expect(namesIn('General')).toEqual(['Scan 0001.pdf'])
    expect(rowOf(id)).toMatchObject({ rel_path: 'General/Scan 0001.pdf', state: 'missing' })
    expect(audits()).toEqual([])
  })

  it('says so when the record can’t be written and the old name can’t be given back', async () => {
    const id = file('General/Scan 0001.pdf')
    db.exec("CREATE TRIGGER made_up_fault BEFORE UPDATE ON client_files WHEN NEW.rel_path LIKE '%Blocked%' BEGIN SELECT RAISE(ABORT, 'made-up fault'); END")
    let renames = 0
    const once = (from: string, to: string): Promise<void> => (++renames === 1 ? rename(from, to) : Promise.reject(Object.assign(new Error('made-up fault'), { code: 'EROFS' })))
    expect(await refusal(() => rename$(id, 'Blocked', { rename: once }))).toEqual({ code: 'conflict', message: NOT_UNDONE })
    expect(namesIn('General')).toEqual(['Blocked.pdf'])
    expect(rowOf(id).rel_path).toBe('General/Scan 0001.pdf')

    // And when something took the old name meanwhile, it is left alone.
    const other = file('General/Scan 0002.pdf')
    const taken = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      writeFileSync(inAlder('General', 'Scan 0002.pdf'), 'from another PC')
    }
    expect(await refusal(() => rename$(other, 'Blocked too', { rename: taken }))).toEqual({ code: 'conflict', message: NOT_UNDONE })
    expect(readFileSync(inAlder('General', 'Scan 0002.pdf'), 'utf8')).toBe('from another PC')
    expect(readFileSync(inAlder('General', 'Blocked too.pdf'), 'utf8')).toBe('made-up content')
  })

  it('is for those who may see the client, and names a record that exists', async () => {
    const id = file('General/Letter.pdf')
    db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(partner.id, alder)
    expect((await refusal(() => rename$(id, 'Kept'))).code).toBe('forbidden')
    expect((await refusal(() => updateFile(db, staff, { id, values: { note: 'Mine now' } }, deps(), NOW))).code).toBe('forbidden')
    expect(await updateFile(db, partner, { id, values: { fileName: 'Kept' } }, deps(), NOW)).toMatchObject({ fileName: 'Kept.pdf' })
    expect((await refusal(() => rename$(9_999, 'Kept'))).code).toBe('not_found')
    for (const req of [{}, { id: 'one' }, null, 'Letter.pdf']) expect((await refusal(() => updateFile(db, partner, req, deps(), NOW))).code).toBe('invalid')
    expect((await refusal(() => updateFile(db, partner, { id, values: 'Kept' }, deps(), NOW))).code).toBe('invalid')
    expect(birch).toBeGreaterThan(0)
  })
})

describe('a note on a file', () => {
  it('is kept, changed and cleared without the disk being asked anything', async () => {
    const id = file('General/Letter.pdf', { row: { sha256: 'ab'.repeat(32) } })
    expect(await updateFile(db, staff, { id, values: { note: '  Signed by both directors  ' } }, deps(), NOW)).toEqual({ id, fileName: 'Letter.pdf', note: 'Signed by both directors' })
    expect(rowOf(id)).toMatchObject({ note: 'Signed by both directors', rel_path: 'General/Letter.pdf', sha256: 'ab'.repeat(32), updated_by: staff.id })
    expect(await updateFile(db, staff, { id, values: { note: 'Signed by one' } }, deps(), NOW)).toMatchObject({ note: 'Signed by one' })
    expect(await updateFile(db, staff, { id, values: { note: '' } }, deps(), NOW)).toMatchObject({ note: null })
    expect(rowOf(id).note).toBeNull()
    expect(placeAsked).toBe(0)
    expect(audits().map((entry) => [entry.action, entry.summary, entry.before_json, entry.after_json])).toEqual([
      ['files.update', 'Changed the note on the file Letter.pdf', JSON.stringify({ note: null }), JSON.stringify({ note: 'Signed by both directors' })],
      ['files.update', 'Changed the note on the file Letter.pdf', JSON.stringify({ note: 'Signed by both directors' }), JSON.stringify({ note: 'Signed by one' })],
      ['files.update', 'Changed the note on the file Letter.pdf', JSON.stringify({ note: 'Signed by one' }), JSON.stringify({ note: null })]
    ])
  })

  it('can be as long as a stored document’s, and no longer', async () => {
    const id = file('General/Letter.pdf')
    expect(MOST_NOTE).toBe(2_000)
    expect(await updateFile(db, staff, { id, values: { note: 'n'.repeat(2_000) } }, deps(), NOW)).toMatchObject({ note: 'n'.repeat(2_000) })
    expect(await refusal(() => updateFile(db, staff, { id, values: { note: 'n'.repeat(2_001) } }, deps(), NOW))).toMatchObject({ code: 'invalid', field: 'note' })
    expect(await refusal(() => updateFile(db, staff, { id, values: { note: { text: 'no' } } }, deps(), NOW))).toMatchObject({ code: 'invalid', field: 'note' })
  })

  it('goes on the same entry as a new name when both change', async () => {
    const id = file('General/Scan 0001.pdf', { row: { note: 'Unsigned' } })
    expect(await updateFile(db, staff, { id, values: { fileName: 'Engagement letter', note: 'Signed' } }, deps(), NOW)).toEqual({ id, fileName: 'Engagement letter.pdf', note: 'Signed' })
    expect(rowOf(id)).toMatchObject({ rel_path: 'General/Engagement letter.pdf', note: 'Signed' })
    expect(audits().map((entry) => [entry.summary, entry.before_json, entry.after_json])).toEqual([
      ['Renamed the file Scan 0001.pdf to Engagement letter.pdf and changed its note', JSON.stringify({ fileName: 'Scan 0001.pdf', note: 'Unsigned' }), JSON.stringify({ fileName: 'Engagement letter.pdf', note: 'Signed' })]
    ])
  })

  it('can be changed on a missing file, whose name can’t', async () => {
    const id = file('General/Lost.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    expect(await refusal(() => rename$(id, 'Found'))).toEqual({ code: 'conflict', message: missingWords('Lost.pdf'), field: 'fileName' })
    expect(await refusal(() => updateFile(db, staff, { id, values: { fileName: 'Found', note: 'Ask the client' } }, deps(), NOW))).toMatchObject({ code: 'conflict' })
    expect(rowOf(id).note).toBeNull()
    expect(await updateFile(db, staff, { id, values: { note: 'Ask the client for another copy' } }, deps(), NOW)).toEqual({ id, fileName: 'Lost.pdf', note: 'Ask the client for another copy' })
    expect(rowOf(id)).toMatchObject({ state: 'missing', note: 'Ask the client for another copy' })
    expect(placeAsked).toBe(0)
  })

  it('is refused when the record stopped being a file’s in a folder meanwhile', async () => {
    const id = file('General/Letter.pdf')
    // As when another PC seals the file between the record being read and the note being written: the write takes no row.
    db.exec('CREATE TRIGGER made_up_seal BEFORE UPDATE OF note ON client_files BEGIN SELECT RAISE(IGNORE); END')
    expect(await refusal(() => updateFile(db, staff, { id, values: { note: 'Too late' } }, deps(), NOW))).toEqual({ code: 'conflict', message: CHANGED_MEANWHILE })
    expect(audits()).toEqual([])
  })
})

describe('a sealed file', () => {
  /** A stored document with its record in the index as sealed. The two have ids of their own, as in a practice with other files and documents. */
  function sealed(): { id: number; document: number } {
    mkdirSync(join(documentsRoot, 'CL0041'))
    writeFileSync(join(documentsRoot, 'CL0041', 'Passport.pdf'), 'made-up passport')
    file('General/Another file.pdf')
    file('General/And another.pdf')
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: 16, added_by: partner.id })
    const id = file('Passport.pdf', { content: null, row: { state: 'sealed', document_id: document, size_bytes: 16 } })
    expect(id).not.toBe(document)
    return { id, document }
  }

  it('is renamed by the documents store, and its record follows', async () => {
    const { id, document } = sealed()
    expect(await updateFile(db, staff, { id, values: { fileName: 'Director passport', note: 'Expires 2031' } }, deps(), NOW)).toEqual({ id, fileName: 'Director passport.pdf', note: 'Expires 2031' })
    expect(readdirSync(join(documentsRoot, 'CL0041'))).toEqual(['Director passport.pdf'])
    expect(db.prepare('SELECT file_name, rel_path, note FROM documents WHERE id = ?').get(document)).toEqual({ file_name: 'Director passport.pdf', rel_path: 'CL0041/Director passport.pdf', note: 'Expires 2031' })
    expect(rowOf(id)).toMatchObject({ state: 'sealed', file_name: 'Director passport.pdf', rel_path: 'Director passport.pdf', note: 'Expires 2031', updated_by: staff.id })
    // The change is the document's own entry; no place was asked for.
    expect(audits().map((entry) => entry.action)).toEqual(['documents.update'])
    expect(placeAsked).toBe(0)
  })

  it('keeps its type as any file does, and takes a note alone', async () => {
    const { id, document } = sealed()
    expect(await rename$(id, 'Passport.exe')).toMatchObject({ fileName: 'Passport.exe.pdf' })
    expect(await updateFile(db, staff, { id, values: { note: 'Checked against the original' } }, deps(), NOW)).toMatchObject({ fileName: 'Passport.exe.pdf', note: 'Checked against the original' })
    expect(db.prepare('SELECT note FROM documents WHERE id = ?').pluck().get(document)).toBe('Checked against the original')
    expect(rowOf(id).note).toBe('Checked against the original')
  })

  it('is refused in the documents store’s words when the name is taken there', async () => {
    const { id } = sealed()
    writeFileSync(join(documentsRoot, 'CL0041', 'Licence.pdf'), 'made-up licence')
    const refused = await refusal(() => rename$(id, 'Licence'))
    expect(refused).toMatchObject({ code: 'conflict', field: 'fileName' })
    expect(rowOf(id).file_name).toBe('Passport.pdf')
  })
})
