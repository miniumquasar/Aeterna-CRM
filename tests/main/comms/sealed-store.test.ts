/**
 * P11.44 and P11.45: a file of a client's folder taken into the documents
 * store to be sealed (storeSealedFile()), and a stored document taken out of
 * it again to be unsealed (releaseSealedFile()); both in
 * src/main/records/comms/documents.ts; 08 §5.5; docs/04_TRD.md §9.19.
 *
 * The copy is made as a chosen file's is, and then more is asked of it,
 * because the file itself is about to go: it is never kept plain, it is read
 * back whole and compared with what was read before it is given its place,
 * its folder is made durable, and nothing is recorded until the caller
 * writes the record inside its own change. The way out is the same care
 * the other way: the plain file is written, synced and read back before the
 * record goes, and the encrypted file goes last.
 *
 * Real files in a scratch folder and a real database. The encryption is the
 * app's own; a stand-in wraps it only to act as a copy that does not read
 * back, a file that grew, a system that can't sync a folder, and a disk that
 * is full. Clients, people, names and content are made up.
 */
import type * as Fs from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Crypto from '@main/backup/crypto'
import { decryptFile, documentKeys } from '@main/backup/crypto'
import type { Db } from '@main/db/connection'
import {
  GENERATED_ACTION,
  MAX_DOCUMENT_BYTES,
  NOT_READ_BACK,
  addDocuments,
  deleteDocument,
  openDocument,
  releaseSealedFile,
  setDocumentsKey,
  showDocumentInFolder,
  storeGeneratedDocument,
  storeSealedFile,
  type DocumentDeps
} from '@main/records/comms/documents'
import type { CommsPlatform } from '@main/records/comms/platform'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

/** Stand-ins for the encryption: what reading the copy back gives, what happens just before it is read back, how much the first read says it read, and what reading a plain file gives. */
const crypto = vi.hoisted(() => ({
  readBack: null as null | ((real: { sha256: string; bytes: number }) => { sha256: string; bytes: number }),
  beforeReadBack: null as null | ((path: string) => void),
  bytesRead: null as null | number,
  readBackOf: [] as string[],
  hashOf: null as null | ((path: string, real: { sha256: string; bytes: number }) => { sha256: string; bytes: number })
}))
vi.mock('@main/backup/crypto', async (original) => {
  const real = await original<typeof Crypto>()
  const encryptFile: typeof real.encryptFile = async (...args) => {
    const read = await real.encryptFile(...args)
    return crypto.bytesRead === null ? read : { ...read, bytes: crypto.bytesRead }
  }
  const decryptFile: typeof real.decryptFile = async (keys, purpose, source, sink) => {
    // Only a read with nowhere to write to is a read-back.
    if (sink !== null) return real.decryptFile(keys, purpose, source, sink)
    crypto.readBackOf.push(source)
    crypto.beforeReadBack?.(source)
    const read = await real.decryptFile(keys, purpose, source, sink)
    return crypto.readBack ? crypto.readBack(read) : read
  }
  const hashFile: typeof real.hashFile = async (path) => {
    const read = await real.hashFile(path)
    return crypto.hashOf ? crypto.hashOf(path, read) : read
  }
  return { ...real, encryptFile, decryptFile, hashFile }
})

/**
 * A stand-in for the system's own opening of a folder: which folders were synced and what was in each then, and a system that opens no folder. A file the disk won't let go.
 * And one file that is watched: how it was opened and how much it held when it was synced, in order, and a disk with no room for it.
 */
