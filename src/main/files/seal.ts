/**
 * Sealing a client's file: moving it from its folder into the encrypted
 * store (block 11B; 08 §5.5; docs/04_TRD.md §9.19, "Sealing"). Owned by the
 * files domain.
 *
 * A sealed file is a stored document: encrypted inside the app's own data
 * folder, opened only through the app as a read-only copy, and no longer in
 * the client's folder. sealFiles() is the one place the app takes a file out
 * of a client's folder, so each step is taken only when the one before it
 * has held, and until the last one every step can be undone:
 *
 *   1. the file is found where its record says, by the disk's own answers
 *      (place.ts), and looked at: its size, its time and the system's ID
 *   2. the documents store encrypts it, reads the encrypted copy back whole
 *      and holds it to what was read (storeSealedFile()); nothing is
 *      recorded yet, and the file itself is untouched
 *   3. the file is put aside in its own folder under a working name the
 *      scan passes over. A rename, so a file that a program has open
 *      refuses here, with nothing changed
 *   4. the file put aside must be the file that was encrypted: the same one
 *      by the system's ID, of the size that was read, and with the time it
 *      had when it was first looked at, before it was read. If it is not,
 *      it is given its name back and nothing is sealed
 *   5. the document's record and the file's own are written in one change,
 *      which is on the disk before it returns: the record names the stored
 *      document it became and keeps its tags, its note and who added it
 *   6. only then is the file that was put aside removed
 *
 * A failure before step 5 leaves the file under its own name, the store as
 * it was and nothing recorded, and is reported with why. After step 5 the
 * file is sealed whatever follows: if its plain copy can't be removed, it
 * is given its name back, where the next scan finds it, and the answer says
 * that it is still there.
 *
 * Between steps 3 and 5 the file is out of its place, so a scan may call its
 * record missing; step 5 takes the record either way. Nothing is ever in
 * the folder under two names that a scan would index, and the record is
 * sealed only once the file is out of its place, so a scan can't take the
 * plain file for a new one.
 *
 * Who may see the client is settled for the whole request before any file
 * is touched. Every change is on the client's history (`files.seal`, beside
 * the store's own `documents.add`). Nothing says a path: not the answer, not
 * an audit entry, and no fault's own words are passed on, only its code.
 */
import { randomBytes } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { basename } from 'node:path'
import type { FileNotSealed, SealedFile, SealFilesResult } from '@shared/contracts/files'
import { DOCUMENT_CATEGORIES, type DocumentCategory } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import { UserFacingError, conflict, notFound } from '../ipc/errors'
import { optionalOneOf, record } from '../ipc/input'
import { storeSealedFile, type StoredForSealing } from '../records/comms/documents'
import { isTransientLock } from '../system/atomic-write'
import { CHANGED_MEANWHILE, filesNamed, type ChangeDeps } from './change'
import { fileIndex } from './index-store'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { categoryOfSubFolder, foldName, subFolderOf } from './names'
import { goneWords, notAFileWords, type FileOfClient } from './open'
import { factsOf, fileOnDisk, folderOnDisk, moveTo, type FolderOnDisk, type OnDisk, type PlaceDeps } from './place'

/** The most files one request seals. */
export const MOST_FILES_SEALED = 200
/** What is said when more are named, and when none is. */
export const TOO_MANY_TO_SEAL = 'Seal at most 200 files at a time.'
export const NONE_TO_SEAL = 'Choose at least one file to seal.'

/** Why a file was not sealed, in words. It is where it was. */
export const NOT_SEALED = {
  missing: 'The file is missing from the client’s folder, so it can’t be sealed until it is found again.',
  sealed: 'The file is sealed already.',
  changed: 'The file changed while it was being sealed, so it was left where it is. Try again.',
  notRecorded: 'The file couldn’t be recorded as sealed, so it was left where it is. Try again.'
} as const

