/**
 * P11.45a: unsealing a client's file (unsealFiles(), src/main/files/seal.ts;
 * 08 §5.5; docs/04_TRD.md §9.19, "Unsealing"): a manager or a partner moves
 * a sealed file out of the encrypted store, back into the client's folder as
 * a plain file. The encrypted file is the only copy there is, so it goes
 * last, and a failure at any step leaves the document sealed and nothing of
 * it in the folder.
 *
 * Real files in a scratch place, a real database and the app's own
 * encryption; each file is sealed by sealFiles() first. Stand-ins take a
 * step's place only to say when it ran, to fail it, or to do what another
 * program or another PC does meanwhile. Clients, people, names and content
 * are made up.
 */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { link, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as NodeCrypto from 'node:crypto'
import type { Db } from '@main/db/connection'
import type { ChangeDeps } from '@main/files/change'
import type * as FileId from '@main/files/file-id'
import { fileIdOf } from '@main/files/file-id'
import { MARKER_FILE } from '@main/files/location'
import { FOLDER_MISSING, NO_SUCH_SUB_FOLDER, type PlaceSteps } from '@main/files/place'
import { MOST_FILES_UNSEALED, NONE_TO_UNSEAL, NOT_UNSEALED, TOO_MANY_TO_UNSEAL, plainCopyStaysWords, sealFiles, unsealFiles } from '@main/files/seal'
import { modifiedInstant } from '@main/files/walk'
import type * as Documents from '@main/records/comms/documents'
import { setDocumentsKey, updateDocument } from '@main/records/comms/documents'
import type { DocumentCategory } from '@shared/domain/comms'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

/** Stand-ins for chance and for the disk: the working name a file is written under, and a disk that gives no IDs for its files. */
const chance = vi.hoisted(() => ({ workingName: null as string | null, noIds: false }))
vi.mock('@main/files/file-id', async (original) => {
  const real = await original<typeof FileId>()
  return { ...real, fileIdOf: ((stats) => (chance.noIds ? null : real.fileIdOf(stats))) as typeof real.fileIdOf }
})
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof NodeCrypto>()
  // The four bytes are the working name's; every other call is the encryption's own.
  const randomBytes = ((size: number, ...rest: []) => (size === 4 && chance.workingName !== null ? Buffer.from(chance.workingName, 'hex') : real.randomBytes(size, ...rest))) as typeof real.randomBytes
  return { ...real, randomBytes, default: { ...real, randomBytes } }
})

/**
 * The documents store's own steps, each real, with the order they ran in.
 * A test can have the look-up or the write fail, do something to what was
 * written before the caller sees it, hold the write's answer back, fail the record's
 * removal, and have the folder's sync never end.
 */
const store = vi.hoisted(() => {
  const events: string[] = []
  const state = {
    events,
    /** Told each step as it starts, before it is listed. */
    onStep: null as null | ((step: string) => void),
    step(name: string): void {
      state.onStep?.(name)
      events.push(name)
    },
    lookupFault: null as Error | null,
    writeFault: null as Error | null,
    afterWrite: null as null | ((target: string) => void),
    hold: null as null | { reached: () => void; until: Promise<void> },
    releaseFault: null as Error | null,
    syncNeverEnds: false
  }
  return state
})
vi.mock('@main/records/comms/documents', async (original) => {
  const real = await original<typeof Documents>()
  const releaseSealedFile: typeof real.releaseSealedFile = (...args) => {
    if (store.lookupFault) throw store.lookupFault
    const out = real.releaseSealedFile(...args)
    return {
      ...out,
      writeTo: async (target) => {
        store.step(`write ${basename(target)}`)
        if (store.writeFault) throw store.writeFault
        const written = await out.writeTo(target)
        store.afterWrite?.(target)
        if (store.hold) {
          store.hold.reached()
          await store.hold.until
        }
        return written
      },
      release: (now) => {
        store.step('release')
        if (store.releaseFault) throw store.releaseFault
        out.release(now)
      },
      discard: () => {
        store.step('discard')
        out.discard()
      }
    }
  }
  const syncFolder: typeof real.syncFolder = (dir) => {
    store.step(`sync ${basename(dir)}`)
    return store.syncNeverEnds ? new Promise<void>(() => undefined) : real.syncFolder(dir)
  }
  return { ...real, releaseSealedFile, syncFolder }
})

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const SEALED = new Date('2026-12-20T10:00:00.000Z')
const NOW = new Date('2026-12-27T17:05:30.250Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const CONTENT = 'A made-up set of accounts: page one, page two.'
const WORKING = 'Accounts 2026.pdf.0a1b2c3d.partial'
const sha256Of = (text: string): string => createHash('sha256').update(text).digest('hex')
const partner = actorFor('partner')
const manager = actorFor('manager')
const staff = actorFor('staff')

let scratch = ''
let place = ''
let dataRoot = ''
let documentsRoot = ''
let db: Db
let alder = 0
let birch = 0
let alderFolder = 0
let birchFolder = 0
let placeAsked = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-unseal-')))
  place = join(scratch, 'Client folders')
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  documentsRoot = join(dataRoot, 'documents')
  for (const dir of [join(place, ALDER, 'General'), join(place, BIRCH, 'General'), documentsRoot]) mkdirSync(dir, { recursive: true })
  writeFileSync(join(place, MARKER_FILE), '{}')
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  const folder = db.prepare('INSERT INTO file_folders (client_id, folder_name, made_at) VALUES (?, ?, ?)')
  alderFolder = Number(folder.run(alder, ALDER, MADE).lastInsertRowid)
  birchFolder = Number(folder.run(birch, BIRCH, MADE).lastInsertRowid)
  placeAsked = 0
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  vi.useRealTimers()
  setDocumentsKey(undefined)
  chance.workingName = null
  chance.noIds = false
  Object.assign(store, { onStep: null, lookupFault: null, writeFault: null, afterWrite: null, hold: null, releaseFault: null, syncNeverEnds: false })
  store.events.length = 0
  vi.restoreAllMocks()
  rmSync(scratch, { recursive: true, force: true })
})

