/**
 * P11.40: moving a client's files into a sub-folder, of their own client's
 * folder or of another client's (moveFiles(), src/main/files/change.ts;
 * docs/04_TRD.md §9.19, "Moving files"): files are named by their records,
 * replace nothing, keep everything their records had, and a move to another
 * client is on both clients' histories without either naming the other.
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
import { MOST_FILES_MOVED, NONE_TO_MOVE, NOT_MOVED, TOO_MANY_TO_MOVE, filesNamed, moveFiles, type ChangeDeps } from '@main/files/change'
import { MARKER_FILE } from '@main/files/location'
import { goneWords, notAFileWords } from '@main/files/open'
import { FOLDER_MISSING, FOLDER_NOT_MADE, NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER, type PlaceSteps } from '@main/files/place'
import { modifiedInstant } from '@main/files/walk'
import { conflict } from '@main/ipc/errors'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

/**
 * What another PC does meanwhile: `after` runs once, straight after a listing
 * of a folder has been read, the first or the one after `skip` others. And
 * how often the disk was asked: for a folder's listing, and for a real path.
 */
const disk = vi.hoisted(() => ({ after: null as (() => void) | null, skip: 0, listings: 0, realPaths: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const realpath = ((...args: Parameters<typeof real.realpath>) => {
    disk.realPaths++
    return real.realpath(...args)
  }) as typeof real.realpath
  const readdir = (async (...args: Parameters<typeof real.readdir>) => {
    disk.listings++
    const names = await real.readdir(...args)
    if (disk.after && disk.skip-- <= 0) {
      const then = disk.after
      disk.after = null
      then()
    }
    return names
  }) as typeof real.readdir
  return { ...real, readdir, realpath }
})

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const NOW = new Date('2026-12-27T10:15:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let birchFolder = 0
let placeAsked = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-move-')))
  place = join(scratch, 'Client folders')
  for (const dir of [join(place, ALDER, 'General'), join(place, ALDER, 'Accounts'), join(place, BIRCH, 'General')]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)')
  alderFolder = Number(folder.run(alder, ALDER, MADE).lastInsertRowid)
  birchFolder = Number(folder.run(birch, BIRCH, MADE).lastInsertRowid)
  placeAsked = 0
})

afterEach(() => {
  disk.after = null
  disk.skip = 0
  disk.listings = 0
  disk.realPaths = 0
  rmSync(scratch, { recursive: true, force: true })
})

const deps = (steps: Partial<PlaceSteps> = {}, more: Partial<ChangeDeps> = {}): ChangeDeps => ({
  place: async () => {
    placeAsked++
    return { root: place, steps }
  },
  documents: () => {
    throw new Error('A move asks nothing of the documents store.')
  },
  ...more
})

