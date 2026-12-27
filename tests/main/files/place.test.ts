/**
 * P11.34b: where a client's files are on this PC's disk, and how a file is
 * given its name there (src/main/files/place.ts; docs/04_TRD.md §9.19,
 * "Inside the place"): a client's folder by its record, a sub-folder in it,
 * the names a folder has taken, a free name, placing a file without
 * replacing one, the file a record names, and a file's facts.
 *
 * Real folders and files in a scratch place, and a real database for the
 * folders' records. What a disk here can't be made to do (no hard links, a
 * file another program holds) is acted by stand-ins for the steps that
 * change the disk. Clients, names and content are made up.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '@main/db/connection'
import { MARKER_FILE } from '@main/files/location'
import { SUB_FOLDERS } from '@main/files/names'
import {
  FOLDER_IN_THE_WAY,
  FOLDER_MISSING,
  FOLDER_NOT_MADE,
  NOT_A_SUB_FOLDER,
  NOT_REACHED,
  NO_SUCH_SUB_FOLDER,
  SUB_FOLDER_IN_THE_WAY,
  SUB_FOLDER_NOT_MADE,
  factsOf,
  fileOnDisk,
  folderOnDisk,
  freeName,
  isKept,
  moveTo,
  namesIn,
  placeNew,
  subFolderName,
  subFolderOnDisk,
  takenIn
} from '@main/files/place'
import { addClient, createTestDb } from '../../helpers/db'

const ALDER = 'CL0041 Alder Joinery Ltd'
const MADE = '2026-12-01T09:00:00.000Z'

let scratch = ''
let place = ''
let outside = ''
let db: Db
let alder = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-place-')))
  place = join(scratch, 'Client folders')
  outside = join(scratch, 'Outside')
  mkdirSync(join(place, ALDER), { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd' })
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

/** The client's folder's record, made as the pass leaves it unless told otherwise. */
const record = (clientId: number, name: string, row: { made_at?: string | null; missing_since?: string | null } = {}): void => {
  db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at, missing_since) VALUES (?, ?, ?, ?)').run(clientId, name, row.made_at === undefined ? MADE : row.made_at, row.missing_since ?? null)
}

/** What a call was refused with: its code, its words and the field it names. */
async function refusal(run: () => Promise<unknown> | unknown): Promise<{ code: string; message: string; field?: string }> {
  try {
    await run()
  } catch (err) {
    const { code, message, field } = err as { code: string; message: string; field?: string }
    return field === undefined ? { code, message } : { code, message, field }
  }
  throw new Error('The call was not refused.')
}

const errorWith = (code: string): Error => Object.assign(new Error(`made-up ${code}`), { code })

