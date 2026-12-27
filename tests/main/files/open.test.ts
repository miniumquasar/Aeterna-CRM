/**
 * P11.37: opening a client's file, showing it in its folder, and opening a
 * client's folder (src/main/files/open.ts; docs/04_TRD.md §9.19, "Inside the
 * place" and "Nothing is run"): a file is named by its record and never by a
 * path, opens in its own program only when its type is one the app opens,
 * is never reached through a link, and a sealed file goes to the documents
 * store.
 *
 * Real files in a scratch place and a real database. What opens a file and
 * shows one is a stand-in that records what it was handed. Clients, people,
 * names and content are made up.
 */
import type * as FsPromises from 'node:fs/promises'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '@main/db/connection'
import { MARKER_FILE } from '@main/files/location'
import { fileFor, goneWords, notAFileWords, openClientFolder, openFile, pathOf, showFile, type OpenDeps } from '@main/files/open'
import { FOLDER_MISSING, FOLDER_NOT_MADE, NOT_A_SUB_FOLDER, NO_SUCH_SUB_FOLDER } from '@main/files/place'
import { conflict } from '@main/ipc/errors'
import { actorFor, addClient, createTestDb } from '../../helpers/db'

/** What was opened for reading and how; and a switch that makes the next read of a file's first bytes fail, as a file another program holds would. */
const reading = vi.hoisted(() => ({ fails: false, opened: [] as unknown[][] }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const open: typeof real.open = (...args) => {
    reading.opened.push(args)
    return reading.fails ? Promise.reject(Object.assign(new Error('made-up lock'), { code: 'EBUSY' })) : real.open(...args)
  }
  return { ...real, open }
})

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let outside = ''
let documentsRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let birchFolder = 0
/** What the stand-in was handed. */
let opened: string[] = []
let shown: string[] = []
/** What the stand-in says when asked to open: '' for opened. */
let problem = ''
let placeAsked = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-open-')))
  place = join(scratch, 'Client folders')
  outside = join(scratch, 'Outside')
  documentsRoot = join(scratch, 'AppData', 'AETERNA CRM', 'documents')
  for (const dir of [join(place, ALDER), join(place, BIRCH), outside, documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)')
  alderFolder = Number(folder.run(alder, ALDER, MADE).lastInsertRowid)
  birchFolder = Number(folder.run(birch, BIRCH, MADE).lastInsertRowid)
  opened = []
  shown = []
  problem = ''
  placeAsked = 0
})

afterEach(() => {
  reading.fails = false
  reading.opened.length = 0
  rmSync(scratch, { recursive: true, force: true })
})

const platform = {
  openPath: async (path: string): Promise<string> => {
    opened.push(path)
    return problem
  },
  showInFolder: async (path: string): Promise<void> => {
    shown.push(path)
  }
}
const deps = (more: Partial<OpenDeps> = {}): OpenDeps => ({
  place: async () => {
    placeAsked++
    return { root: place }
  },
  platform,
  documents: () => ({ documentsRoot, dataRoot: dirname(documentsRoot), platform: platform as never }),
  ...more
})