/** A step the disk refused, with the system's own code where it gave one: never its words, which can hold a path. */
const notSealedWords = (err: unknown): string => `The file couldn’t be sealed${codeOf(err) ? ` (${codeOf(err)})` : ''}. If it is open in a program, close it there, then try again.`
/** The words for a file that was not sealed and could not be given its name back either. */
export const leftAsideWords = (name: string, aside: string): string =>
  `${name} wasn’t sealed, and it couldn’t be given its name back: it is in the same folder as ${aside}. Rename it there with File Explorer or Finder, then scan the client folders.`
/** The words for a sealed file whose plain copy is still in the folder, under its own name or the working one. */
export const plainCopyLeftWords = (name: string, leftAs: string): string =>
  `${name} is sealed, but its plain copy couldn’t be taken out of the client’s folder: it is still there as ${leftAs}. Delete it there with File Explorer or Finder.`

/** How SQLite names the setting that puts every change on the disk before it returns. */
const FULL = 2

/**
 * Runs a change as one transaction that is on the disk before this returns.
 * The app's database is otherwise let finish a write a moment later, which
 * is safe for everything that can be done again; here a file is removed
 * straight afterwards, and its record must not be lost to a power cut.
 */
function durably(db: Db, change: () => void): void {
  const was = Number(db.pragma('synchronous', { simple: true }))
  if (was < FULL) db.pragma('synchronous = FULL')
  try {
    db.transaction(change)()
  } finally {
    if (was < FULL) db.pragma(`synchronous = ${was}`)
  }
}

/** How often the removal is tried while another program briefly holds the file, and the longest wait between two tries (as place.ts waits). */
const TRIES = 6
const LONGEST_WAIT_MS = 400

/** Removes the plain file that was put aside: the one file the app takes out of a client's folder. Tried again while another program briefly holds it. */
async function removeAside(path: string, place: PlaceDeps): Promise<void> {
  const step = place.steps?.unlink ?? unlink
  for (let attempt = 1; ; attempt++) {
    try {
      return await within(place.limitMs ?? REACH_LIMIT_MS, () => step(path))
    } catch (err) {
      if (attempt >= TRIES || !isTransientLock(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, Math.min(LONGEST_WAIT_MS, 25 * 2 ** attempt)))
    }
  }
}

/** The category a file is stored under when the request names none: its sub-folder's, `identity` for a folder a person named so, and General otherwise. */
function categoryOf(file: FileOfClient): DocumentCategory {
  const sub = subFolderOf(file.rel_path)
  if (sub === null) return 'general'
  return foldName(sub) === 'identity' ? 'identity' : (categoryOfSubFolder(sub) ?? 'general')
}

/**
 * Seals files: `{ ids, category? }`. Each present file is moved into the
 * encrypted store as a document of that category, or of its sub-folder's
 * when none is named. Answers which were sealed, and which were not and
 * why; a file that was not sealed is where it was.
 */