const insert = (table: string, row: Row): number => {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
/** A file's record in Alder's folder (or Birch's), and the file itself unless told otherwise, with its own size and time as a scan would have left them. */
function file(relPath: string, options: { content?: string | null; row?: Row; birch?: boolean } = {}): number {
  const content = options.content === undefined ? 'made-up content' : options.content
  let modifiedAt: string | null = null
  if (content !== null) {
    const onDisk = join(place, options.birch ? BIRCH : ALDER, ...relPath.split('/'))
    mkdirSync(dirname(onDisk), { recursive: true })
    writeFileSync(onDisk, content)
    modifiedAt = modifiedInstant(lstatSync(onDisk, { bigint: true }).mtimeNs)
  }
  const row = { folder_id: options.birch ? birchFolder : alderFolder, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: (content ?? '').length, modified_at: modifiedAt, ...options.row }
  return insert('client_files', row)
}
const inAlder = (...parts: string[]): string => join(place, ALDER, ...parts)
const inBirch = (...parts: string[]): string => join(place, BIRCH, ...parts)
const names = (dir: string): string[] => readdirSync(dir).sort()
const rowOf = (id: number): Row => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Row
const placeOf = (id: number): unknown[] => [rowOf(id).folder_id, rowOf(id).rel_path]
const audits = (): Row[] => db.prepare("SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json FROM audit_log WHERE action LIKE 'files.%' ORDER BY id").all() as Row[]
const move = (ids: unknown, subFolder: unknown, more: Row = {}, steps: Partial<PlaceSteps> = {}, who = staff): ReturnType<typeof moveFiles> => moveFiles(db, who, { ids, subFolder, ...more }, deps(steps), NOW)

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

describe('moving files between a client’s sub-folders', () => {
  it('moves the file and its record with it, on the client’s history', async () => {
    const tag = insert('file_tags', { name: 'Made-up pack' })
    const id = file('Accounts/Scan 0001.pdf', { row: { sha256: 'ab'.repeat(32), note: 'Signed copy', source: 'app', added_by: partner.id } })
    insert('client_file_tags', { file_id: id, tag_id: tag })
    const fileIdBefore = String(lstatSync(inAlder('Accounts', 'Scan 0001.pdf'), { bigint: true }).ino)

    expect(await move([id], 'General')).toEqual({ moved: [{ id, fileName: 'Scan 0001.pdf', subFolder: 'General', clientId: alder }], notMoved: [] })

    expect(names(inAlder('Accounts'))).toEqual([])
    expect(readFileSync(inAlder('General', 'Scan 0001.pdf'), 'utf8')).toBe('made-up content')
    // Its place changes; its tags, its note, who added it, where it came from and its fingerprint go with it, and it is the same file to the system.
    expect(rowOf(id)).toMatchObject({ folder_id: alderFolder, rel_path: 'General/Scan 0001.pdf', file_name: 'Scan 0001.pdf', state: 'present', updated_by: staff.id, updated_at: NOW.toISOString() })
    expect(rowOf(id)).toMatchObject({ sha256: 'ab'.repeat(32), note: 'Signed copy', source: 'app', added_by: partner.id })
    expect(String(rowOf(id).os_file_id).endsWith(`:${fileIdBefore}`)).toBe(true)
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([tag])
    expect(audits()).toEqual([
      {
        action: 'files.move',
        entity: 'client_file',
        entity_id: String(id),
        client_id: alder,
        actor_id: staff.id,
        summary: 'Moved the file Scan 0001.pdf from Accounts to General',
        before_json: JSON.stringify({ folder: 'Accounts' }),
        after_json: JSON.stringify({ folder: 'General' })
      }
    ])
    expect(JSON.stringify(audits())).not.toContain(scratch)
  })

  it('moves a file from the top of the folder and one from deep inside it', async () => {
    const top = file('Loose.txt')
    const deep = file('Accounts/2026/Drafts/Draft.docx')
    expect((await move([top, deep], 'General')).moved.map((moved) => moved.fileName)).toEqual(['Loose.txt', 'Draft.docx'])
    expect(placeOf(top)).toEqual([alderFolder, 'General/Loose.txt'])
    expect(placeOf(deep)).toEqual([alderFolder, 'General/Draft.docx'])
    expect(names(inAlder('General'))).toEqual(['Draft.docx', 'Loose.txt'])
    expect(audits().map((entry) => [entry.summary, entry.before_json])).toEqual([
      ['Moved the file Loose.txt from the top of the client’s folder to General', JSON.stringify({ folder: null })],
      ['Moved the file Draft.docx from Accounts/2026/Drafts to General', JSON.stringify({ folder: 'Accounts/2026/Drafts' })]
    ])
  })

  it('moves into a sub-folder the practice made itself, and makes again one a new folder starts with', async () => {
    mkdirSync(inAlder('Board minutes'))
    const first = file('General/Minutes.pdf')
    const second = file('General/Return.pdf')
    expect((await move([first], 'board MINUTES')).moved).toEqual([{ id: first, fileName: 'Minutes.pdf', subFolder: 'Board minutes', clientId: alder }])
    expect((await move([second], 'VAT')).moved).toEqual([{ id: second, fileName: 'Return.pdf', subFolder: 'VAT', clientId: alder }])
    expect(names(inAlder('VAT'))).toEqual(['Return.pdf'])
    expect(placeOf(first)).toEqual([alderFolder, 'Board minutes/Minutes.pdf'])
  })

  it('gives a name that is taken there a number, and never replaces a file', async () => {
    const letter = file('Accounts/Letter.pdf', { content: 'the letter moved' })
    const twin = file('Accounts/2026/Letter.pdf', { content: 'its twin' })
    const gone = file('Accounts/Deleted since.pdf')
    const back = file('Accounts/Long gone.pdf')
    file('General/Letter.pdf', { content: 'the letter already there' })
    // Deleted since the last scan, its record keeps the name; a missing file has given its name up.
    file('General/Deleted since.pdf', { content: null })
    file('General/Long gone.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })

    const result = await move([letter, twin, gone, back], 'General')
    expect(result.moved.map((moved) => moved.fileName)).toEqual(['Letter (2).pdf', 'Letter (3).pdf', 'Deleted since (2).pdf', 'Long gone.pdf'])
    expect(result.notMoved).toEqual([])
    expect(readFileSync(inAlder('General', 'Letter.pdf'), 'utf8')).toBe('the letter already there')
    expect(readFileSync(inAlder('General', 'Letter (2).pdf'), 'utf8')).toBe('the letter moved')
    expect(readFileSync(inAlder('General', 'Letter (3).pdf'), 'utf8')).toBe('its twin')
    expect(rowOf(letter)).toMatchObject({ rel_path: 'General/Letter (2).pdf', file_name: 'Letter (2).pdf' })
    expect(audits().slice(0, 1).map((entry) => [entry.summary, entry.before_json, entry.after_json])).toEqual([
      ['Moved the file Letter.pdf from Accounts to General, as Letter (2).pdf', JSON.stringify({ folder: 'Accounts', fileName: 'Letter.pdf' }), JSON.stringify({ folder: 'General', fileName: 'Letter (2).pdf' })]
    ])
  })

  it('gives one name to two files whose names differ only by how their letters are written, whatever the disk allows', async () => {
    // A disk that tells the two apart would hold both; the folder then reads differently on a PC whose disk doesn't.
    const first = file('Accounts/letter.pdf')
    const second = file('Accounts/2026/LETTER.PDF')
    expect((await move([first, second], 'General')).moved.map((moved) => moved.fileName)).toEqual(['letter.pdf', 'LETTER (2).PDF'])
    expect(names(inAlder('General'))).toEqual(['LETTER (2).PDF', 'letter.pdf'])
  })

  it('takes the next number when the name is taken between the listing and the move', async () => {
    const id = file('Accounts/Letter.pdf', { content: 'the letter moved' })
    // Once the client's folder and then the sub-folder have been listed, another PC puts a file there.
    disk.skip = 1
    disk.after = () => writeFileSync(inAlder('General', 'Letter.pdf'), 'from another PC')
    expect((await move([id], 'General')).moved).toEqual([{ id, fileName: 'Letter (2).pdf', subFolder: 'General', clientId: alder }])
    expect(readFileSync(inAlder('General', 'Letter.pdf'), 'utf8')).toBe('from another PC')
    expect(readFileSync(inAlder('General', 'Letter (2).pdf'), 'utf8')).toBe('the letter moved')
  })

  it('leaves a file that is already there where it is, under the name it has', async () => {
    const here = file('General/Letter.pdf')
    const spelled = file('general/Other.pdf', { content: null })
    const deeper = file('General/Old/Kept.pdf')
    const result = await move([here, spelled, deeper], 'General')
    expect(result.notMoved).toEqual([
      { id: here, name: 'Letter.pdf', reason: NOT_MOVED.alreadyThere },
      { id: spelled, name: 'Other.pdf', reason: NOT_MOVED.alreadyThere }
    ])
    // One level down is another folder: that file moves up.
    expect(result.moved).toEqual([{ id: deeper, fileName: 'Kept.pdf', subFolder: 'General', clientId: alder }])
    expect(names(inAlder('General'))).toEqual(['Kept.pdf', 'Letter.pdf', 'Old'])
    expect(audits()).toHaveLength(1)
  })

  it('reports a file that is missing, sealed, gone or behind a link, and moves the rest', async () => {
    const missing = file('Accounts/Lost.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: 16, added_by: partner.id })
    const sealed = file('Passport.pdf', { content: null, row: { state: 'sealed', document_id: document } })
    const gone = file('Accounts/Deleted.pdf', { content: null })
    const linked = file('Accounts/Linked.pdf', { content: null })
    writeFileSync(join(scratch, 'elsewhere.pdf'), 'outside the place')
    symlinkSync(join(scratch, 'elsewhere.pdf'), inAlder('Accounts', 'Linked.pdf'))
    const fine = file('Accounts/Fine.pdf')

    expect(await move([missing, sealed, gone, linked, fine], 'General')).toEqual({
      moved: [{ id: fine, fileName: 'Fine.pdf', subFolder: 'General', clientId: alder }],
      notMoved: [
        { id: missing, name: 'Lost.pdf', reason: NOT_MOVED.missing },
        { id: sealed, name: 'Passport.pdf', reason: NOT_MOVED.sealed },
        { id: gone, name: 'Deleted.pdf', reason: goneWords('Deleted.pdf') },
        { id: linked, name: 'Linked.pdf', reason: notAFileWords('Linked.pdf') }
      ]
    })
    expect(names(inAlder('Accounts'))).toEqual(['Linked.pdf'])
    expect(existsSync(join(scratch, 'elsewhere.pdf'))).toBe(true)
    expect(rowOf(missing).rel_path).toBe('Accounts/Lost.pdf')
    expect(audits()).toHaveLength(1)
  })

  it('asks nothing of the disk when no file named is in a folder', async () => {
    const missing = file('Accounts/Lost.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    expect((await move([missing], 'General')).notMoved).toEqual([{ id: missing, name: 'Lost.pdf', reason: NOT_MOVED.missing }])
    expect(placeAsked).toBe(0)
  })

  it('says why in words when the disk refuses a move, and carries on with the rest', async () => {
    const held = file('Accounts/Open in Word.docx')
    const far = file('Accounts/On another drive.pdf')
    const plain = file('Accounts/No code.pdf')
    const fine = file('Accounts/Fine.pdf')
    const refusing = (from: string, to: string): Promise<void> => {
      if (from.endsWith('Open in Word.docx')) return Promise.reject(Object.assign(new Error(`made-up fault at ${place}`), { code: 'EROFS' }))
      if (from.endsWith('On another drive.pdf')) return Promise.reject(Object.assign(new Error('made-up fault'), { code: 'EXDEV' }))
      if (from.endsWith('No code.pdf')) return Promise.reject(new Error('made-up fault'))
      return rename(from, to)
    }
    const result = await move([held, far, plain, fine], 'General', {}, { rename: refusing })
    expect(result.notMoved).toEqual([
      { id: held, name: 'Open in Word.docx', reason: 'The file couldn’t be moved (EROFS). If it is open in a program, close it there, then try again.' },
      { id: far, name: 'On another drive.pdf', reason: NOT_MOVED.otherDrive },
      { id: plain, name: 'No code.pdf', reason: 'The file couldn’t be moved. If it is open in a program, close it there, then try again.' }
    ])
    expect(result.moved.map((moved) => moved.id)).toEqual([fine])
    expect(placeOf(held)).toEqual([alderFolder, 'Accounts/Open in Word.docx'])
    expect(names(inAlder('General'))).toEqual(['Fine.pdf'])
  })

  it('writes the record the moment the file is in its place, before anything else can run', async () => {
    const id = file('Accounts/Scan 0001.pdf')
    const seen: unknown[] = []
    const watched = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      // What a scan started by the change would find, were it to run as soon as anything is waited for.
      setImmediate(() => seen.push(rowOf(id).rel_path))
    }
    await move([id], 'General', {}, { rename: watched })
    await new Promise((resolve) => setImmediate(resolve))
    expect(seen).toEqual(['General/Scan 0001.pdf'])
  })

  it('records what the file is now, when it has changed since it was last looked at', async () => {
    const grown = file('Accounts/Grown.pdf', { row: { sha256: 'ef'.repeat(32), size_bytes: 3 } })
    const steady = file('Accounts/Steady.pdf', { row: { sha256: 'aa'.repeat(32) } })
    await move([grown, steady], 'General')
    expect(rowOf(grown)).toMatchObject({ rel_path: 'General/Grown.pdf', size_bytes: 15, sha256: null })
    expect(rowOf(steady)).toMatchObject({ rel_path: 'General/Steady.pdf', size_bytes: 15, sha256: 'aa'.repeat(32) })
  })

  it('puts a file back when its record can’t be written, and says so when it can’t be put back', async () => {
    const blocked = file('Accounts/Blocked.pdf')
    const stuck = file('Accounts/Stuck.pdf')
    const fine = file('Accounts/Fine.pdf')
    const again = file('Accounts/2026/Stuck.pdf', { content: 'another of that name' })
    db.exec(`CREATE TRIGGER made_up_fault BEFORE UPDATE OF rel_path ON client_files WHEN NEW.id IN (${blocked}, ${stuck}) BEGIN SELECT RAISE(ABORT, 'made-up fault'); END`)
    // The second file can be moved, and not moved back.
    const oneWay = (from: string, to: string): Promise<void> => (from === inAlder('General', 'Stuck.pdf') ? Promise.reject(Object.assign(new Error('made-up fault'), { code: 'EROFS' })) : rename(from, to))

    const result = await move([blocked, stuck, fine, again], 'General', {}, { rename: oneWay })
    expect(result.notMoved).toEqual([
      { id: blocked, name: 'Blocked.pdf', reason: NOT_MOVED.notRecorded },
      { id: stuck, name: 'Stuck.pdf', reason: NOT_MOVED.notUndone }
    ])
    // The first is back where it was. The second stayed where it went, with its record where it was, and the next file of that name went beside it under a number.
    expect(result.moved).toEqual([
      { id: fine, fileName: 'Fine.pdf', subFolder: 'General', clientId: alder },
      { id: again, fileName: 'Stuck (2).pdf', subFolder: 'General', clientId: alder }
    ])
    expect(names(inAlder('Accounts'))).toEqual(['2026', 'Blocked.pdf'])
    expect(names(inAlder('General'))).toEqual(['Fine.pdf', 'Stuck (2).pdf', 'Stuck.pdf'])
    expect(readFileSync(inAlder('General', 'Stuck (2).pdf'), 'utf8')).toBe('another of that name')
    expect(placeOf(blocked)).toEqual([alderFolder, 'Accounts/Blocked.pdf'])
    expect(placeOf(stuck)).toEqual([alderFolder, 'Accounts/Stuck.pdf'])
    expect(audits()).toHaveLength(2)

    // Put back, the first file's name there is free again: the next file of that name takes it as it is.
    const next = file('Accounts/2026/Blocked.pdf', { content: 'the next of that name' })
    expect((await move([blocked, next], 'General')).moved).toEqual([{ id: next, fileName: 'Blocked.pdf', subFolder: 'General', clientId: alder }])
  })

  it('puts a file back when its record is no longer a present file’s', async () => {
    const id = file('Accounts/Scan 0001.pdf')
    const meanwhile = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      db.prepare("UPDATE client_files SET state = 'missing', missing_since = ? WHERE id = ? AND state = 'present'").run(MADE, id)
    }
    expect((await move([id], 'General', {}, { rename: meanwhile })).notMoved).toEqual([{ id, name: 'Scan 0001.pdf', reason: NOT_MOVED.notRecorded }])
    expect(names(inAlder('Accounts'))).toEqual(['Scan 0001.pdf'])
    expect(names(inAlder('General'))).toEqual([])
  })

  it('leaves alone whatever took a file’s old place while it could not be recorded', async () => {
    db.exec("CREATE TRIGGER made_up_fault BEFORE UPDATE ON client_files WHEN NEW.rel_path LIKE '%Blocked%' BEGIN SELECT RAISE(ABORT, 'made-up fault'); END")
    const id = file('Accounts/Blocked.pdf')
    const taken = async (from: string, to: string): Promise<void> => {
      await rename(from, to)
      writeFileSync(inAlder('Accounts', 'Blocked.pdf'), 'from another PC')
    }
    expect((await move([id], 'General', {}, { rename: taken })).notMoved).toEqual([{ id, name: 'Blocked.pdf', reason: NOT_MOVED.notUndone }])
    expect(readFileSync(inAlder('Accounts', 'Blocked.pdf'), 'utf8')).toBe('from another PC')
    expect(readFileSync(inAlder('General', 'Blocked.pdf'), 'utf8')).toBe('made-up content')
  })
})

describe('moving files to another client', () => {
  it('moves the file into that client’s folder, on both clients’ histories, and neither names the other client', async () => {
    const id = file('Accounts/Bank statement.pdf', { row: { sha256: 'ab'.repeat(32), note: 'Filed under the wrong client' } })
    file('General/Bank statement.pdf', { birch: true, content: 'Birch’s own statement' })

    expect(await move([id], 'General', { clientId: birch }, {}, manager)).toEqual({ moved: [{ id, fileName: 'Bank statement (2).pdf', subFolder: 'General', clientId: birch }], notMoved: [] })

    expect(names(inAlder('Accounts'))).toEqual([])
    expect(readFileSync(inBirch('General', 'Bank statement (2).pdf'), 'utf8')).toBe('made-up content')
    expect(readFileSync(inBirch('General', 'Bank statement.pdf'), 'utf8')).toBe('Birch’s own statement')
    expect(rowOf(id)).toMatchObject({ folder_id: birchFolder, rel_path: 'General/Bank statement (2).pdf', sha256: 'ab'.repeat(32), note: 'Filed under the wrong client', updated_by: manager.id })
    const before = JSON.stringify({ clientId: alder, folder: 'Accounts', fileName: 'Bank statement.pdf' })
    const after = JSON.stringify({ clientId: birch, folder: 'General', fileName: 'Bank statement (2).pdf' })
    expect(audits().map((entry) => [entry.action, entry.client_id, entry.entity_id, entry.actor_id, entry.summary, entry.before_json, entry.after_json])).toEqual([
      ['files.move', alder, String(id), manager.id, 'Moved the file Bank statement.pdf to another client’s folder', before, after],
      ['files.move', birch, String(id), manager.id, 'Moved the file Bank statement (2).pdf here from another client’s folder, into General', before, after]
    ])
    for (const entry of audits()) expect(String(entry.summary)).not.toMatch(/Alder|Birch|CL00/)
  })

  it('moves a file to the sub-folder of the same name it is already in, when the client is another', async () => {
    const id = file('General/Misfiled.pdf')
    expect((await move([id], 'General', { clientId: birch }, {}, partner)).moved).toEqual([{ id, fileName: 'Misfiled.pdf', subFolder: 'General', clientId: birch }])
    expect(placeOf(id)).toEqual([birchFolder, 'General/Misfiled.pdf'])
    // And to its own client, named outright, a file already there stays.
    expect((await move([id], 'General', { clientId: birch }, {}, partner)).notMoved).toEqual([{ id, name: 'Misfiled.pdf', reason: NOT_MOVED.alreadyThere }])
  })

  it('looks for each client’s folder, and lists where the files go, once however many files move', async () => {
    const ids = ['One.pdf', 'Two.pdf', 'Three.pdf', 'Four.pdf'].map((name) => file(`Accounts/${name}`))
    expect((await move(ids, 'General')).moved).toHaveLength(4)
    // The client's folder for its sub-folder, then the sub-folder for the names taken.
    expect([disk.realPaths, disk.listings]).toEqual([1, 2])

    const theirs = ['Five.pdf', 'Six.pdf'].map((name) => file(`Accounts/${name}`, { birch: true }))
    disk.realPaths = 0
    disk.listings = 0
    expect((await move([...ids, ...theirs], 'VAT', { clientId: birch }, {}, partner)).moved).toHaveLength(6)
    // Two folders to move from, one of them the folder to move into; VAT had to be made there.
    expect([disk.realPaths, disk.listings]).toEqual([2, 2])
  })

  it('moves each file within its own client’s folder when no client is named', async () => {
    const ours = file('Accounts/Ours.pdf')
    const theirs = file('Loose.pdf', { birch: true })
    expect((await move([ours], 'VAT', { clientId: null }, {}, partner)).moved).toEqual([{ id: ours, fileName: 'Ours.pdf', subFolder: 'VAT', clientId: alder }])
    const result = await move([ours, theirs], 'General', {}, {}, partner)
    expect(result.moved).toEqual([
      { id: ours, fileName: 'Ours.pdf', subFolder: 'General', clientId: alder },
      { id: theirs, fileName: 'Loose.pdf', subFolder: 'General', clientId: birch }
    ])
    expect(placeOf(theirs)).toEqual([birchFolder, 'General/Loose.pdf'])
    expect(audits().map((entry) => entry.client_id)).toEqual([alder, alder, birch])
  })

  it('reports the files of a client whose folder has gone, and moves the others', async () => {
    const ours = file('Accounts/Ours.pdf')
    const second = file('Accounts/Second.pdf')
    const theirs = file('Accounts/Theirs.pdf', { birch: true })
    mkdirSync(join(scratch, 'Taken away'))
    renameSync(inAlder(), join(scratch, 'Taken away', ALDER))
    const result = await move([ours, second, theirs], 'General', { clientId: birch }, {}, partner)
    expect(result.notMoved).toEqual([
      { id: ours, name: 'Ours.pdf', reason: FOLDER_MISSING },
      { id: second, name: 'Second.pdf', reason: FOLDER_MISSING }
    ])
    expect(result.moved.map((moved) => moved.id)).toEqual([theirs])
  })

  it('is refused as a whole, with nothing moved, for a client the person may not see', async () => {
    const id = file('Accounts/Bank statement.pdf')
    expect((await refusal(() => move([id], 'General', { clientId: birch }))).code).toBe('forbidden')
    expect((await refusal(() => move([id], 'General', { clientId: 9_999 }, {}, partner))).code).toBe('not_found')
    expect(await refusal(() => move([id], 'General', { clientId: 'Birch' }, {}, partner))).toMatchObject({ code: 'invalid', field: 'clientId' })
    expect(placeOf(id)).toEqual([alderFolder, 'Accounts/Bank statement.pdf'])
    expect(placeAsked).toBe(0)
    expect(audits()).toEqual([])
  })

  it('is refused as a whole when the folder to move into has not been made, or has gone', async () => {
    const id = file('Accounts/Bank statement.pdf')
    const cedar = addClient(db, { code: 'CL0043', name: 'Cedar Dental Ltd', assignedTo: partner.id })
    expect(await refusal(() => move([id], 'General', { clientId: cedar }, {}, partner))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
    db.prepare('UPDATE file_folders SET missing_since = ? WHERE id = ?').run(MADE, birchFolder)
    expect(await refusal(() => move([id], 'General', { clientId: birch }, {}, partner))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
    expect(names(inAlder('Accounts'))).toEqual(['Bank statement.pdf'])
  })
})

describe('what a move is asked', () => {
  it('names at least one file and at most 500, each by its record, each once', async () => {
    const id = file('Accounts/Letter.pdf')
    for (const ids of [undefined, null, [], 'all', { 0: id }, 7]) expect(await refusal(() => move(ids, 'General'))).toEqual({ code: 'invalid', message: NONE_TO_MOVE, field: 'ids' })
    for (const ids of [[0], ['one'], [id, null], [1.5]]) expect(await refusal(() => move(ids, 'General'))).toMatchObject({ code: 'invalid', field: 'ids' })
    expect(MOST_FILES_MOVED).toBe(500)
    expect(await refusal(() => move(Array.from({ length: 501 }, () => id), 'General'))).toEqual({ code: 'invalid', message: TOO_MANY_TO_MOVE, field: 'ids' })
    // Named five hundred times, it is moved once.
    expect(await move(Array.from({ length: 500 }, () => id), 'General')).toEqual({ moved: [{ id, fileName: 'Letter.pdf', subFolder: 'General', clientId: alder }], notMoved: [] })
    expect(await refusal(() => moveFiles(db, staff, null, deps(), NOW))).toMatchObject({ code: 'invalid' })
  })

  it('is refused as a whole for a file of a client the person may not see, and for a record that doesn’t exist', async () => {
    const ours = file('Accounts/Ours.pdf')
    const theirs = file('Accounts/Theirs.pdf', { birch: true })
    expect((await refusal(() => move([ours, theirs], 'General'))).code).toBe('forbidden')
    expect((await refusal(() => move([ours, 9_999], 'General'))).code).toBe('not_found')
    expect(placeOf(ours)).toEqual([alderFolder, 'Accounts/Ours.pdf'])
    expect(placeAsked).toBe(0)
    // The files a request names: in the order named, each once; the most is of the ids as sent.
    const words = { none: 'none', tooMany: 'too many' }
    expect(filesNamed(db, partner, [theirs, ours, theirs], 3, words).map((named) => named.id)).toEqual([theirs, ours])
    expect(await refusal(() => filesNamed(db, partner, [theirs, ours, theirs], 2, words))).toEqual({ code: 'invalid', message: 'too many', field: 'ids' })
    expect(await refusal(() => filesNamed(db, partner, [], 2, words))).toEqual({ code: 'invalid', message: 'none', field: 'ids' })
  })

  it('names a sub-folder that the client’s folder has', async () => {
    const id = file('Accounts/Letter.pdf')
    for (const subFolder of [undefined, null, '', 'Accounts/2026', '..', '.hidden', 12]) expect(await refusal(() => move([id], subFolder))).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    expect(await refusal(() => move([id], 'No such sub-folder'))).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(names(inAlder('Accounts'))).toEqual(['Letter.pdf'])
    expect(audits()).toEqual([])
  })

  it('is refused, with nothing moved, while the place is not ready on this PC', async () => {
    const id = file('Accounts/Letter.pdf')
    const notReady = deps({}, { place: () => Promise.reject(conflict('The client folders have no place yet.')) })
    expect(await refusal(() => moveFiles(db, staff, { ids: [id], subFolder: 'General' }, notReady, NOW))).toEqual({ code: 'conflict', message: 'The client folders have no place yet.' })
    expect(names(inAlder('Accounts'))).toEqual(['Letter.pdf'])
  })
})