const insert = (table: string, row: Row): number => {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
/** A file's record, and the file itself unless told otherwise. */
function file(folderId: number, folderName: string, relPath: string, options: { content?: string | Buffer | null; row?: Row } = {}): number {
  if (options.content !== null) {
    const onDisk = join(place, folderName, ...relPath.split('/'))
    mkdirSync(dirname(onDisk), { recursive: true })
    writeFileSync(onDisk, options.content ?? 'made-up content')
  }
  return insert('client_files', { folder_id: folderId, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: 15, ...options.row })
}
const inAlder = (...parts: string[]): string => join(place, ALDER, ...parts)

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

describe('the file a request names', () => {
  it('is given, with its client, to someone who may see the client', () => {
    const id = file(alderFolder, ALDER, 'Accounts/Accounts 2026.pdf', { row: { sha256: 'a'.repeat(64), note: 'Signed copy' } })
    for (const actor of [staff, manager, partner]) {
      expect(fileFor(db, actor, id)).toEqual({
        id,
        folder_id: alderFolder,
        rel_path: 'Accounts/Accounts 2026.pdf',
        file_name: 'Accounts 2026.pdf',
        size_bytes: 15,
        sha256: 'a'.repeat(64),
        note: 'Signed copy',
        document_id: null,
        state: 'present',
        client_id: alder,
        folder_name: ALDER
      })
    }
  })

  it('is refused a member of staff whose client it isn’t, is not found when no record has the id, and is not found in a folder that is no client’s', async () => {
    const theirs = file(birchFolder, BIRCH, 'VAT return.pdf')
    const enquiry = insert('file_folders', { kind: 'enquiry', client_id: null, folder_name: 'E-0007 Cedar Cycles' })
    const letter = insert('client_files', { folder_id: enquiry, rel_path: 'Letter.pdf', file_name: 'Letter.pdf', size_bytes: 15 })
    expect((await refusal(() => fileFor(db, staff, theirs))).code).toBe('forbidden')
    expect(await refusal(() => fileFor(db, partner, 9_999))).toEqual({ code: 'not_found', message: 'That file’s record no longer exists.' })
    expect(await refusal(() => fileFor(db, partner, letter))).toEqual({ code: 'not_found', message: 'That file’s record no longer exists.' })
  })
})

describe('opening a file', () => {
  it('opens a document where it is, in its own program', async () => {
    const id = file(alderFolder, ALDER, 'Accounts/2026/Accounts 2026.pdf')
    expect(await openFile(db, staff, { id }, deps())).toEqual({ shownInFolder: false })
    expect(opened).toEqual([inAlder('Accounts', '2026', 'Accounts 2026.pdf')])
    expect(shown).toEqual([])
    // Its first bytes were looked at, and only read: a file this account can't change still opens.
    expect(reading.opened).toEqual([[inAlder('Accounts', '2026', 'Accounts 2026.pdf'), 'r']])
  })

  it.each(['Setup.exe', 'Macro.bat', 'Script.ps1', 'Link.url', 'Notes', 'Archive.7z'])('shows %s in its folder instead: its type is not one the app opens', async (name) => {
    const id = file(alderFolder, ALDER, `General/${name}`)
    expect(await openFile(db, staff, { id }, deps())).toEqual({ shownInFolder: true })
    expect(shown).toEqual([inAlder('General', name)])
    expect(opened).toEqual([])
  })

  it('shows a Mac alias in its folder, whatever its name, and never opens it', async () => {
    const alias = Buffer.concat([Buffer.from('book'), Buffer.alloc(4), Buffer.from('mark'), Buffer.alloc(40, 1)])
    const id = file(alderFolder, ALDER, 'General/Accounts 2026.pdf', { content: alias })
    expect(await openFile(db, staff, { id }, deps())).toEqual({ shownInFolder: true })
    expect(shown).toEqual([inAlder('General', 'Accounts 2026.pdf')])
    expect(opened).toEqual([])
  })

  it('opens a document that only begins like an alias, and one too short to be one', async () => {
    const texts: Array<[string, Buffer]> = [
      ['Bookkeeping.txt', Buffer.from('bookkeeping notes, made up')],
      ['Short.txt', Buffer.from('book')],
      ['Other.txt', Buffer.concat([Buffer.from('book'), Buffer.from([0, 0, 0, 1]), Buffer.from('mark')])],
      ['Marked.txt', Buffer.concat([Buffer.from('book'), Buffer.alloc(4), Buffer.from('made')])],
      ['Page.txt', Buffer.concat([Buffer.from('page'), Buffer.alloc(4), Buffer.from('mark')])],
      ['Empty.txt', Buffer.alloc(0)]
    ]
    for (const [name, content] of texts) {
      const id = file(alderFolder, ALDER, `General/${name}`, { content })
      expect(await openFile(db, staff, { id }, deps())).toEqual({ shownInFolder: false })
    }
    expect(opened).toHaveLength(6)
    expect(shown).toEqual([])
  })

  it('shows, and does not open, a file whose first bytes can’t be read', async () => {
    const id = file(alderFolder, ALDER, 'General/Held.pdf')
    reading.fails = true
    expect(await openFile(db, staff, { id }, deps())).toEqual({ shownInFolder: true })
    expect(shown).toEqual([inAlder('General', 'Held.pdf')])
    expect(opened).toEqual([])
  })

  it('opens a file by the spelling the disk has for its name', async () => {
    mkdirSync(inAlder('General'))
    writeFileSync(inAlder('General', 'Re\u0301sume\u0301.pdf'), 'made-up')
    const id = file(alderFolder, ALDER, 'General/R\u00e9sum\u00e9.pdf', { content: null })
    await openFile(db, staff, { id }, deps())
    expect(opened).toEqual([inAlder('General', 'Re\u0301sume\u0301.pdf')])
  })

  it('says, with no path, when the file couldn’t be opened in its program', async () => {
    const id = file(alderFolder, ALDER, 'General/Letter.pdf')
    problem = `No program is set up for ${inAlder('General', 'Letter.pdf')}`
    const refused = await refusal(() => openFile(db, staff, { id }, deps()))
    expect(refused).toEqual({ code: 'unavailable', message: 'Letter.pdf couldn’t be opened in its own program. Show it in its folder and open it from there.' })
    expect(refused.message).not.toContain(scratch)
  })

  it('says a file is missing when it is not where its record says, and opens one that is there though its record says missing', async () => {
    const gone = file(alderFolder, ALDER, 'General/Deleted.pdf', { content: null })
    const recordedMissing = file(alderFolder, ALDER, 'General/Came back.pdf', { row: { state: 'missing', missing_since: '2026-12-20T09:00:00.000Z' } })
    expect(await refusal(() => openFile(db, staff, { id: gone }, deps()))).toEqual({ code: 'not_found', message: goneWords('Deleted.pdf') })
    expect(goneWords('Deleted.pdf')).toBe('Deleted.pdf is missing from the client’s folder. It may have been moved or deleted outside the app.')
    expect(await openFile(db, staff, { id: recordedMissing }, deps())).toEqual({ shownInFolder: false })
    expect(opened).toEqual([inAlder('General', 'Came back.pdf')])
  })

  it('never opens through a link: not one with the file’s name, and not one standing for a folder', async () => {
    writeFileSync(join(outside, 'Secret.pdf'), 'outside the place')
    mkdirSync(inAlder('General'))
    symlinkSync(join(outside, 'Secret.pdf'), inAlder('General', 'Secret.pdf'))
    symlinkSync(outside, inAlder('Accounts'))
    const link = file(alderFolder, ALDER, 'General/Secret.pdf', { content: null })
    const throughFolder = file(alderFolder, ALDER, 'Accounts/Secret.pdf', { content: null })
    expect(await refusal(() => openFile(db, staff, { id: link }, deps()))).toEqual({ code: 'conflict', message: notAFileWords('Secret.pdf') })
    expect(await refusal(() => openFile(db, staff, { id: throughFolder }, deps()))).toEqual({ code: 'conflict', message: notAFileWords('Secret.pdf') })
    expect(await refusal(() => showFile(db, staff, { id: link }, deps()))).toEqual({ code: 'conflict', message: notAFileWords('Secret.pdf') })
    expect(opened).toEqual([])
    expect(shown).toEqual([])
  })

  it('refuses a file of a client that isn’t theirs, and a request that names no file, before anything is looked for', async () => {
    const theirs = file(birchFolder, BIRCH, 'VAT return.pdf')
    expect((await refusal(() => openFile(db, staff, { id: theirs }, deps()))).code).toBe('forbidden')
    expect((await refusal(() => showFile(db, staff, { id: theirs }, deps()))).code).toBe('forbidden')
    for (const req of [undefined, {}, { id: 0 }, { id: 'one' }, { id: 1.5 }]) {
      expect((await refusal(() => openFile(db, partner, req, deps()))).code).toBe('invalid')
      expect((await refusal(() => showFile(db, partner, req, deps()))).code).toBe('invalid')
    }
    expect(placeAsked).toBe(0)
    expect(opened).toEqual([])
    expect(shown).toEqual([])
  })

  it('passes on why the place can’t be used from this PC, and what is wrong with the client’s folder', async () => {
    const id = file(alderFolder, ALDER, 'General/Letter.pdf')
    const notReady = deps({ place: () => Promise.reject(conflict('This PC isn’t connected to the client folders.')) })
    expect(await refusal(() => openFile(db, staff, { id }, notReady))).toEqual({ code: 'conflict', message: 'This PC isn’t connected to the client folders.' })

    db.prepare("UPDATE file_folders SET missing_since = '2026-12-20T09:00:00.000Z' WHERE id = ?").run(alderFolder)
    expect(await refusal(() => openFile(db, staff, { id }, deps()))).toEqual({ code: 'conflict', message: FOLDER_MISSING })
    db.prepare('UPDATE file_folders SET missing_since = NULL, made_at = NULL WHERE id = ?').run(alderFolder)
    expect(await refusal(() => showFile(db, staff, { id }, deps()))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })
    expect(opened).toEqual([])
  })

  it('gives the path the disk spells to whoever asks for it, and the same refusals', async () => {
    const id = file(alderFolder, ALDER, 'General/Letter.pdf')
    const gone = file(alderFolder, ALDER, 'General/Deleted.pdf', { content: null })
    expect(await pathOf(db, fileFor(db, staff, id), { root: place })).toBe(inAlder('General', 'Letter.pdf'))
    expect(await refusal(() => pathOf(db, fileFor(db, staff, gone), { root: place }))).toEqual({ code: 'not_found', message: goneWords('Deleted.pdf') })
  })
})

