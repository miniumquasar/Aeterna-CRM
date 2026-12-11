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
 *   at rest    each file is written encrypted (AES-256-GCM in 1 MiB chunks,
 *              src/main/backup/crypto.ts) under a key derived from the
 *              database key (GAP-SC-15, OD-13), written under a working name
 *              and renamed into place, so a half-written file is never taken
 *              for a document. A backup copies the encrypted file as it is and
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
 *              anything run from it (on a Mac, the quarantine flag, so
 *              Gatekeeper checks it); a copy that can't be marked isn't
 *              opened. Only document types — PDFs, Office files, text,
 *              pictures, emails, zip files — open in their app; anything else
 *              is shown in its folder, so opening a document can never start
 *              software. On a Mac, Open to edit gives a writable copy instead
 *              (editableCopyFor, P9.73b, mac-documents.ts), marked the same
 *              way, which comes back only as a new document
 *   deleting   documents are records the practice must keep: only a partner
 *              deletes one, and the file goes with the record
 *
 * Owned by the comms domain.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { AddDocumentsResult, ClientDocument, ClientDocuments, DocumentCategory, OpenDocumentResult } from '@shared/contracts/comms'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, requirePartnerToDelete } from '../../access/policy'
import { decryptFile, documentKeys, encryptFile, isStoredDocument, sealBuffer, type ContentKeys } from '../../backup/crypto'
import { backupEnvironment } from '../../backup/environment'
import type { Db } from '../../db/connection'
import { UserFacingError, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalOneOf, optionalText, record, requiredId } from '../../ipc/input'
import { removeWithRetry, renameWithRetry, withRetry } from '../../system/atomic-write'
import { CLIENT_COLUMNS, auditChange, clientFor, commsClient, has, insertRow, person, updateRow, type ClientColumns, type Row } from './common'
import type { CommsPlatform } from './platform'

export { MAX_DOCUMENT_BYTES }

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

// ── At rest ─────────────────────────────────────────────────────────────────

/** The database key to use instead of the key file's (tests); null stores plain files; undefined reads the key file. */
let keyOverride: string | null | undefined

/** Sets the database key documents are encrypted with (tests); undefined goes back to the key file. */
export function setDocumentsKey(databaseKeyHex: string | null | undefined): void {
  keyOverride = databaseKeyHex
}

const KEY_UNREADABLE = 'Documents can’t be stored or opened just now: the database key file can’t be read. Restart AETERNA CRM; if it says the key is missing, unlock it with the recovery sheet.'

/**
 * The keys stored documents are encrypted with: derived from the database
 * key, read from the key file and checked against the open database (once a
 * run). Null only for a database held in memory (tests), whose documents are
 * stored plain; an on-disk database whose key can't be read refuses.
 */
function atRestKeys(db: Db): ContentKeys | null {
  if (keyOverride !== undefined) return keyOverride === null ? null : documentKeys(keyOverride)
  const env = backupEnvironment(db)
  if (env.ok) return documentKeys(env.env.key)
  if (!db.name || db.name === ':memory:') return null
  throw new UserFacingError('unavailable', KEY_UNREADABLE)
}