describe('a client’s folder on the disk', () => {
  it('is the folder straight under the place’s real path, with its record', async () => {
    record(alder, ALDER)
    const found = await folderOnDisk(db, alder, { root: place })
    expect(found.root).toBe(place)
    expect(found.dir).toBe(join(place, ALDER))
    expect(found.folder).toMatchObject({ clientId: alder, folderName: ALDER, madeAt: MADE, missingSince: null })
  })

  it('takes the place by its real path when this PC reaches it through a link', async () => {
    record(alder, ALDER)
    const through = join(scratch, 'Shortcut to the folders')
    symlinkSync(place, through)
    const found = await folderOnDisk(db, alder, { root: through })
    expect(found.root).toBe(place)
    expect(found.dir).toBe(join(place, ALDER))
  })

  it('is refused until the folder has been made: no record, and a record never made', async () => {
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
    record(alder, ALDER, { made_at: null })
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
  })

  it('is refused, with what to do, when the record says the folder has gone', async () => {
    record(alder, ALDER, { missing_since: '2026-12-20T09:00:00.000Z' })
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
    expect(FOLDER_MISSING).toContain('Make the folder again first')
  })

  it('is missing when the folder went since the last scan and the place still answers', async () => {
    record(alder, ALDER)
    rmSync(join(place, ALDER), { recursive: true })
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
  })

  it('can’t be reached, rather than missing, when the place itself has gone or lost its marker', async () => {
    record(alder, ALDER)
    rmSync(join(place, ALDER), { recursive: true })
    rmSync(join(place, MARKER_FILE))
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: NOT_REACHED })
    expect(await refusal(() => folderOnDisk(db, alder, { root: join(scratch, 'No such drive') }))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('can’t be reached when the disk refuses the name for any other reason', async () => {
    record(alder, 'CL0041 ' + 'x'.repeat(300))
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('is never a file or a link that has the folder’s name', async () => {
    record(alder, ALDER)
    rmSync(join(place, ALDER), { recursive: true })
    writeFileSync(join(place, ALDER), 'a file with the folder’s name')
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_IN_THE_WAY })
    rmSync(join(place, ALDER))
    symlinkSync(outside, join(place, ALDER))
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_IN_THE_WAY })
  })

  it('is never outside the place, whatever a record came to hold', async () => {
    // The table refuses such a name; this is the rule held a second time.
    db.pragma('ignore_check_constraints = ON')
    record(alder, '../Outside')
    db.pragma('ignore_check_constraints = OFF')
    expect(await refusal(() => folderOnDisk(db, alder, { root: place }))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
  })

  it('names no path in any refusal', () => {
    for (const words of [NOT_REACHED, FOLDER_NOT_MADE, FOLDER_MISSING, FOLDER_IN_THE_WAY, NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER, SUB_FOLDER_IN_THE_WAY, SUB_FOLDER_NOT_MADE]) {
      expect(words).not.toMatch(/[\\/]/)
    }
  })
})

describe('what may be named as a sub-folder', () => {
  it('is one part of a path, tidied', () => {
    expect(subFolderName('Accounts')).toBe('Accounts')
    expect(subFolderName('  Tax returns ')).toBe('Tax returns')
    // 'é' typed as two characters is kept as one.
    expect(subFolderName('Re\u0301sume\u0301s')).toBe('R\u00e9sum\u00e9s')
  })

  it.each([undefined, null, 7, '', '   ', '.', '..', 'Accounts/2026', 'Accounts\\2026', '../Outside', '/etc', '.hidden', '~$lock', 'Half.partial', 'Thumbs.db', MARKER_FILE, 'CON', 'Name.', 'x'.repeat(181)])(
    'refuses %j',
    async (value) => {
      expect(await refusal(() => subFolderName(value))).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    }
  )
})

