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
 * Nothing says a path: not the answer, not the audit entry, and no fault's
 * own words are passed on, only its code.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, lstat, open, realpath, unlink } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { AddFilesResult, AddedFile, AlreadyFiled, FileSkipped } from '@shared/contracts/files'
import { MAX_DOCUMENT_BYTES } from '@shared/domain/comms'
import type { ClientFileSource } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess } from '../access/policy'
import { hashFile } from '../backup/crypto'
import type { Db } from '../db/connection'
import { invalid } from '../ipc/errors'
import { isInside, safeFileName } from '../records/comms/documents'
import { fileIdOf } from './file-id'
import { fileIndex, type FileFacts } from './index-store'
import { MOST_ELSEWHERE_NAMED, sameContentOf } from './listing'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { foldName, subFolderOf } from './names'
import { folderOnDisk, freeName, isKept, namesIn, placeNew, subFolderName, subFolderOnDisk, type PlaceDeps } from './place'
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
const notCopied = (err: unknown): string => `The file couldn’t be copied in${codeOf(err) ? ` (${codeOf(err)})` : ''}.`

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

/** A minute, and a second for each megabyte, for a copy or a read of that size (as the scan allows a read). */
const timeFor = (size: number): number => 60_000 + size / 1_000

/** The first few of the client's files that already hold a content, for the notice. */
type HereRow = { id: number; file_name: string; rel_path: string; state: string }

/**
 * Copies the files at `sources` into the client's folder and records each.
 * `source` says where they came from: `app` for files a person chose.
 * Refused as a whole, before any file is looked at, for a client the person
 * may not see, a sub-folder that can't be one, more than MOST_FILES_ADDED
 * files, and a folder that is not there to add to.
 */
export async function addFiles(db: Db, actor: Actor, target: AddTarget, sources: readonly string[], source: ClientFileSource, deps: AddDeps, now: Date = new Date()): Promise<AddFilesResult> {
  assertClientAccess(db, actor, target.clientId)
  const wanted = target.subFolder === undefined || target.subFolder === null ? DEFAULT_SUB_FOLDER : subFolderName(target.subFolder)
  if (sources.length > MOST_FILES_ADDED) throw invalid(TOO_MANY_FILES)
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  const place = await folderOnDisk(db, target.clientId, deps)
  const sub = await subFolderOnDisk(place.dir, wanted, deps)
  const copy = deps.copyFile ?? ((from: string, to: string): Promise<void> => copyFile(from, to, constants.COPYFILE_EXCL))
  const hash = deps.hashFile ?? hashFile
  const dataRoot = await within(limitMs, () => realpath(deps.dataRoot)).catch(() => resolve(deps.dataRoot))

  // A name is taken by anything the sub-folder holds, and by any file the index still has there: a file deleted since the last scan keeps its place until a scan says so.
  const taken = await namesIn(sub.path, deps)
  const recorded = db.prepare("SELECT rel_path FROM client_files WHERE folder_id = ? AND state = 'present'").pluck().all(place.folder.id) as string[]
  // What follows the sub-folder's name is a file's name there, or a place deeper in, which is no name and takes none.
  for (const relPath of recorded) if (relPath.startsWith(`${sub.name}/`)) taken.add(foldName(relPath.slice(sub.name.length + 1)))

  const index = fileIndex(db, actor.id)
  const added: Array<Omit<AddedFile, 'already'> & { sha256: string }> = []
  const skipped: FileSkipped[] = []

  for (const given of sources) {
    const name = safeFileName(basename(given)).normalize('NFC')
    const skip = (reason: string): void => void skipped.push({ name, reason })
    if (!isKept(name)) {
      skip(SKIPPED.notKept)
      continue
    }
    let size: number
    let mode: number
    let real: string
    try {
      const stats = await within(limitMs, () => lstat(given))
      if (!stats.isFile()) {
        skip(SKIPPED.notAFile)
        continue
      }
      size = stats.size
      mode = stats.mode
      real = await within(limitMs, () => realpath(given))
    } catch {
      skip(SKIPPED.notFound)
      continue
    }
    if (size > MAX_DOCUMENT_BYTES) {
      skip(SKIPPED.tooLarge)
      continue
    }
    if (isInside(dataRoot, real)) {
      skip(SKIPPED.appData)
      continue
    }
    if (isInside(place.dir, real)) {
      skip(SKIPPED.alreadyHere)
      continue
    }

    // Copied under a name the scan passes over, so half a file is never taken for a document.
    const working = join(sub.path, `${name}.${randomBytes(4).toString('hex')}.partial`)
    let facts: FileFacts
    let sha256: string
    try {
      await within(timeFor(size), () => copy(given, working))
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
        const after = { fileName, subFolder: sub.name, sizeBytes: facts.size, source }
        recordChange(db, actor, { action: 'files.add', entity: 'client_file', entityId: newId, clientId: target.clientId, summary: `Added the file ${fileName} to ${sub.name}`, after }, now)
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

  // Where each added file's content was filed before it: one question for all of them. An empty file is no file's copy, so nothing is asked of its content.
  const holders = sameContentOf(db, actor, target.clientId, added.flatMap((file) => (file.sizeBytes > 0 ? [file.sha256] : [])))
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

  return {
    added: added.map(({ sha256, ...file }) => ({ ...file, already: alreadyFiled({ ...file, sha256 }) })),
    skipped,
    cancelled: false
  }
}