const disk = vi.hoisted(() => ({ synced: [] as Array<{ dir: string; names: string[] }>, refusesFolders: false, keeps: null as string | null, watch: null as string | null, events: [] as string[], full: false }))
vi.mock('node:fs', async (original) => {
  const real = await original<typeof Fs>()
  const rmSync = ((path, options) => {
    if (disk.keeps !== null && String(path) === disk.keeps) throw Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' })
    return real.rmSync(path, options)
  }) as typeof real.rmSync
  return { ...real, rmSync, default: { ...real, rmSync } }
})
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const open = (async (...args: Parameters<typeof real.open>) => {
    const path = String(args[0])
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
      const file = await real.open(...args)
      if (path !== disk.watch) return file
      disk.events.push(`open ${String(args[1])}`)
      const syncFile = file.sync.bind(file)
      file.sync = async () => {
        disk.events.push(`sync at ${statSync(path).size} bytes`)
        return syncFile()
      }
      if (disk.full) file.write = (async () => Promise.reject(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))) as typeof file.write
      return file
    }
    if (disk.refusesFolders) throw Object.assign(new Error('EISDIR: illegal operation on a directory'), { code: 'EISDIR' })
    const handle = await real.open(...args)
    const sync = handle.sync.bind(handle)
    handle.sync = async () => {
      disk.synced.push({ dir: path, names: readdirSync(path).sort() })
      return sync()
    }
    return handle
  }) as typeof real.open
  return { ...real, open }
})

type Row = Record<string, unknown>

const NOW = new Date('2026-12-27T15:45:10.500Z')
const CONTENT = 'A made-up passport scan: page one, page two.'
const sha256Of = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex')
const partner = actorFor('partner')
const staff = actorFor('staff')

let scratch = ''
let dataRoot = ''
let documentsRoot = ''
let folder = ''
let db: Db
let alder = 0
let birch = 0

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-sealed-store-')))
  dataRoot = join(scratch, 'AppData', 'AETERNA CRM')
  documentsRoot = join(dataRoot, 'documents')
  folder = join(scratch, 'Client folders', 'CL0041 Alder Joinery Ltd', 'General')
  for (const dir of [documentsRoot, folder]) mkdirSync(dir, { recursive: true })
  db = createTestDb().db
  alder = addClient(db, { code: 'CL0041', name: 'Alder Joinery Ltd', assignedTo: staff.id })
  birch = addClient(db, { code: 'CL0042', name: 'Birch Bakery Ltd', assignedTo: partner.id })
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  setDocumentsKey(undefined)
  crypto.readBack = null
  crypto.beforeReadBack = null
  crypto.bytesRead = null
  crypto.readBackOf.length = 0
  crypto.hashOf = null
  disk.synced.length = 0
  disk.refusesFolders = false
  disk.keeps = null
  disk.watch = null
  disk.events.length = 0
  disk.full = false
  rmSync(scratch, { recursive: true, force: true })
})

const deps = (): Pick<DocumentDeps, 'documentsRoot' | 'dataRoot'> => ({ documentsRoot, dataRoot })
/** A plain file in the client's folder, as the files domain would have found it. */
function plain(name = 'Passport.pdf', content = CONTENT): string {
  const path = join(folder, name)
  writeFileSync(path, content)
  return path
}
const seal = (source: string, who = staff, clientId = alder, fileName = basename(source)) => storeSealedFile(db, who, { clientId, source, fileName }, deps())
/** What a stored file holds, decrypted as the app would. */
async function storedText(path: string): Promise<string> {
  const parts: Buffer[] = []
  await decryptFile(documentKeys(TEST_DB_KEY), 'stored', path, (part) => void parts.push(part))
  return Buffer.concat(parts).toString('utf8')
}
const inStore = (...parts: string[]): string => join(documentsRoot, ...parts)
/** Every file under the store, by its path inside it. */
function storeHolds(dir = documentsRoot, under = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? storeHolds(join(dir, entry.name), `${under}${entry.name}/`) : [`${under}${entry.name}`]))
    .sort()
}
const documents = (): Row[] => db.prepare('SELECT id, client_id, file_name, rel_path, category, size_bytes, note, added_by, created_at, updated_at, created_by, updated_by FROM documents ORDER BY id').all() as Row[]
const audits = (): Row[] => db.prepare('SELECT action, entity, entity_id, client_id, actor_id, summary, after_json FROM audit_log ORDER BY id').all() as Row[]
const SIZE = Buffer.byteLength(CONTENT)
/** What a refused call was refused with. */
async function refusal(call: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await call
  } catch (err) {
    return { code: (err as { code?: string }).code, message: (err as Error).message }
  }
  throw new Error('The call was not refused.')
}

