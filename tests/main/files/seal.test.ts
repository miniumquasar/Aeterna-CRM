/**
 * P11.44b: sealing a client's file (sealFiles(), src/main/files/seal.ts; 08
 * §5.5; docs/04_TRD.md §9.19, "Sealing"): the file is moved from its folder
 * into the encrypted store, the plain file goes only after its encrypted
 * copy has read back and its records are written, and a failure at any step
 * leaves the file where it was.
 *
 * Real files in a scratch place, a real database and the app's own
 * encryption. Stand-ins take a step's place only to fail it, or to do what
 * another program or another PC does meanwhile. Clients, people, names and
 * content are made up.
 */
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as NodeCrypto from 'node:crypto'
import type * as FsPromises from 'node:fs/promises'
import type * as Crypto from '@main/backup/crypto'
import { decryptFile, documentKeys } from '@main/backup/crypto'
import type { Db } from '@main/db/connection'
import type { ChangeDeps } from '@main/files/change'
import { fileIndex } from '@main/files/index-store'
import { MARKER_FILE } from '@main/files/location'
import { goneWords, notAFileWords } from '@main/files/open'
import { FOLDER_MISSING, type PlaceSteps } from '@main/files/place'
import { MOST_FILES_SEALED, NONE_TO_SEAL, NOT_SEALED, TOO_MANY_TO_SEAL, leftAsideWords, plainCopyLeftWords, sealFiles } from '@main/files/seal'
import { modifiedInstant } from '@main/files/walk'
import { MAX_DOCUMENT_BYTES, NOT_READ_BACK, setDocumentsKey } from '@main/records/comms/documents'
import { TEST_DB_KEY, actorFor, addClient, createTestDb } from '../../helpers/db'

/** A stand-in for the encryption, only to act as a copy that does not read back; and for chance, to give a working name that is already taken. */
const crypto = vi.hoisted(() => ({ readsBack: true, workingName: null as string | null }))
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof NodeCrypto>()
  // The four bytes are the working name's; every other call is the encryption's own.
  const randomBytes = ((size: number, ...rest: []) => (size === 4 && crypto.workingName !== null ? Buffer.from(crypto.workingName, 'hex') : real.randomBytes(size, ...rest))) as typeof real.randomBytes
  return { ...real, randomBytes, default: { ...real, randomBytes } }
})
vi.mock('@main/backup/crypto', async (original) => {
  const real = await original<typeof Crypto>()
  const decryptFile: typeof real.decryptFile = async (keys, purpose, source, sink) => {
    // Only a read with nowhere to write to is a read-back.
    if (sink === null && !crypto.readsBack) throw new real.BackupCryptoError('The encrypted file is cut short.')
    return real.decryptFile(keys, purpose, source, sink)
  }
  return { ...real, decryptFile }
})

/** How often the disk was asked for a real path: once each time a client's folder is looked for. */
const disk = vi.hoisted(() => ({ realPaths: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof FsPromises>()
  const realpath = ((...args: Parameters<typeof real.realpath>) => {
    disk.realPaths++
    return real.realpath(...args)
  }) as typeof real.realpath
  return { ...real, realpath }
})

type Row = Record<string, unknown>

const MADE = '2026-12-01T09:00:00.000Z'
const NOW = new Date('2026-12-27T16:20:45.125Z')
const ALDER = 'CL0041 Alder Joinery Ltd'
const BIRCH = 'CL0042 Birch Bakery Ltd'
const CONTENT = 'A made-up passport scan: page one, page two.'
const sha256Of = (text: string): string => createHash('sha256').update(text).digest('hex')
const partner = actorFor('partner')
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
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-seal-')))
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
  disk.realPaths = 0
  setDocumentsKey(TEST_DB_KEY)
})

afterEach(() => {
  setDocumentsKey(undefined)
  crypto.readsBack = true
  crypto.workingName = null
  vi.restoreAllMocks()
  rmSync(scratch, { recursive: true, force: true })
})

const deps = (steps: Partial<PlaceSteps> = {}): ChangeDeps => ({
  place: async () => {
    placeAsked++
    return { root: place, steps }
  },
  documents: () => ({ documentsRoot, dataRoot, platform: null as never })
})

