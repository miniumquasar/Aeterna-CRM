/**
 * Sealing a client's file: moving it from its folder into the encrypted
 * store, and unsealing it: moving it out again (block 11B; 08 §5.5;
 * docs/04_TRD.md §9.19, "Sealing" and "Unsealing"). Owned by the files
 * domain.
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
 * unsealFiles() is the same care the other way, for a manager or a partner.
 * The encrypted file is the only copy there is, so it is the last thing to
 * go:
 *
 *   1. the stored document is looked up (releaseSealedFile()). An identity
 *      document is left sealed unless the request confirms it, and so is a
 *      document that another record of the app's names
 *   2. the store writes it out plain under a working name in the sub-folder
 *      asked for, syncs it, reads it back and holds it to what it wrote
 *   3. the file is given its name, or the first numbered one that is free,
 *      and the moment it has it one change, on the disk before it returns,
 *      makes its record a present file's again and removes the document's
 *   4. the sub-folder's own list of names is made durable, and only then is
 *      the encrypted file removed
 *
 * A failure before the change of step 3 is made leaves the document sealed
 * and nothing of it in the folder.
 *
 * Who may see the client is settled for the whole request before any file
 * is touched. Every change is on the client's history (`files.seal` and
 * `files.unseal`, beside the store's own `documents.add` and
 * `documents.release`). Nothing says a path: not the answer, not an audit
 * entry, and no fault's own words are passed on, only its code.
 */
import { randomBytes } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { FileNotSealed, FileNotUnsealed, SealedFile, SealFilesResult, UnsealedFile, UnsealFilesResult } from '@shared/contracts/files'
import { DOCUMENT_CATEGORIES, type DocumentCategory } from '@shared/domain/comms'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import { UserFacingError, conflict, notFound } from '../ipc/errors'
import { optionalBoolean, optionalOneOf, record } from '../ipc/input'
import { releaseSealedFile, storeSealedFile, syncFolder, type SealedToRelease, type StoredForSealing } from '../records/comms/documents'
import { isTransientLock } from '../system/atomic-write'
import { CHANGED_MEANWHILE, filesNamed, type ChangeDeps } from './change'
import { fileIndex, type FileFacts } from './index-store'
import { asideName } from './leftovers'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { categoryOfSubFolder, foldName, subFolderOf } from './names'
import { goneWords, notAFileWords, type FileOfClient } from './open'
import { factsOf, fileOnDisk, folderOnDisk, freeName, isKept, moveTo, placeNew, subFolderName, subFolderOnDisk, takenIn, type FolderOnDisk, type OnDisk, type PlaceDeps, type SubFolderOnDisk } from './place'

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
    const aside = join(dirname(found.path), asideName(basename(found.path)))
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

/** The most files one request unseals. */
export const MOST_FILES_UNSEALED = 200
/** What is said when more are named, and when none is. */
export const TOO_MANY_TO_UNSEAL = 'Unseal at most 200 files at a time.'
export const NONE_TO_UNSEAL = 'Choose at least one file to unseal.'

/** Why a file was not unsealed, in words. A sealed one is still sealed, and nothing of it is in the folder. */
export const NOT_UNSEALED = {
  present: 'The file isn’t sealed: it is in the client’s folder.',
  missing: 'The file isn’t sealed: it is missing from the client’s folder.',
  identity: 'This is an identity document. Unsealing it puts a plain copy in the client’s folder.',
  kept: 'Another record in AETERNA CRM keeps this document, so it stays in the encrypted store.',
  notKept: 'A shortcut, a system file or a file that is still being written isn’t kept in a client’s folder. Give the document another name, then unseal it.',
  notTheSame: 'The stored document is not the file that was sealed: its content has another fingerprint. It stays in the encrypted store, where it can still be opened.',
  changed: 'The plain copy changed while the file was being unsealed, so it was taken away again and the file stays sealed. Try again.',
  notRecorded: 'The file couldn’t be recorded as unsealed, so it stays sealed. Try again.'
} as const