describe('a file taken into the store to be sealed', () => {
  it('is encrypted into the client’s folder of the store under its own name, and nothing is recorded yet', async () => {
    const source = plain()
    const before = lstatSync(source)

    const stored = await seal(source)

    expect({ fileName: stored.fileName, sha256: stored.sha256, sizeBytes: stored.sizeBytes }).toEqual({ fileName: 'Passport.pdf', sha256: sha256Of(CONTENT), sizeBytes: Buffer.byteLength(CONTENT) })
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    // Encrypted at rest: the stored file is not the plain content, and opens back to it under the documents' key.
    expect(readFileSync(inStore('CL0041', 'Passport.pdf')).includes(Buffer.from('passport scan'))).toBe(false)
    expect(await storedText(inStore('CL0041', 'Passport.pdf'))).toBe(CONTENT)
    expect(documents()).toEqual([])
    expect(audits()).toEqual([])
    // The file itself is neither moved nor changed: taking it out of the folder is the caller's, later.
    expect(readFileSync(source, 'utf8')).toBe(CONTENT)
    expect(lstatSync(source).mtimeMs).toBe(before.mtimeMs)
    expect(readdirSync(folder)).toEqual(['Passport.pdf'])
  })

  it('is recorded, when the caller says so, exactly as a file chosen in the dialog is', async () => {
    const stored = await seal(plain())
    const id = db.transaction(() => stored.record('identity', 'Seen with the original on 3 December', NOW))()

    // The same file, chosen in the file dialog for another client.
    const platform = { chooseDocuments: async () => [join(folder, 'Passport.pdf')] } as unknown as CommsPlatform
    await addDocuments(db, partner, { clientId: birch, category: 'identity' }, { ...deps(), platform }, NOW)

    const [sealed, chosen] = documents()
    expect(sealed).toEqual({
      id,
      client_id: alder,
      file_name: 'Passport.pdf',
      rel_path: 'CL0041/Passport.pdf',
      category: 'identity',
      size_bytes: Buffer.byteLength(CONTENT),
      note: 'Seen with the original on 3 December',
      added_by: staff.id,
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      created_by: staff.id,
      updated_by: staff.id
    })
    // But for whose it is, who stored it and the note, the two records are the same.
    expect({ ...sealed, id: 0, client_id: 0, rel_path: '', note: null, added_by: 0, created_by: 0, updated_by: 0 }).toEqual({ ...chosen, id: 0, client_id: 0, rel_path: '', added_by: 0, created_by: 0, updated_by: 0 })
    expect(chosen?.rel_path).toBe('CL0042/Passport.pdf')
    const [first, second] = audits()
    expect(first).toMatchObject({ action: 'documents.add', entity: 'document', entity_id: String(id), client_id: alder, actor_id: staff.id, summary: 'Stored the document “Passport.pdf” for Alder Joinery Ltd' })
    expect(second).toMatchObject({ action: 'documents.add', entity: 'document', client_id: birch, actor_id: partner.id, summary: 'Stored the document “Passport.pdf” for Birch Bakery Ltd' })
    expect(Object.keys(JSON.parse(String(first?.after_json))).sort()).toEqual(Object.keys(JSON.parse(String(second?.after_json))).sort())
    expect(audits()).toHaveLength(2)
    // Both are encrypted, each with its own salt, and open to the same content.
    expect(await storedText(inStore('CL0041', 'Passport.pdf'))).toBe(await storedText(inStore('CL0042', 'Passport.pdf')))
  })

  it('takes the name the file is to have, made safe, and a number when the client’s documents already have it', async () => {
    const first = await seal(plain())
    db.transaction(() => first.record('identity', null, NOW))()
    const second = await seal(plain('Passport.pdf', 'A second made-up scan.'))
    expect(second.fileName).toBe('Passport (2).pdf')
    const third = await seal(plain('Scan.pdf'), staff, alder, 'Letters: Smith/Jones?.pdf')
    expect(third.fileName).toBe('Jones_.pdf')
    expect(storeHolds()).toEqual(['CL0041/Jones_.pdf', 'CL0041/Passport (2).pdf', 'CL0041/Passport.pdf'])
    expect(db.transaction(() => second.record('identity', null, NOW))()).toBeGreaterThan(0)
    expect(documents().map((row) => [row.file_name, row.rel_path, row.note])).toEqual([
      ['Passport.pdf', 'CL0041/Passport.pdf', null],
      ['Passport (2).pdf', 'CL0041/Passport (2).pdf', null]
    ])
  })

  it('refuses a category that is not one of the documents’', async () => {
    const stored = await seal(plain())
    // In the app's own words beside the field, not the table's refusal.
    expect(() => stored.record('passport' as never, null, NOW)).toThrow(expect.objectContaining({ code: 'invalid', field: 'category' }))
    expect(documents()).toEqual([])
  })

  it('is taken out of the store again when the sealing does not go through', async () => {
    const stored = await seal(plain())
    stored.discard()
    expect(storeHolds()).toEqual([])
    // Twice does no harm, and neither does a copy already gone.
    expect(() => stored.discard()).not.toThrow()
    expect(readFileSync(join(folder, 'Passport.pdf'), 'utf8')).toBe(CONTENT)
  })

  it('does not fail the caller when the disk won’t let the copy go: it stays, encrypted and unrecorded', async () => {
    const stored = await seal(plain())
    disk.keeps = inStore('CL0041', 'Passport.pdf')
    expect(() => stored.discard()).not.toThrow()
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(documents()).toEqual([])
  })
})

