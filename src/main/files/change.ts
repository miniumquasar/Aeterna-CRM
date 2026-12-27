/**
 * Changing a client's file through the app (block 11B; 08 §5.4;
 * docs/04_TRD.md §9.19, "Renaming and notes"). Owned by the files domain.
 *
 * updateFile() gives a file another name where it is, and keeps a note on
 * it. A screen names the file by its record, never by a path.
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
 * Every change is on the client's history (`files.update`; a sealed file's
 * is the document's own entry). Nothing says a path, and no fault's own
 * words are passed on, only its code.
 */
import { readdir } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { UpdatedFile } from '@shared/contracts/files'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import { UserFacingError, conflict, invalid, notFound } from '../ipc/errors'
import { optionalText, record, requiredId } from '../ipc/input'
import { has } from '../records/comms/common'
import { opensDirectly, safeFileName, updateDocument, type DocumentDeps } from '../records/comms/documents'
import { fileIndex, type FileFacts, type FileIndex, type FilePlace } from './index-store'
import { codeOf, REACH_LIMIT_MS, within } from './location'
import { foldName } from './names'
import { fileFor, goneWords, notAFileWords, type FileOfClient } from './open'
import { fileOnDisk, folderOnDisk, isKept, moveTo, NOT_REACHED, type OnDisk, type PlaceDeps } from './place'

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

/** The file on this PC's disk, with what a look at it gave. Refused in words when it has gone, or something else has its place. */
async function onDiskOf(db: Db, file: FileOfClient, place: PlaceDeps): Promise<Extract<OnDisk, { is: 'file' }>> {
  const found = await fileOnDisk(await folderOnDisk(db, file.client_id, place), file.rel_path, place)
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
  const found = await onDiskOf(db, file, place)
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
