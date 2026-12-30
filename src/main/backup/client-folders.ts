/**
 * The client folders in a backup (block 11B; 08 §5.6; docs/04_TRD.md §9.6).
 *
 * A backup made while the practice keeps client folders also holds every file
 * in them, kept as a stored document is: encrypted into the backup folder,
 * once per content, and listed inside the backup (`folders`) by its place in
 * the folder they are kept in.
 *
 * The files domain says where they are (ClientFoldersSource): this domain is
 * below it, and lists nothing outside the app's own data by itself. The
 * folders are plain files, often on a server, so nothing about them may stop
 * the practice's database from being backed up:
 *   - a file that can't be read is listed as missing, and the backup goes on;
 *   - when the place can't be reached, or goes while its files are being
 *     read, the backup is made without the folders and says so;
 *   - when the backup folder's drive has no room for what is new in them, it
 *     is made without them too, and says that. ROOM_LEFT is always left on
 *     the drive, which may be the one the computer runs from.
 * What was put in the backup folder before it stopped is there for the next
 * backup, which has that much less to do.
 *
 * A backup folder that lies inside the client folders' place is left out.
 */
import { existsSync } from 'node:fs'
import { open, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ClientFoldersPutBack } from '@shared/contracts/backup'
import { PRODUCT_NAME } from '@shared/product'
import type { Db } from '../db/connection'
import { backupKeys, blobName, decryptFile, type BackupKeys } from './crypto'
import { BackupFileError, headerIsGenuine, readBackupHeader, readIndex, type ClientFoldersHeld, type IndexEntry } from './file'
import { BackupError, keepFile, plainBackupError, type Fingerprints } from './keep'
import { blobPath, blobsIn } from './store'

/** Set by the files domain while client folders are switched on; null otherwise, and a backup then says nothing of them. */
let sourceFor: ((db: Db) => Promise<ClientFoldersSource>) | null = null

/** Gives every backup the client folders' place, looked up as each is made; null takes it away. */
export function setClientFoldersSource(source: ((db: Db) => Promise<ClientFoldersSource>) | null): void {
  sourceFor = source
}

/** Where the client folders are for a backup of this database, asked as it is made; undefined while they are switched off. */
export function clientFoldersFor(db: Db): (() => Promise<ClientFoldersSource>) | undefined {
  const source = sourceFor
  // Whatever goes wrong in finding them, the practice's database is still backed up, and the backup says it hasn't got them.
  return source ? () => source(db).catch(() => ({ state: 'unreachable' })) : undefined
}

/** What the last backup lacks of the client folders, for those who look after backups; null when it lacks nothing, or they are switched off. */
export function clientFoldersProblem(held: string): string | null {
  if (!sourceFor) return null
  if (held === 'unreachable') return 'The last backup doesn’t hold the client folders: their place couldn’t be reached.'
  return held === 'no_room' ? 'The last backup doesn’t hold the client folders: there isn’t room for them on the backup folder’s drive.' : null
}

/** A file in the client folders, as the files domain lists it. */
export interface ClientFolderFile {
  /** Its place in the folder they are kept in, with forward slashes ('CL0001 Alder Ltd/Tax/Return.pdf'). */
  rel: string
  /** The same place as the disk spells it. */
  onDisk: string
  size: number
  /** When its content last changed, as an instant; null where no instant can hold it. */
  modifiedAt: string | null
}

/** A file to put back: its place, and the content it had. */
export interface FileToPutBack {
  rel: string
  size: number
  sha256: string
  modifiedAt: string | null
}
/** Writes a file's content to a path that is free; `missing` or `damaged` when the backup folder can't give it. */
export type WriteContent = (path: string) => Promise<'written' | 'missing' | 'damaged'>
/**
 * What became of a file: put back under its own name or a numbered one,
 * already there with the same content, left out on purpose (what the place's
 * domain says must not come back), refused (its place is none a file of
 * the client folders can have, or something stands in the way), or not to be
 * had from the backup folder.
 */
export type PutBackOutcome = 'put' | 'numbered' | 'already' | 'left_out' | 'refused' | 'missing' | 'damaged'
/** Puts one file back; what the disk refuses is thrown as the disk said it. */
export type PutFileBack = (file: FileToPutBack, write: WriteContent) => Promise<PutBackOutcome>

