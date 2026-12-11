/**
 * The scan inbox (block 9I, OD-142, M-118): a folder on this Mac that the
 * desk scanner saves into, listed in the Documents tab so each scan can be
 * filed to a client in a step, the scan then going to the Bin.
 *
 *   the folder  chosen per person at the computer (the OS user, as the
 *               appearance settings are), kept in the settings table (group
 *               'mac.scanInbox', no migration); saving it writes one audit
 *               entry in the same transaction. It must be a folder that
 *               exists, outside the app's data folder. A folder that a sync
 *               program keeps (iCloud Drive, Dropbox, …: syncFolderOf) is
 *               accepted with a warning, since its scans are uploaded before
 *               they are filed
 *   the list    the PDFs and pictures directly in the folder (not in folders
 *               inside it, not links, not hidden files): name, size and age.
 *               The scanner's own file names, tied to no client
 *   filing      a scan named by its file name only (never a path: no
 *               separators, no "..", nothing hidden), resolved inside the
 *               folder, stored as one of a client's documents through the
 *               store's own route (storeFileAs → addDocuments: its checks,
 *               encryption at rest, numbering, audit) under the name the
 *               person gives, and only then moved to the Bin
 *               (CommsPlatform's trashItem, a Mac's only). The person must be
 *               allowed to work on the client before anything is read
 *
 * Every function refuses with `unavailable` anywhere but on a Mac, before it
 * reads anything, so Windows is exactly as it was. setScanInboxSeam stands in
 * for the platform, the OS user and the sync-folder probe in tests.
 * Owned by the comms domain.
 */
import { lstatSync, readdirSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import type { ClientDocument } from '@shared/contracts/comms'
import type { Actor } from '@shared/domain/roles'
import { dataPaths } from '../../app/paths'
import { syncFolderOf, type SyncProbe, type SyncProgram } from '../../app/sync-folders'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { UserFacingError, invalid } from '../../ipc/errors'
import { record, requiredId, requiredText } from '../../ipc/input'
import { osUserKey } from '../../preferences/appearance'
import { auditChange, clientFor } from './common'
import { isInside, type DocumentDeps } from './documents'
import { NOT_ON_THIS_COMPUTER, storeFileAs, storedNameFor } from './mac-documents'
import { commsPlatform, type CommsPlatform } from './platform'

/** The settings group; the key is the OS user. */
export const SCAN_INBOX_GROUP = 'mac.scanInbox'

/** What a scanner saves that can be filed from the inbox. */
const SCANS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.heic', '.gif', '.bmp', '.webp'])

/** The scan inbox as the Documents tab shows it. */
export interface ScanInboxState {
  /** The folder, or null before one is chosen. */
  folder: string | null
  /** The sync program that keeps the folder, if one is recognised. */
  syncedBy: SyncProgram | null
  /** Why a synced folder is worth moving; null when there's nothing to say. */
  warning: string | null
}

/** A scan waiting in the inbox. */
export interface InboxScan {
  name: string
  sizeBytes: number
  /** When the scanner saved it (ISO). */
  modifiedAt: string
  ageMs: number
}

export interface FiledScan {
  document: ClientDocument
  /** False when the scan was filed but couldn't be moved to the Bin (it is still in the inbox). */
  movedToBin: boolean
}

interface Seam {
  platform?: NodeJS.Platform
  user?: string
  probe?: SyncProbe
}

let seam: Seam = {}

/** Stands in for the platform, the OS user and the sync-folder probe (tests); null puts back the computer's own. */
export function setScanInboxSeam(next: Seam | null): void {
  seam = next ?? {}
}

function macOnly(): void {
  if ((seam.platform ?? process.platform) !== 'darwin') throw new UserFacingError('unavailable', NOT_ON_THIS_COMPUTER)
}

const userKey = (): string => seam.user ?? osUserKey()

function storedFolder(db: Db): string | null {
  const value = getSetting<{ folder?: unknown }>(db, SCAN_INBOX_GROUP, userKey())
  return value && typeof value.folder === 'string' && value.folder !== '' ? value.folder : null
}

function stateOf(folder: string | null): ScanInboxState {
  if (!folder) return { folder: null, syncedBy: null, warning: null }
  const found = syncFolderOf(folder, seam.probe)
  if (!found.recognised) return { folder, syncedBy: null, warning: null }
  return {
    folder,
    syncedBy: found.program,
    warning: `${found.program} keeps this folder in sync, so each scan saved there is uploaded before it is filed. It still works; a folder outside ${found.program} keeps scans on this Mac.`
  }
}

/** The scan inbox folder of the person at this Mac. */
export function scanInboxState(db: Db): ScanInboxState {
  macOnly()
  return stateOf(storedFolder(db))
}

/**
 * Saves the scan inbox folder for the person at this Mac, with one audit
 * entry, in one transaction. The folder must exist and be outside the app's
 * data folder; a synced one is accepted with a warning.
 */
export function setInboxFolder(db: Db, actor: Actor, folder: unknown, now: Date, options: { dataRoot?: string } = {}): ScanInboxState {
  macOnly()
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw invalid('Choose a folder on this Mac.', 'folder')
  const path = resolve(folder)
  let isFolder: boolean
  try {
    isFolder = statSync(path).isDirectory()
  } catch {
    throw invalid('That folder can’t be found.', 'folder')
  }
  if (!isFolder) throw invalid('Choose a folder, not a file.', 'folder')
  const dataRoot = options.dataRoot ?? dataPaths().root
  if (resolve(dataRoot) === path || isInside(dataRoot, path)) throw invalid('Choose a folder outside the app’s data folder.', 'folder')
  const before = storedFolder(db)
  if (before === path) return stateOf(path)
  db.transaction(() => {
    setSetting(db, SCAN_INBOX_GROUP, userKey(), { folder: path }, actor.id)
    auditChange(
      db,
      actor,
      { action: 'scanInbox.setFolder', entity: 'setting', entityId: SCAN_INBOX_GROUP, clientId: null, summary: 'Set the scan inbox folder', before: before ? { folder: before } : null, after: { folder: path } },
      now
    )
  })()
  return stateOf(path)
}

/** Asks for the scan inbox folder in the Mac's own panel and saves it (scanInbox.chooseFolder). */
export async function chooseInboxFolder(db: Db, actor: Actor, now: Date, platform: CommsPlatform = commsPlatform(), options: { dataRoot?: string } = {}): Promise<ScanInboxState & { cancelled: boolean }> {
  macOnly()
  if (!platform.chooseFolder) throw new UserFacingError('unavailable', NOT_ON_THIS_COMPUTER)
  const chosen = await platform.chooseFolder('Choose the folder your scanner saves into')
  if (!chosen) return { ...stateOf(storedFolder(db)), cancelled: true }
  return { ...setInboxFolder(db, actor, chosen, now, options), cancelled: false }
}

const isScan = (name: string): boolean => !name.startsWith('.') && SCANS.has(extname(name).toLowerCase())

/** The scans waiting in the inbox, newest first; empty before a folder is chosen. */
export function listInbox(db: Db, nowMs = Date.now()): InboxScan[] {
  macOnly()
  const folder = storedFolder(db)
  if (!folder) return []
  let entries
  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    throw new UserFacingError('not_found', `The scan inbox folder “${folder}” can’t be found. Choose it again.`)
  }
  const scans: InboxScan[] = []
  for (const entry of entries) {
    if (!entry.isFile() || !isScan(entry.name)) continue
    try {
      const info = lstatSync(join(folder, entry.name))
      if (!info.isFile()) continue
      scans.push({ name: entry.name, sizeBytes: info.size, modifiedAt: info.mtime.toISOString(), ageMs: Math.max(0, nowMs - info.mtimeMs) })
    } catch {
      /* gone since the folder was read */
    }
  }
  return scans.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || a.name.localeCompare(b.name))
}

