/**
 * Copying files into a client's folder (block 11B; 08 §5.4; docs/04_TRD.md
 * §5.8, §9.19). Owned by the files domain.
 *
 * addFiles() copies each file it is given into the sub-folder asked for of
 * the client's folder, or into General. The file given is never moved or
 * changed. The paths come from the main process alone: the file dialog it
 * shows (P11.36), and later a drop or a paste it reads itself; never from a
 * screen.
 *
 * Each file in turn:
 *   - is looked at where it is. One that can't be found, a folder or a
 *     link, a file over 200 MB, a file inside the app's own data and a file
 *     already in this client's folder are each skipped, with why. So is a
 *     name the scan would pass over (a shortcut, a file the system keeps in
 *     a folder, one still being written): such a file could never keep its
 *     record. A name is made safe as a stored document's is, so one that
 *     starts with a dot is given a name that doesn't.
 *   - is copied under a working name the scan passes over, made durable,
 *     and read back for its fingerprint. The copy can always be changed by
 *     this account, whatever the file it was copied from allowed.
 *   - is given its name, or the first of 'name (2).pdf', 'name (3).pdf'
 *     that nothing has, and its record is written the moment it has it
 *     (placeNew()): added through the app, by this person, with its ID and
 *     its fingerprint, and an audit entry on the client's history.
 *
 * A copy that fails leaves nothing behind under any name, and the rest
 * carry on. The answer lists what was added, what was skipped and why, and
 * for each added file where the same content was already filed (08 §5.4).
 *
 * A file the app holds encrypted, one that came with a message (block 11C),
 * is added in the same way: instead of a path it is given as a name, a size
 * and what writes it (FileToWrite), so it never lies plain anywhere but in the
 * folder it is meant for. It came from the internet, so it is marked so; one
 * the app wrote itself, a letter (block 11H), isn't.
 * recordSealedCopy() makes one a sealed file instead, once the store has it.
 *
 * addSealedFiles() adds files sealed from the start (08 §5.5): how an
 * identity document is added. Each is looked at in the same way, then
 * encrypted straight into the documents store (storeSealedFile()) and
 * recorded as a sealed file of the client's, in one change with its
 * document. No plain copy is written to the client's folder at any moment,
 * so no place has to be ready on this PC.
 *
 * Nothing says a path: not the answer, not the audit entry, and no fault's
 * own words are passed on, only its code.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, lstat, open, realpath, unlink } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { AddFilesResult, AddedFile, AlreadyFiled, FileSkipped } from '@shared/contracts/files'
import { DOCUMENT_CATEGORIES, MAX_DOCUMENT_BYTES, type DocumentCategory } from '@shared/domain/comms'
import type { ClientFileSource } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type ChangeRecord } from '../access/audit'
import { assertClientAccess, personIdOf, type Doer } from '../access/policy'
import { hashFile } from '../backup/crypto'
import type { Db } from '../db/connection'
import { nowIso } from '../db/sql'
import { invalid, UserFacingError } from '../ipc/errors'
import { oneOf } from '../ipc/input'
import { isInside, markFromInternet, safeFileName, storeSealedFile, type DocumentDeps, type StoredCopy, type StoredForSealing } from '../records/comms/documents'
import { fileIdOf } from './file-id'
import { ensureFolderRow, type PlacedFolder } from './folders'
import { fileIndex, type FileFacts } from './index-store'
import { MOST_ELSEWHERE_NAMED, sameContentOf } from './listing'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { foldName, subFolderOf } from './names'
import { enquiryFolderOnDisk, folderOnDisk, freeName, isKept, placeNew, subFolderName, subFolderOnDisk, takenIn, type FolderOnDisk, type PlaceDeps, type SubFolderOnDisk } from './place'
import { tagBySource } from './tags'
import { modifiedInstant } from './walk'

/** Where a file goes when no sub-folder is asked for. */
export const DEFAULT_SUB_FOLDER = 'General'

/** The most files one request adds. More than that is copied into the folder outside the app, where the scan finds it. */
export const MOST_FILES_ADDED = 500
/** What is said when more are given. */
export const TOO_MANY_FILES = 'Add at most 500 files at a time. To add more, copy them into the client’s folder with File Explorer or Finder: AETERNA CRM finds them there.'