/** A step the disk refused, with the system's own code where it gave one: never its words, which can hold a path. */
const notUnsealedWords = (err: unknown): string => `The file couldn’t be unsealed${codeOf(err) ? ` (${codeOf(err)})` : ''}. Check that the drive has room, then try again.`
/** The words for a document that stays sealed while a plain copy of it could not be taken out of the folder again. */
export const plainCopyStaysWords = (name: string, sub: string): string =>
  `${name} stays sealed, but a plain copy of it couldn’t be taken out of the client’s folder again: it is in ${sub}. Delete it there with File Explorer or Finder.`

/** A minute, and a second for each megabyte, to write a file of that size out and read it back (as adding allows a copy). */
const timeFor = (size: number): number => 60_000 + size / 1_000

/** True when two looks in one folder found the same file: by the system's ID (a disk gives one for both or for neither), its size and its time. */
const sameFile = (a: FileFacts, b: FileFacts): boolean => a.fileId === b.fileId && a.size === b.size && a.modifiedAt === b.modifiedAt

/** The columns of other tables that name a stored document, by the schema's own foreign keys. The files' own table is not one: its record is what is unsealed. */
function keepersOf(db: Db): Array<{ table: string; column: string }> {
  const named = `SELECT m.name AS "table", k."from" AS "column" FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) k ON k."table" = 'documents' WHERE m.type = 'table' AND m.name <> 'client_files'`
  return db.prepare(named).all() as Array<{ table: string; column: string }>
}

/** Where unsealed files go: a sub-folder of a client's folder, with the names taken there. */
interface Destination {
  folder: FolderOnDisk
  sub: SubFolderOnDisk
  taken: Set<string>
}

/**
 * Unseals files: `{ ids, subFolder, confirmIdentity? }`, for a manager or a
 * partner. Each sealed file is put back in that sub-folder of its client's
 * folder as a plain file, under its document's name or the first numbered
 * one that is free, and its stored document is removed. Answers which were
 * unsealed, and which were not and why; one that was not is still sealed.
 */