export async function sealFiles(db: Db, actor: Actor, req: unknown, deps: ChangeDeps, now: Date = new Date()): Promise<SealFilesResult> {
  const body = record(req)
  const files = filesNamed(db, actor, body.ids, MOST_FILES_SEALED, { none: NONE_TO_SEAL, tooMany: TOO_MANY_TO_SEAL })
  const asked = optionalOneOf(body.category, DOCUMENT_CATEGORIES, 'category', 'The category')
  const sealed: SealedFile[] = []
  const notSealed: FileNotSealed[] = []
  // Only a file in a folder is reached on the disk: with none to seal, no place has to be ready.
  const place = files.some((file) => file.state === 'present') ? await deps.place() : { root: '' }

  /** Each client's folder is looked for once, and what was found, or why not, serves every file of that client. */
  const folders = new Map<number, Promise<FolderOnDisk>>()
  const folderOf = (clientId: number): Promise<FolderOnDisk> => {
    const known = folders.get(clientId)
    if (known) return known
    const looked = folderOnDisk(db, clientId, place)
    folders.set(clientId, looked)
    return looked
  }

  const index = fileIndex(db, actor.id)
  for (const file of files) {
    const skip = (reason: string): void => void notSealed.push({ id: file.id, name: file.file_name, reason })
    if (file.state !== 'present') {
      skip(file.state === 'sealed' ? NOT_SEALED.sealed : NOT_SEALED.missing)
      continue
    }

    // 1. The file, where its record says it is.
    let found: Extract<OnDisk, { is: 'file' }>
    try {
      const onDisk = await fileOnDisk(await folderOf(file.client_id), file.rel_path, place)
      if (onDisk.is === 'gone') throw notFound(goneWords(file.file_name))
      if (onDisk.is === 'not_a_file') throw conflict(notAFileWords(file.file_name))
      found = onDisk
    } catch (err) {
      // Each of these refuses in words of the app's own (place.ts), and in no other way.
      skip((err as UserFacingError).message)
      continue
    }

    // 2. Its encrypted copy, read back. Nothing is recorded, and the file is untouched. The store refuses, in its own words and before it reads anything, a file it can't keep: one over 200 MB.
    let stored: StoredForSealing
    try {
      stored = await storeSealedFile(db, actor, { clientId: file.client_id, source: found.path, fileName: file.file_name }, deps.documents())
    } catch (err) {
      skip(err instanceof UserFacingError ? err.message : notSealedWords(err))
      continue
    }

    // 3. The file is put aside under a name the scan passes over. A file open in a program refuses here.
    const aside = `${found.path}.${randomBytes(4).toString('hex')}.partial`
    try {
      if (!(await moveTo(found.path, aside, place))) throw Object.assign(new Error('taken'), { code: 'EEXIST' })
    } catch (err) {
      stored.discard()
      skip(notSealedWords(err))
      continue
    }
    /** Undoes steps 2 and 3, and says why the file was not sealed. */
    const undo = async (why: string): Promise<void> => {
      const back = await moveTo(aside, found.path, place).catch(() => false)
      stored.discard()
      skip(back ? why : leftAsideWords(file.file_name, basename(aside)))
    }

    // 4. What was put aside must be the file that was encrypted: the same file by the system's ID where the disk gives one, of the size that was read, and not changed since it was first looked at.
    const now_ = await factsOf(aside, place).catch(() => null)
    const sameFile = now_ !== null && (now_.fileId === null || found.facts.fileId === null || now_.fileId === found.facts.fileId)
    if (!sameFile || now_.size !== stored.sizeBytes || now_.modifiedAt !== found.facts.modifiedAt) {
      await undo(NOT_SEALED.changed)
      continue
    }

    // 5. The document's record and the file's own, in one change that is on the disk before the file goes.
    const category = asked ?? categoryOf(file)
    let documentId = 0
    try {
      durably(db, () => {
        documentId = stored.record(category, file.note, now)
        if (!index.markSealed(file.id, { documentId, fileName: stored.fileName, size: stored.sizeBytes, sha256: stored.sha256 }, now)) throw conflict(CHANGED_MEANWHILE)
        const renamed = stored.fileName !== file.file_name
        const from = file.rel_path.slice(0, Math.max(0, file.rel_path.length - file.file_name.length - 1))
        const summary = `Sealed the file ${file.file_name} into the encrypted store${renamed ? `, as ${stored.fileName}` : ''}`
        const before = { folder: from || null, ...(renamed ? { fileName: file.file_name } : {}) }
        const after = { documentId, category, ...(renamed ? { fileName: stored.fileName } : {}) }
        recordChange(db, actor, { action: 'files.seal', entity: 'client_file', entityId: file.id, clientId: file.client_id, summary, before, after }, now)
      })
    } catch {
      await undo(NOT_SEALED.notRecorded)
      continue
    }

    // 6. Only now does the plain file go. If it can't, it is given its name back, where a scan finds it.
    let warning: string | undefined
    try {
      await removeAside(aside, place)
    } catch {
      const back = await moveTo(aside, found.path, place).catch(() => false)
      warning = plainCopyLeftWords(stored.fileName, back ? file.file_name : basename(aside))
    }
    sealed.push({ id: file.id, fileName: stored.fileName, documentId, ...(warning ? { warning } : {}) })
  }
  return { sealed, notSealed }
}