/** Why a file was skipped, in words. */
export const SKIPPED = {
  notFound: 'The file can’t be found.',
  notAFile: 'Only files can be added, not folders or shortcuts.',
  tooLarge: 'The file is larger than 200 MB.',
  appData: 'The file is part of the app’s own data, so it can’t be added.',
  alreadyHere: 'The file is already in this client’s folder.',
  notKept: 'A shortcut, a system file or a file that is still being written isn’t kept in a client’s folder.',
  notRecorded: 'The file couldn’t be recorded, so it wasn’t added. Try again.'
} as const

/** A copy that failed, with the system's own code where it gave one: never its words, which can hold a path. */
const notCopied = (err: unknown): string => (err instanceof UserFacingError ? err.message : `The file couldn’t be copied in${codeOf(err) ? ` (${codeOf(err)})` : ''}.`)

/** What adding needs of this PC. */
export interface AddDeps extends PlaceDeps {
  /** The app's own data folder: nothing in it is ever added. */
  dataRoot: string
  /** Stand-ins for the copy and for the read-back of what was copied (tests). */
  copyFile?: (from: string, to: string) => Promise<void>
  hashFile?: (path: string) => Promise<{ sha256: string; bytes: number }>
}

/** Where the files go: a client, and the sub-folder as a screen named it (checked here), or none for General. */
export interface AddTarget {
  clientId: number
  subFolder?: unknown
}

/** A file the app holds itself, to be written into a folder: what came with a message. */
export interface FileToWrite {
  /** The name it is to have; made safe here, and numbered if the folder has one like it. */
  fileName: string
  sizeBytes: number
  /** Made by the app itself, as a letter is, so it isn't marked as having come from the internet. */
  ownWork?: true
  /** Writes it whole to a path where nothing is yet, or refuses in words and leaves nothing there. */
  writeTo(target: string): Promise<void>
  /** Called inside the change that writes the file's record, with its number. */
  recorded(id: number): void
}

/** A minute, and a second for each megabyte, for a copy or a read of that size (as the scan allows a read). */
const timeFor = (size: number): number => 60_000 + size / 1_000

/** The first few of the client's files that already hold a content, for the notice. */
type HereRow = { id: number; file_name: string; rel_path: string; state: string }

/** A file a person gave, looked at where it is: its size, what its account may do with it and its real path; or why it is skipped. */
async function lookAt(given: string, limitMs: number, dataRoot: string): Promise<{ size: number; mode: number; real: string } | { skip: string }> {
  let size: number
  let mode: number
  let real: string
  try {
    const stats = await within(limitMs, () => lstat(given))
    if (!stats.isFile()) return { skip: SKIPPED.notAFile }
    size = stats.size
    mode = stats.mode
    real = await within(limitMs, () => realpath(given))
  } catch {
    return { skip: SKIPPED.notFound }
  }
  if (size > MAX_DOCUMENT_BYTES) return { skip: SKIPPED.tooLarge }
  if (isInside(dataRoot, real)) return { skip: SKIPPED.appData }
  return { size, mode, real }
}

/** A file just added, with its content's fingerprint. */
type Added = Omit<AddedFile, 'already'> & { sha256: string }

/** The files just added, each with where the same content was filed before it: one question for all of them. An empty file is no file's copy, so nothing is asked of its content. */
function withAlreadyFiled(db: Db, actor: Doer, clientId: number, added: readonly Added[]): AddedFile[] {
  const holders = sameContentOf(db, actor, clientId, added.flatMap((file) => (file.sizeBytes > 0 ? [file.sha256] : [])))
  const mine = new Set(added.map((file) => file.id))
  const namesOf = db.prepare('SELECT id, file_name, rel_path, state FROM client_files WHERE id IN (SELECT value FROM json_each(?))')
  const alreadyFiled = (file: { id: number; sha256: string }): AlreadyFiled | null => {
    const entry = holders.get(file.sha256)
    if (!entry) return null
    // Files added by this same request are no earlier filing of each other.
    const before = entry.files.filter((other) => !mine.has(other))
    if (before.length + entry.elsewhere.length + entry.elsewhereMore + entry.hidden === 0) return null
    const first = before.slice(0, MOST_ELSEWHERE_NAMED)
    const rows = new Map((namesOf.all(JSON.stringify(first)) as HereRow[]).map((row) => [row.id, row]))
    const here = first.map((other) => {
      // Each of these was read as a file of the client's a moment ago, with nothing waited for since.
      const row = rows.get(other) as HereRow
      return { id: row.id, fileName: row.file_name, subFolder: row.state === 'sealed' ? null : subFolderOf(row.rel_path) }
    })
    return { here, hereMore: before.length - here.length, elsewhere: entry.elsewhere, elsewhereMore: entry.elsewhereMore, hidden: entry.hidden }
  }
  return added.map(({ sha256, ...file }) => ({ ...file, already: alreadyFiled({ ...file, sha256 }) }))
}