const insert = (table: string, row: Row): number => {
  const columns = Object.keys(row)
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => row[c])).lastInsertRowid)
}
/** A file's record in Alder's folder (or Birch's), and the file itself unless told otherwise, as a scan would have left them. */
function file(relPath: string, options: { content?: string | null; row?: Row; birch?: boolean; time?: Date } = {}): number {
  const content = options.content === undefined ? CONTENT : options.content
  let modifiedAt: string | null = null
  if (content !== null) {
    const onDisk = join(place, options.birch ? BIRCH : ALDER, ...relPath.split('/'))
    mkdirSync(dirname(onDisk), { recursive: true })
    writeFileSync(onDisk, content)
    if (options.time) utimesSync(onDisk, options.time, options.time)
    modifiedAt = modifiedInstant(lstatSync(onDisk, { bigint: true }).mtimeNs)
  }
  const row = { folder_id: options.birch ? birchFolder : alderFolder, rel_path: relPath, file_name: relPath.slice(relPath.lastIndexOf('/') + 1), size_bytes: Buffer.byteLength(content ?? ''), modified_at: modifiedAt, ...options.row }
  return insert('client_files', row)
}
const inAlder = (...parts: string[]): string => join(place, ALDER, ...parts)
const names = (dir: string): string[] => readdirSync(dir).sort()
const rowOf = (id: number): Row => db.prepare('SELECT * FROM client_files WHERE id = ?').get(id) as Row
const documents = (): Row[] => db.prepare('SELECT id, client_id, file_name, rel_path, category, size_bytes, note, added_by FROM documents ORDER BY id').all() as Row[]
const audits = (): Row[] => db.prepare('SELECT action, entity, entity_id, client_id, actor_id, summary, before_json, after_json FROM audit_log ORDER BY id').all() as Row[]
/** Every file under the store, by its path inside it. */
function storeHolds(dir = documentsRoot, under = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? storeHolds(join(dir, entry.name), `${under}${entry.name}/`) : [`${under}${entry.name}`]))
    .sort()
}
/** What a stored file holds, decrypted as the app would. */
async function storedText(...parts: string[]): Promise<string> {
  const out: Buffer[] = []
  await decryptFile(documentKeys(TEST_DB_KEY), 'stored', join(documentsRoot, ...parts), (part) => void out.push(part))
  return Buffer.concat(out).toString('utf8')
}
/** A fault as a disk gives one. */
const fault = (code: string): Error => Object.assign(new Error(`${code}: made-up fault at ${place}`), { code })
/** Everything a failed sealing must leave as it was: the file, the store, the documents, the record and the history. */
function untouched(id: number, before: Row, relPath = 'General/Passport.pdf', content = CONTENT): void {
  expect(readFileSync(inAlder(...relPath.split('/')), 'utf8')).toBe(content)
  expect(names(dirname(inAlder(...relPath.split('/'))))).toEqual([basename(relPath)])
  expect(storeHolds()).toEqual([])
  expect(documents()).toEqual([])
  expect(rowOf(id)).toEqual(before)
  expect(audits()).toEqual([])
}