/** Where the practice's client folders are for a backup, as the files domain says when one is being made. */
export type ClientFoldersSource =
  | { state: 'none' }
  | { state: 'unreachable' }
  | {
      state: 'ready'
      root: string
      /** Every file in them, and how many files and folders couldn't be looked at. Null when the place went before the end. */
      list(): Promise<{ files: readonly ClientFolderFile[]; unread: number } | null>
      /** Whether the place is still there. */
      reachable(): Promise<boolean>
      /** What puts a backup's files back there, never over another. */
      puttingBack(): PutFileBack
    }

/** The place, while this PC can use it. */
export type ReadyClientFolders = Extract<ClientFoldersSource, { state: 'ready' }>

/** What a backup's client folders came to: what its header says, and what its list holds. */
export interface ClientFoldersKept {
  held: ClientFoldersHeld
  entries: IndexEntry[]
}

/** What a backup holds of the client folders, as its audit entry says it. */
export const HELD_IN_WORDS: Record<ClientFoldersHeld['state'], string> = {
  none: 'none chosen',
  included: 'in the backup',
  unreachable: 'not reached, so not in the backup',
  no_room: 'no room for them, so not in the backup'
}

/** The four columns of `backups` that say it (migration 0303), in their order. A backup that says nothing of them holds none. */
export const heldColumns = (held: ClientFoldersHeld | undefined): [string, number, number, number] => (held ? [held.state, held.stored, held.bytes, held.missing] : ['none', 0, 0, 0])

/** The room always left on the backup folder's drive. */
export const ROOM_LEFT = 2 * 1024 ** 3
/** How long one file may take before its place is taken to have gone: this, and a second for each MiB. */
const FILE_LIMIT_MS = 120_000

/** What a client-folder file's fingerprint is remembered by, apart from the documents' (no document's name holds a colon). */
const REMEMBERED = 'folders:'

/** A folder this app keeps backups in (store.ts), which may lie on the same drive as the client folders, and inside them. */
const BACKUP_FOLDER = new RegExp(`^${PRODUCT_NAME} backups [0-9A-F]{4}-[0-9A-F]{4}$`)

/** True for a file of a backup folder's own: a backup never holds another, or each would hold all those before it. */
const inABackupFolder = (rel: string): boolean => rel.split('/').slice(0, -1).some((part) => BACKUP_FOLDER.test(part))

const without = (state: ClientFoldersHeld['state']): ClientFoldersKept => ({ held: { state, listed: 0, stored: 0, bytes: 0, missing: 0 }, entries: [] })

/** The bytes free on a folder's drive, or null when the drive doesn't say. */
async function roomOn(folder: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await statfs(folder)
    return bavail * bsize
  } catch {
    return null
  }
}

/** What `work` gives, or null when it takes longer than `ms`: a server that has gone may never answer. */
async function inTime<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([work, new Promise<null>((done) => (timer = setTimeout(done, ms, null)))])
  } finally {
    clearTimeout(timer)
  }
}

export interface KeepClientFoldersOptions {
  onProgress?: (done: number, total: number) => void
  /** Stand-ins for tests: the room on the drive, and how long a file may take. */
  room?: (folder: string) => Promise<number | null>
  fileLimitMs?: number
}