/** Where files are copied to: a sub-folder of a folder on the disk, and what the audit log is to say of each. */
interface CopyTarget {
  place: FolderOnDisk<PlacedFolder>
  sub: SubFolderOnDisk
  /** The audit entry for one file, once it has its record. */
  audit(file: { id: number; fileName: string; sizeBytes: number }): ChangeRecord
  /** What else is written with a file's record: a client's file takes the tag for how it came. An enquiry's takes it when it is a client's (hand-over.ts). */
  also?(id: number): void
}

/**
 * Copies the files at `sources` into the client's folder and records each.
 * `source` says where they came from: `app` for files a person chose.
 * Refused as a whole, before any file is looked at, for a client the person
 * may not see, a sub-folder that can't be one, more than MOST_FILES_ADDED
 * files, and a folder that is not there to add to.
 */
export async function addFiles(db: Db, actor: Doer, target: AddTarget, sources: ReadonlyArray<string | FileToWrite>, source: ClientFileSource, deps: AddDeps, now: Date = new Date()): Promise<AddFilesResult> {
  assertClientAccess(db, actor, target.clientId)
  const wanted = target.subFolder === undefined || target.subFolder === null ? DEFAULT_SUB_FOLDER : subFolderName(target.subFolder)
  if (sources.length > MOST_FILES_ADDED) throw invalid(TOO_MANY_FILES)
  const place = await folderOnDisk(db, target.clientId, deps)
  const sub = await subFolderOnDisk(place.dir, wanted, deps)
  const audit: CopyTarget['audit'] = ({ id, fileName, sizeBytes }) => ({
    action: 'files.add', entity: 'client_file', entityId: id, clientId: target.clientId, summary: `Added the file ${fileName} to ${sub.name}`, after: { fileName, subFolder: sub.name, sizeBytes, source }
  })
  const { added, skipped } = await copyIn(db, actor, { place, sub, audit, also: (id) => tagBySource(db, { id }, now) }, sources, source, deps, now)
  return { added: withAlreadyFiled(db, actor, target.clientId, added), skipped, cancelled: false }
}

/**
 * Copies the files at `sources` into an enquiry's folder (block 11C) and
 * records each, under the same rules as a client's: the caller has settled
 * that this person may, and that the enquiry is open. The folder is made when
 * it isn't there. The audit log is told that a file was added, and not its
 * name, which is the enquirer's (docs/04_TRD.md §9.20).
 */
export async function addEnquiryFiles(
  db: Db,
  actor: Doer,
  target: { folderId: number; subFolder?: unknown },
  sources: ReadonlyArray<string | FileToWrite>,
  source: ClientFileSource,
  deps: AddDeps,
  now: Date
): Promise<{ added: Array<Omit<Added, 'sha256'>>; skipped: FileSkipped[] }> {
  const wanted = target.subFolder === undefined || target.subFolder === null ? DEFAULT_SUB_FOLDER : subFolderName(target.subFolder)
  if (sources.length > MOST_FILES_ADDED) throw invalid(TOO_MANY_FILES)
  const place = await enquiryFolderOnDisk(db, target.folderId, deps, now)
  const sub = await subFolderOnDisk(place.dir, wanted, deps)
  const audit: CopyTarget['audit'] = ({ id, sizeBytes }) => ({ action: 'files.add', entity: 'client_file', entityId: id, summary: 'Added a file to an enquiry’s folder', after: { sizeBytes, source } })
  const { added, skipped } = await copyIn(db, actor, { place, sub, audit }, sources, source, deps, now)
  return { added: added.map(({ sha256: _sha256, ...file }) => file), skipped }
}