describe('what is asked of a copy whose original is about to go', () => {
  it('is never kept plain: with no key for the documents, nothing is stored', async () => {
    setDocumentsKey(null)
    expect(await refusal(seal(plain()))).toMatchObject({ code: 'unavailable', message: expect.stringContaining('database key') })
    expect(storeHolds()).toEqual([])
  })

  it('is read back whole, under its working name, before it is given its place', async () => {
    let seen: { working: boolean; inPlace: boolean; names: string[] } | null = null
    crypto.beforeReadBack = (path) => {
      seen = { working: /^\.Passport\.pdf\.[0-9a-f]{12}\.partial$/.test(basename(path)) && dirname(path) === inStore('CL0041'), inPlace: existsSync(inStore('CL0041', 'Passport.pdf')), names: readdirSync(inStore('CL0041')) }
    }
    await seal(plain())
    expect(seen).toEqual({ working: true, inPlace: false, names: [expect.stringMatching(/\.partial$/)] })
    expect(crypto.readBackOf).toHaveLength(1)
  })

  it.each([
    ['can’t be read back at all', () => void (crypto.readBack = () => {
      throw new Error('The encrypted file is cut short.')
    })],
    ['reads back as another content', () => void (crypto.readBack = (real) => ({ ...real, sha256: 'f'.repeat(64) }))],
    ['reads back as another length', () => void (crypto.readBack = (real) => ({ ...real, bytes: real.bytes + 1 }))]
  ])('is not kept when it %s', async (_how, arrange) => {
    arrange()
    expect(await refusal(seal(plain()))).toEqual({ code: 'conflict', message: NOT_READ_BACK })
    expect(storeHolds()).toEqual([])
    expect(readFileSync(join(folder, 'Passport.pdf'), 'utf8')).toBe(CONTENT)
  })

  it('has its folder made durable once it has its place', async () => {
    await seal(plain())
    expect(disk.synced).toEqual([{ dir: inStore('CL0041'), names: ['Passport.pdf'] }])
  })

  it('is still stored on a system that lets no folder be synced', async () => {
    disk.refusesFolders = true
    const stored = await seal(plain())
    expect(stored.fileName).toBe('Passport.pdf')
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(disk.synced).toEqual([])
  })

  it('is held inside the store by its real path: a link put where the client’s folder of the store was leads nowhere', async () => {
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, inStore('CL0041'), 'dir')
    expect(await refusal(seal(plain()))).toMatchObject({ code: 'conflict', message: expect.stringContaining('outside the app’s documents folder') })
    expect(readdirSync(elsewhere)).toEqual([])
  })
})

