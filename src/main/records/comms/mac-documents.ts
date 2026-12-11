/**
 * Stored documents on a Mac (block 9I, OD-142): what the Documents tab can
 * do there beyond opening a document.
 *
 *   drag out   a stored document dragged out of the window to Finder or Mail
 *              (M-107) hands over the same read-only copy documents.open
 *              makes (openedCopyFor: decrypted into a private temporary
 *              folder, marked as downloaded from the internet, removed half
 *              an hour later), with the Mac's own icon for its kind of file
 *   icons      the Mac's icon for a kind of file (M-117), by its extension
 *              only, so nothing is decrypted; kept for the run
 *   paste      what the clipboard holds — a file copied in Finder, or a
 *              picture such as a screenshot — filed as one of a client's
 *              documents under the name the person gives (M-114). The main
 *              process reads the clipboard itself (CommsPlatform's
 *              readClipboardItem, a Mac's only), once the person may work on
 *              the client, and the item goes through the store's own route
 *              (addDocuments: its checks, the encryption at rest, the audit)
 *   edit       Open to edit (M-108): a writable copy, decrypted into a
 *              private folder (0700) and opened in its app, watched with
 *              fs.watch so a save marks it edited; an edited copy is filed
 *              back as a new document through the same route (the original
 *              is never changed) or discarded. A note beside it lets a copy
 *              outlive a restart for a day; older ones are removed when the
 *              app first looks for them
 *
 * The page never names a path: it names a document by its id, and the copy is
 * made here. There is no Preview (Quick Look) and no Share menu: both wait for
 * the owner (OD-143, M-116 and M-110).
 *
 * Every function a channel calls refuses with `unavailable` anywhere but on a
 * Mac, before it reads anything, so Windows is exactly as it was; the two
 * exported helpers without that check, storeFileAs and
 * removeStaleEditedCopies, are reached only through such a function or a
 * caller that checks process.platform itself (P9.73v). Electron is reached
 * only through the MacDocumentsShell seam, which tests and the access fixtures
 * replace with a stand-in (setMacDocumentsShell) to run the Mac's path here.
 * Owned by the comms domain.
 */
import { copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import type { ClientDocument, DocumentCategory } from '@shared/contracts/comms'
import { isDocumentCategory } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { UserFacingError, invalid } from '../../ipc/errors'
import { record, requiredId, requiredText } from '../../ipc/input'
import { clientFor } from './common'
import { MAX_DOCUMENT_BYTES, addDocuments, documentOwner, editableCopyFor, isInside, openedCopyFor, safeFileName, type DocumentDeps, type MarkRunner } from './documents'

/** A picture as Electron gives it (a NativeImage); only what this file uses of it. */
export interface MacIcon {
  isEmpty(): boolean
  toDataURL(): string
}

/** The window a drag starts from (Electron's WebContents); only what this file uses of it. */
export interface DragSource {
  startDrag(item: { file: string; icon: MacIcon }): void
}

/** What this file needs from Electron, behind one seam. */
export interface MacDocumentsShell {
  /**
   * The Mac's icon for a file (app.getFileIcon; on macOS, electron.d.ts says,
   * the icon depends on the app associated with the file's type). Whether a
   * path that doesn't exist, such as iconFor's `x.pdf`, gives its kind's icon
   * is checked on the Mac (P9.69).
   */
  fileIcon(path: string): Promise<MacIcon>
  /** The window that sent a call (webContents.fromId), or null once it has gone. */
  sender(senderId: number): Promise<DragSource | null>
  /**
   * The program that writes a copy's quarantine flag (tests, P9.73x): with it,
   * Open to edit marks its copy as on the stand-in's platform through it.
   * Electron's shell has none, so the app marks as markFromInternet does.
   */
  markRunner?: MarkRunner
}

const electronShell: MacDocumentsShell = {
  async fileIcon(path) {
    const { app } = await import('electron')
    return app.getFileIcon(path, { size: 'normal' })
  },
  async sender(senderId) {
    const { webContents } = await import('electron')
    const wc = webContents.fromId(senderId)
    if (!wc || wc.isDestroyed()) return null
    return { startDrag: (item) => wc.startDrag({ file: item.file, icon: item.icon as Electron.NativeImage }) }
  }
}

let shell: MacDocumentsShell = electronShell
let platformOverride: NodeJS.Platform | null = null

/** Replaces Electron and the platform (tests, the access fixtures); null puts back Electron and process.platform. */
export function setMacDocumentsShell(next: MacDocumentsShell | null, platform?: NodeJS.Platform): void {
  shell = next ?? electronShell
  platformOverride = next ? (platform ?? null) : null
}

/** The refusal anywhere but on a Mac, before anything is read. */
export const NOT_ON_THIS_COMPUTER = 'That works only in AETERNA CRM on a Mac.'

function macOnly(): void {
  if ((platformOverride ?? process.platform) !== 'darwin') throw new UserFacingError('unavailable', NOT_ON_THIS_COMPUTER)
}

// ── Drag out ────────────────────────────────────────────────────────────────

/** Starts a drag of a file the main process made, with the Mac's icon for its kind. */
export async function dragDocument(source: DragSource, path: string): Promise<void> {
  macOnly()
  const icon = await shell.fileIcon(path)
  if (icon.isEmpty()) throw new UserFacingError('unavailable', 'The Mac gave no icon for that file, so it can’t be dragged. Open it instead.')
  source.startDrag({ file: path, icon })
}

/**
 * Drags a stored document out of the window that asked (documents.startDrag):
 * the person must be allowed to see its client, and what is dragged is its
 * read-only, marked copy, never the stored file.
 */
export async function dragStoredDocument(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, senderId: number): Promise<void> {
  macOnly()
  const id = requiredId(record(req).id, 'id', 'The document')
  const copy = await openedCopyFor(db, actor, id, deps)
  const source = await shell.sender(senderId)
  if (!source) throw new UserFacingError('unavailable', 'The window the drag started from has closed.')
  await dragDocument(source, copy.path)
}

// ── Icons ───────────────────────────────────────────────────────────────────

/** An extension as a document's own (letters and digits, at most 10, without the dot). */
const EXTENSION = /^[a-z0-9]{1,10}$/

/** Each extension's icon, as a data URL, for the run. */
const icons = new Map<string, string>()

/**
 * The Mac's icon for a kind of file, as a data URL (an empty string when the
 * Mac gives none). Only the extension is used, so no document is decrypted.
 */
export async function iconFor(ext: unknown): Promise<string> {
  macOnly()
  const key = typeof ext === 'string' ? ext.trim().replace(/^\./, '').toLowerCase() : ''
  if (!EXTENSION.test(key)) throw invalid('That isn’t a file extension.', 'exts')
  const known = icons.get(key)
  if (known !== undefined) return known
  const icon = await shell.fileIcon(`x.${key}`)
  const url = icon.isEmpty() ? '' : icon.toDataURL()
  icons.set(key, url)
  return url
}

/** Forgets the icons kept for the run (tests). */
export function forgetIcons(): void {
  icons.clear()
}

// ── Paste ───────────────────────────────────────────────────────────────────

/** The prefix of the private folders a file is copied into, under its new name, while it is stored. */
const FILING_PREFIX = 'aeterna-filing-'

/** The name a file is stored under: the person's, cleaned as a stored name is, ending in the source's extension. */
export function storedNameFor(name: string, ext: string): string {
  const safe = safeFileName(name, '')
  if (!safe) throw invalid('That name can’t be used for a file.', 'name')
  if (!ext || safe.toLowerCase().endsWith(ext.toLowerCase())) return safe
  return `${safe}${ext}`
}

/** A file to store: one on disk, or bytes made here (a pasted picture). */
export type FilingSource = { path: string } | { bytes: Buffer }

/**
 * The store's own checks on a file, in its words (addDocuments), before it is
 * copied anywhere: a file, not a folder or a link; at most 200 MB; not part of
 * the app's own data.
 */
function checkSource(source: FilingSource, deps: DocumentDeps): void {
  if ('bytes' in source) {
    if (source.bytes.length > MAX_DOCUMENT_BYTES) throw invalid('The file is larger than 200 MB.')
    return
  }
  let info
  try {
    info = lstatSync(source.path)
  } catch {
    throw invalid('The file can’t be found.')
  }
  if (!info.isFile()) throw invalid('Only files can be stored, not folders or shortcuts.')
  if (info.size > MAX_DOCUMENT_BYTES) throw invalid('The file is larger than 200 MB.')
  if (isInside(deps.dataRoot, source.path) || resolve(source.path) === resolve(deps.dataRoot)) throw invalid('The file is part of the app’s own data, so it can’t be stored as a document.')
}

/**
 * Stores one file as a client's document under the name given, through the
 * store's own route (addDocuments: its checks, the encryption at rest, a
 * number added to a name already used, and the audit entry). The file is
 * first copied under that name into a private temporary folder (0700), which
 * the route is handed as if chosen in its dialog; the folder is removed
 * afterwards, stored or not. The source is never moved or changed.
 */
export async function storeFileAs(
  db: Db,
  actor: Actor,
  clientId: number,
  source: FilingSource,
  fileName: string,
  deps: DocumentDeps,
  now: Date,
  category?: string
): Promise<ClientDocument> {
  checkSource(source, deps)
  const dir = mkdtempSync(join(tmpdir(), FILING_PREFIX))
  try {
    const staged = join(dir, fileName)
    if ('bytes' in source) writeFileSync(staged, source.bytes, { flag: 'wx', mode: 0o600 })
    else copyFileSync(source.path, staged)
    const route: DocumentDeps = { ...deps, platform: { ...deps.platform, chooseDocuments: async () => [staged] } }
    const r = await addDocuments(db, actor, category === undefined ? { clientId } : { clientId, category }, route, now)
    const [added] = r.added
    if (!added) throw new UserFacingError('unavailable', r.skipped[0]?.reason ?? 'The file couldn’t be stored.')
    return added
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Files what the clipboard holds as one of a client's documents, under the
 * name the person gives: a file copied in Finder (copied in, never moved) or
 * a picture, such as a screenshot, as PNG. The clipboard is read here, and
 * only once the person may work on the client.
 */
export async function pasteFromClipboard(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): Promise<ClientDocument> {
  macOnly()
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const name = requiredText(body.name, 'name', 'A name for the document', { max: 160 })
  clientFor(db, actor, clientId)
  const read = deps.platform.readClipboardItem
  if (!read) throw new UserFacingError('unavailable', NOT_ON_THIS_COMPUTER)
  const item = await read()
  if (item.kind === 'none') throw invalid('There’s nothing to paste: copy a file in Finder, or a picture or a screenshot, first.')
  if (item.kind === 'image') return storeFileAs(db, actor, clientId, { bytes: item.png }, storedNameFor(name, '.png'), deps, now)
  return storeFileAs(db, actor, clientId, { path: item.path }, storedNameFor(name, extname(item.path)), deps, now)
}

// ── Open to edit ────────────────────────────────────────────────────────────

/** The prefix of the private folders that hold a copy opened to edit. */
const EDIT_PREFIX = 'aeterna-edit-'
/** The note beside a copy, so a copy outlives a restart (for a day). */
const EDIT_NOTE = '.aeterna-edit.json'
/** How long a copy opened to edit is kept, filed or not. */
export const EDITED_COPY_LIFETIME_MS = 24 * 60 * 60_000

/** A copy opened to edit, as the Documents tab lists it. */
export interface EditedCopyView {
  /** The document it is a copy of. */
  documentId: number
  clientId: number
  fileName: string
  /** Saved since it was opened, so it can be filed back. */
  edited: boolean
  /** When it was made (ISO). */
  madeAt: string
}

interface EditNote {
  documentId: number
  clientId: number
  fileName: string
  category: DocumentCategory
  madeAt: number
  /** The copy's size and modified time when it was made. */
  size: number
  mtimeMs: number
  /** The data folder whose documents it is a copy of. */
  dataRoot: string
}

interface EditedCopy extends EditNote {
  dir: string
  path: string
  edited: boolean
  watcher: FSWatcher | null
}

/** The copies opened to edit, by the document they are copies of. */
const editing = new Map<number, EditedCopy>()
/** The data folders whose copies from earlier runs have been looked for this run. */
const lookedFor = new Set<string>()

/** True once the copy has been saved: its size or modified time differs from when it was made. */
function markIfEdited(copy: EditedCopy): void {
  if (copy.edited) return
  try {
    const now = statSync(copy.path)
    if (now.size !== copy.size || now.mtimeMs !== copy.mtimeMs) copy.edited = true
  } catch {
    /* gone: forgotten when next listed */
  }
}

/** Watches the copy's folder (an app saving it may replace the file); a missed event is caught when it is listed. */
function watchCopy(copy: EditedCopy): FSWatcher | null {
  try {
    const watcher = watch(copy.dir, { persistent: false }, () => markIfEdited(copy))
    watcher.on('error', () => watcher.close())
    return watcher
  } catch {
    return null
  }
}

/** Stops watching a copy and removes its folder. */
function removeEditedCopy(copy: EditedCopy): void {
  copy.watcher?.close()
  copy.watcher = null
  if (editing.get(copy.documentId) === copy) editing.delete(copy.documentId)
  rmSync(copy.dir, { recursive: true, force: true })
}

/** A note read back from an earlier run, or null when it isn't one this file wrote. */
function noteIn(dir: string): EditNote | null {
  try {
    const n = JSON.parse(readFileSync(join(dir, EDIT_NOTE), 'utf8')) as Partial<EditNote>
    const ok =
      Number.isInteger(n.documentId) && (n.documentId as number) > 0 &&
      Number.isInteger(n.clientId) && (n.clientId as number) > 0 &&
      typeof n.fileName === 'string' && n.fileName !== '' && safeFileName(n.fileName, '') === n.fileName &&
      isDocumentCategory(n.category) &&
      typeof n.madeAt === 'number' && typeof n.size === 'number' && typeof n.mtimeMs === 'number' &&
      typeof n.dataRoot === 'string'
    return ok ? (n as EditNote) : null
  } catch {
    return null
  }
}

/**
 * Removes the copies opened to edit that are older than a day, kept this run
 * or left by an earlier one, and takes back an earlier run's younger copies of
 * this data folder's documents (only the first time this run, unless `dataRoot`
 * is new). Returns how many folders went.
 */
export function removeStaleEditedCopies(dataRoot: string, nowMs = Date.now()): number {
  let removed = 0
  for (const copy of [...editing.values()]) {
    if (nowMs - copy.madeAt < EDITED_COPY_LIFETIME_MS) continue
    removeEditedCopy(copy)
    removed += 1
  }
  const first = !lookedFor.has(dataRoot)
  lookedFor.add(dataRoot)
  const kept = new Set([...editing.values()].map((c) => c.dir))
  let names: string[]
  try {
    names = readdirSync(tmpdir()).filter((n) => n.startsWith(EDIT_PREFIX))
  } catch {
    return removed
  }
  for (const name of names) {
    const dir = join(tmpdir(), name)
    if (kept.has(dir)) continue
    const note = noteIn(dir)
    let madeAt = note?.madeAt
    if (madeAt === undefined) {
      try {
        madeAt = statSync(dir).mtimeMs
      } catch {
        continue
      }
    }
    if (nowMs - madeAt >= EDITED_COPY_LIFETIME_MS) {
      rmSync(dir, { recursive: true, force: true })
      removed += 1
      continue
    }
    if (!first || !note || note.dataRoot !== dataRoot || editing.has(note.documentId)) continue
    const path = join(dir, note.fileName)
    try {
      if (!lstatSync(path).isFile()) continue
    } catch {
      continue
    }
    const copy: EditedCopy = { ...note, dir, path, edited: false, watcher: null }
    markIfEdited(copy)
    copy.watcher = watchCopy(copy)
    editing.set(copy.documentId, copy)
  }
  return removed
}

function viewOf(copy: EditedCopy): EditedCopyView {
  markIfEdited(copy)
  return { documentId: copy.documentId, clientId: copy.clientId, fileName: copy.fileName, edited: copy.edited, madeAt: new Date(copy.madeAt).toISOString() }
}

/** This data folder's copy of the document, still on disk, if there is one. */
function heldCopy(id: number, deps: DocumentDeps): EditedCopy | null {
  removeStaleEditedCopies(deps.dataRoot)
  const copy = editing.get(id)
  if (!copy || copy.dataRoot !== deps.dataRoot) return null
  if (!existsSync(copy.path)) {
    removeEditedCopy(copy)
    return null
  }
  return copy
}

/** The copy of a document the person may work on; refused for anyone else before saying whether one exists. */
function copyFor(db: Db, actor: Actor, id: number, deps: DocumentDeps): EditedCopy {
  const copy = heldCopy(id, deps)
  if (copy) {
    clientFor(db, actor, copy.clientId)
    return copy
  }
  documentOwner(db, actor, id)
  throw new UserFacingError('not_found', 'That document has no copy open to edit.')
}

/**
 * Opens a writable copy of a stored document in its app (documents.openToEdit):
 * one copy per document, opened again if it is already there. Only a kind of
 * file that opens in its own app; the stored file is never changed.
 */
export async function openToEdit(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, nowMs = Date.now()): Promise<EditedCopyView> {
  macOnly()
  const id = requiredId(record(req).id, 'id', 'The document')
  const owner = documentOwner(db, actor, id)
  let copy = heldCopy(id, deps)
  // Only a copy this call made is removed when it can't be opened; one opened again may hold a save not yet noticed (P9.73v).
  let madeHere = false
  if (!copy) {
    const dir = mkdtempSync(join(tmpdir(), EDIT_PREFIX))
    try {
      const mark = shell.markRunner ? { platform: platformOverride ?? process.platform, run: shell.markRunner } : undefined
      const made = await editableCopyFor(db, actor, id, deps, dir, mark)
      const info = statSync(made.path)
      const note: EditNote = { documentId: id, clientId: made.clientId, fileName: made.fileName, category: made.category, madeAt: nowMs, size: info.size, mtimeMs: info.mtimeMs, dataRoot: deps.dataRoot }
      writeFileSync(join(dir, EDIT_NOTE), JSON.stringify(note), { flag: 'wx', mode: 0o600 })
      copy = { ...note, dir, path: made.path, edited: false, watcher: null }
      copy.watcher = watchCopy(copy)
      editing.set(id, copy)
      madeHere = true
    } catch (err) {
      rmSync(dir, { recursive: true, force: true })
      throw err
    }
  }
  const problem = await deps.platform.openPath(copy.path)
  if (problem) {
    if (madeHere) removeEditedCopy(copy)
    throw new UserFacingError('unavailable', `“${owner.fileName}” couldn’t be opened: ${problem}`)
  }
  return viewOf(copy)
}

/** A client's copies opened to edit, newest first (documents.editedCopies). */
export function editedCopies(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): EditedCopyView[] {
  macOnly()
  const clientId = requiredId(record(req).clientId, 'clientId', 'The client')
  clientFor(db, actor, clientId)
  removeStaleEditedCopies(deps.dataRoot)
  const copies = [...editing.values()].filter((c) => c.clientId === clientId && c.dataRoot === deps.dataRoot)
  const held = copies.filter((c) => {
    if (existsSync(c.path)) return true
    removeEditedCopy(c)
    return false
  })
  return held.sort((a, b) => b.madeAt - a.madeAt || b.documentId - a.documentId).map(viewOf)
}

/**
 * Files an edited copy back as a new document of the same client and category
 * (documents.fileEditedCopy), through the store's own route, so it is
 * encrypted, numbered beside the original ("Accounts (2).pdf") and audited;
 * the copy is then removed. The original is left as it was.
 */
export async function fileEditedCopy(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): Promise<ClientDocument> {
  macOnly()
  const id = requiredId(record(req).id, 'id', 'The document')
  const copy = copyFor(db, actor, id, deps)
  markIfEdited(copy)
  if (!copy.edited) throw new UserFacingError('conflict', `“${copy.fileName}” hasn’t been changed since it was opened to edit, so there’s nothing to file back.`)
  const doc = await storeFileAs(db, actor, copy.clientId, { path: copy.path }, copy.fileName, deps, now, copy.category)
  removeEditedCopy(copy)
  return doc
}

/** Throws away a copy opened to edit, edited or not (documents.discardEditedCopy). */
export function discardEditedCopy(db: Db, actor: Actor, req: unknown, deps: DocumentDeps): void {
  macOnly()
  const id = requiredId(record(req).id, 'id', 'The document')
  removeEditedCopy(copyFor(db, actor, id, deps))
}

/** Forgets this run's copies, as if the app had restarted; with `remove`, removes them too (tests). */
export function forgetEditedCopies(options: { remove?: boolean } = {}): void {
  for (const copy of [...editing.values()]) {
    if (options.remove) removeEditedCopy(copy)
    else copy.watcher?.close()
  }
  editing.clear()
  lookedFor.clear()
}