describe('a sealed file', () => {
  /** A stored document, plain as an earlier version left them, with its record in the index as sealed. */
  function sealed(): { id: number; stored: string } {
    mkdirSync(join(documentsRoot, 'CL0041'))
    const stored = join(documentsRoot, 'CL0041', 'Passport.pdf')
    writeFileSync(stored, 'made-up passport')
    const document = insert('documents', { client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: 16, added_by: partner.id })
    return { id: file(alderFolder, ALDER, 'General/Passport.pdf', { content: null, row: { state: 'sealed', document_id: document } }), stored }
  }
  /** A place that is not ready: a sealed file needs none. */
  const noPlace = (): OpenDeps => deps({ place: () => Promise.reject(conflict('The client folders have no place yet.')) })

  it('is opened by the documents store, which needs no place', async () => {
    const { id, stored } = sealed()
    expect(await openFile(db, staff, { id }, noPlace())).toEqual({ shownInFolder: false })
    expect(opened).toEqual([stored])
  })

  it('is shown by the documents store', async () => {
    const { id, stored } = sealed()
    expect(await showFile(db, staff, { id }, noPlace())).toBeUndefined()
    expect(shown).toEqual([stored])
  })

  it('is still refused a member of staff whose client it isn’t', async () => {
    const { id } = sealed()
    db.prepare('UPDATE clients SET assigned_to = ? WHERE id = ?').run(partner.id, alder)
    expect((await refusal(() => openFile(db, staff, { id }, noPlace()))).code).toBe('forbidden')
    expect(opened).toEqual([])
  })
})