/** Copies each file into the sub-folder and records it, or says why it was skipped. */
async function copyIn(
  db: Db,
  actor: Doer,
  { place, sub, audit, also }: CopyTarget,
  sources: ReadonlyArray<string | FileToWrite>,
  source: ClientFileSource,
  deps: AddDeps,
  now: Date
): Promise<{ added: Added[]; skipped: FileSkipped[] }> {
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  const copy = deps.copyFile ?? ((from: string, to: string): Promise<void> => copyFile(from, to, constants.COPYFILE_EXCL))
  const hash = deps.hashFile ?? hashFile
  const dataRoot = await within(limitMs, () => realpath(deps.dataRoot)).catch(() => resolve(deps.dataRoot))

  // A name is taken by anything the sub-folder holds, and by any file the index still has there.
  const taken = await takenIn(db, place.folder.id, sub, deps)

  const index = fileIndex(db, personIdOf(actor))
  const added: Added[] = []
  const skipped: FileSkipped[] = []

  for (const given of sources) {
    const held = typeof given === 'string' ? null : given
    const name = safeFileName(typeof given === 'string' ? basename(given) : given.fileName).normalize('NFC')
    const skip = (reason: string): void => void skipped.push({ name, reason })
    if (!isKept(name)) {
      skip(SKIPPED.notKept)
      continue
    }
    const looked = typeof given === 'string' ? await lookAt(given, limitMs, dataRoot) : { size: given.sizeBytes, mode: 0o600, real: null }
    if ('skip' in looked) {
      skip(looked.skip)
      continue
    }
    const { size, mode, real } = looked
    if (real !== null && isInside(place.dir, real)) {
      skip(SKIPPED.alreadyHere)
      continue
    }

    // Copied under a name the scan passes over, so half a file is never taken for a document.
    const working = join(sub.path, `${name}.${randomBytes(4).toString('hex')}.partial`)
    let facts: FileFacts
    let sha256: string
    try {
      await within(timeFor(size), () => (typeof given === 'string' ? copy(given, working) : given.writeTo(working)))
      if (held && !held.ownWork) markFromInternet(working)
      // The copy is this account's to change, whatever the file it came from allowed; then it is made durable.
      await within(limitMs, () => chmod(working, (mode & 0o777) | 0o600))
      const handle = await within(limitMs, () => open(working, 'r+'))
      try {
        await within(timeFor(size), () => handle.sync())
        const stats = await within(limitMs, () => handle.stat({ bigint: true }))
        facts = { size: Number(stats.size), modifiedAt: modifiedInstant(stats.mtimeNs), fileId: fileIdOf(stats) }
      } finally {
        await handle.close()
      }
      sha256 = (await within(timeFor(size), () => hash(working))).sha256
    } catch (err) {
      // A working name that was already there is another copy's, and is left alone; anything else is this copy's, half made, and goes.
      if (codeOf(err) !== 'EEXIST') await within(limitMs, () => unlink(working)).catch(() => undefined)
      skip(notCopied(err))
      continue
    }

    let fileName = freeName(name, taken)
    let id = 0
    let recording = false
    /** The file's record and its audit entry, written the moment the file has its name. */
    const record = (): void => {
      recording = true
      id = db.transaction(() => {
        const newId = index.insertAdded({ folderId: place.folder.id, relPath: `${sub.name}/${fileName}` }, facts, sha256, source, now)
        recordChange(db, actor, audit({ id: newId, fileName, sizeBytes: facts.size }), now)
        also?.(newId)
        held?.recorded(newId)
        return newId
      })()
    }
    try {
      while (!(await placeNew(working, join(sub.path, fileName), deps, record))) {
        // Taken since the listing: by another PC, or by a file put there outside the app.
        taken.add(foldName(fileName))
        fileName = freeName(name, taken)
      }
    } catch (err) {
      // Not placed, or placed and not recorded: the name was given up again, and the working copy goes. (If neither could be undone the file stays, and a scan finds it.)
      await within(limitMs, () => unlink(working)).catch(() => undefined)
      skip(recording ? SKIPPED.notRecorded : notCopied(err))
      continue
    }
    taken.add(foldName(fileName))
    added.push({ id, fileName, subFolder: sub.name, sizeBytes: facts.size, sha256 })
  }
  return { added, skipped }
}

/** What adding a file sealed needs of this PC: the documents store's own folder and the app's data folder. No place has to be ready. */
export type AddSealedDeps = Pick<DocumentDeps, 'documentsRoot' | 'dataRoot'> & Pick<PlaceDeps, 'limitMs'>

/** A sealed file to add: a client, and the category its document is stored under, as a screen named it (checked here). */
export interface AddSealedTarget {
  clientId: number
  sealAs: unknown
}