describe('sealing a file', () => {
  it('moves it from the folder into the encrypted store, and its record keeps its tags, its note and who added it', async () => {
    const id = file('General/ID/Passport.pdf', { row: { note: 'Certified copy', added_by: partner.id, source: 'app', os_file_id: '2049:77', sha256: 'c'.repeat(64) } })
    const vat = Number(db.prepare("SELECT id FROM file_tags WHERE name = 'VAT'").pluck().get())
    db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at) VALUES (?, ?, ?)').run(id, vat, MADE)
    const before = rowOf(id)

    const answer = await sealFiles(db, staff, { ids: [id], category: 'identity' }, deps(), NOW)

    const [document] = documents()
    expect(answer).toEqual({ sealed: [{ id, fileName: 'Passport.pdf', documentId: document?.id }], notSealed: [] })
    // The plain file is out of the folder, under any name, and the store holds it encrypted.
    expect(names(inAlder('General', 'ID'))).toEqual([])
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf'])
    expect(readFileSync(join(documentsRoot, 'CL0041', 'Passport.pdf')).includes(Buffer.from('passport scan'))).toBe(false)
    expect(await storedText('CL0041', 'Passport.pdf')).toBe(CONTENT)
    expect(document).toEqual({ id: document?.id, client_id: alder, file_name: 'Passport.pdf', rel_path: 'CL0041/Passport.pdf', category: 'identity', size_bytes: Buffer.byteLength(CONTENT), note: 'Certified copy', added_by: staff.id })
    expect(rowOf(id)).toEqual({
      ...before,
      state: 'sealed',
      document_id: document?.id,
      // The fingerprint and size are of what was sealed, read at that moment, and the ID went with the plain file.
      sha256: sha256Of(CONTENT),
      os_file_id: null,
      updated_at: NOW.toISOString(),
      updated_by: staff.id
    })
    expect(before).toMatchObject({ rel_path: 'General/ID/Passport.pdf', note: 'Certified copy', added_by: partner.id, source: 'app' })
    expect(db.prepare('SELECT tag_id FROM client_file_tags WHERE file_id = ?').pluck().all(id)).toEqual([vat])
    expect(audits()).toEqual([
      expect.objectContaining({ action: 'documents.add', entity: 'document', entity_id: String(document?.id), client_id: alder, actor_id: staff.id }),
      {
        action: 'files.seal',
        entity: 'client_file',
        entity_id: String(id),
        client_id: alder,
        actor_id: staff.id,
        summary: 'Sealed the file Passport.pdf into the encrypted store',
        before_json: JSON.stringify({ folder: 'General/ID' }),
        after_json: JSON.stringify({ documentId: document?.id, category: 'identity' })
      }
    ])
    // Nothing that was answered or recorded holds a path.
    expect(JSON.stringify([answer, audits(), documents()])).not.toContain(scratch)
  })

  it('stores it under its sub-folder’s category when none is asked for: Identity for a folder a person named so, General where there is none', async () => {
    const accounts = file('Accounts/2026/Accounts 2026.pdf')
    const identity = file('IDENTITY/Licence.pdf')
    const top = file('Loose letter.pdf')
    const custom = file('Board minutes/March.pdf')

    const answer = await sealFiles(db, staff, { ids: [accounts, identity, top, custom] }, deps(), NOW)

    expect(answer.notSealed).toEqual([])
    expect(documents().map((row) => [row.file_name, row.category])).toEqual([
      ['Accounts 2026.pdf', 'accounts'],
      ['Licence.pdf', 'identity'],
      ['Loose letter.pdf', 'general'],
      ['March.pdf', 'general']
    ])
    expect(audits().filter((row) => row.action === 'files.seal').map((row) => [row.before_json, JSON.parse(String(row.after_json)).category])).toEqual([
      [JSON.stringify({ folder: 'Accounts/2026' }), 'accounts'],
      [JSON.stringify({ folder: 'IDENTITY' }), 'identity'],
      [JSON.stringify({ folder: null }), 'general'],
      [JSON.stringify({ folder: 'Board minutes' }), 'general']
    ])
    // The one asked for is every file's, whatever its folder.
    const more = file('Accounts/Trial balance.xlsx')
    await sealFiles(db, staff, { ids: [more], category: 'bank' }, deps(), NOW)
    expect(documents().at(-1)).toMatchObject({ file_name: 'Trial balance.xlsx', category: 'bank' })
  })

  it('takes the name its document was given when the client’s documents already had it, and says so on the history', async () => {
    const first = file('General/Passport.pdf')
    const second = file('Accounts/Passport.pdf', { content: 'Another made-up scan.' })

    const answer = await sealFiles(db, staff, { ids: [first, second] }, deps(), NOW)

    expect(answer.sealed.map((done) => [done.id, done.fileName])).toEqual([
      [first, 'Passport.pdf'],
      [second, 'Passport (2).pdf']
    ])
    expect(rowOf(second)).toMatchObject({ state: 'sealed', file_name: 'Passport (2).pdf', rel_path: 'Accounts/Passport (2).pdf', sha256: sha256Of('Another made-up scan.') })
    expect(await storedText('CL0041', 'Passport (2).pdf')).toBe('Another made-up scan.')
    const sealing = audits().filter((row) => row.action === 'files.seal')[1]
    expect(sealing).toMatchObject({ summary: 'Sealed the file Passport.pdf into the encrypted store, as Passport (2).pdf', before_json: JSON.stringify({ folder: 'Accounts', fileName: 'Passport.pdf' }) })
    expect(JSON.parse(String(sealing?.after_json))).toMatchObject({ category: 'accounts', fileName: 'Passport (2).pdf' })
  })

  it('seals each file of a request by itself, and reports the ones it can’t: a missing file, a sealed one, one that has gone', async () => {
    const good = file('General/Passport.pdf')
    const missing = file('General/Old.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    const already = file('General/Sealed.pdf', { content: null })
    const document = insert('documents', { client_id: alder, file_name: 'Sealed.pdf', rel_path: 'CL0041/Sealed.pdf', category: 'general', size_bytes: 1, added_by: 1 })
    db.prepare("UPDATE client_files SET state = 'sealed', document_id = ? WHERE id = ?").run(document, already)
    const gone = file('General/Gone.pdf', { content: null })
    const link = file('General/Link.pdf', { content: null })
    symlinkSync(inAlder('General', 'Passport.pdf'), inAlder('General', 'Link.pdf'))
    const theirs = file('General/Birch letter.pdf', { birch: true })

    const answer = await sealFiles(db, partner, { ids: [missing, already, gone, link, good, theirs] }, deps(), NOW)

    expect(answer.sealed.map((done) => done.id)).toEqual([good, theirs])
    expect(answer.notSealed).toEqual([
      { id: missing, name: 'Old.pdf', reason: NOT_SEALED.missing },
      { id: already, name: 'Sealed.pdf', reason: NOT_SEALED.sealed },
      { id: gone, name: 'Gone.pdf', reason: goneWords('Gone.pdf') },
      { id: link, name: 'Link.pdf', reason: notAFileWords('Link.pdf') }
    ])
    expect(storeHolds()).toEqual(['CL0041/Passport.pdf', 'CL0042/Birch letter.pdf'])
    expect([missing, already, gone, link].map((id) => rowOf(id).state)).toEqual(['missing', 'sealed', 'present', 'present'])
    // The link is left as it was, and what it led to was sealed as itself.
    expect(names(inAlder('General'))).toEqual(['Link.pdf'])
  })

  it('reports every file of a client whose folder is not there, and still seals the others', async () => {
    db.prepare('UPDATE file_folders SET missing_since = ? WHERE id = ?').run(MADE, birchFolder)
    const theirs = file('General/Birch letter.pdf', { birch: true })
    const ours = file('General/Passport.pdf')

    const answer = await sealFiles(db, partner, { ids: [theirs, ours] }, deps(), NOW)

    expect(answer.notSealed).toEqual([{ id: theirs, name: 'Birch letter.pdf', reason: FOLDER_MISSING }])
    expect(answer.sealed.map((done) => done.id)).toEqual([ours])
  })

  it('leaves a file over 200 MB where it is, in the store’s own words and without reading it', async () => {
    const id = file('General/Archive.zip', { content: '' })
    truncateSync(inAlder('General', 'Archive.zip'), MAX_DOCUMENT_BYTES + 1)
    const before = rowOf(id)

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Archive.zip', reason: 'The file is larger than 200 MB.' }] })
    expect(lstatSync(inAlder('General', 'Archive.zip')).size).toBe(MAX_DOCUMENT_BYTES + 1)
    expect(storeHolds()).toEqual([])
    expect(rowOf(id)).toEqual(before)
  })
})