describe('showing a file in its folder', () => {
  it('shows a file of any type, selected where it is', async () => {
    const pdf = file(alderFolder, ALDER, 'Accounts/Accounts 2026.pdf')
    const exe = file(alderFolder, ALDER, 'General/Setup.exe')
    expect(await showFile(db, staff, { id: pdf }, deps())).toBeUndefined()
    await showFile(db, manager, { id: exe }, deps())
    expect(shown).toEqual([inAlder('Accounts', 'Accounts 2026.pdf'), inAlder('General', 'Setup.exe')])
    expect(opened).toEqual([])
  })

  it('says a file is missing when it has gone', async () => {
    const gone = file(alderFolder, ALDER, 'General/Deleted.pdf', { content: null })
    expect(await refusal(() => showFile(db, staff, { id: gone }, deps()))).toEqual({ code: 'not_found', message: goneWords('Deleted.pdf') })
    expect(shown).toEqual([])
  })
})

describe('opening a client’s folder', () => {
  it('opens the folder itself, for anyone who may see the client', async () => {
    await openClientFolder(db, staff, { clientId: alder }, deps())
    await openClientFolder(db, partner, { clientId: alder, subFolder: null }, deps())
    expect(opened).toEqual([inAlder(), inAlder()])
  })

  it('opens a sub-folder as the folder spells it, and makes again one a new folder starts with', async () => {
    mkdirSync(inAlder('ACCOUNTS'))
    await openClientFolder(db, staff, { clientId: alder, subFolder: 'Accounts' }, deps())
    await openClientFolder(db, staff, { clientId: alder, subFolder: 'VAT' }, deps())
    expect(opened).toEqual([inAlder('ACCOUNTS'), inAlder('VAT')])
  })

  it('refuses a client that isn’t theirs and a sub-folder that can’t be one before the place is asked for, and a sub-folder the folder doesn’t have', async () => {
    expect((await refusal(() => openClientFolder(db, staff, { clientId: birch }, deps()))).code).toBe('forbidden')
    expect(await refusal(() => openClientFolder(db, staff, { clientId: alder, subFolder: '../Outside' }, deps()))).toEqual({ code: 'invalid', message: NOT_A_SUB_FOLDER, field: 'subFolder' })
    expect((await refusal(() => openClientFolder(db, partner, {}, deps()))).code).toBe('invalid')
    expect(placeAsked).toBe(0)
    expect(await refusal(() => openClientFolder(db, staff, { clientId: alder, subFolder: 'Board minutes' }, deps()))).toEqual({ code: 'invalid', message: NO_SUCH_SUB_FOLDER, field: 'subFolder' })
    expect(opened).toEqual([])
  })

  it('says what is wrong with a folder that isn’t there, and, with no path, when the window couldn’t be opened', async () => {
    db.prepare('UPDATE file_folders SET made_at = NULL WHERE id = ?').run(birchFolder)
    expect(await refusal(() => openClientFolder(db, partner, { clientId: birch }, deps()))).toEqual({ code: 'conflict', message: FOLDER_NOT_MADE })

    problem = `Couldn’t open ${inAlder()}`
    const refused = await refusal(() => openClientFolder(db, staff, { clientId: alder }, deps()))
    expect(refused).toEqual({ code: 'unavailable', message: 'The folder couldn’t be opened in a window on this PC.' })
  })
})