/** A name beside `target` for the file while it is written; renamed into place once complete. */
const workingName = (target: string): string => join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.partial`)

/** True when the stored file is encrypted at rest (false for a plain file from an earlier version). */
export const isEncryptedAtRest = (path: string): Promise<boolean> => isStoredDocument(path)

/** How long a decrypted copy is kept for the app it was opened in. */
export const OPENED_COPY_LIFETIME_MS = 30 * 60_000
const OPENED_PREFIX = 'aeterna-opened-'
/** The copies' folders made this run, with when. */
const openedCopies = new Map<string, number>()
let removeOnExit = false

function removeCopyFolder(dir: string): boolean {
  try {
    for (const name of readdirSync(dir)) {
      try {
        chmodSync(join(dir, name), 0o600)
      } catch {
        /* removed below or not at all */
      }
    }
    rmSync(dir, { recursive: true, force: true })
    return !existsSync(dir)
  } catch {
    // Still open in its app (Windows keeps it locked): tried again later.
    return false
  }
}

/** Removes the decrypted copies (all of them, or those older than the lifetime); returns how many folders went. */
export function removeOpenedCopies(olderThanMs = 0, nowMs = Date.now()): number {
  let removed = 0
  for (const [dir, madeAt] of openedCopies) {
    if (nowMs - madeAt < olderThanMs) continue
    if (removeCopyFolder(dir)) {
      openedCopies.delete(dir)
      removed += 1
    }
  }
  // Copies an earlier run left behind (it stopped before tidying them).
  try {
    const root = tmpdir()
    for (const name of readdirSync(root)) {
      if (!name.startsWith(OPENED_PREFIX)) continue
      const dir = join(root, name)
      if (openedCopies.has(dir)) continue
      try {
        if (nowMs - statSync(dir).mtimeMs < Math.max(olderThanMs, OPENED_COPY_LIFETIME_MS)) continue
      } catch {
        continue
      }
      if (removeCopyFolder(dir)) removed += 1
    }
  } catch {
    /* the temporary folder can't be listed */
  }
  return removed
}

/** What Windows keeps in a file's Zone.Identifier stream for a file from the internet (zone 3). */
const INTERNET_ZONE = '[ZoneTransfer]\r\nZoneId=3\r\n'

/** Runs a program with its arguments, throwing when it fails (`/usr/bin/xattr` on a Mac). */
export type MarkRunner = (file: string, args: string[]) => void

const runProgram: MarkRunner = (file, args) => {
  execFileSync(file, args, { stdio: 'ignore', timeout: 15_000 })
}

/**
 * Marks a file as from the internet, as a browser marks a download: on
 * Windows its `Zone.Identifier` stream says zone 3, so Office opens it in
 * Protected View with its macros blocked, SmartScreen checks it if it is run,
 * and files taken out of it (a zip's) are marked too. On a Mac it gets the
 * `com.apple.quarantine` flag through `/usr/bin/xattr` (P9.63b, OD-132), so
 * Gatekeeper checks an app, a script or a disk image in it before it runs.
 * The store doesn't record where a document came from, so every opened copy
 * is marked. Nothing on any other platform. Throws if the mark can't be
 * written.
 */
export function markFromInternet(path: string, platform: NodeJS.Platform = process.platform, run: MarkRunner = runProgram): void {
  if (platform === 'darwin') {
    run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};AETERNA CRM;`, path])
    return
  }
  if (platform !== 'win32') return
  withRetry(() => writeFileSync(`${path}:Zone.Identifier`, INTERNET_ZONE))
}

/** Why an opened copy wasn't opened when its mark couldn't be written: Windows' words, and a Mac's (P9.63b). */
const MARK_FAILED_WINDOWS = (name: string): string =>
  `“${name}” wasn’t opened: Windows couldn’t mark its copy as from the internet, which is what makes Office open it in Protected View. Try again in a moment.`
const MARK_FAILED_MAC = (name: string): string =>
  `“${name}” wasn’t opened: macOS couldn’t mark its copy as downloaded from the internet (its quarantine flag), which is what makes macOS check an app or script in it before it runs. Try again in a moment.`

/** The message for a copy whose mark couldn't be written: the Mac's words on a Mac, Windows' everywhere else (as before P9.63b). */
export function markFailedMessage(fileName: string, platform: NodeJS.Platform): string {
  return platform === 'darwin' ? MARK_FAILED_MAC(fileName) : MARK_FAILED_WINDOWS(fileName)
}

/**
 * The file to hand to its app: a stored document decrypted into a private
 * temporary folder, marked as from the internet, read-only, under its own
 * name (so it opens in the right app); a plain file from an earlier version
 * is used where it is, unless `copyPlain` asks for a copy of it, which is
 * then copied, marked and made read-only the same way (P9.73u: a drag out
 * never hands over the stored file).
 */