describe('the order of the steps', () => {
  it('puts the file aside only once its encrypted copy has read back, and removes it only once both records are written', async () => {
    const id = file('General/Passport.pdf')
    const seen: Array<Row> = []
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        seen.push({ step: 'aside', from: basename(from), to: basename(to), sameFolder: dirname(from) === dirname(to), store: storeHolds(), documents: documents().length, state: rowOf(id).state })
        return rename(from, to)
      },
      unlink: async (path) => {
        const records = { documents: documents().length, state: rowOf(id).state, audits: audits().map((row) => row.action) }
        seen.push({ step: 'remove', name: basename(path), folder: names(inAlder('General')), store: storeHolds(), ...records, opens: await storedText('CL0041', 'Passport.pdf') })
        return unlink(path)
      }
    }

    await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(seen).toEqual([
      // Its copy is in the store, read back, and nothing is recorded yet.
      { step: 'aside', from: 'Passport.pdf', to: expect.stringMatching(/^Passport\.pdf\.[0-9a-f]{8}\.aside\.partial$/), sameFolder: true, store: ['CL0041/Passport.pdf'], documents: 0, state: 'present' },
      // The one file removed is the one put aside, with the document recorded, the record sealed, and both on the history.
      { step: 'remove', name: seen[0]?.to, folder: [seen[0]?.to], store: ['CL0041/Passport.pdf'], documents: 1, state: 'sealed', audits: ['documents.add', 'files.seal'], opens: CONTENT }
    ])
    expect(names(inAlder('General'))).toEqual([])
  })

  it('writes the two records as one change that is on the disk before the file goes', async () => {
    const id = file('General/Passport.pdf')
    const calls: string[] = []
    const pragma = db.pragma.bind(db)
    vi.spyOn(db, 'pragma').mockImplementation(((source: string, options?: never) => {
      calls.push(`pragma ${source}`)
      return pragma(source, options)
    }) as typeof db.pragma)
    const transaction = db.transaction.bind(db)
    vi.spyOn(db, 'transaction').mockImplementation(((fn: () => unknown) => {
      const run = transaction(fn)
      return (() => {
        calls.push('change')
        const result = run()
        calls.push(`changed: ${rowOf(id).state}, ${documents().length} document`)
        return result
      }) as never
    }) as typeof db.transaction)
    const steps: Partial<PlaceSteps> = { unlink: async (path) => (calls.push('remove'), unlink(path)) }
    const usual = Number(pragma('synchronous', { simple: true }))

    await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(calls).toEqual(['pragma synchronous', 'pragma synchronous = FULL', 'change', 'changed: sealed, 1 document', `pragma synchronous = ${usual}`, 'remove'])
    expect(Number(pragma('synchronous', { simple: true }))).toBe(usual)
    expect(usual).toBeLessThan(2)
  })

  it('leaves the setting alone where every change is already on the disk before it returns', async () => {
    db.pragma('synchronous = FULL')
    const id = file('General/Passport.pdf')
    const set: string[] = []
    const pragma = db.pragma.bind(db)
    vi.spyOn(db, 'pragma').mockImplementation(((source: string, options?: never) => {
      if (source.includes('=')) set.push(source)
      return pragma(source, options)
    }) as typeof db.pragma)

    expect((await sealFiles(db, staff, { ids: [id] }, deps(), NOW)).sealed).toHaveLength(1)

    expect(set).toEqual([])
    expect(Number(pragma('synchronous', { simple: true }))).toBe(2)
  })

  it('takes a record a scan called missing while the file was out of its place', async () => {
    const id = file('General/Passport.pdf')
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        await rename(from, to)
        // A scan that has just walked the folder finds nothing at the record's place, and says so.
        fileIndex(db).markMissing(id, NOW)
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer.sealed.map((done) => done.id)).toEqual([id])
    expect(rowOf(id)).toMatchObject({ state: 'sealed', missing_since: null })
    expect(names(inAlder('General'))).toEqual([])
  })
})