const deps = (steps: Partial<PlaceSteps> = {}, limitMs?: number): ChangeDeps => ({
  place: async () => {
    placeAsked++
    return { root: place, steps, ...(limitMs === undefined ? {} : { limitMs }) }
  },
  documents: () => ({ documentsRoot, dataRoot, platform: null as never })
})

const inAlder = (...parts: string[]): string => join(place, ALDER, ...parts)
const names = (dir: string): string[] => readdirSync(dir).sort()
const rowOf = (id: number): Row => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Row
const documents = (): Row[] => db.prepare('SELECT id, client_id, file_name, rel_path, category, size_bytes, note FROM documents ORDER BY id').all() as Row[]
const audits = (): Row[] => db.prepare('SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json FROM audit_log ORDER BY id').all() as Row[]
/** Every file under the store, by its path inside it. */
function storeHolds(dir = documentsRoot, under = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? storeHolds(join(dir, entry.name), `${under}${entry.name}/`) : [`${under}${entry.name}`]))
    .sort()
}
/** A fault as a disk gives one. */
const fault = (code: string): Error => Object.assign(new Error(`${code}: made-up fault at ${place}`), { code })

/**
 * A file of Alder's (or Birch's) that a partner sealed a week ago: its
 * record's id. The folder no longer holds it, and what the sealing asked of
 * this PC is forgotten, so each test counts only what unsealing asks.
 */