describe('a sub-folder on the disk', () => {
  const dir = (): string => join(place, ALDER)

  it('is the one the folder has, as the folder spells it', async () => {
    mkdirSync(join(dir(), 'ACCOUNTS'))
    expect(await subFolderOnDisk(dir(), 'Accounts', { root: place })).toEqual({ name: 'ACCOUNTS', path: join(dir(), 'ACCOUNTS') })
  })

  it('is the spelling asked for where a disk that tells them apart holds both', async () => {
    mkdirSync(join(dir(), 'ACCOUNTS'))
    mkdirSync(join(dir(), 'Accounts'))
    mkdirSync(join(dir(), 'accounts'))
    expect((await subFolderOnDisk(dir(), 'Accounts', { root: place })).name).toBe('Accounts')
    expect((await subFolderOnDisk(dir(), 'accounts', { root: place })).name).toBe('accounts')
    // Neither spelling was asked for: the first by name.
    expect((await subFolderOnDisk(dir(), 'aCCounts', { root: place })).name).toBe('ACCOUNTS')
  })

  it('takes the spelling asked for however the disk stores its accents', async () => {
    // Two folders a disk that tells them apart can hold: capitals, and the name asked for with each accent stored apart.
    mkdirSync(join(dir(), 'RE\u0301SUME\u0301S'))
    mkdirSync(join(dir(), 'Re\u0301sume\u0301s'))
    expect(await subFolderOnDisk(dir(), 'R\u00e9sum\u00e9s', { root: place })).toEqual({ name: 'R\u00e9sum\u00e9s', path: join(dir(), 'Re\u0301sume\u0301s') })
  })

  it('gives its name in NFC and its path as the disk spells it', async () => {
    const onDisk = 'Re\u0301sume\u0301s'
    mkdirSync(join(dir(), onDisk))
    expect(await subFolderOnDisk(dir(), 'R\u00e9sum\u00e9s', { root: place })).toEqual({ name: 'R\u00e9sum\u00e9s', path: join(dir(), onDisk) })
  })

  it('makes again one of the sub-folders a new folder starts with, under its own spelling', async () => {
    expect(await subFolderOnDisk(dir(), 'tax returns', { root: place })).toEqual({ name: 'Tax returns', path: join(dir(), 'Tax returns') })
    expect(statSync(join(dir(), 'Tax returns')).isDirectory()).toBe(true)
    expect(SUB_FOLDERS.map((sub) => sub.name)).toContain('Tax returns')
  })

  it('refuses a sub-folder the folder doesn’t have, and makes nothing', async () => {
    expect(await refusal(() => subFolderOnDisk(dir(), 'Board minutes', { root: place }))).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(readdirSync(dir())).toEqual([])
  })

  it('never takes a file or a link for a sub-folder', async () => {
    writeFileSync(join(dir(), 'Accounts'), 'a file with the sub-folder’s name')
    symlinkSync(outside, join(dir(), 'General'))
    expect(await refusal(() => subFolderOnDisk(dir(), 'Accounts', { root: place }))).toEqual({ code: 'conflict', message: SUB_FOLDER_IN_THE_WAY })
    expect(await refusal(() => subFolderOnDisk(dir(), 'General', { root: place }))).toEqual({ code: 'conflict', message: SUB_FOLDER_IN_THE_WAY })
  })

  // A share can hold a name whose bytes are no text; the listing then gives a name that leads to nothing. Only Linux lets a test make one.
  it.skipIf(process.platform !== 'linux')('can’t be reached when the folder lists a name the disk then can’t find', async () => {
    mkdirSync(Buffer.concat([Buffer.from(join(dir(), 'Acc')), Buffer.from([0xff]), Buffer.from('ounts')]))
    const [listed] = readdirSync(dir())
    expect(listed).toBe('Acc\ufffdounts')
    expect(await refusal(() => subFolderOnDisk(dir(), 'Acc\ufffdounts', { root: place }))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('says the place can’t be reached when the folder can’t be listed', async () => {
    expect(await refusal(() => subFolderOnDisk(join(place, 'No such folder'), 'Accounts', { root: place }))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('says so when a sub-folder can’t be made, and takes one another PC made meanwhile', async () => {
    const refused = { root: place, steps: { mkdir: () => Promise.reject(errorWith('EACCES')) } }
    expect(await refusal(() => subFolderOnDisk(dir(), 'Accounts', refused))).toEqual({ code: 'conflict', message: SUB_FOLDER_NOT_MADE })
    const beaten = { root: place, steps: { mkdir: () => Promise.reject(errorWith('EEXIST')) } }
    expect(await subFolderOnDisk(dir(), 'Accounts', beaten)).toEqual({ name: 'Accounts', path: join(dir(), 'Accounts') })
  })
})

describe('the names a folder has taken', () => {
  it('are every name in it, folded, whatever holds the name', async () => {
    const dir = join(place, ALDER)
    writeFileSync(join(dir, 'Letter.PDF'), 'x')
    mkdirSync(join(dir, 'Accounts'))
    symlinkSync(outside, join(dir, 'A link'))
    writeFileSync(join(dir, 'Re\u0301sume\u0301.docx'), 'x')
    expect(await namesIn(dir, {})).toEqual(new Set(['letter.pdf', 'accounts', 'a link', 'r\u00e9sum\u00e9.docx']))
  })

  it('can’t be read from a folder that isn’t there', async () => {
    expect(await refusal(() => namesIn(join(place, 'No such folder'), {}))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('are, in a sub-folder, what the disk holds there and what the index still has there', async () => {
    record(alder, ALDER)
    const birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd' })
    record(birch, 'CL0042 Birch Bakery Ltd')
    const [alderFolder, birchFolder] = db.prepare('SELECT id FROM file_folders ORDER BY id').pluck().all() as number[]
    const file = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, ?, ?, 1, ?, ?)')
    const present = (folderId: number | undefined, relPath: string): unknown => file.run(folderId, relPath, relPath.slice(relPath.lastIndexOf('/') + 1), 'present', null)
    const general = join(place, ALDER, 'General')
    mkdirSync(join(general, 'Old'), { recursive: true })
    writeFileSync(join(general, 'Letter.PDF'), 'x')
    // Deleted since the last scan: its record keeps the name until a scan says so.
    present(alderFolder, 'General/Deleted since.pdf')
    // None of these takes a name here: a missing file, a file in another sub-folder, in one whose name starts the same, at the top, and in another client's folder.
    file.run(alderFolder, 'General/Long gone.pdf', 'Long gone.pdf', 'missing', MADE)
    present(alderFolder, 'Accounts/Elsewhere.pdf')
    present(alderFolder, 'General ledger/Ledger.xlsx')
    present(alderFolder, 'General')
    present(birchFolder, 'General/Another client.pdf')
    // Deeper in: a place, which is no file's name.
    present(alderFolder, 'General/Old/Deep.pdf')

    const taken = await takenIn(db, alderFolder as number, { name: 'General', path: general }, {})
    expect(taken).toEqual(new Set(['letter.pdf', 'old', 'deleted since.pdf', 'old/deep.pdf']))
    expect(await refusal(() => takenIn(db, alderFolder as number, { name: 'VAT', path: join(place, ALDER, 'VAT') }, {}))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })

  it('give a file its own name when it is free, and a number when it is not, however the letters are written', () => {
    expect(freeName('Letter.pdf', new Set())).toBe('Letter.pdf')
    expect(freeName('Letter.pdf', new Set(['letter.pdf']))).toBe('Letter (2).pdf')
    expect(freeName('LETTER.PDF', new Set(['letter.pdf', 'letter (2).pdf', 'letter (3).pdf']))).toBe('LETTER (4).PDF')
    expect(freeName('Notes', new Set(['notes']))).toBe('Notes (2)')
    expect(freeName('Accounts 2026.final.xlsx', new Set(['accounts 2026.final.xlsx']))).toBe('Accounts 2026.final (2).xlsx')
    expect(freeName('Re\u0301sume\u0301.docx', new Set(['r\u00e9sum\u00e9.docx']))).toBe('Re\u0301sume\u0301 (2).docx')
  })

  it('says which names the scan would index, so that a file put there keeps its record', () => {
    for (const name of ['Letter.pdf', 'Notes', 'Photo.JPG']) expect(isKept(name)).toBe(true)
    for (const name of ['.hidden', '~$Letter.docx', 'Letter.pdf.partial', 'Download.crdownload', 'Thumbs.db', 'desktop.ini', 'Shortcut.lnk', 'SHORTCUT.LNK', MARKER_FILE]) expect(isKept(name)).toBe(false)
  })
})

describe('giving a file the app has just written its name', () => {
  const dir = (): string => join(place, ALDER)
  const working = (): string => join(dir(), 'Letter.pdf.3f2a.partial')
  beforeEach(() => writeFileSync(working(), 'made-up letter'))

  it('puts it under the name, with its content, and the working name goes', async () => {
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), {})).toBe(true)
    expect(readdirSync(dir())).toEqual(['Letter.pdf'])
    expect(readFileSync(join(dir(), 'Letter.pdf'), 'utf8')).toBe('made-up letter')
  })

  it('replaces nothing: a taken name is refused and both files stay as they were', async () => {
    writeFileSync(join(dir(), 'Letter.pdf'), 'the letter already there')
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), {})).toBe(false)
    expect(readFileSync(join(dir(), 'Letter.pdf'), 'utf8')).toBe('the letter already there')
    expect(readFileSync(working(), 'utf8')).toBe('made-up letter')
  })

  it('takes the name by a rename on a disk with no hard links, and still replaces nothing', async () => {
    const noLinks = { steps: { link: () => Promise.reject(errorWith('EPERM')) } }
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), noLinks)).toBe(true)
    expect(readdirSync(dir())).toEqual(['Letter.pdf'])

    writeFileSync(working(), 'a second letter')
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), noLinks)).toBe(false)
    expect(readFileSync(join(dir(), 'Letter.pdf'), 'utf8')).toBe('made-up letter')
    expect(readFileSync(working(), 'utf8')).toBe('a second letter')
  })

  it('leaves the file whole under its name when the working name can’t be removed', async () => {
    let tries = 0
    const held = { steps: { unlink: () => (tries++, Promise.reject(errorWith('ENOENT'))) } }
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), held)).toBe(true)
    expect(readFileSync(join(dir(), 'Letter.pdf'), 'utf8')).toBe('made-up letter')
    // Not a brief lock, so it was tried once.
    expect(tries).toBe(1)
  })

  it('has the caller record the file the moment it has its name, before the working name goes', async () => {
    const seen: string[][] = []
    const record = (): void => void seen.push(readdirSync(dir()).sort())
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), {}, record)).toBe(true)
    // Linked: both names are there when the record is written.
    expect(seen).toEqual([['Letter.pdf', 'Letter.pdf.3f2a.partial']])
    expect(readdirSync(dir())).toEqual(['Letter.pdf'])

    writeFileSync(working(), 'a second letter')
    let removed = 0
    const noLinks = { steps: { link: () => Promise.reject(errorWith('EPERM')), unlink: () => (removed++, Promise.resolve()) } }
    expect(await placeNew(working(), join(dir(), 'Second.pdf'), noLinks, record)).toBe(true)
    // Renamed: the working name has become the file's own, so there is none to remove.
    expect(seen[1]).toEqual(['Letter.pdf', 'Second.pdf'])
    expect(removed).toBe(0)
  })

  it('records nothing for a name that is taken', async () => {
    writeFileSync(join(dir(), 'Letter.pdf'), 'the letter already there')
    let recorded = 0
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), {}, () => void recorded++)).toBe(false)
    expect(await placeNew(working(), join(dir(), 'Letter.pdf'), { steps: { link: () => Promise.reject(errorWith('EPERM')) } }, () => void recorded++)).toBe(false)
    expect(recorded).toBe(0)
  })

  it('gives the name up again when the file can’t be recorded, and passes the fault on', async () => {
    const fails = (): void => {
      throw new Error('made-up fault in the record')
    }
    await expect(placeNew(working(), join(dir(), 'Letter.pdf'), {}, fails)).rejects.toThrow('made-up fault in the record')
    expect(readdirSync(dir())).toEqual(['Letter.pdf.3f2a.partial'])
    expect(readFileSync(working(), 'utf8')).toBe('made-up letter')

    const noLinks = { steps: { link: () => Promise.reject(errorWith('EPERM')) } }
    await expect(placeNew(working(), join(dir(), 'Letter.pdf'), noLinks, fails)).rejects.toThrow('made-up fault in the record')
    expect(readdirSync(dir())).toEqual(['Letter.pdf.3f2a.partial'])
    expect(readFileSync(working(), 'utf8')).toBe('made-up letter')
  })

  it('still passes the fault on when the name can’t be given up', async () => {
    const stuck = { steps: { unlink: () => Promise.reject(errorWith('EBUSY')) } }
    await expect(
      placeNew(working(), join(dir(), 'Letter.pdf'), stuck, () => {
        throw new Error('made-up fault in the record')
      })
    ).rejects.toThrow('made-up fault in the record')
  })

  it('passes on a disk that doesn’t answer when it looks for the name, and renames nothing', async () => {
    let renamed = false
    const noLinks = { steps: { link: () => Promise.reject(errorWith('EPERM')), rename: () => ((renamed = true), Promise.resolve()) } }
    const error = await placeNew(working(), join(dir(), 'x'.repeat(300)), noLinks).catch((err: NodeJS.ErrnoException) => err.code)
    expect(error).toBe('ENAMETOOLONG')
    expect(renamed).toBe(false)
    expect(existsSync(working())).toBe(true)
  })
})

