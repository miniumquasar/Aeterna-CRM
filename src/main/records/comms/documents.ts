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
 *   adding     the file the person chose is copied in, never moved or changed
 *   opening    by document id, never by a path a screen sends. Only document
 *              types — PDFs, Office files, text, pictures, emails, zip files —
 *              open in their app; anything else is shown in its folder, so
 *              opening a document can never start software
 *   deleting   documents are records the practice must keep: only a partner
 *              deletes one, and the file goes with the record
 *
 * Owned by the comms domain.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, MAX_DOCUMENT_BYTES, type AddDocumentsResult, type ClientDocument, type ClientDocuments, type DocumentCategory, type OpenDocumentResult } from '@shared/contracts/comms'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, requirePartnerToDelete } from '../../access/policy'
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
 * its folder instead. (Macro-enabled Office files open: Office's own macro
 * settings decide whether their macros may run.)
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

/** Copies files into the client's folder (asking with the file dialog when no paths are given). */
export async function addDocuments(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): Promise<AddDocumentsResult> {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const client = clientFor(db, actor, clientId)
  const category = categoryOf(body.category)
  let paths: string[]
  if (Array.isArray(body.paths)) {
    paths = body.paths.map(String).filter(Boolean)
    if (paths.length === 0) throw invalid('Choose a file to store.', 'paths')
  } else {
    const chosen = await deps.platform.chooseDocuments(`Add documents for ${client.client_name}`)
    if (!chosen) return { added: [], skipped: [], cancelled: true }
    paths = chosen
  }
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
    try {
      mkdirSync(dirname(dest.absolute), { recursive: true })
      withRetry(() => copyFileSync(source, dest.absolute))
    } catch (err) {
      skipped.push({ name, reason: `The file couldn’t be copied in${err instanceof Error && (err as NodeJS.ErrnoException).code ? ` (${(err as NodeJS.ErrnoException).code})` : ''}.` })
      continue
    }
    try {
      const id = db.transaction(() => {
        const id = insertRow(db, 'documents', { client_id: clientId, file_name: dest.fileName, rel_path: dest.relPath, category, size_bytes: statSync(dest.absolute).size, added_by: actor.id }, actor, now)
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
  mkdirSync(dirname(dest.absolute), { recursive: true })
  withRetry(() => writeFileSync(dest.absolute, content, { flag: 'wx' }))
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
  if (!opensDirectly(path)) {
    await deps.platform.showInFolder(path)
    return { shownInFolder: true }
  }
  const problem = await deps.platform.openPath(path)
  if (problem) throw new UserFacingError('unavailable', `“${row.file_name}” couldn’t be opened: ${problem}`)
  return { shownInFolder: false }
}

export async function showDocumentInFolder(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): Promise<void> {
  const id = requiredId(record(req).id, 'id', 'The document')
  const { row, path } = documentFor(db, actor, id, deps)
  if (!existsSync(path)) throw new UserFacingError('not_found', `“${row.file_name}” is missing from the documents folder. It may have been moved or deleted outside the app.`)
  await deps.platform.showInFolder(path)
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