describe('a step that fails leaves the file where it was', () => {
  it('when its encrypted copy can’t be made: with no key for the documents', async () => {
    setDocumentsKey(null)
    const id = file('General/Passport.pdf')
    const before = rowOf(id)

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: expect.stringContaining('database key') }] })
    untouched(id, before)
  })

  it('when its encrypted copy does not read back', async () => {
    crypto.readsBack = false
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    const touched: string[] = []
    const steps: Partial<PlaceSteps> = { rename: async (from) => void touched.push(from), unlink: async (path) => void touched.push(path) }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: NOT_READ_BACK }] })
    // The file was not so much as put aside.
    expect(touched).toEqual([])
    untouched(id, before)
  })

  it('when the store refuses it with a fault of the disk: by the fault’s code, never its words', async () => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    // Something that is no folder stands where the client's folder of the store would be.
    writeFileSync(join(documentsRoot, 'CL0041'), 'not a folder')

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(), NOW)

    expect(answer.notSealed).toEqual([{ id, name: 'Passport.pdf', reason: expect.stringMatching(/^The file couldn’t be sealed \(E[A-Z]+\)\. If it is open in a program, close it there, then try again\.$/) }])
    expect(JSON.stringify(answer)).not.toContain(scratch)
    rmSync(join(documentsRoot, 'CL0041'))
    untouched(id, before)
  })

  it.each([
    ['with the system’s code', () => fault('EIO'), 'The file couldn’t be sealed (EIO). If it is open in a program, close it there, then try again.'],
    ['with no code', () => new Error(`made-up fault at ${place}`), 'The file couldn’t be sealed. If it is open in a program, close it there, then try again.']
  ])('when it can’t be put aside, as a file a program has open can’t: refused %s, with nothing changed', async (_how, failure, reason) => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    let tries = 0
    const steps: Partial<PlaceSteps> = {
      rename: async () => {
        tries++
        throw failure()
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason }] })
    expect(tries).toBe(1)
    untouched(id, before)
  })

  it('when the working name it would be put aside under is taken: nothing is replaced', async () => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    crypto.workingName = '0a1b2c3d'
    writeFileSync(inAlder('General', 'Passport.pdf.0a1b2c3d.aside.partial'), 'Another copy, half written.')

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: 'The file couldn’t be sealed (EEXIST). If it is open in a program, close it there, then try again.' }] })
    expect(readFileSync(inAlder('General', 'Passport.pdf.0a1b2c3d.aside.partial'), 'utf8')).toBe('Another copy, half written.')
    rmSync(inAlder('General', 'Passport.pdf.0a1b2c3d.aside.partial'))
    untouched(id, before)
  })

  /** A whole second, so that a time set again is the same time to the last digit. */
  const THEN = new Date('2026-12-20T11:30:00.000Z')

  it.each([
    [
      'its content, to another length, and nothing else',
      (path: string) => {
        writeFileSync(path, 'A page added while it was being sealed.')
        utimesSync(path, THEN, THEN)
      }
    ],
    ['its time, and nothing else', (path: string) => utimesSync(path, new Date('2026-12-20T11:30:01.000Z'), new Date('2026-12-20T11:30:01.000Z'))],
    [
      'the file itself, for another of the same size and time',
      (path: string) => {
        writeFileSync(`${path}.swap`, 'B'.repeat(Buffer.byteLength(CONTENT)))
        utimesSync(`${path}.swap`, THEN, THEN)
        renameSync(`${path}.swap`, path)
      }
    ]
  ])('when another program changed %s, after it was encrypted: what is there now is given its name back', async (_what, change) => {
    const id = file('General/Passport.pdf', { time: THEN })
    const before = rowOf(id)
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        if (to.endsWith('.partial')) change(from)
        return rename(from, to)
      }
    }
    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)
    const now = readFileSync(inAlder('General', 'Passport.pdf'), 'utf8')

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: NOT_SEALED.changed }] })
    // What is in the folder is the file as the other program left it, and nothing of the sealing was kept.
    untouched(id, before, 'General/Passport.pdf', now)
  })

  it('seals a file whose time is a whole second, as any other', async () => {
    const id = file('General/Passport.pdf', { time: THEN })
    expect((await sealFiles(db, staff, { ids: [id] }, deps(), NOW)).sealed.map((done) => done.id)).toEqual([id])
  })

  it('when the file was swapped for a link after it was encrypted: the link is given the name back, and nothing is sealed through it', async () => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    writeFileSync(join(scratch, 'elsewhere.pdf'), 'Somewhere outside the client folders.')
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        if (to.endsWith('.partial')) {
          rmSync(from)
          symlinkSync(join(scratch, 'elsewhere.pdf'), from)
        }
        return rename(from, to)
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: NOT_SEALED.changed }] })
    expect(names(inAlder('General'))).toEqual(['Passport.pdf'])
    expect(lstatSync(inAlder('General', 'Passport.pdf')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(scratch, 'elsewhere.pdf'), 'utf8')).toBe('Somewhere outside the client folders.')
    expect(storeHolds()).toEqual([])
    expect(documents()).toEqual([])
    expect(rowOf(id)).toEqual(before)
    expect(audits()).toEqual([])
  })

  it('when what was put aside is gone before it can be looked at: nothing is sealed, and nothing is kept', async () => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    let aside = ''
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        await rename(from, to)
        // Deleted by someone else in that moment.
        aside = basename(to)
        rmSync(to)
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: leftAsideWords('Passport.pdf', aside) }] })
    expect(storeHolds()).toEqual([])
    expect(documents()).toEqual([])
    expect(rowOf(id)).toEqual(before)
    expect(audits()).toEqual([])
  })

  it.each([
    ['the document’s record', "CREATE TEMP TRIGGER refuse BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'no record just now'); END"],
    ['the file’s own record', "CREATE TEMP TRIGGER refuse BEFORE UPDATE ON client_files WHEN NEW.state = 'sealed' BEGIN SELECT RAISE(ABORT, 'no record just now'); END"],
    ['the entry on the history', "CREATE TEMP TRIGGER refuse BEFORE INSERT ON audit_log WHEN NEW.action = 'files.seal' BEGIN SELECT RAISE(ABORT, 'no entry just now'); END"]
  ])('when %s can’t be written: nothing of the change is kept, and the file has its name back', async (_what, trigger) => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    db.exec(trigger)

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: NOT_SEALED.notRecorded }] })
    untouched(id, before)
  })

  it('when its record stopped being one that can be sealed while it was being sealed', async () => {
    const id = file('General/Passport.pdf')
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        await rename(from, to)
        // Someone else's request got there first.
        if (to.endsWith('.partial')) {
          const document = insert('documents', { client_id: alder, file_name: 'Theirs.pdf', rel_path: 'CL0041/Theirs.pdf', category: 'general', size_bytes: 1, added_by: 1 })
          db.prepare("UPDATE client_files SET state = 'sealed', document_id = ? WHERE id = ?").run(document, id)
        }
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: NOT_SEALED.notRecorded }] })
    expect(readFileSync(inAlder('General', 'Passport.pdf'), 'utf8')).toBe(CONTENT)
    expect(storeHolds()).toEqual([])
    expect(documents().map((row) => row.file_name)).toEqual(['Theirs.pdf'])
    expect(audits()).toEqual([])
  })

  it('and says where the file is when it can’t be given its name back either', async () => {
    const id = file('General/Passport.pdf')
    db.exec("CREATE TEMP TRIGGER refuse BEFORE INSERT ON documents BEGIN SELECT RAISE(ABORT, 'no record just now'); END")
    let renames = 0
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        if (++renames > 1) throw fault('EIO')
        return rename(from, to)
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    const [aside] = names(inAlder('General'))
    expect(aside).toMatch(/^Passport\.pdf\.[0-9a-f]{8}\.aside\.partial$/)
    expect(answer).toEqual({ sealed: [], notSealed: [{ id, name: 'Passport.pdf', reason: leftAsideWords('Passport.pdf', String(aside)) }] })
    // The file is whole under the working name, and nothing was kept of the sealing.
    expect(readFileSync(inAlder('General', String(aside)), 'utf8')).toBe(CONTENT)
    expect(storeHolds()).toEqual([])
    expect(documents()).toEqual([])
    expect(rowOf(id).state).toBe('present')
    expect(JSON.stringify(answer)).not.toContain(scratch)
  })
})

