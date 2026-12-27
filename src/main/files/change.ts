/**
 * Changing a client's file through the app (block 11B; 08 §5.4;
 * docs/04_TRD.md §9.19, "Renaming and notes"). Owned by the files domain.
 *
 * updateFile() gives a file another name where it is, and keeps a note on
 * it. moveFiles() moves files into a sub-folder of their client's folder, or
 * of another client's. forgetFile() removes the record of a file that has
 * gone. A screen names a file by its record, never by a path.
 *
 * The name a person types is used as typed or refused in words: it is never
 * quietly made into another. One thing is added to it: the file's own
 * ending, where the typed name has neither that nor the ending of a type the
 * app opens (a document, a spreadsheet, a picture). So a name typed without
 * its ending keeps its type, a file saved under the wrong ending can be
 * given the right one, and a rename here can't make a program, a script or a
 * shortcut of a file.
 *
 * Nothing replaces a file. A name is taken by anything in the folder that
 * has it, however its letters are written, and by any other file still
 * recorded there. The file is renamed on the disk first and its record is
 * written at once, with nothing waited for in between, so a scan can't see
 * the two apart; if the record can't be written, the file is given its old
 * name back. The record keeps its tags, its note, who added it and its
 * fingerprint; where the file itself has changed since it was last looked
 * at, the record says so and the next scan reads it again.
 *
 * A missing file keeps its name until it is found again; its note can still
 * be changed. A sealed file is its stored document's: the documents store
 * renames it, and the record follows.
 *
 * A move is a rename too, into another folder of the same disk, so the file
 * keeps the system's ID for it, and its record keeps everything it had. A
 * name taken where it goes gets a number. A request is refused as a whole,
 * before any file is moved, for a file or a client the person may not see
 * and for a folder that is not there to move into; after that each file is
 * moved by itself, and one that can't be is reported while the rest carry
 * on. Only files that are present move: a missing file is nowhere, and a
 * sealed one is in the encrypted store. Nothing is copied and nothing is
 * deleted, so a file can't be moved to another drive here.
 *
 * The app deletes no file from a client's folder: that is done in File
 * Explorer or Finder, and the file then shows as missing with its history
 * kept. forgetFile() is for the record that is left, once it is plain the
 * file will not come back: a partner's to remove, as a stored document is. It
 * touches nothing on the disk.
 *
 * Every change is on the client's history (`files.update`, `files.move`,
 * `files.forget`; a sealed file's is the document's own entry). A move to another client is on
 * both clients' histories, and neither names the other client: a person who
 * may read one history may not be let see the other client. Nothing says a
 * path, and no fault's own words are passed on, only its code.
 */
import { readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { FileNotMoved, MovedFile, MoveFilesResult, UpdatedFile } from '@shared/contracts/files'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { assertClientAccess, requirePartnerToDelete } from '../access/policy'
import type { Db } from '../db/connection'
import { UserFacingError, conflict, invalid, notFound } from '../ipc/errors'
import { optionalText, record, requiredId } from '../ipc/input'
import { has } from '../records/comms/common'
import { opensDirectly, safeFileName, updateDocument, type DocumentDeps } from '../records/comms/documents'
import { fileIndex, type FileFacts, type FileIndex, type FilePlace } from './index-store'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { foldName } from './names'
import { fileFor, goneWords, notAFileWords, type FileOfClient } from './open'
import { fileOnDisk, folderOnDisk, freeName, isKept, moveTo, NOT_REACHED, subFolderName, subFolderOnDisk, takenIn, type FolderOnDisk, type OnDisk, type PlaceDeps, type SubFolderOnDisk } from './place'

/** The longest note, as a stored document's. */
export const MOST_NOTE = 2_000

/** Why a name was refused, in words. */
export const NAME_REFUSED = {
  empty: 'Give the file a name.',
  notSafe: 'That name can’t be used for a file. Leave out \\ / : * ? " < > |, don’t start it with a dot, don’t end it with a dot or a space, and keep it to 180 characters.',
  reserved: 'Windows keeps that name for its own use, so a file can’t have it. Choose another name.',
  notKept: 'A file with that name wouldn’t be kept in a client’s folder: it reads as a shortcut, a system file or a file that is still being written. Choose another name.',
  ending: 'This file has no ending, so its new name can have none, or that of a document, a spreadsheet or a picture, like .pdf. Take the dot out of the name, or end it that way.'
} as const

/** The record could not be written, and the file has its old name back. */
export const NOT_RECORDED = 'The file’s new name couldn’t be recorded, so it has its old name back. Try again.'
/** The record could not be written, and the file could not be given its old name back either. */
export const NOT_UNDONE = 'The file was renamed, but its record couldn’t be updated. Scan the client folders to put the record right.'
/** The record stopped being one this can change while the request was being worked on. */
export const CHANGED_MEANWHILE = 'That file’s record changed just now. Look at the list again.'

/** The words for a name something in the folder already has. */
export const takenWords = (name: string): string => `Something called ${name} is already in that folder. Choose another name.`
/** The words for a name another file's record still has, though nothing in the folder does. */
export const stillRecordedWords = (name: string): string => `Another file is still recorded as ${name} in that folder, though none is there now. Scan the client folders, then try again.`
/** The words for a missing file someone tried to rename. */
export const missingWords = (name: string): string => `${name} is missing from the client’s folder, so it can’t be renamed until it is found again. Its note can still be changed.`
/** A rename the disk refused, with the system's own code where it gave one: never its words, which can hold a path. */
const notRenamed = (name: string, err: unknown): string => `${name} couldn’t be renamed${codeOf(err) ? ` (${codeOf(err)})` : ''}. If it is open in a program, close it there, then try again.`

/** The most files one request moves. */
export const MOST_FILES_MOVED = 500
/** What is said when more are named, and when none is. */
export const TOO_MANY_TO_MOVE = 'Move at most 500 files at a time.'
export const NONE_TO_MOVE = 'Choose at least one file to move.'

/** Why a file was not moved, in words. */
export const NOT_MOVED = {
  missing: 'The file is missing from the client’s folder, so it can’t be moved until it is found again.',
  sealed: 'A sealed file is kept in the encrypted store, not in a folder. Unseal it to move it.',
  alreadyThere: 'The file is already in that sub-folder.',
  otherDrive: 'The file is on another drive from the folder it was to move to. Move it with File Explorer or Finder: AETERNA CRM follows it there.',
  notRecorded: 'The file’s new place couldn’t be recorded, so it was put back. Try again.',
  notUndone: 'The file was moved, but its record couldn’t be updated. Scan the client folders to put the record right.'
} as const
/** A move the disk refused, with the system's own code where it gave one. */
const notMovedWords = (err: unknown): string => `The file couldn’t be moved${codeOf(err) ? ` (${codeOf(err)})` : ''}. If it is open in a program, close it there, then try again.`

/** Why a record was not forgotten, in words. */
export const NOT_FORGOTTEN = {
  present: 'This file is in the client’s folder, so its record stays. AETERNA CRM deletes no file from a client’s folder: delete it with File Explorer or Finder, and its record can be forgotten once it shows as missing.',
  sealed: 'A sealed file is a stored document, not a missing file, so there is nothing to forget. A partner can delete it from the client’s documents.'
} as const

/** What changing a file needs of this PC. */
export interface ChangeDeps {
  /** This PC's path to the place, found ready; asked for only when a file in a folder is to be renamed, and refused in words when the place is not ready. */
  place(): Promise<PlaceDeps>
  /** The documents store's own needs; asked for only when a file is sealed. */
  documents(): DocumentDeps
}

/**
 * The name a file is to have, from what a person typed, in NFC. The typed
 * name stands when it ends with the file's own ending (in any case) or with
 * the ending of a type the app opens; otherwise the file's own ending is
 * added. A file with no ending of its own can be given one the app opens,
 * and no other. Refused as `invalid` on `fileName`, in words, for a name a
 * disk can't hold as typed and for one the scan would pass over.
 */
export function nameFrom(typed: unknown, current: string): string {
  const raw = typeof typed === 'string' ? typed.normalize('NFC').trim() : ''
  if (!raw) throw invalid(NAME_REFUSED.empty, 'fileName')
  const own = extname(current)
  const keeps = raw.toLowerCase().endsWith(own.toLowerCase())
  const name = keeps || opensDirectly(raw) ? raw : `${raw}${own}`
  // safeFileName() leaves a name alone only when a disk can hold it as it is; it gives nothing back for a name Windows keeps.
  const safe = safeFileName(name, '')
  if (safe !== name) throw invalid(safe === '' && !/[\\/]/.test(name) ? NAME_REFUSED.reserved : NAME_REFUSED.notSafe, 'fileName')
  if (!isKept(name)) throw invalid(NAME_REFUSED.notKept, 'fileName')
  if (own === '' && extname(name) !== '' && !opensDirectly(name)) throw invalid(NAME_REFUSED.ending, 'fileName')
  return name
}

/** The file in its client's folder on this PC's disk, with what a look at it gave. Refused in words when it has gone, or something else has its place. */
async function onDiskOf(file: FileOfClient, folder: FolderOnDisk, place: PlaceDeps): Promise<Extract<OnDisk, { is: 'file' }>> {
  const found = await fileOnDisk(folder, file.rel_path, place)
  if (found.is === 'gone') throw notFound(goneWords(file.file_name))
  if (found.is === 'not_a_file') throw conflict(notAFileWords(file.file_name))
  return found
}

/**
 * Writes a present file's new place. The record keeps its fingerprint when
 * the file is as the record had it; when its size or its time is another, it
 * is recorded as changed, and the next scan reads it again. False when the
 * record is no longer a present file's.
 */
function recordPlace(db: Db, index: FileIndex, file: FileOfClient, to: FilePlace, facts: FileFacts, now: Date): boolean {
  const modifiedAt = db.prepare('SELECT modified_at FROM client_files WHERE id = ?').pluck().get(file.id) as string | null | undefined
  if (!index.markMoved(file.id, to, facts, now)) return false
  if (facts.size !== file.size_bytes || facts.modifiedAt !== modifiedAt) index.markChanged(file.id, facts, now)
  return true
}

/**
 * Changes a file's name, its note, or both: `{ id, values: { fileName?,
 * note? } }`. Refused `forbidden` for a file of a client the person may not
 * see. A request that changes nothing writes nothing.
 */
export async function updateFile(db: Db, actor: Actor, req: unknown, deps: ChangeDeps, now: Date = new Date()): Promise<UpdatedFile> {
  const body = record(req)
  const file = fileFor(db, actor, requiredId(body.id, 'id', 'The file'))
  const values = record(body.values ?? {})
  const fileName = has(values, 'fileName') ? nameFrom(values.fileName, file.file_name) : file.file_name
  const note = has(values, 'note') ? optionalText(values.note, 'note', 'The note', { max: MOST_NOTE }) : file.note
  const renamed = fileName !== file.file_name
  const noted = note !== file.note
  if (!renamed && !noted) return { id: file.id, fileName: file.file_name, note: file.note }

  const index = fileIndex(db, actor.id)
  if (file.state === 'sealed') {
    // The stored document is renamed by its own store, which audits it; the record then says what the document says.
    const document = updateDocument(db, actor, { id: file.document_id, values: { ...(renamed ? { fileName } : {}), ...(noted ? { note } : {}) } }, deps.documents(), now)
    index.followDocument(file.id, document.fileName, document.note, now)
    return { id: file.id, fileName: document.fileName, note: document.note }
  }

  const audit = (): void => {
    const summary = !renamed ? `Changed the note on the file ${file.file_name}` : `Renamed the file ${file.file_name} to ${fileName}${noted ? ' and changed its note' : ''}`
    const before = { ...(renamed ? { fileName: file.file_name } : {}), ...(noted ? { note: file.note } : {}) }
    const after = { ...(renamed ? { fileName } : {}), ...(noted ? { note } : {}) }
    recordChange(db, actor, { action: 'files.update', entity: 'client_file', entityId: file.id, clientId: file.client_id, summary, before, after }, now)
  }

  if (!renamed) {
    // Only the note: nothing on the disk is touched, so no place has to be ready.
    db.transaction(() => {
      if (!index.setNote(file.id, note, now)) throw conflict(CHANGED_MEANWHILE)
      audit()
    })()
    return { id: file.id, fileName: file.file_name, note }
  }

  if (file.state === 'missing') throw new UserFacingError('conflict', missingWords(file.file_name), 'fileName')
  const place = await deps.place()
  const limitMs = place.limitMs ?? REACH_LIMIT_MS
  const found = await onDiskOf(file, await folderOnDisk(db, file.client_id, place), place)
  const dir = dirname(found.path)
  const self = basename(found.path)
  let names: string[]
  try {
    names = await within(limitMs, () => readdir(dir))
  } catch {
    throw conflict(NOT_REACHED)
  }
  // Taken by anything else in the folder that has the name, however its letters are written. The file's own name written another way is its own.
  const folded = foldName(fileName)
  if (names.some((name) => name !== self && foldName(name) === folded)) throw new UserFacingError('conflict', takenWords(fileName), 'fileName')
  // And by any other file still recorded there: one deleted since the last scan keeps its place until a scan says so.
  const relPath = `${file.rel_path.slice(0, file.rel_path.length - file.file_name.length)}${fileName}`
  const recorded = db.prepare("SELECT rel_path FROM client_files WHERE folder_id = ? AND state = 'present' AND id <> ?").pluck().all(file.folder_id, file.id) as string[]
  if (recorded.some((other) => foldName(other) === foldName(relPath))) throw new UserFacingError('conflict', stillRecordedWords(fileName), 'fileName')

  const to = join(dir, fileName)
  const sameFile = foldName(self) === folded
  let moved: boolean
  try {
    moved = await moveTo(found.path, to, place, sameFile)
  } catch (err) {
    throw conflict(notRenamed(file.file_name, err))
  }
  // Taken since the listing: by another PC, or by a file put there outside the app.
  if (!moved) throw new UserFacingError('conflict', takenWords(fileName), 'fileName')
  // The file has its new name, and its record is written now, before anything else is waited for: a scan that the change starts finds the two agreeing.
  try {
    db.transaction(() => {
      if (!recordPlace(db, index, file, { folderId: file.folder_id, relPath }, found.facts, now)) throw conflict(CHANGED_MEANWHILE)
      if (noted) index.setNote(file.id, note, now)
      audit()
    })()
  } catch {
    // Not recorded: the file is given its old name back. If that can't be done either it keeps the new one, and a scan follows it there.
    const back = await moveTo(to, found.path, place, sameFile).catch(() => false)
    throw conflict(back ? NOT_RECORDED : NOT_UNDONE)
  }
  return { id: file.id, fileName, note }
}

/**
 * The files a request names by their records, each once, for someone who may
 * see the client of every one: at least one, and at most `most`. Refused as
 * a whole otherwise: `invalid` on `ids`, `not_found` for a record that
 * doesn't exist, `forbidden` for a file of a client that isn't theirs.
 */
export function filesNamed(db: Db, actor: Actor, ids: unknown, most: number, words: { none: string; tooMany: string }): FileOfClient[] {
  if (!Array.isArray(ids) || ids.length === 0) throw invalid(words.none, 'ids')
  if (ids.length > most) throw invalid(words.tooMany, 'ids')
  return [...new Set(ids.map((id) => requiredId(id, 'ids', 'The file')))].map((id) => fileFor(db, actor, id))
}

/** Where files are moved to: a sub-folder of a client's folder, with the names taken there. */
interface Destination {
  clientId: number
  folder: FolderOnDisk
  sub: SubFolderOnDisk
  taken: Set<string>
}

/**
 * Moves files into a sub-folder: `{ ids, subFolder, clientId? }`. Each goes
 * into that sub-folder of its own client's folder, or, with `clientId`, of
 * that client's. Answers which were moved, under what name, and which were
 * not and why.
 */
export async function moveFiles(db: Db, actor: Actor, req: unknown, deps: ChangeDeps, now: Date = new Date()): Promise<MoveFilesResult> {
  const body = record(req)
  const toClient = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
  if (toClient !== null) assertClientAccess(db, actor, toClient)
  const files = filesNamed(db, actor, body.ids, MOST_FILES_MOVED, { none: NONE_TO_MOVE, tooMany: TOO_MANY_TO_MOVE })
  const wanted = subFolderName(body.subFolder)
  const moved: MovedFile[] = []
  const notMoved: FileNotMoved[] = []
  const present = files.filter((file) => file.state === 'present')
  // Only a file in a folder is reached on the disk: with none to move, no place has to be ready.
  const place = present.length > 0 ? await deps.place() : { root: '' }

  /** Each client's folder is looked for once, and what was found, or why not, serves every file of that client. */
  const folders = new Map<number, Promise<FolderOnDisk>>()
  const folderOf = (clientId: number): Promise<FolderOnDisk> => {
    const known = folders.get(clientId)
    if (known) return known
    const looked = folderOnDisk(db, clientId, place)
    folders.set(clientId, looked)
    return looked
  }
  // Every folder that files are to move into is found before any file moves: one that is not there refuses the whole request.
  const destinations = new Map<number, Destination>()
  for (const file of present) {
    const clientId = toClient ?? file.client_id
    if (destinations.has(clientId)) continue
    const folder = await folderOf(clientId)
    const sub = await subFolderOnDisk(folder.dir, wanted, place)
    destinations.set(clientId, { clientId, folder, sub, taken: await takenIn(db, folder.folder.id, sub, place) })
  }

  const index = fileIndex(db, actor.id)
  for (const file of files) {
    const skip = (reason: string): void => void notMoved.push({ id: file.id, name: file.file_name, reason })
    if (file.state !== 'present') {
      skip(file.state === 'sealed' ? NOT_MOVED.sealed : NOT_MOVED.missing)
      continue
    }
    const to = destinations.get(toClient ?? file.client_id) as Destination
    const otherClient = to.clientId !== file.client_id
    /** The folder the file is in, inside its client's folder: '' at the top. */
    const from = file.rel_path.slice(0, Math.max(0, file.rel_path.length - file.file_name.length - 1))
    if (!otherClient && foldName(from) === foldName(to.sub.name)) {
      skip(NOT_MOVED.alreadyThere)
      continue
    }
    let found: Extract<OnDisk, { is: 'file' }>
    try {
      found = await onDiskOf(file, await folderOf(file.client_id), place)
    } catch (err) {
      // Each of these refuses in words of the app's own (place.ts), and in no other way.
      skip((err as UserFacingError).message)
      continue
    }
    let name = freeName(file.file_name, to.taken)
    try {
      while (!(await moveTo(found.path, join(to.sub.path, name), place))) {
        // Taken since the listing: by another PC, or by a file put there outside the app.
        to.taken.add(foldName(name))
        name = freeName(file.file_name, to.taken)
      }
    } catch (err) {
      skip(codeOf(err) === 'EXDEV' ? NOT_MOVED.otherDrive : notMovedWords(err))
      continue
    }
    // The file is in its new place, and its record is written now, before anything else is waited for: a scan that the change starts finds the two agreeing.
    try {
      db.transaction(() => {
        if (!recordPlace(db, index, file, { folderId: to.folder.folder.id, relPath: `${to.sub.name}/${name}` }, found.facts, now)) throw conflict(CHANGED_MEANWHILE)
        const renamed = name !== file.file_name
        const before = { ...(otherClient ? { clientId: file.client_id } : {}), folder: from || null, ...(renamed ? { fileName: file.file_name } : {}) }
        const after = { ...(otherClient ? { clientId: to.clientId } : {}), folder: to.sub.name, ...(renamed ? { fileName: name } : {}) }
        const entry = { action: 'files.move', entity: 'client_file', entityId: file.id, before, after }
        if (otherClient) {
          // On both histories, and neither names the other client.
          recordChange(db, actor, { ...entry, clientId: file.client_id, summary: `Moved the file ${file.file_name} to another client’s folder` }, now)
          recordChange(db, actor, { ...entry, clientId: to.clientId, summary: `Moved the file ${name} here from another client’s folder, into ${to.sub.name}` }, now)
        } else {
          const summary = `Moved the file ${file.file_name} from ${from || 'the top of the client’s folder'} to ${to.sub.name}${renamed ? `, as ${name}` : ''}`
          recordChange(db, actor, { ...entry, clientId: file.client_id, summary }, now)
        }
      })()
    } catch {
      // Not recorded: the file is put back. If that can't be done either it stays where it is, and a scan follows it there.
      const back = await moveTo(join(to.sub.path, name), found.path, place).catch(() => false)
      skip(back ? NOT_MOVED.notRecorded : NOT_MOVED.notUndone)
      continue
    }
    to.taken.add(foldName(name))
    moved.push({ id: file.id, fileName: name, subFolder: to.sub.name, clientId: to.clientId })
  }
  return { moved, notMoved }
}

/**
 * Forgets the record of a file that has gone: `{ id }`. Partners only, as
 * deleting a stored document is. Only a missing file's record can go, and the
 * tags it carried go with it; nothing on the disk is touched. The record as
 * it was is kept on the client's history.
 */
export function forgetFile(db: Db, actor: Actor, req: unknown, now: Date = new Date()): void {
  requirePartnerToDelete(actor, 'a file’s record')
  const file = fileFor(db, actor, requiredId(record(req).id, 'id', 'The file'))
  if (file.state !== 'missing') throw conflict(file.state === 'sealed' ? NOT_FORGOTTEN.sealed : NOT_FORGOTTEN.present)
  db.transaction(() => {
    const row = db.prepare('SELECT modified_at, source, added_by, created_at, missing_since FROM client_files WHERE id = ?').get(file.id) as Record<string, unknown>
    const tags = db.prepare('SELECT t.name FROM client_file_tags l JOIN file_tags t ON t.id = l.tag_id WHERE l.file_id = ? ORDER BY t.name COLLATE NOCASE').pluck().all(file.id)
    const before = {
      fileName: file.file_name,
      folder: file.rel_path.slice(0, Math.max(0, file.rel_path.length - file.file_name.length - 1)) || null,
      sizeBytes: file.size_bytes,
      modifiedAt: row.modified_at,
      sha256: file.sha256,
      source: row.source,
      addedBy: row.added_by,
      addedAt: row.created_at,
      missingSince: row.missing_since,
      note: file.note,
      tags
    }
    if (!fileIndex(db, actor.id).forget(file.id)) throw conflict(CHANGED_MEANWHILE)
    recordChange(db, actor, { action: 'files.forget', entity: 'client_file', entityId: file.id, clientId: file.client_id, summary: `Forgot the record of the missing file ${file.file_name}`, before }, now)
  })()
}