describe('giving a file that is already in a folder another name', () => {
  const dir = (): string => join(place, ALDER)
  beforeEach(() => {
    mkdirSync(join(dir(), 'Accounts'))
    writeFileSync(join(dir(), 'Draft.pdf'), 'made-up draft')
  })

  it('renames it, in its folder or into another', async () => {
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'Final.pdf'), {})).toBe(true)
    expect(await moveTo(join(dir(), 'Final.pdf'), join(dir(), 'Accounts', 'Final.pdf'), {})).toBe(true)
    expect(readdirSync(dir())).toEqual(['Accounts'])
    expect(readFileSync(join(dir(), 'Accounts', 'Final.pdf'), 'utf8')).toBe('made-up draft')
  })

  it('replaces nothing: a taken name is refused and both files stay', async () => {
    writeFileSync(join(dir(), 'Final.pdf'), 'the final already there')
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'Final.pdf'), {})).toBe(false)
    expect(readFileSync(join(dir(), 'Final.pdf'), 'utf8')).toBe('the final already there')
    expect(readFileSync(join(dir(), 'Draft.pdf'), 'utf8')).toBe('made-up draft')
  })

  it('does not look for the name when it is the file’s own, written another way', async () => {
    const renamed: string[][] = []
    const steps = { rename: (from: string, to: string) => (renamed.push([from, to]), Promise.resolve()) }
    writeFileSync(join(dir(), 'DRAFT.pdf'), 'stands for the same file on a disk that folds names')
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'DRAFT.pdf'), { steps })).toBe(false)
    expect(renamed).toEqual([])
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'DRAFT.pdf'), { steps }, true)).toBe(true)
    expect(renamed).toEqual([[join(dir(), 'Draft.pdf'), join(dir(), 'DRAFT.pdf')]])
  })

  it('waits out a brief lock by another program', async () => {
    let tries = 0
    const steps = { rename: () => (++tries < 3 ? Promise.reject(errorWith('EBUSY')) : Promise.resolve()) }
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'Final.pdf'), { steps })).toBe(true)
    expect(tries).toBe(3)
  })

  it('gives up on a lock that stays, after six tries, and passes any other fault on at once', async () => {
    let tries = 0
    const held = { steps: { rename: () => (tries++, Promise.reject(errorWith('EBUSY'))) } }
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'Final.pdf'), held).catch((err: NodeJS.ErrnoException) => err.code)).toBe('EBUSY')
    expect(tries).toBe(6)

    tries = 0
    const broken = { steps: { rename: () => (tries++, Promise.reject(errorWith('EXDEV'))) } }
    expect(await moveTo(join(dir(), 'Draft.pdf'), join(dir(), 'Final.pdf'), broken).catch((err: NodeJS.ErrnoException) => err.code)).toBe('EXDEV')
    expect(tries).toBe(1)
    expect(readFileSync(join(dir(), 'Draft.pdf'), 'utf8')).toBe('made-up draft')
  })
})

