/**
 * Stored documents: the rules, and the path safety that keeps every file
 * inside the data folder's documents folder.
 *
 *   folders    one per client, named from the client code with anything that
 *              could climb out of the folder ("..", slashes, drive letters)
 *              replaced
 *   names      only the file's own name is used, cleaned the same way
 *   records    a path relative to the documents folder ('CL0042/Accounts.pdf'),
 *              so a backup restored on another PC still finds the files
 *   adding     only files the person chooses in the file dialog the main
 *              process shows (deps.platform.chooseDocuments), never a path a
 *              screen sends (04_TRD §5.8): a request carrying `paths` is
 *              refused before the dialog is asked or any file is looked at.
 *              The chosen file is copied in, never moved or changed
 *   at rest    each file is written encrypted under a key derived from the
 *              database key (GAP-SC-15, OD-13): at-rest.ts, which also opens
 *              the copies. A backup copies the encrypted file as it is and
 *              a restore puts it back, so the same database key opens it.
 *              A plain file left by an earlier version opens as it is until
 *              start-up converts it (P2.49)
 *   opening    by document id, never by a path a screen sends. The file is
 *              decrypted to a read-only copy in a private temporary folder,
 *              which is removed half an hour later, at the next opening after
 *              that, or when the app closes; changes made to that copy aren't
 *              kept (save it elsewhere and add it again). Every copy is marked
 *              as from the internet (markFromInternet), so Office opens it in
 *              Protected View with its macros blocked and Windows checks
 *              anything run from it; a copy that can't be marked isn't
 *              opened. Only document types — PDFs, Office files, text,
 *              pictures, emails, zip files — open in their app; anything else
 *              is shown in its folder, so opening a document can never start
 *              software
 *   deleting   documents are records the practice must keep: only a partner
 *              deletes one, and the file goes with the record
 *   sealing    a file of a client's folder is moved into this store by the
 *              files domain (src/main/files/seal.ts; 08 §5.5), which removes
 *              the plain file once the document is recorded. The copy here
 *              is made as a chosen file's is, and then more is asked of it,
 *              because its original is about to go: it is never kept plain,
 *              it is read back whole and compared with what was read, and
 *              its folder is made durable. Nothing is recorded until the
 *              files domain writes the record inside its own change, so the
 *              document and the file's record in the index are written
 *              together (storeSealedFile()). Unsealing is the same the
 *              other way (releaseSealedFile()): the document is written out
 *              plain where the files domain says and read back, its record
 *              is removed inside that domain's change, and the encrypted
 *              file goes last. This file stays the one writer of the
 *              documents table
 *
 * Owned by the comms domain.
 */