/**
 * Files a scan from the inbox as one of a client's documents, under the name
 * the person gives, then moves the scan to the Bin (scanInbox.file).
 */
export async function fileFromInbox(db: Db, actor: Actor, req: unknown, deps: DocumentDeps, now: Date): Promise<FiledScan> {
  macOnly()
  const body = record(req)
  const name = requiredText(body.name, 'name', 'The scan', { max: 255 })
  if (name !== basename(name) || /[\\/]/.test(name) || name === '..' || name.startsWith('.')) throw invalid('Name a scan in the scan inbox by its file name.', 'name')
  if (!isScan(name)) throw invalid('Only a PDF or a picture can be filed from the scan inbox.', 'name')
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  const title = requiredText(body.title, 'title', 'A name for the document', { max: 160 })
  clientFor(db, actor, clientId)
  const folder = storedFolder(db)
  if (!folder) throw new UserFacingError('conflict', 'Choose the scan inbox folder first.')
  const path = join(folder, name)
  if (!isInside(folder, path)) throw invalid('Name a scan in the scan inbox by its file name.', 'name')
  try {
    lstatSync(path)
  } catch {
    throw new UserFacingError('not_found', `“${name}” is no longer in the scan inbox.`)
  }
  const document = await storeFileAs(db, actor, clientId, { path }, storedNameFor(title, extname(name)), deps, now)
  let movedToBin = false
  if (deps.platform.trashItem) {
    try {
      await deps.platform.trashItem(path)
      movedToBin = true
    } catch {
      /* filed; the scan stays in the inbox */
    }
  }
  return { document, movedToBin }
}
