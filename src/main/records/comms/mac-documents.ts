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
 *
 * The page never names a path: it names a document by its id, and the copy is
 * made here. There is no Preview (Quick Look) and no Share menu: both wait for
 * the owner (OD-143, M-116 and M-110).
 *
 * Every function refuses with `unavailable` anywhere but on a Mac, before it
 * reads anything, so Windows is exactly as it was. Electron is reached only
 * through the MacDocumentsShell seam, which tests and the access fixtures
 * replace with a stand-in (setMacDocumentsShell) to run the Mac's path here.
 * Owned by the comms domain.
 */
import { copyFileSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import type { ClientDocument } from '@shared/contracts/comms'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../../db/connection'
import { UserFacingError, invalid } from '../../ipc/errors'
import { record, requiredId, requiredText } from '../../ipc/input'
import { clientFor } from './common'
import { MAX_DOCUMENT_BYTES, addDocuments, isInside, openedCopyFor, safeFileName, type DocumentDeps } from './documents'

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
  /** The Mac's icon for a file, chosen by its extension (app.getFileIcon). */
  fileIcon(path: string): Promise<MacIcon>
  /** The window that sent a call (webContents.fromId), or null once it has gone. */
  sender(senderId: number): Promise<DragSource | null>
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