describe('a file that can’t be stored', () => {
  it('is refused for someone who may not see the client, before anything is looked at', async () => {
    const source = plain()
    // Birch is the partner's: a member of staff it isn't assigned to is refused.
    expect(await refusal(seal(source, staff, birch))).toMatchObject({ code: 'forbidden' })
    expect(await refusal(seal(source, staff, 9_999))).toMatchObject({ code: 'not_found' })
    expect(storeHolds()).toEqual([])
  })

  it('is refused in the words a chosen file is skipped with, and leaves nothing in the store', async () => {
    const aFolder = join(folder, 'Scans')
    mkdirSync(aFolder)
    const aLink = join(folder, 'Shortcut.pdf')
    symlinkSync(plain(), aLink)
    const tooLarge = plain('Archive.zip', '')
    truncateSync(tooLarge, MAX_DOCUMENT_BYTES + 1)
    mkdirSync(join(dataRoot, 'logs'))
    writeFileSync(join(dataRoot, 'logs', 'app.log'), 'a line')

    expect(await refusal(seal(join(folder, 'Gone.pdf')))).toEqual({ code: 'conflict', message: 'The file can’t be found.' })
    expect(await refusal(seal(aFolder))).toEqual({ code: 'conflict', message: 'Only files can be stored, not folders or shortcuts.' })
    expect(await refusal(seal(aLink))).toEqual({ code: 'conflict', message: 'Only files can be stored, not folders or shortcuts.' })
    expect(await refusal(seal(tooLarge))).toEqual({ code: 'conflict', message: 'The file is larger than 200 MB.' })
    expect(await refusal(seal(join(dataRoot, 'logs', 'app.log')))).toEqual({ code: 'conflict', message: 'The file is part of the app’s own data, so it can’t be stored as a document.' })
    expect(storeHolds()).toEqual([])
    expect(crypto.readBackOf).toEqual([])
  })

  it('is not kept when it grew past 200 MB while it was read', async () => {
    crypto.bytesRead = MAX_DOCUMENT_BYTES + 1
    expect(await refusal(seal(plain()))).toMatchObject({ code: 'EFBIG' })
    expect(storeHolds()).toEqual([])
    expect(crypto.readBackOf).toEqual([])
  })

  it('never replaces a document that took its name meanwhile', async () => {
    crypto.beforeReadBack = () => writeFileSync(inStore('CL0041', 'Passport.pdf'), 'another PC’s document')
    expect(await refusal(seal(plain()))).toMatchObject({ code: 'EEXIST' })
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(readFileSync(inStore('CL0041', 'Passport.pdf'), 'utf8')).toBe('another PC’s document')
  })
})