export async function unsealFiles(db: Db, actor: Actor, req: unknown, deps: ChangeDeps, now: Date = new Date()): Promise<UnsealFilesResult> {
  requireRole(actor, 'manager', 'unseal a file')
  const body = record(req)
  const files = filesNamed(db, actor, body.ids, MOST_FILES_UNSEALED, { none: NONE_TO_UNSEAL, tooMany: TOO_MANY_TO_UNSEAL })
  const wanted = subFolderName(body.subFolder)
  const confirmed = optionalBoolean(body.confirmIdentity, 'confirmIdentity', 'The confirmation') === true
  const unsealed: UnsealedFile[] = []
  const notUnsealed: FileNotUnsealed[] = []
  const sealedOnes = files.filter((file) => file.state === 'sealed')
  // Only a sealed file is put in a folder: with none to unseal, no place has to be ready.
  const place = sealedOnes.length > 0 ? await deps.place() : { root: '' }
  // Every folder that files are to go into is found before any file is written: one that is not there refuses the whole request.
  const destinations = new Map<number, Destination>()
  for (const file of sealedOnes) {
    if (destinations.has(file.client_id)) continue
    const folder = await folderOnDisk(db, file.client_id, place)
    const sub = await subFolderOnDisk(folder.dir, wanted, place)
    destinations.set(file.client_id, { folder, sub, taken: await takenIn(db, folder.folder.id, sub, place) })
  }
  const keepers = sealedOnes.length > 0 ? keepersOf(db) : []

  const index = fileIndex(db, actor.id)
  for (const file of files) {
    const skip = (reason: string): void => void notUnsealed.push({ id: file.id, name: file.file_name, reason })
    if (file.state !== 'sealed') {
      skip(file.state === 'present' ? NOT_UNSEALED.present : NOT_UNSEALED.missing)
      continue
    }
    const to = destinations.get(file.client_id) as Destination
    // A sealed record always names its document (the table's own rule).
    const documentId = file.document_id as number

    // 1. The stored document, and whether it may leave the store.
    let out: SealedToRelease
    try {
      out = releaseSealedFile(db, actor, documentId, deps.documents())
    } catch (err) {
      skip(err instanceof UserFacingError ? err.message : notUnsealedWords(err))
      continue
    }
    if (out.category === 'identity' && !confirmed) {
      skip(NOT_UNSEALED.identity)
      continue
    }
    if (keepers.some(({ table, column }) => db.prepare(`SELECT 1 FROM "${table}" WHERE "${column}" = ?`).get(documentId) !== undefined)) {
      skip(NOT_UNSEALED.kept)
      continue
    }
    const own = out.fileName.normalize('NFC')
    if (!isKept(own)) {
      skip(NOT_UNSEALED.notKept)
      continue
    }

    // 2. Written out plain under a name the scan passes over, synced and read back: the store's own step. Then looked at, as the index keeps a file.
    const working = join(to.sub.path, `${own}.${randomBytes(4).toString('hex')}.partial`)
    const writing = out.writeTo(working)
    let written: { sha256: string; bytes: number }
    let facts: FileFacts
    try {
      written = await within(timeFor(out.sizeBytes), () => writing)
      const looked = await factsOf(working, place)
      if (looked === null || looked.size !== written.bytes) throw conflict(NOT_UNSEALED.changed)
      if (file.sha256 !== null && file.sha256 !== written.sha256) throw conflict(NOT_UNSEALED.notTheSame)
      facts = looked
    } catch (err) {
      // Whatever was written goes: now if the write has ended, and when it ends if it was not waited for any longer.
      const gone = writing.then(() => removeAside(working, place)).catch(() => undefined)
      if (codeOf(err) !== 'ETIMEDOUT') await gone
      skip(err instanceof UserFacingError ? err.message : notUnsealedWords(err))
      continue
    }

    // 3. The file is given its name, and the moment it has it the two records are changed as one, on the disk before anything else is done.
    let name = freeName(own, to.taken)
    let recording = false
    const recordIt = (): void => {
      recording = true
      durably(db, () => {
        if (!index.markUnsealed(file.id, { folderId: to.folder.folder.id, relPath: `${to.sub.name}/${name}` }, facts, written.sha256, now)) throw conflict(CHANGED_MEANWHILE)
        // The document's note is the record's: one changed on the document since the list was last read comes with it.
        if (out.note !== file.note) index.setNote(file.id, out.note, now)
        out.release(now)
        const renamed = name !== out.fileName
        const summary = `Unsealed the file ${out.fileName} into ${to.sub.name}${renamed ? `, as ${name}` : ''}`
        const before = { documentId, category: out.category, ...(renamed ? { fileName: out.fileName } : {}) }
        const after = { folder: to.sub.name, ...(renamed ? { fileName: name } : {}) }
        recordChange(db, actor, { action: 'files.unseal', entity: 'client_file', entityId: file.id, clientId: file.client_id, summary, before, after }, now)
      })
    }
    try {
      while (!(await placeNew(working, join(to.sub.path, name), place, recordIt))) {
        // Taken since the listing: by another PC, or by a file put there outside the app.
        to.taken.add(foldName(name))
        name = freeName(own, to.taken)
      }
    } catch (err) {
      // Not placed, or placed and not recorded: the name was given up again, and the working file goes. The document is still sealed.
      await removeAside(working, place).catch(() => undefined)
      const left = recording ? await factsOf(join(to.sub.path, name), place).catch(() => null) : null
      skip(left !== null && sameFile(left, facts) ? plainCopyStaysWords(name, to.sub.name) : recording ? NOT_UNSEALED.notRecorded : notUnsealedWords(err))
      continue
    }

    // 4. The file is in the folder and recorded. Its name there is made durable, and only then does the encrypted file go.
    await within(place.limitMs ?? REACH_LIMIT_MS, () => syncFolder(to.sub.path)).catch(() => undefined)
    out.discard()
    to.taken.add(foldName(name))
    unsealed.push({ id: file.id, fileName: name, subFolder: to.sub.name })
  }
  return { unsealed, notUnsealed }
}