async function readableCopy(db: Db, row: DocRow, path: string, copyPlain = false): Promise<string> {
  const encrypted = await isEncryptedAtRest(path)
  if (!encrypted && !copyPlain) return path
  const keys = encrypted ? atRestKeys(db) : null
  if (encrypted && !keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  removeOpenedCopies(OPENED_COPY_LIFETIME_MS)
  const dir = mkdtempSync(join(tmpdir(), OPENED_PREFIX))
  const target = join(dir, safeFileName(row.file_name))
  let marking = false
  try {
    const out = await open(target, 'wx', 0o600)
    try {
      if (keys) {
        await decryptFile(keys, 'stored', path, async (plain) => {
          await out.write(plain)
        })
      } else {
        await out.writeFile(await readFile(path))
      }
    } finally {
      await out.close()
    }
    // Marked while the copy can still be written: Windows won't write a stream of a read-only file.
    marking = true
    markFromInternet(target)
    marking = false
    chmodSync(target, 0o400)
  } catch {
    removeCopyFolder(dir)
    if (marking) throw new UserFacingError('unavailable', markFailedMessage(row.file_name, process.platform))
    throw new UserFacingError('conflict', `“${row.file_name}” couldn’t be opened: the stored file has been changed or damaged outside the app.`)
  }
  openedCopies.set(dir, Date.now())
  setTimeout(() => {
    if (openedCopies.has(dir) && removeCopyFolder(dir)) openedCopies.delete(dir)
  }, OPENED_COPY_LIFETIME_MS).unref()
  if (!removeOnExit) {
    removeOnExit = true
    process.once('exit', () => removeOpenedCopies())
  }
  return target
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

/** The stored document, if the person may see it and its file is still inside the documents folder. */
function documentFor(db: Db, actor: Actor, id: number, deps: DocumentDeps): { row: DocRow; path: string } {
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
    let info
    try {
      info = lstatSync(source)
    } catch {
      skipped.push({ name, reason: 'The file can’t be found.' })
      continue
    }
    if (!info.isFile()) {
      skipped.push({ name, reason: 'Only files can be stored, not folders or shortcuts.' })
      continue
    }
    if (info.size > MAX_DOCUMENT_BYTES) {
      skipped.push({ name, reason: 'The file is larger than 200 MB.' })
      continue
    }
    if (isInside(deps.dataRoot, source) || resolve(source) === resolve(deps.dataRoot)) {
      skipped.push({ name, reason: 'The file is part of the app’s own data, so it can’t be stored as a document.' })
      continue
    }
    const dest = destinationFor(deps.documentsRoot, folder, name)
    const working = workingName(dest.absolute)
    let sizeBytes: number
    try {
      mkdirSync(dirname(dest.absolute), { recursive: true })
      if (keys) {
        sizeBytes = (await encryptFile(keys, 'stored', source, working)).bytes
        if (sizeBytes > MAX_DOCUMENT_BYTES) throw Object.assign(new Error('too large'), { code: 'EFBIG' })
      } else {
        withRetry(() => copyFileSync(source, working))
        sizeBytes = statSync(working).size
      }
      if (existsSync(dest.absolute)) throw Object.assign(new Error('taken'), { code: 'EEXIST' })
      renameWithRetry(working, dest.absolute)
    } catch (err) {
      try {
        removeWithRetry(working)
      } catch {
        /* never written */
      }
      skipped.push({ name, reason: `The file couldn’t be copied in${err instanceof Error && (err as NodeJS.ErrnoException).code ? ` (${(err as NodeJS.ErrnoException).code})` : ''}.` })
      continue
    }
    try {
      const id = db.transaction(() => {
        const id = insertRow(db, 'documents', { client_id: clientId, file_name: dest.fileName, rel_path: dest.relPath, category, size_bytes: sizeBytes, added_by: actor.id }, actor, now)
        auditChange(db, actor, { action: 'documents.add', entity: 'document', entityId: id, clientId, summary: `Stored the document “${dest.fileName}” for ${client.client_name}`, after: rowOf(db, id) as unknown as Row }, now)
        return id
      })()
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
 * client's file: written into the client's folder, recorded and audited as
 * added by the person. Another domain calls this for what it keeps on the
 * file (the integrations domain's VAT receipts, 07 §30.3), so the documents
 * table keeps one writer. Nothing recorded leaves no file behind.
 */
export function storeGeneratedDocument(db: Db, actor: Actor, doc: GeneratedDocument, documentsRoot: string, now: Date): ClientDocument {
  const client = clientFor(db, actor, doc.clientId)
  const category = oneOf(doc.category, DOCUMENT_CATEGORIES, 'category', 'The category')
  const content = typeof doc.content === 'string' ? Buffer.from(doc.content, 'utf8') : doc.content
  if (content.length > MAX_DOCUMENT_BYTES) throw invalid('The file is larger than 200 MB.', 'content')
  const dest = destinationFor(documentsRoot, folderFor(client.client_code), safeFileName(doc.fileName))
  if (!isInside(documentsRoot, dest.absolute)) throw new UserFacingError('conflict', 'That file would be outside the app’s documents folder, so it isn’t stored.')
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
    const id = db.transaction(() => {
      const id = insertRow(db, 'documents', { client_id: doc.clientId, file_name: dest.fileName, rel_path: dest.relPath, category, size_bytes: content.length, note: doc.note ?? null, added_by: actor.id }, actor, now)
      auditChange(db, actor, { action: 'documents.add', entity: 'document', entityId: id, clientId: doc.clientId, summary: `Stored the document “${dest.fileName}” for ${client.client_name}`, after: rowOf(db, id) as unknown as Row }, now)
      return id
    })()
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

export async function openDocument(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<OpenDocumentResult> {
  const id = requiredId(record(req).id, 'id', 'The document')
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw new UserFacingError('not_found', `“${row.file_name}” is missing from the documents folder. It may have been moved or deleted outside the app.`)
  const readable = await readableCopy(db, row, path)
  if (!opensDirectly(readable)) {
    await deps.platform.showInFolder(readable)
    return { shownInFolder: true }
  }
  const problem = await deps.platform.openPath(readable)
  if (problem) throw new UserFacingError('unavailable', `“${row.file_name}” couldn’t be opened: ${problem}`)
  return { shownInFolder: false }
}

export async function showDocumentInFolder(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<void> {
  const id = requiredId(record(req).id, 'id', 'The document')
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw new UserFacingError('not_found', `“${row.file_name}” is missing from the documents folder. It may have been moved or deleted outside the app.`)
  // The stored file is encrypted, so the person is shown its readable copy.
  await deps.platform.showInFolder(await readableCopy(db, row, path))
}

/**
 * The copy documents.open hands to a document's app, for a document the
 * person may see: decrypted into a private temporary folder, marked as from
 * the internet, read-only, and removed half an hour later (readableCopy). A
 * plain file from an earlier version, which documents.open hands over where
 * it is, is copied here the same way, so this is always a copy, never the
 * stored file (P9.73u). A Mac's drag out of the window hands over this copy
 * (P9.73, mac-documents.ts); opening and showing in the folder call
 * readableCopy themselves, as before.
 */
export async function openedCopyFor(db: Db, actor: Actor, id: number, deps: DocumentDeps): Promise<{ path: string; fileName: string }> {
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw new UserFacingError('not_found', `“${row.file_name}” is missing from the documents folder. It may have been moved or deleted outside the app.`)
  return { path: await readableCopy(db, row, path, true), fileName: row.file_name }
}

/** A stored document's client, name and category, for a person who may see that client (P9.73b). */
export function documentOwner(db: Db, actor: Actor, id: number): { clientId: number; fileName: string; category: DocumentCategory } {
  const row = rowOf(db, id)
  assertClientAccess(db, actor, row.client_id)
  return { clientId: row.client_id, fileName: row.file_name, category: row.category }
}

/**
 * A writable copy of a document the person may see, for a Mac's Open to edit
 * (P9.73b, mac-documents.ts): decrypted (a plain file from an earlier version
 * is copied) into `dir` under its own name, marked as from the internet as an
 * opened copy is, and left writable (0600). Only a kind of file that opens in
 * its own app is given. The stored file is never changed; an edited copy
 * comes back only as a new document, through addDocuments. documents.open's
 * read-only copy is unchanged. `mark` replaces the platform and the program
 * markFromInternet uses, and words a failed mark for that platform (tests,
 * through mac-documents.ts' seam, P9.73x); without it the mark is as before.
 */
export async function editableCopyFor(
  db: Db,
  actor: Actor,
  id: number,
  deps: DocumentDeps,
  dir: string,
  mark?: { platform: NodeJS.Platform; run: MarkRunner }
): Promise<{ path: string; fileName: string; clientId: number; category: DocumentCategory }> {
  const { row, path } = documentFor(db, actor, id, deps)
  if (!opensDirectly(row.file_name)) throw new UserFacingError('conflict', `“${row.file_name}” can’t be opened to edit: only a document that opens in its own app (a PDF, an Office file, text or a picture) can.`)
  if (!existsSync(path)) throw new UserFacingError('not_found', `“${row.file_name}” is missing from the documents folder. It may have been moved or deleted outside the app.`)
  const encrypted = await isEncryptedAtRest(path)
  const keys = encrypted ? atRestKeys(db) : null
  if (encrypted && !keys) throw new UserFacingError('unavailable', KEY_UNREADABLE)
  const target = join(dir, safeFileName(row.file_name))
  let marking = false
  try {
    const out = await open(target, 'wx', 0o600)
    try {
      if (keys) {
        await decryptFile(keys, 'stored', path, async (plain) => {
          await out.write(plain)
        })
      } else {
        await out.writeFile(await readFile(path))
      }
    } finally {
      await out.close()
    }
    marking = true
    markFromInternet(target, mark?.platform, mark?.run)
    marking = false
  } catch {
    rmSync(target, { force: true })
    if (marking) throw new UserFacingError('unavailable', markFailedMessage(row.file_name, mark?.platform ?? process.platform))
    throw new UserFacingError('conflict', `“${row.file_name}” couldn’t be opened: the stored file has been changed or damaged outside the app.`)
  }
  return { path: target, fileName: row.file_name, clientId: row.client_id, category: row.category }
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
  if (isInside(deps.documentsRoot, path) && existsSync(path)) {
    try {
      removeWithRetry(path)
    } catch {
      // The record is gone; a file that stays behind is tidied by hand.
    }
  }
}

/** How many documents are held for a client (the clients domain's delete check). */
export function countDocuments(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM documents WHERE client_id = ?').get(clientId) as { n: number }).n
}

/** How many documents a person added (the auth domain's removal check). */
export function countDocumentsBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM documents WHERE added_by = ?').get(userId) as { n: number }).n
}