async function sealedFile(relPath = 'General/Accounts 2026.pdf', options: { category?: DocumentCategory; content?: string; birch?: boolean; row?: Row } = {}): Promise<number> {
  const onDisk = join(place, options.birch ? BIRCH : ALDER, ...relPath.split('/'))
  mkdirSync(dirname(onDisk), { recursive: true })
  writeFileSync(onDisk, options.content ?? CONTENT)
  const row = { folder_id: options.birch ? birchFolder : alderFolder, rel_path: relPath, file_name: basename(relPath), size_bytes: Buffer.byteLength(options.content ?? CONTENT), modified_at: MADE, ...options.row }
  const columns = Object.keys(row)
  const id = Number(db.prepare(`INSERT INTO client_files (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(row)).lastInsertRowid)
  chance.workingName = null
  const answer = await sealFiles(db, partner, { ids: [id], category: options.category ?? 'accounts' }, deps(), SEALED)
  expect(answer.notSealed).toEqual([])
  chance.workingName = '0a1b2c3d'
  placeAsked = 0
  store.events.length = 0
  return id
}
const unseal = (ids: number[], extra: Row = {}, steps: Partial<PlaceSteps> = {}, who = partner) => unsealFiles(db, who, { ids, subFolder: 'General', ...extra }, deps(steps), NOW)
/** What a failed unsealing must leave: the document in the store and on record, the file's record as it was, nothing of it in the folder, and nothing more on the history. */
function stillSealed(id: number, before: { row: Row; audits: number }, inFolder: string[] = []): void {
  expect(rowOf(id)).toEqual(before.row)
  expect(before.row).toMatchObject({ state: 'sealed' })
  expect(documents().map((doc) => doc.id)).toContain(before.row.document_id)
  expect(storeHolds()).toContain('CL0041/Accounts 2026.pdf')
  expect(names(inAlder('General'))).toEqual(inFolder)
  expect(audits()).toHaveLength(before.audits)
}
const asItIs = (id: number): { row: Row; audits: number } => ({ row: rowOf(id), audits: audits().length })

describe('unsealing a file', () => {
  it('puts it back in the sub-folder asked for as a plain file, and its record is a present file’s again with its tags, its note and who added it', async () => {
    const id = await sealedFile('Tax returns/Accounts 2026.pdf', { row: { note: 'Signed by both directors', added_by: staff.id, source: 'app' } })
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)').run(id, vat, MADE)
    const before = rowOf(id)
    const documentId = Number(before.document_id)

    const answer = await unseal([id], {}, {}, manager)

    expect(answer).toEqual({ unsealed: [{ id, fileName: 'Accounts 2026.pdf', subFolder: 'General' }], notUnsealed: [] })
    // The plain file is in the folder under its own name alone, and the store and its record no longer hold it.
    expect(names(inAlder('General'))).toEqual(['Accounts 2026.pdf'])
    expect(readFileSync(inAlder('General', 'Accounts 2026.pdf'), 'utf8')).toBe(CONTENT)
    expect(storeHolds()).toEqual([])
    expect(documents()).toEqual([])
    const onDisk = lstatSync(inAlder('General', 'Accounts 2026.pdf'), { bigint: true })
    expect(rowOf(id)).toEqual({
      ...before,
      state: 'present',
      document_id: null,
      rel_path: 'General/Accounts 2026.pdf',
      size_bytes: Buffer.byteLength(CONTENT),
      modified_at: modifiedInstant(onDisk.mtimeNs),
      os_file_id: fileIdOf(onDisk),
      sha256: sha256Of(CONTENT),
      last_seen_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      updated_by: manager.id
    })
    expect(before).toMatchObject({ state: 'sealed', rel_path: 'Tax returns/Accounts 2026.pdf', note: 'Signed by both directors', added_by: staff.id, source: 'app', os_file_id: null })
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([vat])
    expect(audits().slice(2)).toEqual([
      expect.objectContaining({ action: 'documents.release', entity: 'document', entity_id: String(documentId), client_id: alder, actor_id: manager.id }),
      {
        action: 'files.unseal',
        entity: 'client_file',
        entity_id: String(id),
        client_id: alder,
        actor_id: manager.id,
        summary: 'Unsealed the file Accounts 2026.pdf into General',
        before_json: JSON.stringify({ documentId, category: 'accounts' }),
        after_json: JSON.stringify({ folder: 'General' })
      }
    ])
    expect(audits()).toHaveLength(4)
    // Both are written at the time the request was made, as the record is.
    expect(db.prepare("SELECT created_at FROM audit_log WHERE action IN ('documents.release', 'files.unseal')").pluck().all()).toEqual([NOW.toISOString(), NOW.toISOString()])
    // Nothing that was answered or recorded holds a path.
    expect(JSON.stringify([answer, audits()])).not.toContain(scratch)
  })

  it('takes the encrypted file away last: after the plain file is written, recorded, and its name made durable', async () => {
    const id = await sealedFile()
    const calls: string[] = []
    const pragma = db.pragma.bind(db)
    vi.spyOn(db, 'pragma').mockImplementation(((source: string, options?: never) => {
      calls.push(`pragma ${source}`)
      return pragma(source, options)
    }) as typeof db.pragma)
    const steps: Partial<PlaceSteps> = {
      link: async (from, to) => (calls.push(`name ${basename(to)}`), link(from, to)),
      unlink: async (path) => (calls.push(`remove ${basename(path)}`), unlink(path))
    }
    const usual = Number(pragma('synchronous', { simple: true }))
    const seen: Array<{ at: string; state: unknown; documents: number; inStore: number; inFolder: string[] }> = []
    const look = (at: string): void => void seen.push({ at, state: rowOf(id).state, documents: documents().length, inStore: storeHolds().length, inFolder: names(inAlder('General')) })
    store.onStep = (step) => {
      calls.push(step)
      if (step === 'discard' || step.startsWith('sync')) look(step)
    }

    await unseal([id], {}, steps)

    expect(calls).toEqual([`write ${WORKING}`, 'name Accounts 2026.pdf', 'pragma synchronous', 'pragma synchronous = FULL', 'release', `pragma synchronous = ${usual}`, `remove ${WORKING}`, 'sync General', 'discard'])
    // When the folder is synced, and when the encrypted file goes, the file is recorded as present and is in the folder under its own name alone.
    expect(seen).toEqual([
      { at: 'sync General', state: 'present', documents: 0, inStore: 1, inFolder: ['Accounts 2026.pdf'] },
      { at: 'discard', state: 'present', documents: 0, inStore: 1, inFolder: ['Accounts 2026.pdf'] }
    ])
    expect(usual).toBeLessThan(2)
    expect(storeHolds()).toEqual([])
  })

  it('is for a manager or a partner: staff are refused before anything is looked at', async () => {
    const id = await sealedFile()
    const before = asItIs(id)
    await expect(unseal([id], {}, {}, staff)).rejects.toMatchObject({ code: 'forbidden', message: 'Only a manager or a partner can unseal a file.' })
    // Whatever else is wrong with the request, that is what staff are told.
    await expect(unsealFiles(db, staff, { ids: [9_999] }, deps(), NOW)).rejects.toMatchObject({ code: 'forbidden' })
    expect(placeAsked).toBe(0)
    expect(store.events).toEqual([])
    stillSealed(id, before)
  })

  it('refuses a request it can’t read, as a whole', async () => {
    const id = await sealedFile()
    const before = asItIs(id)
    const ask = (req: Row) => unsealFiles(db, partner, req, deps(), NOW)
    await expect(ask({ ids: [], subFolder: 'General' })).rejects.toMatchObject({ code: 'invalid', field: 'ids', message: NONE_TO_UNSEAL })
    await expect(ask({ ids: Array.from({ length: MOST_FILES_UNSEALED + 1 }, (_, n) => n + 1), subFolder: 'General' })).rejects.toMatchObject({ code: 'invalid', field: 'ids', message: TOO_MANY_TO_UNSEAL })
    await expect(ask({ ids: [id, 9_999], subFolder: 'General' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(ask({ ids: [id] })).rejects.toMatchObject({ code: 'invalid', field: 'subFolder' })
    await expect(ask({ ids: [id], subFolder: '../General' })).rejects.toMatchObject({ code: 'invalid', field: 'subFolder' })
    await expect(ask({ ids: [id], subFolder: 'General', confirmIdentity: 'yes' })).rejects.toMatchObject({ code: 'invalid', field: 'confirmIdentity' })
    expect(MOST_FILES_UNSEALED).toBe(200)
    expect(placeAsked).toBe(0)
    stillSealed(id, before)
  })

  it('leaves an identity document sealed until the request confirms it, and asks nothing of any other document', async () => {
    const passport = await sealedFile('General/Passport.pdf', { category: 'identity' })
    const accounts = await sealedFile()

    const first = await unseal([passport, accounts])
    expect(first).toEqual({
      unsealed: [{ id: accounts, fileName: 'Accounts 2026.pdf', subFolder: 'General' }],
      notUnsealed: [{ id: passport, name: 'Passport.pdf', reason: 'This is an identity document. Unsealing it puts a plain copy in the client’s folder.' }]
    })
    expect(rowOf(passport)).toMatchObject({ state: 'sealed' })
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    // Nothing of the identity document was written anywhere.
    expect(store.events.filter((event) => event.startsWith('write'))).toEqual([`write ${WORKING}`])

    // A confirmation that is not a yes confirms nothing.
    expect((await unseal([passport], { confirmIdentity: false })).notUnsealed).toHaveLength(1)
    expect(await unseal([passport], { confirmIdentity: true })).toEqual({ unsealed: [{ id: passport, fileName: 'Passport.pdf', subFolder: 'General' }], notUnsealed: [] })
    expect(names(inAlder('General'))).toEqual(['Accounts 2026.pdf', 'Passport.pdf'])
    expect(storeHolds()).toEqual([])
  })

  it('says of a file that isn’t sealed that it isn’t, and with none to unseal asks nothing of the disk', async () => {
    const insert = db.prepare('INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state, missing_since) VALUES (?, ?, ?, 5, ?, ?)')
    const present = Number(insert.run(alderFolder, 'General/Letter.pdf', 'Letter.pdf', 'present', null).lastInsertRowid)
    const missing = Number(insert.run(alderFolder, 'General/Gone.pdf', 'Gone.pdf', 'missing', MADE).lastInsertRowid)
    // A sub-folder that is in no client's folder: it is never looked for.
    const answer = await unsealFiles(db, partner, { ids: [present, missing], subFolder: 'Archive 2019' }, deps(), NOW)
    expect(answer).toEqual({
      unsealed: [],
      notUnsealed: [
        { id: present, name: 'Letter.pdf', reason: NOT_UNSEALED.present },
        { id: missing, name: 'Gone.pdf', reason: NOT_UNSEALED.missing }
      ]
    })
    expect(placeAsked).toBe(0)
    expect(audits()).toEqual([])
  })

  it('finds every folder the files are to go into before any file is written: one that isn’t there refuses the whole request', async () => {
    const id = await sealedFile()
    const other = await sealedFile('General/Bank letter.pdf', { birch: true })
    const before = asItIs(id)

    await expect(unsealFiles(db, partner, { ids: [id, other], subFolder: 'Archive 2019' }, deps(), NOW)).rejects.toMatchObject({ code: 'invalid', field: 'subFolder', message: NO_SUCH_SUB_FOLDER })
    rmSync(join(place, BIRCH), { recursive: true })
    await expect(unseal([id, other])).rejects.toMatchObject({ code: 'conflict', message: FOLDER_MISSING })

    expect(store.events).toEqual([])
    stillSealed(id, before)
    expect(placeAsked).toBe(2)
  })

  it('puts each client’s file in that client’s own folder, and makes a sub-folder a new folder starts with when the folder has lost it', async () => {
    const id = await sealedFile()
    const other = await sealedFile('General/Bank letter.pdf', { birch: true })

    const answer = await unsealFiles(db, partner, { ids: [other, id], subFolder: 'correspondence' }, deps(), NOW)

    expect(answer.unsealed).toEqual([
      { id: other, fileName: 'Bank letter.pdf', subFolder: 'Correspondence' },
      { id, fileName: 'Accounts 2026.pdf', subFolder: 'Correspondence' }
    ])
    expect(names(inAlder('Correspondence'))).toEqual(['Accounts 2026.pdf'])
    expect(names(join(place, BIRCH, 'Correspondence'))).toEqual(['Bank letter.pdf'])
    expect([rowOf(id).rel_path, rowOf(other).rel_path, rowOf(other).folder_id]).toEqual(['Correspondence/Accounts 2026.pdf', 'Correspondence/Bank letter.pdf', birchFolder])
    expect(audits().filter((entry) => entry.action === 'files.unseal').map((entry) => [entry.client_id, entry.summary])).toEqual([
      [birch, 'Unsealed the file Bank letter.pdf into Correspondence'],
      [alder, 'Unsealed the file Accounts 2026.pdf into Correspondence']
    ])
    expect(placeAsked).toBe(1)
    expect(storeHolds()).toEqual([])
  })
})

describe('the name an unsealed file is given', () => {
  it('is its document’s, with the document’s note, whatever the list last showed', async () => {
    const id = await sealedFile()
    const documentId = Number(rowOf(id).document_id)
    updateDocument(db, partner, { id: documentId, values: { fileName: 'Accounts to 31 March 2026.pdf', note: 'Final, as filed' } }, { documentsRoot, dataRoot, platform: null as never }, SEALED)
    chance.workingName = '0a1b2c3d'

    const answer = await unseal([id])

    expect(answer.unsealed).toEqual([{ id, fileName: 'Accounts to 31 March 2026.pdf', subFolder: 'General' }])
    expect(names(inAlder('General'))).toEqual(['Accounts to 31 March 2026.pdf'])
    expect(rowOf(id)).toMatchObject({ state: 'present', file_name: 'Accounts to 31 March 2026.pdf', rel_path: 'General/Accounts to 31 March 2026.pdf', note: 'Final, as filed' })
    expect(audits().at(-1)).toMatchObject({ summary: 'Unsealed the file Accounts to 31 March 2026.pdf into General', after_json: JSON.stringify({ folder: 'General' }) })
  })

  it('has a number when something in the sub-folder has the name: a file there, a record with no file, or one that took it meanwhile', async () => {
    const id = await sealedFile()
    writeFileSync(inAlder('General', 'ACCOUNTS 2026.PDF'), 'another file, named in capitals')
    db.prepare("INSERT INTO client_files (folder_id, rel_path, file_name, size_bytes, state) VALUES (?, 'General/Accounts 2026 (2).pdf', 'Accounts 2026 (2).pdf', 5, 'present')").run(alderFolder)
    let another = true
    const steps: Partial<PlaceSteps> = {
      link: async (from, to) => {
        // Another PC puts a file there under the next name, just before this one takes it.
        if (another) writeFileSync(to, 'another PC’s file')
        another = false
        return link(from, to)
      }
    }

    const answer = await unseal([id], {}, steps)

    expect(answer).toEqual({ unsealed: [{ id, fileName: 'Accounts 2026 (4).pdf', subFolder: 'General' }], notUnsealed: [] })
    expect(names(inAlder('General'))).toEqual(['ACCOUNTS 2026.PDF', 'Accounts 2026 (3).pdf', 'Accounts 2026 (4).pdf'])
    expect(readFileSync(inAlder('General', 'Accounts 2026 (3).pdf'), 'utf8')).toBe('another PC’s file')
    expect(readFileSync(inAlder('General', 'Accounts 2026 (4).pdf'), 'utf8')).toBe(CONTENT)
    expect(rowOf(id)).toMatchObject({ state: 'present', rel_path: 'General/Accounts 2026 (4).pdf', file_name: 'Accounts 2026 (4).pdf' })
    const entry = audits().at(-1)
    expect(entry).toMatchObject({ action: 'files.unseal', summary: 'Unsealed the file Accounts 2026.pdf into General, as Accounts 2026 (4).pdf', after_json: JSON.stringify({ folder: 'General', fileName: 'Accounts 2026 (4).pdf' }) })
    expect(JSON.parse(String(entry?.before_json))).toEqual({ documentId: expect.any(Number), category: 'accounts', fileName: 'Accounts 2026.pdf' })
  })

  it('is not one another file of the same request has just been given, however its letters are written', async () => {
    const first = await sealedFile('Accounts/Summary.pdf')
    const second = await sealedFile('VAT/SUMMARY.pdf', { content: 'A second made-up summary.' })
    expect(storeHolds()).toEqual(['CL0041/SUMMARY.pdf', 'CL0041/Summary.pdf'])
    chance.workingName = null

    const answer = await unseal([first, second])

    expect(answer.unsealed.map((file) => file.fileName)).toEqual(['Summary.pdf', 'SUMMARY (2).pdf'])
    expect(names(inAlder('General'))).toEqual(['SUMMARY (2).pdf', 'Summary.pdf'])
  })

  it('must be one a client’s folder keeps: a document named as a shortcut or a system file stays sealed', async () => {
    const id = await sealedFile()
    const documentId = Number(rowOf(id).document_id)
    updateDocument(db, partner, { id: documentId, values: { fileName: 'Accounts 2026.lnk' } }, { documentsRoot, dataRoot, platform: null as never }, SEALED)
    const before = { row: rowOf(id), audits: audits().length }

    expect(await unseal([id])).toEqual({ unsealed: [], notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason: NOT_UNSEALED.notKept }] })
    expect(rowOf(id)).toEqual(before.row)
    expect(storeHolds()).toEqual(['CL0041/Accounts 2026.lnk'])
    expect(names(inAlder('General'))).toEqual([])
    expect(store.events).toEqual([])
  })
})

describe('a document that stays in the store', () => {
  it('is one that another record of the app’s names, found by the schema’s own foreign keys', async () => {
    const id = await sealedFile()
    const free = await sealedFile('General/Bank letter.pdf')
    const documentId = Number(rowOf(id).document_id)
    // A VAT return's draft names the document as the client's approval of its figures. (The obligation it is for is made up, so the keys are not held for this one row.)
    db.pragma('foreign_keys = OFF')
    db.prepare("INSERT INTO vat_return_drafts (id, environment, client_id, obligation_id, client_approval_document_id, created_at, updated_at) VALUES (77, 'sandbox', ?, 1, ?, ?, ?)").run(alder, documentId, MADE, MADE)
    db.pragma('foreign_keys = ON')
    const before = asItIs(id)

    const answer = await unseal([id, free])

    expect(answer).toEqual({
      unsealed: [{ id: free, fileName: 'Bank letter.pdf', subFolder: 'General' }],
      notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason: 'Another record in AETERNA CRM keeps this document, so it stays in the encrypted store.' }]
    })
    expect(rowOf(id)).toEqual(before.row)
    expect(db.prepare('SELECT client_approval_document_id FROM vat_return_drafts').pluck().all()).toEqual([documentId])
    expect(store.events.filter((event) => event.startsWith('write'))).toEqual(['write Bank letter.pdf.0a1b2c3d.partial'])

    // Every table that names a document is asked, and the files' own table is not one of them.
    const keepers = db.prepare(`SELECT m.name FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) k ON k."table" = 'documents' WHERE m.type = 'table' ORDER BY m.name`).pluck().all()
    expect(keepers).toEqual(['client_files', 'vat_return_drafts', 'vat_returns'])
  })

  it('is one whose content is not what was sealed, by its fingerprint; a record with no fingerprint asks nothing', async () => {
    const id = await sealedFile()
    const bare = await sealedFile('General/Bank letter.pdf')
    db.prepare('UPDATE client_files SET sha256 = ? WHERE id = ?').run('e'.repeat(64), id)
    db.prepare('UPDATE client_files SET sha256 = NULL WHERE id = ?').run(bare)
    const before = asItIs(id)

    const answer = await unseal([id, bare])

    expect(answer).toEqual({ unsealed: [{ id: bare, fileName: 'Bank letter.pdf', subFolder: 'General' }], notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason: NOT_UNSEALED.notTheSame }] })
    expect(rowOf(id)).toEqual(before.row)
    expect(rowOf(bare)).toMatchObject({ state: 'present', sha256: sha256Of(CONTENT) })
    expect(names(inAlder('General'))).toEqual(['Bank letter.pdf'])
    expect(storeHolds()).toEqual(['CL0041/Accounts 2026.pdf'])
  })
})

describe('an unsealing that does not go through', () => {
  it.each<[string, () => void, string]>([
    ['the document’s file is not in the store’s own folder', () => void db.exec("UPDATE documents SET rel_path = '../Accounts 2026.pdf'"), 'That document isn’t in the app’s documents folder, so it won’t be opened from here.'],
    ['the document can’t be looked up', () => void (store.lookupFault = new Error(`a made-up fault at ${place}`)), 'The file couldn’t be unsealed. Check that the drive has room, then try again.'],
    ['the store can’t write it out', () => void (store.writeFault = fault('ENOSPC')), 'The file couldn’t be unsealed (ENOSPC). Check that the drive has room, then try again.'],
    ['the stored file is gone', () => rmSync(join(documentsRoot, 'CL0041', 'Accounts 2026.pdf')), '“Accounts 2026.pdf” is missing from the documents folder. It may have been moved or deleted outside the app.'],
    ['the plain copy is cut short before it is looked at', () => void (store.afterWrite = (target) => truncateSync(target, 3)), NOT_UNSEALED.changed],
    ['the file can’t be given a name', () => undefined, 'The file couldn’t be unsealed (EACCES). Check that the drive has room, then try again.'],
    ['its record can’t be changed', () => void db.exec("CREATE TEMP TRIGGER no_change BEFORE UPDATE ON client_files BEGIN SELECT RAISE(ABORT, 'no change just now'); END"), NOT_UNSEALED.notRecorded],
    ['the document’s record can’t be removed', () => void (store.releaseFault = new Error('no record just now')), NOT_UNSEALED.notRecorded],
    ['the history can’t be written', () => void db.exec("CREATE TEMP TRIGGER no_entry BEFORE INSERT ON audit_log WHEN NEW.action = 'files.unseal' BEGIN SELECT RAISE(ABORT, 'no entry just now'); END"), NOT_UNSEALED.notRecorded]
  ])('leaves the document sealed and nothing of it in the folder when %s', async (how, arrange, reason) => {
    const id = await sealedFile()
    const before = asItIs(id)
    arrange()
    // A disk that is slow to remove a file: what was written is gone by the time the request is answered, not a moment after.
    const slowly = async (path: string): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 25))
      return unlink(path)
    }
    const steps: Partial<PlaceSteps> = how === 'the file can’t be given a name' ? { unlink: slowly, link: async () => Promise.reject(fault('EPERM')), rename: async () => Promise.reject(fault('EACCES')) } : { unlink: slowly }

    const answer = await unseal([id], {}, steps)

    expect(answer).toEqual({ unsealed: [], notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason }] })
    if (how !== 'the stored file is gone') stillSealed(id, before)
    expect(rowOf(id)).toEqual(before.row)
    expect(names(inAlder('General'))).toEqual([])
    expect(audits()).toHaveLength(before.audits)
    expect(store.events).not.toContain('discard')
    expect(JSON.stringify(answer)).not.toContain(scratch)
  })

  it('leaves a file that already has the working name as it was', async () => {
    const id = await sealedFile()
    const before = asItIs(id)
    writeFileSync(inAlder('General', WORKING), 'another copy, half written')

    const answer = await unseal([id])

    expect(answer.notUnsealed).toEqual([{ id, name: 'Accounts 2026.pdf', reason: 'The file couldn’t be unsealed (EEXIST). Check that the drive has room, then try again.' }])
    expect(readFileSync(inAlder('General', WORKING), 'utf8')).toBe('another copy, half written')
    stillSealed(id, before, [WORKING])
  })

  it('is not recorded when what was written is no longer a file by the time it is looked at', async () => {
    const id = await sealedFile()
    const before = asItIs(id)
    store.afterWrite = (target) => {
      rmSync(target)
      mkdirSync(target)
    }

    expect((await unseal([id])).notUnsealed).toEqual([{ id, name: 'Accounts 2026.pdf', reason: NOT_UNSEALED.changed }])
    // What another program put there is not the app's to remove.
    stillSealed(id, before, [WORKING])
  })

  it('is not recorded when the file’s record was changed meanwhile', async () => {
    const id = await sealedFile()
    // Another request unseals it first: the record is a present file's by the time this one comes to change it.
    store.afterWrite = () => void db.prepare("UPDATE client_files SET state = 'present', document_id = NULL, rel_path = 'Accounts/Accounts 2026.pdf' WHERE id = ?").run(id)

    const answer = await unseal([id])

    expect(answer.notUnsealed).toEqual([{ id, name: 'Accounts 2026.pdf', reason: NOT_UNSEALED.notRecorded }])
    expect(rowOf(id)).toMatchObject({ state: 'present', rel_path: 'Accounts/Accounts 2026.pdf' })
    expect(names(inAlder('General'))).toEqual([])
    expect(documents()).toHaveLength(1)
    expect(store.events).toEqual([`write ${WORKING}`])
  })

  it('works on a disk with no hard links, and gives the name up again there when the record can’t be written', async () => {
    const id = await sealedFile()
    const other = await sealedFile('General/Bank letter.pdf')
    const before = asItIs(other)
    const noLinks: Partial<PlaceSteps> = { link: async () => Promise.reject(fault('EPERM')) }

    expect((await unseal([id], {}, noLinks)).unsealed).toEqual([{ id, fileName: 'Accounts 2026.pdf', subFolder: 'General' }])
    expect(names(inAlder('General'))).toEqual(['Accounts 2026.pdf'])

    store.releaseFault = new Error('no record just now')
    expect((await unseal([other], {}, noLinks)).notUnsealed).toEqual([{ id: other, name: 'Bank letter.pdf', reason: NOT_UNSEALED.notRecorded }])
    expect(names(inAlder('General'))).toEqual(['Accounts 2026.pdf'])
    expect(rowOf(other)).toEqual(before.row)
    expect(storeHolds()).toEqual(['CL0041/Bank letter.pdf'])
  })

  /** A disk that lets the file's own name go for nothing, and the working name as usual. */
  const keepsTheName = (): Partial<PlaceSteps> => ({ unlink: async (path) => (basename(path) === 'Accounts 2026.pdf' ? Promise.reject(fault('EIO')) : unlink(path)) })
  it.each<[string, () => Partial<PlaceSteps>, boolean]>([
    ['', keepsTheName, false],
    [', on a disk that gives no IDs for its files', keepsTheName, true],
    // With no hard links the file was renamed, and here it can't be renamed back.
    [', on a disk with no hard links', () => ({ link: async () => Promise.reject(fault('EPERM')), rename: async (from, to) => (basename(from) === 'Accounts 2026.pdf' ? Promise.reject(fault('EIO')) : rename(from, to)) }), false]
  ])('says so when the record can’t be written and the plain copy can’t be taken out of the folder again%s', async (_where, steps, noIds) => {
    const id = await sealedFile()
    const before = asItIs(id)
    store.releaseFault = new Error('no record just now')
    chance.noIds = noIds

    const answer = await unseal([id], {}, steps())

    expect(answer).toEqual({
      unsealed: [],
      notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason: 'Accounts 2026.pdf stays sealed, but a plain copy of it couldn’t be taken out of the client’s folder again: it is in General. Delete it there with File Explorer or Finder.' }]
    })
    expect(answer.notUnsealed[0]?.reason).toBe(plainCopyStaysWords('Accounts 2026.pdf', 'General'))
    stillSealed(id, before, ['Accounts 2026.pdf'])
    expect(readFileSync(inAlder('General', 'Accounts 2026.pdf'), 'utf8')).toBe(CONTENT)
  })

  it.each<[string, { ids: boolean; theirs: string; sameTime: boolean }]>([
    ['of another size, on a disk that gives no IDs', { ids: false, theirs: 'another PC’s file, longer than the one that was written out', sameTime: true }],
    ['written at another time, on a disk that gives no IDs', { ids: false, theirs: CONTENT.replace('A made-up', 'B made-up'), sameTime: false }],
    ['of the same size and time, which only the system’s ID tells apart', { ids: true, theirs: CONTENT.replace('A made-up', 'B made-up'), sameTime: true }]
  ])('does not take another file that has the name by then for its own: one %s', async (_which, { ids, theirs, sameTime }) => {
    const id = await sealedFile()
    const before = asItIs(id)
    store.releaseFault = new Error('no record just now')
    chance.noIds = !ids
    // A whole second, so that the two files' times can be made the same to the last digit.
    const written = new Date('2026-12-27T17:00:00.000Z')
    store.afterWrite = (target) => utimesSync(target, written, written)
    const steps: Partial<PlaceSteps> = {
      unlink: async (path) => {
        await unlink(path)
        if (basename(path) !== 'Accounts 2026.pdf') return
        // The name is given up, and another PC takes it at once.
        writeFileSync(path, theirs)
        const at = sameTime ? written : new Date(written.getTime() - 60_000)
        utimesSync(path, at, at)
      }
    }

    const answer = await unseal([id], {}, steps)

    expect(answer.notUnsealed).toEqual([{ id, name: 'Accounts 2026.pdf', reason: NOT_UNSEALED.notRecorded }])
    expect(readFileSync(inAlder('General', 'Accounts 2026.pdf'), 'utf8')).toBe(theirs)
    stillSealed(id, before, ['Accounts 2026.pdf'])
  })

  it('stops waiting for a disk that no longer answers, and takes away what was written when the write ends', async () => {
    const id = await sealedFile()
    const before = asItIs(id)
    let reached = (): void => undefined
    let letGo = (): void => undefined
    const atTheWrite = new Promise<void>((resolve) => (reached = resolve))
    store.hold = { reached: () => reached(), until: new Promise<void>((resolve) => (letGo = resolve)) }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    let answered = false
    const answering = unseal([id]).finally(() => (answered = true))
    await atTheWrite
    // A minute, and a second for each megabyte: this file is given just over a minute.
    await vi.advanceTimersByTimeAsync(59_000)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    const answer = await answering
    vi.useRealTimers()

    expect(answer).toEqual({ unsealed: [], notUnsealed: [{ id, name: 'Accounts 2026.pdf', reason: 'The file couldn’t be unsealed (ETIMEDOUT). Check that the drive has room, then try again.' }] })
    // The write has not ended, so what it wrote is still there; the document is sealed all the same.
    stillSealed(id, before, [WORKING])
    letGo()
    await vi.waitFor(() => expect(names(inAlder('General'))).toEqual([]))
    stillSealed(id, before)
  })

  it('is unsealed all the same when the folder’s sync never ends: the encrypted file goes once the wait is over', async () => {
    const id = await sealedFile()
    store.syncNeverEnds = true

    const answer = await unsealFiles(db, partner, { ids: [id], subFolder: 'General' }, deps({}, 400), NOW)

    expect(answer.unsealed).toEqual([{ id, fileName: 'Accounts 2026.pdf', subFolder: 'General' }])
    expect(store.events).toEqual([`write ${WORKING}`, 'release', 'sync General', 'discard'])
    expect(storeHolds()).toEqual([])
  })
})
