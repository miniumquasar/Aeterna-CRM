/**
 * Opening a client's file, showing it in its folder, and opening a client's
 * folder (block 11B; 08 §5.4; docs/04_TRD.md §5.8 and §9.19, "Inside the
 * place" and "Nothing is run"). Owned by the files domain.
 *
 * A screen names a file by its record and a folder by its client, never by
 * a path. The path is built here, from this PC's path to the place, the
 * folder's name and the record's place, each part asked of the disk in turn
 * (place.ts), so nothing is reached through a link and nothing outside the
 * place is ever handed to the system.
 *
 * Nothing is run. A file opens in its own program only when its type is one
 * of those stored documents open (opensDirectly()); any other type is shown
 * in its folder instead. So is a Mac alias, whatever its name: it is a small
 * file that Finder opens as the file it points at, which may be anywhere. An
 * everyday file is opened where it is, so what the person changes is kept.
 *
 * A sealed file is not in the folder: it is handed to the documents store,
 * which opens a read-only copy as it does for any stored document, and needs
 * no place to be ready.
 *
 * A fault's own words can hold a path, so none is passed on: what could not
 * be done is said in the app's words.
 */
import { open } from 'node:fs/promises'
import type { OpenFileResult } from '@shared/contracts/files'
import type { ClientFileState } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess } from '../access/policy'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { UserFacingError, conflict, notFound } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { openDocument, opensDirectly, showDocumentInFolder, type DocumentDeps } from '../records/comms/documents'
import type { CommsPlatform } from '../records/comms/platform'
import { REACH_LIMIT_MS, within } from './location'
import { fileOnDisk, folderOnDisk, subFolderName, subFolderOnDisk, type PlaceDeps } from './place'

/** What opening needs of this PC. */
export interface OpenDeps {
  /** This PC's path to the place, found ready; asked for only when a file in a folder is to be reached, and refused in words when the place is not ready. */
  place(): Promise<PlaceDeps>
  /** What opens a file in its own program and shows one in its folder. */
  platform: Pick<CommsPlatform, 'openPath' | 'showInFolder'>
  /** The documents store's own needs; asked for only when a file is sealed. */
  documents(): DocumentDeps
}

/** A file's record with the client it belongs to. */
export type FileOfClient = Pick<ClientFilesRow, 'id' | 'folder_id' | 'rel_path' | 'file_name' | 'size_bytes' | 'sha256' | 'note' | 'document_id'> & {
  // The table's CHECK holds the column to the shared list.
  state: ClientFileState
  client_id: number
  folder_name: string
}

/**
 * The file a request names, for someone who may see its client: refused
 * `not_found` when no record has the id, or the record is in a folder that is
 * no client's, and `forbidden` when the client is not theirs.
 */
export function fileFor(db: Db, actor: Actor, id: number): FileOfClient {
  const row = db
    .prepare(
      `SELECT f.id, f.folder_id, f.rel_path, f.file_name, f.size_bytes, f.sha256, f.note, f.document_id, f.state, ff.client_id, ff.folder_name
       FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE f.id = ? AND ff.client_id IS NOT NULL`
    )
    .get(id) as FileOfClient | undefined
  if (!row) throw notFound('That file’s record no longer exists.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

/** The words for a file that is not where its record says. */
export const goneWords = (fileName: string): string => `${fileName} is missing from the client’s folder. It may have been moved or deleted outside the app.`
/** The words for a place that something other than a file now has. */
export const notAFileWords = (fileName: string): string => `${fileName} is no longer a file in the client’s folder: a folder or a link has its place. Nothing is opened through a link.`

/** The file on this PC's disk, by the path the disk spells. Refused in words when it has gone, or something else has its place. */
export async function pathOf(db: Db, file: FileOfClient, deps: PlaceDeps): Promise<string> {
  const found = await fileOnDisk(await folderOnDisk(db, file.client_id, deps), file.rel_path, deps)
  if (found.is === 'gone') throw notFound(goneWords(file.file_name))
  if (found.is === 'not_a_file') throw conflict(notAFileWords(file.file_name))
  return found.path
}

/** True for a Mac alias, by how every one starts: 'book', four zero bytes, 'mark' (a shorter file reads as zeros past its end, which is not that). A file that can't be read is not opened either, so it counts as one. */
async function isMacAlias(path: string, limitMs: number): Promise<boolean> {
  try {
    const handle = await within(limitMs, () => open(path, 'r'))
    try {
      const { buffer } = await within(limitMs, () => handle.read(Buffer.alloc(12), 0, 12, 0))
      return buffer.toString('latin1', 0, 4) === 'book' && buffer.readUInt32BE(4) === 0 && buffer.toString('latin1', 8, 12) === 'mark'
    } finally {
      await handle.close()
    }
  } catch {
    return true
  }
}

/** Opens the file at a path in its own program, or shows it in its folder when its type is not one the app opens. */
export async function openAt(path: string, fileName: string, deps: Pick<OpenDeps, 'platform'> & Pick<PlaceDeps, 'limitMs'>): Promise<OpenFileResult> {
  if (!opensDirectly(fileName) || (await isMacAlias(path, deps.limitMs ?? REACH_LIMIT_MS))) {
    await deps.platform.showInFolder(path)
    return { shownInFolder: true }
  }
  // The system's own words for why not can hold the path, so they are not passed on.
  if (await deps.platform.openPath(path)) throw new UserFacingError('unavailable', `${fileName} couldn’t be opened in its own program. Show it in its folder and open it from there.`)
  return { shownInFolder: false }
}

/** Opens a file where it is, as openAt() does; a sealed one from the encrypted store. */
export async function openFile(db: Db, actor: Actor, req: unknown, deps: OpenDeps): Promise<OpenFileResult> {
  const file = fileFor(db, actor, requiredId(record(req).id, 'id', 'The file'))
  if (file.state === 'sealed') return openDocument(db, actor, { id: file.document_id }, deps.documents())
  const place = await deps.place()
  return openAt(await pathOf(db, file, place), file.file_name, { platform: deps.platform, limitMs: place.limitMs })
}

/** Shows a file selected in its folder, in File Explorer or Finder. */
export async function showFile(db: Db, actor: Actor, req: unknown, deps: OpenDeps): Promise<void> {
  const file = fileFor(db, actor, requiredId(record(req).id, 'id', 'The file'))
  if (file.state === 'sealed') return showDocumentInFolder(db, actor, { id: file.document_id }, deps.documents())
  await deps.platform.showInFolder(await pathOf(db, file, await deps.place()))
}

/** Opens a client's folder, or one of its sub-folders, in File Explorer or Finder. */
export async function openClientFolder(db: Db, actor: Actor, req: unknown, deps: OpenDeps): Promise<void> {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const wanted = body.subFolder === undefined || body.subFolder === null ? null : subFolderName(body.subFolder)
  const place = await deps.place()
  const folder = await folderOnDisk(db, clientId, place)
  const dir = wanted === null ? folder.dir : (await subFolderOnDisk(folder.dir, wanted, place)).path
  if (await deps.platform.openPath(dir)) throw new UserFacingError('unavailable', 'The folder couldn’t be opened in a window on this PC.')
}