describe('a plain copy that can’t be removed once the file is sealed', () => {
  it('is given its name back, where a scan finds it, and the answer says it is still there', async () => {
    const id = file('General/Passport.pdf')
    let tries = 0
    const steps: Partial<PlaceSteps> = {
      unlink: async () => {
        tries++
        throw fault('EIO')
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    // A fault that is no brief lock is not tried again.
    expect(tries).toBe(1)
    const [document] = documents()
    expect(answer).toEqual({ sealed: [{ id, fileName: 'Passport.pdf', documentId: document?.id, warning: plainCopyLeftWords('Passport.pdf', 'Passport.pdf') }], notSealed: [] })
    expect(rowOf(id)).toMatchObject({ state: 'sealed', document_id: document?.id })
    expect(await storedText('CL0041', 'Passport.pdf')).toBe(CONTENT)
    expect(names(inAlder('General'))).toEqual(['Passport.pdf'])
    expect(JSON.stringify(answer)).not.toContain(scratch)
  })

  it('is tried again while another program briefly holds it, and goes once it is let go', async () => {
    const id = file('General/Passport.pdf')
    let tries = 0
    const steps: Partial<PlaceSteps> = {
      unlink: async (path) => {
        if (++tries < 3) throw fault('EBUSY')
        return unlink(path)
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(tries).toBe(3)
    expect(answer.sealed).toEqual([{ id, fileName: 'Passport.pdf', documentId: expect.any(Number) }])
    expect(names(inAlder('General'))).toEqual([])
  })

  it('is given up after six tries of a lock that does not lift', async () => {
    const id = file('General/Passport.pdf')
    let tries = 0
    const steps: Partial<PlaceSteps> = {
      unlink: async () => {
        tries++
        throw fault('EPERM')
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    expect(tries).toBe(6)
    expect(answer.sealed[0]?.warning).toBe(plainCopyLeftWords('Passport.pdf', 'Passport.pdf'))
  })

  it('is named by its working name when it can’t be given its own back', async () => {
    const id = file('General/Passport.pdf')
    let renames = 0
    const steps: Partial<PlaceSteps> = {
      rename: async (from, to) => {
        if (++renames > 1) throw fault('EIO')
        return rename(from, to)
      },
      unlink: async () => {
        throw fault('EIO')
      }
    }

    const answer = await sealFiles(db, staff, { ids: [id] }, deps(steps), NOW)

    const [aside] = names(inAlder('General'))
    expect(aside).toMatch(/\.partial$/)
    expect(answer.sealed).toEqual([{ id, fileName: 'Passport.pdf', documentId: expect.any(Number), warning: plainCopyLeftWords('Passport.pdf', String(aside)) }])
    expect(rowOf(id).state).toBe('sealed')
  })
})

describe('a request that is refused as a whole', () => {
  it('names no file, too many, one that isn’t there, or a category that is none of the documents’', async () => {
    const id = file('General/Passport.pdf')
    const before = rowOf(id)
    const refused = async (req: unknown): Promise<unknown> => sealFiles(db, staff, req, deps(), NOW).then(
      () => 'served',
      (err: { code?: string; field?: string; message: string }) => [err.code, err.field, err.message]
    )

    expect(await refused({ ids: [] })).toEqual(['invalid', 'ids', NONE_TO_SEAL])
    expect(await refused({})).toEqual(['invalid', 'ids', NONE_TO_SEAL])
    expect(await refused({ ids: Array.from({ length: MOST_FILES_SEALED + 1 }, () => id) })).toEqual(['invalid', 'ids', TOO_MANY_TO_SEAL])
    expect(await refused({ ids: [id, 9_999] })).toEqual(['not_found', undefined, expect.any(String)])
    expect(await refused({ ids: [id], category: 'passport' })).toEqual(['invalid', 'category', expect.any(String)])
    expect(MOST_FILES_SEALED).toBe(200)
    expect(placeAsked).toBe(0)
    untouched(id, before)
  })

  it('for a file of a client the person may not see, with none of the others sealed', async () => {
    const ours = file('General/Passport.pdf')
    const theirs = file('General/Birch letter.pdf', { birch: true })
    const before = rowOf(ours)

    await expect(sealFiles(db, staff, { ids: [ours, theirs] }, deps(), NOW)).rejects.toMatchObject({ code: 'forbidden' })

    expect(placeAsked).toBe(0)
    untouched(ours, before)
  })

  it('takes the most files it may, and each named twice once', async () => {
    const id = file('General/Passport.pdf')
    const answer = await sealFiles(db, staff, { ids: Array.from({ length: MOST_FILES_SEALED }, () => id) }, deps(), NOW)
    expect(answer.sealed.map((done) => done.id)).toEqual([id])
    expect(answer.notSealed).toEqual([])
  })

  it('asks for the place only when a file in a folder is to be sealed, and looks for each client’s folder once', async () => {
    const missing = file('General/Old.pdf', { content: null, row: { state: 'missing', missing_since: MADE } })
    await sealFiles(db, staff, { ids: [missing] }, deps(), NOW)
    expect(placeAsked).toBe(0)

    expect(disk.realPaths).toBe(0)

    await sealFiles(db, partner, { ids: [file('General/A.pdf'), file('General/B.pdf', { content: 'Another.' }), missing, file('General/C.pdf', { birch: true })] }, deps(), NOW)
    expect(placeAsked).toBe(1)
    // Two clients' folders, each looked for once, however many of its files are sealed.
    expect(disk.realPaths).toBe(2)
    expect(existsSync(inAlder('General', 'A.pdf'))).toBe(false)
  })
})