describe('a file’s facts', () => {
  it('are its size, its modified time and its ID, as the index keeps them', async () => {
    const path = join(place, ALDER, 'Letter.pdf')
    writeFileSync(path, 'made-up letter')
    const stats = statSync(path, { bigint: true })
    expect(await factsOf(path, {})).toEqual({ size: 14, modifiedAt: new Date(Number(stats.mtimeNs / 1_000_000n)).toISOString(), fileId: `${stats.dev}:${stats.ino}` })
  })

  it('are none for anything but a regular file: a folder, a link', async () => {
    const target = join(outside, 'Target.pdf')
    writeFileSync(target, 'outside the place')
    symlinkSync(target, join(place, ALDER, 'Link.pdf'))
    expect(await factsOf(join(place, ALDER), {})).toBeNull()
    expect(await factsOf(join(place, ALDER, 'Link.pdf'), {})).toBeNull()
  })
})

describe('the file a record names', () => {
  const at = (): { root: string; dir: string } => ({ root: place, dir: join(place, ALDER) })

  it('is found at the top of the folder and deep inside it, with its facts', async () => {
    mkdirSync(join(at().dir, 'Accounts', '2026'), { recursive: true })
    writeFileSync(join(at().dir, 'Top.pdf'), 'top')
    writeFileSync(join(at().dir, 'Accounts', '2026', 'Accounts 2026.pdf'), 'made-up accounts')
    expect(await fileOnDisk(at(), 'Top.pdf', {})).toMatchObject({ is: 'file', path: join(at().dir, 'Top.pdf'), facts: { size: 3 } })
    const deep = await fileOnDisk(at(), 'Accounts/2026/Accounts 2026.pdf', {})
    expect(deep).toEqual({ is: 'file', path: join(at().dir, 'Accounts', '2026', 'Accounts 2026.pdf'), facts: await factsOf(join(at().dir, 'Accounts', '2026', 'Accounts 2026.pdf'), {}) })
  })

  it('is found by the spelling the disk has when a folder’s or the file’s name is stored another way', async () => {
    const folder = 'Re\u0301sume\u0301s'
    const name = 'Cafe\u0301.pdf'
    mkdirSync(join(at().dir, folder))
    writeFileSync(join(at().dir, folder, name), 'made-up')
    const found = await fileOnDisk(at(), 'R\u00e9sum\u00e9s/Caf\u00e9.pdf', {})
    expect(found).toMatchObject({ is: 'file', path: join(at().dir, folder, name) })
  })

  it('is gone when nothing has its name, or a folder on the way has gone', async () => {
    mkdirSync(join(at().dir, 'Accounts'))
    expect(await fileOnDisk(at(), 'Accounts/Deleted.pdf', {})).toEqual({ is: 'gone' })
    expect(await fileOnDisk(at(), 'No such folder/Deleted.pdf', {})).toEqual({ is: 'gone' })
    expect(await fileOnDisk(at(), 'Deleted.pdf', {})).toEqual({ is: 'gone' })
  })

  it('is not a file when a folder has its name, or a file stands where a folder was', async () => {
    mkdirSync(join(at().dir, 'Accounts', 'Letter.pdf'), { recursive: true })
    writeFileSync(join(at().dir, 'General'), 'a file where a folder was')
    expect(await fileOnDisk(at(), 'Accounts/Letter.pdf', {})).toEqual({ is: 'not_a_file' })
    expect(await fileOnDisk(at(), 'General/Letter.pdf', {})).toEqual({ is: 'not_a_file' })
  })

  it('never follows a link: not one that has the file’s name, and not one that stands for a folder', async () => {
    writeFileSync(join(outside, 'Secret.pdf'), 'outside the place')
    symlinkSync(join(outside, 'Secret.pdf'), join(at().dir, 'Secret.pdf'))
    symlinkSync(outside, join(at().dir, 'Accounts'))
    expect(await fileOnDisk(at(), 'Secret.pdf', {})).toEqual({ is: 'not_a_file' })
    expect(await fileOnDisk(at(), 'Accounts/Secret.pdf', {})).toEqual({ is: 'not_a_file' })
  })

  it('never follows a link that has the file’s name under the disk’s own spelling', async () => {
    writeFileSync(join(outside, 'Secret.pdf'), 'outside the place')
    symlinkSync(join(outside, 'Secret.pdf'), join(at().dir, 'Cafe\u0301.pdf'))
    expect(await fileOnDisk(at(), 'Caf\u00e9.pdf', {})).toEqual({ is: 'not_a_file' })
  })

  it('is not taken from outside the place, whatever folder it is looked for in', async () => {
    writeFileSync(join(outside, 'Secret.pdf'), 'outside the place')
    expect(await fileOnDisk({ root: place, dir: outside }, 'Secret.pdf', {})).toEqual({ is: 'not_a_file' })
  })

  it('says the place can’t be reached when the disk refuses a name', async () => {
    expect(await refusal(() => fileOnDisk(at(), `${'x'.repeat(300)}/Letter.pdf`, {}))).toEqual({ code: 'conflict', message: NOT_REACHED })
  })
})
