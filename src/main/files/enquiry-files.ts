/**
 * Opening the files in an enquiry's folder (block 11C, 08 §6). Owned by the
 * files domain.
 *
 * They are opened and shown as a client's files are (open.ts), from the
 * folder under `Enquiries`. Whose enquiry a file is, and so who may open it, is
 * asked of the intake domain's keeper (enquiry-folders.ts); with nobody
 * registered none can be. Tags, renaming, moving and sealing come with the
 * client: a file here is only added, opened and shown.
 */
import type { OpenFileResult } from '@shared/contracts/files'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { conflict, notFound, UserFacingError } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { enquiryKeeper, type EnquiryKeeper } from './enquiry-folders'
import { openAt, type OpenDeps } from './open'
import { enquiryFolderOnDisk, fileOnDisk, type PlaceDeps } from './place'
import { ENQUIRIES_OFF } from './switch'

/** The intake domain's keeper; without it nobody can be let in. */
export function keeperOrRefuse(): EnquiryKeeper {
  const keeper = enquiryKeeper()
  if (!keeper) throw new UserFacingError('unavailable', ENQUIRIES_OFF)
  return keeper
}

export const NOW_A_CLIENT = 'This enquiry is a client now. Its files are on the client’s record.'

/** The folder of the enquiry a request names, for a person who may work on it. */
export function folderOfEnquiry(db: Db, actor: Actor, req: unknown, to: 'open' | 'add', now: Date): number {
  const folderId = keeperOrRefuse().folderOf(db, actor, requiredId(record(req).enquiryId, 'enquiryId', 'The enquiry'), to, now)
  if (folderId === null) throw conflict(NOW_A_CLIENT)
  return folderId
}

/** The file of an enquiry's a request names, on this PC's disk. */
async function fileOfEnquiry(db: Db, actor: Actor, req: unknown, deps: Pick<OpenDeps, 'place'>, now: Date): Promise<{ path: string; fileName: string; place: PlaceDeps }> {
  const row = db
    .prepare("SELECT f.folder_id, f.rel_path, f.file_name FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE f.id = ? AND ff.kind = 'enquiry'")
    .get(requiredId(record(req).id, 'id', 'The file')) as Pick<ClientFilesRow, 'folder_id' | 'rel_path' | 'file_name'> | undefined
  if (!row) throw notFound('That file’s record no longer exists.')
  keeperOrRefuse().enquiryOf(db, actor, row.folder_id)
  const place = await deps.place()
  const found = await fileOnDisk(await enquiryFolderOnDisk(db, row.folder_id, place, now), row.rel_path, place)
  if (found.is === 'gone') throw notFound(`${row.file_name} is missing from the enquiry’s folder. It may have been moved or deleted outside the app.`)
  if (found.is === 'not_a_file') throw conflict(`${row.file_name} is no longer a file in the enquiry’s folder: a folder or a link has its place. Nothing is opened through a link.`)
  return { path: found.path, fileName: row.file_name, place }
}

/** Opens a file of an enquiry's in its own program, or shows it in its folder when its type is not one the app opens. */
export async function openEnquiryFile(db: Db, actor: Actor, req: unknown, deps: OpenDeps, now: Date): Promise<OpenFileResult> {
  const { path, fileName, place } = await fileOfEnquiry(db, actor, req, deps, now)
  return openAt(path, fileName, { platform: deps.platform, limitMs: place.limitMs })
}

/** Shows a file of an enquiry's selected in its folder, in File Explorer or Finder. */
export async function showEnquiryFile(db: Db, actor: Actor, req: unknown, deps: OpenDeps, now: Date): Promise<void> {
  await deps.platform.showInFolder((await fileOfEnquiry(db, actor, req, deps, now)).path)
}

/** Opens an enquiry's folder in File Explorer or Finder, made first if it isn't there. */
export async function openEnquiryFolder(db: Db, actor: Actor, req: unknown, deps: OpenDeps, now: Date): Promise<void> {
  const folderId = folderOfEnquiry(db, actor, req, 'open', now)
  const { dir } = await enquiryFolderOnDisk(db, folderId, await deps.place(), now)
  if (await deps.platform.openPath(dir)) throw new UserFacingError('unavailable', 'The folder couldn’t be opened in a window on this PC.')
}