/**
 * Stores the files at `sources` straight into the encrypted store, each as a
 * document of the category named, and records each as a sealed file of the
 * client's (08 §5.5): how an identity document is added. The file given is
 * never moved or changed, and no plain copy of it is written to the client's
 * folder at any moment. Refused as a whole, before any file is looked at,
 * for a client the person may not see, a category that is not the
 * documents', and more than MOST_FILES_ADDED files. A file that can't be
 * stored is skipped with why, in the words adding and the store use, and
 * leaves nothing in the store.
 */
export async function addSealedFiles(db: Db, actor: Actor, target: AddSealedTarget, sources: readonly string[], source: ClientFileSource, deps: AddSealedDeps, now: Date = new Date()): Promise<AddFilesResult> {
  assertClientAccess(db, actor, target.clientId)
  const category = oneOf(target.sealAs, DOCUMENT_CATEGORIES, 'sealAs', 'The category')
  if (sources.length > MOST_FILES_ADDED) throw invalid(TOO_MANY_FILES)
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  const dataRoot = await within(limitMs, () => realpath(deps.dataRoot)).catch(() => resolve(deps.dataRoot))

  const index = fileIndex(db, actor.id)
  const added: Added[] = []
  const skipped: FileSkipped[] = []

  for (const given of sources) {
    const name = safeFileName(basename(given)).normalize('NFC')
    const skip = (reason: string): void => void skipped.push({ name, reason })
    if (!isKept(name)) {
      skip(SKIPPED.notKept)
      continue
    }
    const looked = await lookAt(given, limitMs, dataRoot)
    if ('skip' in looked) {
      skip(looked.skip)
      continue
    }

    // Encrypted into the store and read back (the store's own step); nothing is recorded yet. It is read twice, so it is given twice a copy's time.
    const storing = storeSealedFile(db, actor, { clientId: target.clientId, source: given, fileName: name }, deps)
    let stored: StoredForSealing
    try {
      stored = await within(2 * timeFor(looked.size), () => storing)
    } catch (err) {
      // If it was not waited for any longer, whatever it stores is taken out again when it ends.
      void storing.then((late) => late.discard()).catch(() => undefined)
      skip(notCopied(err))
      continue
    }

    // The document's record and the file's own, sealed at the top of the client's folder, in one change with its audit entry.
    let id: number
    try {
      id = db.transaction(() => {
        const folder = ensureFolderRow(db, target.clientId, actor, now)
        const documentId = stored.record(category, null, now)
        const sealed = { documentId, fileName: stored.fileName, size: stored.sizeBytes, sha256: stored.sha256, note: null, addedBy: actor.id, addedAt: nowIso(now) }
        const newId = index.insertSealed(folder.id, sealed, source, now)
        const after = { fileName: stored.fileName, sealedAs: category, sizeBytes: stored.sizeBytes, source }
        recordChange(db, actor, { action: 'files.add', entity: 'client_file', entityId: newId, clientId: target.clientId, summary: `Added the file ${stored.fileName} to the encrypted store`, after }, now)
        return newId
      })()
    } catch {
      stored.discard()
      skip(SKIPPED.notRecorded)
      continue
    }
    added.push({ id, fileName: stored.fileName, subFolder: null, sizeBytes: stored.sizeBytes, sha256: stored.sha256 })
  }

  return { added: withAlreadyFiled(db, actor, target.clientId, added), skipped, cancelled: false }
}

/**
 * Records a file the app held encrypted, now copied into the documents store
 * (storeEncryptedCopy()), as a sealed file of the client's under the category
 * named: its document and its own record, each with its audit entry. Run
 * inside the change that says where the file went. Gives the record's id.
 */
export function recordSealedCopy(db: Db, actor: Doer, target: { clientId: number; category: DocumentCategory }, stored: StoredCopy, source: ClientFileSource, now: Date): number {
  assertClientAccess(db, actor, target.clientId)
  const folder = ensureFolderRow(db, target.clientId, actor, now)
  const documentId = stored.record(target.clientId, target.category, now)
  const sealed = { documentId, fileName: stored.fileName, size: stored.sizeBytes, sha256: stored.sha256, note: null, addedBy: personIdOf(actor), addedAt: nowIso(now) }
  const id = fileIndex(db, personIdOf(actor)).insertSealed(folder.id, sealed, source, now)
  const after = { fileName: stored.fileName, sealedAs: target.category, sizeBytes: stored.sizeBytes, source }
  recordChange(db, actor, { action: 'files.add', entity: 'client_file', entityId: id, clientId: target.clientId, summary: `Added the file ${stored.fileName} to the encrypted store`, after }, now)
  tagBySource(db, { id }, now)
  return id
}