import { constants, createReadStream, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { copyFile, open, readFile, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { AddDocumentsResult, ClientDocument, ClientDocuments, DocumentCategory, OpenDocumentResult } from '@shared/contracts/comms'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, personIdOf, requirePartnerToDelete, type Doer } from '../../access/policy'
import { BackupCryptoError, decryptFile, hashFile, sealBuffer } from '../../backup/crypto'
import type { Db } from '../../db/connection'
import { UserFacingError, conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredId } from '../../ipc/input'
import { removeWithRetry, renameWithRetry, withRetry } from '../../system/atomic-write'
import { KEY_UNREADABLE, atRestKeys, isEncryptedAtRest, readableCopy, syncFolder, workingName, writeStored } from './at-rest'
import { CLIENT_COLUMNS, auditChange, clientFor, commsClient, has, insertRow, person, updateRow, type ClientColumns, type Row } from './common'
import type { CommsPlatform } from './platform'

export { MAX_DOCUMENT_BYTES }
// How the files are kept is at-rest.ts's; those who use the store take these from here as well.
export { NOT_READ_BACK, OPENED_COPY_LIFETIME_MS, isEncryptedAtRest, markFromInternet, removeOpenedCopies, setDocumentsKey, syncFolder } from './at-rest'

/** Where the documents live, and the data folder they must never be taken from. */
export interface DocumentDeps {
  documentsRoot: string
  dataRoot: string
  platform: CommsPlatform
}

/** Characters Windows or macOS won't have in a file name, and control characters, become "_". */
const clean = (name: string): string => Array.from(name, (ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch)).join('')

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** A client code as a single, safe folder name. */
export function folderFor(clientCode: string): string {
  const name = clean(clientCode).replace(/^\.+/, '_').replace(/[. ]+$/, '').slice(0, 64)
  if (!name || RESERVED.test(name)) return `client_${Buffer.from(clientCode).toString('hex').slice(0, 32)}`
  return name
}

/** The last part of a file name, safe on Windows and macOS; never empty. */
export function safeFileName(name: string, fallback = `document_${Date.now()}`): string {
  const base = basename(String(name ?? '').replace(/\\/g, '/'))
  const cleaned = clean(base).replace(/^\.+/, '_').replace(/[. ]+$/, '').trim().slice(0, 180)
  return cleaned && !RESERVED.test(cleaned) ? cleaned : fallback
}

/** True when `candidate` is inside `root` (not root itself, not outside it). */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * The kinds of file that open in their own app from here. Anything else — a
 * program, a script, a shortcut, an add-in, or a type not listed — is shown in
 * its folder instead. (Macro-enabled Office files open: their copies are
 * marked as from the internet, so Office blocks their macros and opens them in
 * Protected View.)
 */
const OPENS = new Set([
  '.pdf',
  '.doc', '.docx', '.docm', '.dot', '.dotx', '.rtf', '.odt', '.pages',
  '.xls', '.xlsx', '.xlsm', '.xlsb', '.csv', '.ods', '.numbers',
  '.ppt', '.pptx', '.pps', '.ppsx', '.odp', '.key',
  '.txt', '.md',
  '.eml', '.msg',
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.webp',
  '.zip'
])

/** True when the file opens in its app; false when it is shown in its folder instead. */
export const opensDirectly = (fileName: string): boolean => OPENS.has(extname(fileName).toLowerCase())

/** 'CL0042/Accounts 2026.pdf': the stored form, with / between parts whatever the platform. */
export const relPathOf = (folder: string, fileName: string): string => `${folder}/${fileName}`

/** The file on disk for a stored path. */
export function absolutePath(documentsRoot: string, relPath: string): string {
  return join(documentsRoot, ...relPath.split('/'))
}

/** Where a new file for this client goes; `exists` decides when to add a number to the name. */
export function destinationFor(documentsRoot: string, folder: string, fileName: string, exists: (p: string) => boolean = existsSync): { absolute: string; relPath: string; fileName: string } {
  const dir = join(documentsRoot, folder)
  const ext = extname(fileName)
  const stem = ext ? fileName.slice(0, -ext.length) : fileName
  let name = fileName
  let candidate = join(dir, name)
  for (let n = 2; exists(candidate); n += 1) {
    name = `${stem} (${n})${ext}`
    candidate = join(dir, name)
  }
  return { absolute: candidate, relPath: relPathOf(folder, name), fileName: name }
}

// ── Records ─────────────────────────────────────────────────────────────────

interface DocRow extends ClientColumns {
  id: number
  client_id: number
  file_name: string
  rel_path: string
  category: DocumentCategory
  size_bytes: number
  note: string | null
  added_by: number | null
  created_at: string
  updated_at: string
  added_by_name: string | null
}

const SELECT = `SELECT d.*, ${CLIENT_COLUMNS}, u.name AS added_by_name FROM documents d JOIN clients c ON c.id = d.client_id LEFT JOIN users u ON u.id = d.added_by`

function toDocument(r: DocRow, actor: Actor, documentsRoot: string): ClientDocument {
  return {
    id: r.id,
    client: commsClient(r),
    fileName: r.file_name,
    extension: extname(r.file_name).replace(/^\./, '').toLowerCase(),
    category: r.category,
    categoryLabel: DOCUMENT_CATEGORY_LABELS[r.category] ?? r.category,
    sizeBytes: r.size_bytes,
    note: r.note,
    opensDirectly: opensDirectly(r.file_name),
    present: existsSync(absolutePath(documentsRoot, r.rel_path)),
    addedBy: person(r.added_by, r.added_by_name),
    addedAt: r.created_at,
    updatedAt: r.updated_at,
    can: { change: true, delete: roleAtLeast(actor.role, 'partner') }
  }
}

function rowOf(db: Db, id: number): DocRow {
  const row = db.prepare(`${SELECT} WHERE d.id = ?`).get(id) as DocRow | undefined
  if (!row) throw notFound('That document no longer exists.')
  return row
}

/** The words for a stored file that is not where its record says. */
const missingWords = (fileName: string): string => `“${fileName}” is missing from the documents folder. It may have been moved or deleted outside the app.`

/** Removes a stored file if the disk lets it go. One that stays is no longer recorded, and is tidied by hand. */
function removeIfLetGo(path: string): void {
  try {
    removeWithRetry(path)
  } catch {
    /* stays */
  }
}

/** The stored document, if the person may see it and its file is still inside the documents folder. */
function documentFor(db: Db, actor: Actor, id: number, deps: Pick<DocumentDeps, 'documentsRoot'>): { row: DocRow; path: string } {
  const row = rowOf(db, id)
  assertClientAccess(db, actor, row.client_id)
  const path = absolutePath(deps.documentsRoot, row.rel_path)
  if (!isInside(deps.documentsRoot, path)) throw new UserFacingError('conflict', 'That document isn’t in the app’s documents folder, so it won’t be opened from here.')
  return { row, path }
}

export function listDocuments(db: Db, actor: Actor, clientId: number, deps: DocumentDeps): ClientDocuments {
  const client = clientFor(db, actor, clientId)
  const rows = db.prepare(`${SELECT} WHERE d.client_id = ? ORDER BY d.created_at DESC, d.id DESC`).all(clientId) as DocRow[]
  const documents = rows.map((r) => toDocument(r, actor, deps.documentsRoot))
  return {
    client: commsClient(client),
    documents,
    folder: join(deps.documentsRoot, folderFor(client.client_code)),
    totalBytes: documents.reduce((n, d) => n + d.sizeBytes, 0),
    canDelete: roleAtLeast(actor.role, 'partner')
  }
}

const categoryOf = (value: unknown, field = 'category'): DocumentCategory => optionalOneOf(value, DOCUMENT_CATEGORIES, field, 'The category') ?? 'general'

/** Why a file is not stored, in words: the same for a file a person chose and for one being sealed. */
export const NOT_STORED = {
  notFound: 'The file can’t be found.',
  notAFile: 'Only files can be stored, not folders or shortcuts.',
  tooLarge: 'The file is larger than 200 MB.',
  appData: 'The file is part of the app’s own data, so it can’t be stored as a document.'
} as const

/** The store would have to write outside its own folder. */
const OUTSIDE_STORE = 'That file would be outside the app’s documents folder, so it isn’t stored.'

/** Why the file at `source` can't be stored, or null when it can. It is looked at where it is: a link is never followed. */
export function whyNotStored(source: string, dataRoot: string): string | null {
  let info
  try {
    info = lstatSync(source)
  } catch {
    return NOT_STORED.notFound
  }
  if (!info.isFile()) return NOT_STORED.notAFile
  if (info.size > MAX_DOCUMENT_BYTES) return NOT_STORED.tooLarge
  if (isInside(dataRoot, source) || resolve(source) === resolve(dataRoot)) return NOT_STORED.appData
  return null
}

/** Where a new stored file goes. */
type Destination = ReturnType<typeof destinationFor>

/** The audit action of a document the app made itself (storeGeneratedDocument()): how the files domain tells one from a document a person stored. */
export const GENERATED_ACTION = 'documents.generate'

/** Writes a stored file's record and its audit entry, and gives the record's id. Run inside a transaction. */
function recordStored(db: Db, actor: Doer, client: ClientColumns, dest: Destination, values: { category: DocumentCategory; sizeBytes: number; note: string | null; generated?: boolean }, now: Date): number {
  const id = insertRow(db, 'documents', { client_id: client.client_id, file_name: dest.fileName, rel_path: dest.relPath, category: values.category, size_bytes: values.sizeBytes, note: values.note, added_by: personIdOf(actor) }, actor, now)
  const action = values.generated ? GENERATED_ACTION : 'documents.add'
  auditChange(db, actor, { action, entity: 'document', entityId: id, clientId: client.client_id, summary: `Stored the document “${dest.fileName}” for ${client.client_name}`, after: rowOf(db, id) as unknown as Row }, now)
  return id
}

/** Copies the files the person chooses in the file dialog into the client's folder. */
export async function addDocuments(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): Promise<AddDocumentsResult> {
  const body = record(req)
  // A path sent from a screen is never read, stat'ed or stored: the files come only from the main-process dialog.
  if (Object.prototype.hasOwnProperty.call(body, 'paths')) throw invalid('Documents are added only through the file dialog: choose the files there.', 'paths')
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const client = clientFor(db, actor, clientId)
  const category = categoryOf(body.category)
  const paths = await deps.platform.chooseDocuments(`Add documents for ${client.client_name}`)
  if (!paths) return { added: [], skipped: [], cancelled: true }
  const keys = atRestKeys(db)
  const folder = folderFor(client.client_code)
  const added: ClientDocument[] = []
  const skipped: AddDocumentsResult['skipped'] = []
  for (const source of paths) {
    const name = safeFileName(basename(source))
    const why = whyNotStored(source, deps.dataRoot)
    if (why) {
      skipped.push({ name, reason: why })
      continue
    }
    const dest = destinationFor(deps.documentsRoot, folder, name)
    let sizeBytes: number
    try {
      sizeBytes = (await writeStored(keys, source, dest.absolute)).bytes
    } catch (err) {
      skipped.push({ name, reason: `The file couldn’t be copied in${err instanceof Error && (err as NodeJS.ErrnoException).code ? ` (${(err as NodeJS.ErrnoException).code})` : ''}.` })
      continue
    }
    try {
      const id = db.transaction(() => recordStored(db, actor, client, dest, { category, sizeBytes, note: null }, now))()
      added.push(toDocument(rowOf(db, id), actor, deps.documentsRoot))
    } catch (err) {
      // Nothing recorded, so nothing left behind.
      try {
        removeWithRetry(dest.absolute)
      } catch {
        /* already gone */
      }
      throw err
    }
  }
  return { added, skipped, cancelled: false }
}

/** A file the app made itself, to keep on a client's file (an HMRC receipt). */
export interface GeneratedDocument {
  clientId: number
  /** The file's own name; cleaned like a chosen file's, and numbered if the folder has one already. */
  fileName: string
  content: string | Buffer
  category: DocumentCategory
  note?: string | null
}

/**
 * Stores a file the app made (not one a person chose) as a document on the
 * client's file: written into the client's folder, recorded as added by the
 * person, and audited as made by the app (GENERATED_ACTION). Another domain
 * calls this for what it keeps on the
 * file (the integrations domain's VAT receipts, 07 §30.3), so the documents
 * table keeps one writer. Nothing recorded leaves no file behind.
 */
export function storeGeneratedDocument(db: Db, actor: Actor, doc: GeneratedDocument, documentsRoot: string, now: Date): ClientDocument {
  const client = clientFor(db, actor, doc.clientId)
  const category = oneOf(doc.category, DOCUMENT_CATEGORIES, 'category', 'The category')
  const content = typeof doc.content === 'string' ? Buffer.from(doc.content, 'utf8') : doc.content
  if (content.length > MAX_DOCUMENT_BYTES) throw invalid('The file is larger than 200 MB.', 'content')
  const dest = destinationFor(documentsRoot, folderFor(client.client_code), safeFileName(doc.fileName))
  if (!isInside(documentsRoot, dest.absolute)) throw conflict(OUTSIDE_STORE)
  const keys = atRestKeys(db)
  mkdirSync(dirname(dest.absolute), { recursive: true })
  const working = workingName(dest.absolute)
  try {
    withRetry(() => writeFileSync(working, keys ? sealBuffer(keys, 'stored', content) : content, { flag: 'wx', mode: 0o600 }))
    if (existsSync(dest.absolute)) throw new UserFacingError('conflict', `A document called “${dest.fileName}” is already in this client’s folder.`)
    renameWithRetry(working, dest.absolute)
  } catch (err) {
    try {
      removeWithRetry(working)
    } catch {
      /* never written */
    }
    throw err
  }
  try {
    const id = db.transaction(() => recordStored(db, actor, client, dest, { category, sizeBytes: content.length, note: doc.note ?? null, generated: true }, now))()
    return toDocument(rowOf(db, id), actor, documentsRoot)
  } catch (err) {
    try {
      removeWithRetry(dest.absolute)
    } catch {
      /* already gone */
    }
    throw err
  }
}

/** A file encrypted into the store to be sealed, and not yet recorded. */
export interface StoredForSealing {
  /** The name the document has: the file's own, made safe, with a number when the client's documents already have that name. */
  fileName: string
  /** The fingerprint and the size of what was read from the file. The encrypted copy has read back as the same. */
  sha256: string
  sizeBytes: number
  /**
   * Writes the document's record and its audit entry, and gives the record's
   * id. Run it inside the change that marks the file sealed in the index, so
   * the two are written together or not at all.
   */
  record(category: DocumentCategory, note: string | null, now: Date): number
  /** Removes the encrypted copy: for a sealing that did not go through, or whose change was undone. */
  discard(): void
}

/**
 * Encrypts a file of a client's folder into the store, to be sealed (08
 * §5.5): as a chosen file is stored (the same keys, working name, place,
 * size limit, record and audit entry), for someone who may see the client.
 * `source` is the caller's to have found inside the client folders; it is
 * looked at here as a chosen file is, and never changed.
 *
 * Because the file itself is to be removed once its document is recorded,
 * the copy is never kept plain, is read back whole and compared with what
 * was read, and its place is made durable and held inside the store by its
 * real path. What comes back is not yet recorded: the caller records it,
 * or discards it.
 */
export async function storeSealedFile(db: Db, actor: Actor, file: { clientId: number; source: string; fileName: string }, deps: Pick<DocumentDeps, 'documentsRoot' | 'dataRoot'>): Promise<StoredForSealing> {
  const client = clientFor(db, actor, file.clientId)
  const keys = atRestKeys(db)
  if (!keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  const why = whyNotStored(file.source, deps.dataRoot)
  if (why) throw conflict(why)
  const dest = destinationFor(deps.documentsRoot, folderFor(client.client_code), safeFileName(file.fileName))
  // The client's folder of the store is asked for by its real path: a link put in its place leads nowhere.
  mkdirSync(dirname(dest.absolute), { recursive: true })
  if (!isInside(realpathSync(deps.documentsRoot), join(realpathSync(dirname(dest.absolute)), dest.fileName))) throw conflict(OUTSIDE_STORE)
  const read = await writeStored(keys, file.source, dest.absolute, true)
  return {
    fileName: dest.fileName,
    // An encrypted copy always has the fingerprint of what was read.
    sha256: read.sha256 as string,
    sizeBytes: read.bytes,
    record: (category, note, now) => recordStored(db, actor, client, dest, { category: oneOf(category, DOCUMENT_CATEGORIES, 'category', 'The category'), sizeBytes: read.bytes, note }, now),
    discard: () => removeIfLetGo(dest.absolute)
  }
}

/** A file the app held encrypted elsewhere, copied into the store and not yet recorded. */
export interface StoredCopy {
  /** The name the document has: its own, made safe, with a number when the client's documents already have that name. */
  fileName: string
  sha256: string
  sizeBytes: number
  /** Writes the document's record and its audit entry, and gives the record's id. Run it inside the change that says where the file went. */
  record(clientId: number, category: DocumentCategory, now: Date): number
  /** Removes the copy: for a change that was undone, or never made. */
  discard(): void
}

/**
 * Copies a file that is encrypted already, as the store encrypts its own (a
 * held file, src/main/messages/), into a client's folder of the store. It
 * never lies plain. The copy is read back and must come to what the file's
 * record says, and is made durable, before it is worth anything; the file it
 * was copied from stays until the caller has recorded the copy and removes
 * it, so that whatever stops the app meanwhile, one of the two is there. The
 * client is named by its code, since an enquiry's files are copied before the
 * enquiry is a client.
 */
export async function storeEncryptedCopy(db: Db, actor: Doer, file: { clientCode: string; from: string; fileName: string; sizeBytes: number; sha256: string }, documentsRoot: string): Promise<StoredCopy> {
  const keys = atRestKeys(db)
  if (!keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  if (!existsSync(file.from)) throw notFound(missingWords(file.fileName))
  const dest = destinationFor(documentsRoot, folderFor(file.clientCode), safeFileName(file.fileName))
  mkdirSync(dirname(dest.absolute), { recursive: true })
  if (!isInside(realpathSync(documentsRoot), join(realpathSync(dirname(dest.absolute)), dest.fileName))) throw conflict(OUTSIDE_STORE)
  const working = workingName(dest.absolute)
  try {
    await copyFile(file.from, working, constants.COPYFILE_EXCL)
    const back = await decryptFile(keys, 'stored', working, null).catch(() => null)
    if (!back || back.sha256 !== file.sha256 || back.bytes !== file.sizeBytes) throw conflict(`“${file.fileName}” couldn’t be read: the stored file has been changed or damaged outside the app.`)
    const written = await open(working, 'r+')
    try {
      await written.sync()
    } finally {
      await written.close()
    }
    if (existsSync(dest.absolute)) throw Object.assign(new Error('taken'), { code: 'EEXIST' })
    renameWithRetry(working, dest.absolute)
    await syncFolder(dirname(dest.absolute))
  } catch (err) {
    removeIfLetGo(working)
    throw err
  }
  return {
    fileName: dest.fileName,
    sha256: file.sha256,
    sizeBytes: file.sizeBytes,
    record(clientId, category, now) {
      const client = clientFor(db, actor, clientId)
      if (client.client_code !== file.clientCode) throw conflict('The client’s code has changed meanwhile. Try again.')
      return recordStored(db, actor, client, dest, { category: oneOf(category, DOCUMENT_CATEGORIES, 'category', 'The category'), sizeBytes: file.sizeBytes, note: null }, now)
    },
    discard: () => removeIfLetGo(dest.absolute)
  }
}

/** A stored document about to leave the store, and the three steps that take it out, in the order they are taken. */
export interface SealedToRelease {
  fileName: string
  category: DocumentCategory
  note: string | null
  sizeBytes: number
  /** Writes the document out plain to `target`, which must not exist yet; syncs it, reads it back, and holds it to what was written and to the size on record. A failure leaves nothing there. */
  writeTo(target: string): Promise<{ sha256: string; bytes: number }>
  /** Removes the document's record, with its audit entry. For the change that makes the file's own record a present file's again: a record that still names the document goes with it. */
  release(now: Date): void
  /** Removes the stored file, once that change is made. One the disk won't let go stays, unrecorded. */
  discard(): void
}

/**
 * A stored document to be put back in a client's folder as a plain file
 * (unsealing, 08 §5.5), for someone who may see its client. Who may unseal,
 * and where the plain file goes, are the files domain's to settle. The call
 * itself changes nothing.
 */
export function releaseSealedFile(db: Db, actor: Actor, id: number, deps: Pick<DocumentDeps, 'documentsRoot'>): SealedToRelease {
  const { row, path } = documentFor(db, actor, id, deps)
  const damaged = (): UserFacingError => conflict(`“${row.file_name}” couldn’t be taken out of the encrypted store: the stored file has been changed or damaged outside the app.`)
  return {
    fileName: row.file_name,
    category: row.category,
    note: row.note,
    sizeBytes: row.size_bytes,
    async writeTo(target) {
      if (!existsSync(path)) throw notFound(missingWords(row.file_name))
      const encrypted = await isEncryptedAtRest(path)
      const keys = encrypted ? atRestKeys(db) : null
      if (encrypted && !keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
      // A name that is taken is refused here, before anything of this call's is there to remove.
      const out = await open(target, 'wx')
      try {
        let written: { sha256: string; bytes: number }
        try {
          if (keys) {
            written = await decryptFile(keys, 'stored', path, async (plain) => {
              await out.write(plain)
            })
          } else {
            // A file stored plain, while the database had no key, is the document as it is.
            await out.writeFile(createReadStream(path))
            written = await hashFile(path)
          }
          await out.sync()
        } finally {
          await out.close()
        }
        const back = await hashFile(target)
        if (back.sha256 !== written.sha256 || back.bytes !== written.bytes || written.bytes !== row.size_bytes) throw damaged()
        return written
      } catch (err) {
        await unlink(target).catch(() => undefined)
        throw err instanceof BackupCryptoError ? damaged() : err
      }
    },
    release(now) {
      if (db.prepare('DELETE FROM documents WHERE id = ?').run(id).changes !== 1) throw notFound('That document no longer exists.')
      const summary = `Took the document “${row.file_name}” out of the encrypted store for ${row.client_name}`
      auditChange(db, actor, { action: 'documents.release', entity: 'document', entityId: id, clientId: row.client_id, summary, before: row as unknown as Row }, now)
    },
    discard: () => removeIfLetGo(path)
  }
}

export async function openDocument(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<OpenDocumentResult> {
  const id = requiredId(record(req).id, 'id', 'The document')
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw notFound(missingWords(row.file_name))
  const readable = await readableCopy(db, path, safeFileName(row.file_name))
  if (!opensDirectly(readable)) {
    await deps.platform.showInFolder(readable)
    return { shownInFolder: true }
  }
  const problem = await deps.platform.openPath(readable)
  if (problem) throw new UserFacingError('unavailable', `“${row.file_name}” couldn’t be opened: ${problem}`)
  return { shownInFolder: false }
}

/** A stored document's content, whole, for the app to send on: it is held to what the store has of it, and never lies plain on the disk. */
export async function readDocument(db: Db, actor: Actor, id: number, deps: Pick<DocumentDeps, 'documentsRoot'>): Promise<Buffer> {
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw notFound(missingWords(row.file_name))
  if (!(await isEncryptedAtRest(path))) return readFile(path)
  const keys = atRestKeys(db)
  if (!keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  const parts: Buffer[] = []
  try {
    await decryptFile(keys, 'stored', path, (plain) => void parts.push(Buffer.from(plain)))
  } catch (err) {
    throw err instanceof BackupCryptoError ? conflict(`“${row.file_name}” couldn’t be read: the stored file has been changed or damaged outside the app.`) : err
  }
  return Buffer.concat(parts)
}

export async function showDocumentInFolder(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<void> {
  const id = requiredId(record(req).id, 'id', 'The document')
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw notFound(missingWords(row.file_name))
  // The stored file is encrypted, so the person is shown its readable copy.
  await deps.platform.showInFolder(await readableCopy(db, path, safeFileName(row.file_name)))
}

export async function openClientFolder(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<void> {
  const clientId = requiredId(record(req).clientId, 'clientId', 'The client')
  const client = clientFor(db, actor, clientId)
  const dir = join(deps.documentsRoot, folderFor(client.client_code))
  mkdirSync(dir, { recursive: true })
  const problem = await deps.platform.openPath(dir)
  if (problem) throw new UserFacingError('unavailable', `The folder couldn’t be opened: ${problem}`)
}

export function updateDocument(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): ClientDocument {
  const body = record(req)
  const id = requiredId(body.id, 'id', 'The document')
  const { row: before, path } = documentFor(db, actor, id, deps)
  const values = record(body.values ?? {})
  const changes: Row = {}
  let move: { from: string; to: string } | null = null
  if (has(values, 'fileName')) {
    const raw = String(values.fileName ?? '').trim()
    if (!raw) throw invalid('Give the document a name.', 'fileName')
    const name = safeFileName(raw, '')
    if (!name) throw invalid('That name can’t be used for a file.', 'fileName')
    if (name !== before.file_name) {
      const folder = before.rel_path.includes('/') ? before.rel_path.slice(0, before.rel_path.lastIndexOf('/')) : folderFor(before.client_code)
      const to = absolutePath(deps.documentsRoot, relPathOf(folder, name))
      if (existsSync(to)) throw new UserFacingError('conflict', `A document called “${name}” is already in this client’s folder.`, 'fileName')
      if (db.prepare('SELECT 1 FROM documents WHERE rel_path = ? AND id <> ?').get(relPathOf(folder, name), id)) throw new UserFacingError('conflict', `A document called “${name}” is already recorded for this client.`, 'fileName')
      changes.file_name = name
      changes.rel_path = relPathOf(folder, name)
      if (existsSync(path)) move = { from: path, to }
    }
  }
  if (has(values, 'category')) {
    const category = oneOf(values.category, DOCUMENT_CATEGORIES, 'category', 'The category')
    if (category !== before.category) changes.category = category
  }
  if (has(values, 'note')) {
    const note = optionalText(values.note, 'note', 'The note', { max: 2000 })
    if (note !== before.note) changes.note = note
  }
  if (Object.keys(changes).length === 0) return toDocument(before, actor, deps.documentsRoot)
  db.transaction(() => {
    if (move) renameWithRetry(move.from, move.to)
    try {
      updateRow(db, 'documents', id, changes, actor, now)
      const what = [changes.file_name !== undefined ? 'name' : null, changes.category !== undefined ? 'category' : null, changes.note !== undefined ? 'note' : null].filter(Boolean).join(', ')
      auditChange(db, actor, { action: 'documents.update', entity: 'document', entityId: id, clientId: before.client_id, summary: `Changed the ${what} of the document “${before.file_name}” for ${before.client_name}`, before: before as unknown as Row, after: rowOf(db, id) as unknown as Row }, now)
    } catch (err) {
      if (move) renameWithRetry(move.to, move.from)
      throw err
    }
  })()
  return toDocument(rowOf(db, id), actor, deps.documentsRoot)
}

/** Deletes the record (partners only) and the file with it. */
export function deleteDocument(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): void {
  requirePartnerToDelete(actor, 'a document (the practice must keep them)')
  const id = requiredId(record(req).id, 'id', 'The document')
  const before = rowOf(db, id)
  assertClientAccess(db, actor, before.client_id)
  const path = absolutePath(deps.documentsRoot, before.rel_path)
  db.transaction(() => {
    db.prepare('DELETE FROM documents WHERE id = ?').run(id)
    auditChange(db, actor, { action: 'documents.delete', entity: 'document', entityId: id, clientId: before.client_id, summary: `Deleted the document “${before.file_name}” for ${before.client_name}`, before: before as unknown as Row }, now)
  })()
  if (isInside(deps.documentsRoot, path) && existsSync(path)) removeIfLetGo(path)
}

/** How many documents are held for a client (the clients domain's delete check). */
export function countDocuments(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM documents WHERE client_id = ?').get(clientId) as { n: number }).n
}

/** How many documents a person added (the auth domain's removal check). */
export function countDocumentsBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM documents WHERE added_by = ?').get(userId) as { n: number }).n
}