/** Puts the client folders' files into the backup folder, and gives what the backup says and lists of them. */
export async function keepClientFolders(keys: BackupKeys, store: string, source: ClientFoldersSource, prints: Fingerprints, o: KeepClientFoldersOptions = {}): Promise<ClientFoldersKept> {
  if (source.state !== 'ready') return without(source.state)
  const listed = await source.list()
  if (listed === null) return without('unreachable')
  const files = listed.files.filter((file) => !inABackupFolder(file.rel))

  /** What isn't in the backup folder yet, as far as the remembered fingerprints say. */
  const there = new Set(blobsIn(store))
  const toAdd = files.reduce((bytes, file) => {
    const known = prints.known.get(REMEMBERED + file.rel)
    return known && known.size === file.size && there.has(blobName(keys, known.sha256)) ? bytes : bytes + file.size
  }, 0)
  const room = toAdd > 0 ? await (o.room ?? roomOn)(store) : null
  if (room !== null && room - toAdd < ROOM_LEFT) return without('no_room')

  const entries: IndexEntry[] = []
  for (const [n, file] of files.entries()) {
    o.onProgress?.(n, files.length)
    const limit = (o.fileLimitMs ?? FILE_LIMIT_MS) + file.size / 1024
    const path = join(source.root, ...file.onDisk.split('/'))
    let kept: Awaited<ReturnType<typeof keepFile>> | null
    try {
      kept = await inTime(limit, keepFile(keys, store, { path, rel: file.rel, remembered: REMEMBERED + file.rel }, prints))
    } catch (err) {
      const why = plainBackupError(err)
      if ((why.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC') return without('no_room')
      throw why
    }
    if (kept === null) return without('unreachable')
    // One file that can't be read is that file's trouble; the place gone is every file's.
    if (kept.entry.missing && !(await source.reachable())) return without('unreachable')
    entries.push(file.modifiedAt === null ? kept.entry : { ...kept.entry, modified: file.modifiedAt })
  }
  o.onProgress?.(files.length, files.length)

  const stored = entries.filter((e) => e.blob)
  return {
    held: {
      state: 'included',
      listed: entries.length,
      stored: stored.length,
      bytes: stored.reduce((bytes, e) => bytes + (e.size ?? 0), 0),
      missing: entries.length - stored.length + listed.unread
    },
    entries
  }
}

/** Forgets the fingerprints of client-folder files that are no longer there, once a backup that listed every one has been made. */
export function forgetGoneFiles(db: Db, { held, entries }: ClientFoldersKept, prints: Fingerprints): void {
  if (held.state !== 'included' || held.missing > 0) return
  const there = new Set(entries.map((e) => REMEMBERED + e.rel))
  const forget = db.prepare('DELETE FROM backup_document_hashes WHERE rel = ?')
  for (const rel of prints.known.keys()) if (rel.startsWith(REMEMBERED) && !there.has(rel)) forget.run(rel)
}

// ── Testing them, and putting them back ─────────────────────────────────────

/** The files a backup holds of the client folders: listed, and stored when it was made. */
const storedIn = (folders: readonly IndexEntry[] | undefined): Array<IndexEntry & { blob: string; sha256: string }> =>
  (folders ?? []).filter((e): e is IndexEntry & { blob: string; sha256: string } => !!e.blob && !!e.sha256)

export interface FolderFilesChecked {
  expected: number
  checked: number
  notInFolder: number
  damaged: number
}

/** Decrypts every client-folder file a backup lists and checks its fingerprint; a content several files share is read once. */
export async function checkFolderEntries(keys: BackupKeys, store: string, folders: readonly IndexEntry[] | undefined, onProgress?: (done: number, total: number) => void): Promise<FolderFilesChecked> {
  const stored = storedIn(folders)
  const found: FolderFilesChecked = { expected: stored.length, checked: 0, notInFolder: 0, damaged: 0 }
  const known = new Map<string, 'checked' | 'notInFolder' | 'damaged'>()
  for (const [n, { blob, sha256 }] of stored.entries()) {
    onProgress?.(n, stored.length)
    let state = known.get(blob)
    if (!state) {
      const path = blobPath(store, blob)
      if (!existsSync(path)) state = 'notInFolder'
      else state = (await decryptFile(keys, 'document', path, null).catch(() => null))?.sha256 === sha256 ? 'checked' : 'damaged'
      known.set(blob, state)
    }
    found[state]++
  }
  if (stored.length > 0) onProgress?.(stored.length, stored.length)
  return found
}

const clientFiles = (n: number): string => `${n.toLocaleString('en-GB')} client-folder file${n === 1 ? '' : 's'}`

/** What is wrong with them, in sentences like those for the stored documents. */
export function folderFileProblems({ notInFolder, damaged }: FolderFilesChecked): string[] {
  return [
    ...(notInFolder ? [`${clientFiles(notInFolder)} ${notInFolder === 1 ? 'is' : 'are'} missing from the documents folder beside the backup.`] : []),
    ...(damaged ? [`${clientFiles(damaged)} ${damaged === 1 ? 'is' : 'are'} damaged.`] : [])
  ]
}

/** What a test that found nothing wrong says of them, after what it says of the documents; nothing for a backup that holds none. */
export const folderFilesWords = ({ expected }: FolderFilesChecked): string => (expected === 0 ? '' : ` So ${expected === 1 ? 'does the 1 client-folder file' : `do all ${clientFiles(expected)}`}.`)


const COUNTED: Record<PutBackOutcome, ReadonlyArray<keyof Omit<ClientFoldersPutBack, 'stopped'>>> = {
  put: ['putBack'],
  numbered: ['putBack', 'numbered'],
  already: ['alreadyThere'],
  left_out: ['leftOut'],
  refused: ['refused'],
  missing: ['notInFolder'],
  damaged: ['damaged']
}

/** Codes for a drive, or a share's quota, that has no room left. */
const FULL = new Set(['ENOSPC', 'EDQUOT'])

/**
 * Puts the client-folder files a backup lists back into the client folders,
 * by way of the files domain (PutFileBack), which overwrites nothing. It
 * stops when the place goes or its drive is full; a file the place won't
 * take otherwise is counted, and the rest carry on.
 */
export async function restoreClientFolders(
  keys: BackupKeys,
  store: string,
  folders: readonly IndexEntry[] | undefined,
  place: ReadyClientFolders,
  onProgress?: (done: number, total: number) => void
): Promise<ClientFoldersPutBack> {
  const stored = storedIn(folders)
  const result: ClientFoldersPutBack = { expected: stored.length, putBack: 0, numbered: 0, alreadyThere: 0, notInFolder: 0, damaged: 0, refused: 0, stopped: null }
  const putBack = place.puttingBack()
  for (const [n, { rel, size, sha256, blob, modified }] of stored.entries()) {
    onProgress?.(n, stored.length)
    let outcome: PutBackOutcome
    try {
      outcome = await putBack({ rel, size: size ?? 0, sha256, modifiedAt: modified ?? null }, writerOf(keys, blobPath(store, blob), sha256))
    } catch (err) {
      if (FULL.has(String((err as NodeJS.ErrnoException).code))) return { ...result, stopped: 'full' }
      if (!(await place.reachable())) return { ...result, stopped: 'gone' }
      outcome = 'refused'
    }
    for (const count of COUNTED[outcome]) result[count] = (result[count] ?? 0) + 1
  }
  onProgress?.(stored.length, stored.length)
  return result
}

/** Writes a stored file's content to a path. Only what the backup folder gives is called missing or damaged: a disk that refuses the write is thrown. */
const writerOf =
  (keys: BackupKeys, blob: string, sha256: string): WriteContent =>
  async (path) => {
    if (!existsSync(blob)) return 'missing'
    const out = await open(path, 'wx')
    let refused: { by: unknown } | null = null
    try {
      const write = (plain: Buffer): Promise<void> =>
        out.write(plain).then(
          () => undefined,
          (err: unknown) => {
            refused = { by: err }
            throw err
          }
        )
      const read = await decryptFile(keys, 'document', blob, write).catch(() => null)
      if (refused) throw (refused as { by: unknown }).by
      return read?.sha256 === sha256 ? 'written' : 'damaged'
    } finally {
      await out.close()
    }
  }

/** Opens a backup made with this key and puts its client-folder files back. The key, and that the backup holds any, are the caller's to check first, in words for the person. */
export async function putClientFoldersBack(
  path: string,
  databaseKey: string,
  place: ReadyClientFolders,
  onProgress?: (done: number, total: number) => void
): Promise<ClientFoldersPutBack> {
  const keys = backupKeys(databaseKey)
  let folders: readonly IndexEntry[] | undefined
  try {
    const { header, dataStart } = await readBackupHeader(path)
    if (!headerIsGenuine(keys, header)) throw new BackupFileError('The backup file’s header has been changed or damaged, so it isn’t trusted.')
    folders = (await readIndex(path, keys, header, dataStart)).folders
  } catch (err) {
    throw err instanceof BackupFileError ? new BackupError(err.message) : new BackupError('The backup file couldn’t be read, so nothing was put back.', { cause: err })
  }
  return restoreClientFolders(keys, dirname(path), folders, place, onProgress)
}