describe('a file chosen in the dialog, which shares the store’s steps with a sealed one', () => {
  const chosen = (path: string): DocumentDeps => ({ ...deps(), platform: { chooseDocuments: async () => [path] } as unknown as CommsPlatform })

  it('is not read back, and its folder is not synced: its original stays where it was', async () => {
    const source = plain('Accounts 2026.pdf')
    const result = await addDocuments(db, staff, { clientId: alder, category: 'accounts' }, chosen(source), NOW)
    expect(result.added.map((doc) => doc.fileName)).toEqual(['Accounts 2026.pdf'])
    expect(crypto.readBackOf).toEqual([])
    expect(disk.synced).toEqual([])
    expect(await storedText(inStore('CL0041', 'Accounts 2026.pdf'))).toBe(CONTENT)
  })

  it('is kept plain where the database is held in memory and no key is set, as before', async () => {
    setDocumentsKey(undefined)
    const source = plain('Accounts 2026.pdf')
    const result = await addDocuments(db, staff, { clientId: alder, category: 'accounts' }, chosen(source), NOW)
    expect(result.added.map((doc) => [doc.fileName, doc.sizeBytes])).toEqual([['Accounts 2026.pdf', Buffer.byteLength(CONTENT)]])
    expect(readFileSync(inStore('CL0041', 'Accounts 2026.pdf'), 'utf8')).toBe(CONTENT)
  })

  it('is skipped with the system’s code when it can’t be copied in, and leaves nothing in the store', async () => {
    crypto.bytesRead = MAX_DOCUMENT_BYTES + 1
    const result = await addDocuments(db, staff, { clientId: alder, category: 'accounts' }, chosen(plain('Accounts 2026.pdf')), NOW)
    expect(result).toEqual({ added: [], skipped: [{ name: 'Accounts 2026.pdf', reason: 'The file couldn’t be copied in (EFBIG).' }], cancelled: false })
    expect(storeHolds()).toEqual([])
    expect(documents()).toEqual([])
  })

  it('a file the app made is recorded with its own note and size, through the same step, and audited as made by the app', async () => {
    const made = storeGeneratedDocument(db, partner, { clientId: alder, fileName: 'VAT return receipt 2026-09-30.txt', content: 'A made-up receipt.', category: 'vat', note: 'Filed through the HMRC API.' }, documentsRoot, NOW)
    expect(documents().map((row) => [row.id, row.file_name, row.category, row.size_bytes, row.note, row.added_by])).toEqual([[made.id, 'VAT return receipt 2026-09-30.txt', 'vat', 18, 'Filed through the HMRC API.', partner.id]])
    expect(audits().map((row) => [row.action, row.entity_id, row.client_id, row.summary])).toEqual([['documents.generate', String(made.id), alder, 'Stored the document “VAT return receipt 2026-09-30.txt” for Alder Joinery Ltd']])
    expect(GENERATED_ACTION).toBe('documents.generate')
    // A file a person chose, and one a person sealed, are audited as stored: only what the app made carries the other action.
    await addDocuments(db, staff, { clientId: alder, category: 'accounts' }, chosen(plain('Accounts 2026.pdf')), NOW)
    const sealed = await seal(plain('Passport.pdf'))
    db.transaction(() => sealed.record('identity', null, NOW))()
    expect(audits().map((row) => row.action)).toEqual(['documents.generate', 'documents.add', 'documents.add'])
  })

  it('leaves nothing in the store when its record can’t be written', async () => {
    db.exec("CREATE TEMP TRIGGER no_documents BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'no record just now'); END")
    await expect(addDocuments(db, staff, { clientId: alder, category: 'accounts' }, chosen(plain('Accounts 2026.pdf')), NOW)).rejects.toThrow('no record just now')
    expect(storeHolds()).toEqual([])
    expect(audits()).toEqual([])
  })
})

describe('a stored document taken out of the store again', () => {
  const DAMAGED = '“Passport.pdf” couldn’t be taken out of the encrypted store: the stored file has been changed or damaged outside the app.'
  const MISSING = '“Passport.pdf” is missing from the documents folder. It may have been moved or deleted outside the app.'
  /** A file sealed and recorded, as the files domain leaves one: the document's id. */
  async function sealed(who = staff, clientId = alder): Promise<number> {
    const stored = await seal(plain(), who, clientId)
    return db.transaction(() => stored.record('identity', 'Seen with the original', NOW))()
  }
  /** A file chosen in the dialog while the database had no key, so stored as it is: the document's id. */
  async function storedPlain(): Promise<number> {
    setDocumentsKey(undefined)
    const platform = { chooseDocuments: async () => [plain()] } as unknown as CommsPlatform
    const { added } = await addDocuments(db, staff, { clientId: alder, category: 'identity' }, { ...deps(), platform }, NOW)
    return added[0]?.id ?? 0
  }
  const release = (id: number, who = partner) => releaseSealedFile(db, who, id, { documentsRoot })
  /** Where the caller wants the plain file: a working name in a folder of the client's. */
  const target = (): string => join(folder, 'Passport.pdf.0a1b2c3d.partial')
  const stored = (): string => inStore('CL0041', 'Passport.pdf')

  it('is looked up, and nothing more: the call itself changes nothing', async () => {
    const id = await sealed()
    const out = release(id)
    expect({ fileName: out.fileName, category: out.category, note: out.note, sizeBytes: out.sizeBytes }).toEqual({ fileName: 'Passport.pdf', category: 'identity', note: 'Seen with the original', sizeBytes: SIZE })
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(documents().map((row) => row.id)).toEqual([id])
    expect(audits().map((row) => row.action)).toEqual(['documents.add'])
    expect(readdirSync(folder)).toEqual(['Passport.pdf'])
  })

  it('is written out plain where the caller says: synced whole, then read back, before the caller is answered', async () => {
    const id = await sealed()
    disk.watch = target()

    const written = await release(id).writeTo(target())

    expect(written).toEqual({ sha256: sha256Of(CONTENT), bytes: SIZE })
    expect(readFileSync(target(), 'utf8')).toBe(CONTENT)
    expect(disk.events).toEqual(['open wx', `sync at ${SIZE} bytes`, 'open r'])
    // A file of the client's folder, to be read and changed there as any other.
    expect(statSync(target()).mode & 0o600).toBe(0o600)
    // The store and its record are as they were: taking them away is the caller's, later.
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(await storedText(stored())).toBe(CONTENT)
    expect(documents().map((row) => row.id)).toEqual([id])
    expect(audits()).toHaveLength(1)
  })

  it('is copied out as it is when it was stored plain, with or without a key since, and held to the same', async () => {
    const id = await storedPlain()
    expect(readFileSync(stored(), 'utf8')).toBe(CONTENT)
    disk.watch = target()
    expect(await release(id).writeTo(target())).toEqual({ sha256: sha256Of(CONTENT), bytes: SIZE })
    expect(readFileSync(target(), 'utf8')).toBe(CONTENT)
    expect(disk.events).toEqual(['open wx', `sync at ${SIZE} bytes`, 'open r'])

    setDocumentsKey(TEST_DB_KEY)
    const second = join(folder, 'Passport.pdf.4e5f6a7b.partial')
    expect(await release(id).writeTo(second)).toEqual({ sha256: sha256Of(CONTENT), bytes: SIZE })
    expect(readFileSync(second, 'utf8')).toBe(CONTENT)
    expect(readFileSync(stored(), 'utf8')).toBe(CONTENT)
  })

  it('never writes over a file that has the name: it is refused, and that file is left as it was', async () => {
    const id = await sealed()
    writeFileSync(target(), 'another program’s file')
    expect(await refusal(release(id).writeTo(target()))).toMatchObject({ code: 'EEXIST' })
    expect(readFileSync(target(), 'utf8')).toBe('another program’s file')
  })

  it.each<[string, (id: number) => void, { code: string; message?: string }]>([
    ['its stored file is gone', () => rmSync(stored()), { code: 'not_found', message: MISSING }],
    ['the documents’ key can’t be read', () => setDocumentsKey(null), { code: 'unavailable' }],
    ['its stored file was changed outside the app', () => {
      const raw = readFileSync(stored())
      raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 1
      writeFileSync(stored(), raw)
    }, { code: 'conflict', message: DAMAGED }],
    ['its stored file is cut short', () => truncateSync(stored(), statSync(stored()).size - 5), { code: 'conflict', message: DAMAGED }],
    ['what was written reads back as another content', () => void (crypto.hashOf = (path, real) => (path === target() ? { ...real, sha256: 'f'.repeat(64) } : real)), { code: 'conflict', message: DAMAGED }],
    ['what was written reads back as another length', () => void (crypto.hashOf = (path, real) => (path === target() ? { ...real, bytes: real.bytes + 1 } : real)), { code: 'conflict', message: DAMAGED }],
    ['what was written reads back as another and was taken away meanwhile', () => void (crypto.hashOf = (path, real) => {
      if (path !== target()) return real
      rmSync(target())
      return { ...real, sha256: 'f'.repeat(64) }
    }), { code: 'conflict', message: DAMAGED }],
    ['it is smaller than its record says', (id) => void db.prepare('UPDATE documents SET size_bytes = size_bytes + 1 WHERE id = ?').run(id), { code: 'conflict', message: DAMAGED }],
    ['it is larger than its record says', (id) => void db.prepare('UPDATE documents SET size_bytes = size_bytes - 1 WHERE id = ?').run(id), { code: 'conflict', message: DAMAGED }],
    ['the disk has no room for it', () => void ((disk.watch = target()), (disk.full = true)), { code: 'ENOSPC' }]
  ])('leaves nothing where it was to go when %s', async (_how, arrange, refusedWith) => {
    const id = await sealed()
    arrange(id)
    expect(await refusal(release(id).writeTo(target()))).toMatchObject(refusedWith)
    expect(readdirSync(folder)).toEqual(['Passport.pdf'])
    // The document is still the store's, and still recorded.
    expect(documents().map((row) => row.id)).toEqual([id])
    expect(audits()).toHaveLength(1)
  })

  it('leaves nothing there either when a document stored plain reads back as another', async () => {
    const id = await storedPlain()
    crypto.hashOf = (path, real) => (path === target() ? { ...real, sha256: 'f'.repeat(64) } : real)
    expect(await refusal(release(id).writeTo(target()))).toEqual({ code: 'conflict', message: DAMAGED })
    expect(readdirSync(folder)).toEqual(['Passport.pdf'])
    expect(readFileSync(stored(), 'utf8')).toBe(CONTENT)
  })

  it('has its record removed when the caller says so, with its own entry on the client’s history', async () => {
    const id = await sealed()
    const out = release(id)
    await out.writeTo(target())

    db.transaction(() => out.release(new Date('2026-12-28T09:00:00.000Z')))()

    expect(documents()).toEqual([])
    const entry = db.prepare("SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json, created_at FROM audit_log WHERE action = 'documents.release'").get() as Row
    expect(entry).toMatchObject({ entity: 'document', entity_id: String(id), client_id: alder, actor_id: partner.id, summary: 'Took the document “Passport.pdf” out of the encrypted store for Alder Joinery Ltd', after_json: null })
    expect(entry.created_at).toBe('2026-12-28T09:00:00.000Z')
    expect(JSON.parse(String(entry.before_json))).toMatchObject({ id, client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: SIZE, note: 'Seen with the original' })
    expect(audits().map((row) => row.action)).toEqual(['documents.add', 'documents.release'])
    // The encrypted file is the last to go: it is still there until the caller's change is made.
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
  })

  it('is not released when its record went meanwhile: nothing is written on the history', async () => {
    const id = await sealed()
    const out = release(id)
    deleteDocument(db, partner, { id }, { ...deps(), platform: {} as CommsPlatform }, NOW)
    expect(() => out.release(NOW)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(audits().map((row) => row.action)).toEqual(['documents.add', 'documents.delete'])
  })

  it('has its encrypted file removed last, and does not fail the caller when the disk won’t let it go', async () => {
    const kept = release(await sealed())
    disk.keeps = stored()
    expect(() => kept.discard()).not.toThrow()
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])

    disk.keeps = null
    kept.discard()
    expect(storeHolds()).toEqual([])
    // Twice does no harm.
    expect(() => kept.discard()).not.toThrow()
  })

  it('is given only to someone who may see its client', async () => {
    const id = await sealed(partner, birch)
    expect(() => release(id, staff)).toThrow(expect.objectContaining({ code: 'forbidden' }))
    expect(() => release(9_999)).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(release(id).fileName).toBe('Passport.pdf')
  })
})

describe('the documents’ own steps that share words and a step with the way out', () => {
  const own = (): DocumentDeps => ({ ...deps(), platform: {} as CommsPlatform })
  async function recorded(): Promise<number> {
    const stored = await seal(plain())
    return db.transaction(() => stored.record('identity', null, NOW))()
  }

  it('say a stored file that is gone is missing, in the same words, when it is opened or shown', async () => {
    const id = await recorded()
    rmSync(inStore('CL0041', 'Passport.pdf'))
    const words = '“Passport.pdf” is missing from the documents folder. It may have been moved or deleted outside the app.'
    expect(await refusal(openDocument(db, staff, { id }, own()))).toEqual({ code: 'not_found', message: words })
    expect(await refusal(showDocumentInFolder(db, staff, { id }, own()))).toEqual({ code: 'not_found', message: words })
  })

  it('delete a document’s record even when the disk won’t let its file go', async () => {
    const id = await recorded()
    disk.keeps = inStore('CL0041', 'Passport.pdf')
    expect(() => deleteDocument(db, partner, { id }, own(), NOW)).not.toThrow()
    expect(documents()).toEqual([])
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])

    disk.keeps = null
    const second = await recorded()
    deleteDocument(db, partner, { id: second }, own(), NOW)
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
  })
})
