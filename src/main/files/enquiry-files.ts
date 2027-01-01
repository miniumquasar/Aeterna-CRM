/**
 * The files in an enquiry's folder (block 11C, 08 §6): listing, opening and
 * showing them. Owned by the files domain.
 *
 * They are opened and shown as a client's files are (open.ts), from the
 * folder under `Enquiries`. Whose enquiry a file is, and so who may open it, is
 * asked of the intake domain's keeper (enquiry-folders.ts); with nobody
 * registered none can be. Tags, renaming, moving and sealing come with the
 * client: a file here is only added, opened, shown and, for a proposal (block
 * 11H), read to go with an email.
 */
import { lstat, readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import type { EnquiryFile, EnquiryFiles, FileLocationState, OpenFileResult } from '@shared/contracts/files'
import type { ClientFileSource, ClientFileState } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { conflict, notFound, UserFacingError } from '../ipc/errors'
import { record, requiredId } from '../ipc/input'
import { opensDirectly } from '../records/comms/documents'
import { enquiryFolder, enquiryKeeper, type EnquiryKeeper } from './enquiry-folders'
import { REACH_LIMIT_MS, within } from './location'
import { subFolderOf } from './names'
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

const byPlace = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })

/** The files in an enquiry's folder, as the last scan and the app itself have them: by folder, then by name. */
export function listEnquiryFiles(db: Db, actor: Actor, req: unknown, location: FileLocationState, now: Date): EnquiryFiles {
  const folderId = keeperOrRefuse().folderOf(db, actor, requiredId(record(req).enquiryId, 'enquiryId', 'The enquiry'), 'read', now)
  if (folderId === null) return { location, folderName: null, files: [] }
  const rows = db
    .prepare('SELECT f.*, u.name AS added_by_name FROM client_files f LEFT JOIN users u ON u.id = f.added_by WHERE f.folder_id = ?')
    .all(folderId) as Array<ClientFilesRow & { added_by_name: string | null }>
  const files = rows.map((row): EnquiryFile => ({
    id: row.id,
    fileName: row.file_name,
    extension: extname(row.file_name).replace(/^\./, '').toLowerCase(),
    subFolder: subFolderOf(row.rel_path),
    folder: row.rel_path.slice(0, Math.max(0, row.rel_path.lastIndexOf('/'))),
    sizeBytes: row.size_bytes,
    modifiedAt: row.modified_at,
    state: row.state as ClientFileState,
    missingSince: row.missing_since,
    source: row.source as ClientFileSource,
    addedBy: row.added_by_name === null ? null : { id: Number(row.added_by), name: row.added_by_name },
    addedAt: row.created_at,
    opensDirectly: opensDirectly(row.file_name)
  }))
  files.sort((a, b) => byPlace.compare(a.folder, b.folder) || byPlace.compare(a.fileName, b.fileName) || a.id - b.id)
  return { location, folderName: enquiryFolder(db, folderId)?.folderName ?? null, files }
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

/** Reads a file of an enquiry's whole, to go with an email to them (block 11H). Refused in words when it is more than an email may hold. */
export async function readEnquiryFile(db: Db, actor: Actor, id: number, mostBytes: number, deps: Pick<OpenDeps, 'place'>, now: Date): Promise<{ id: number; name: string; content: Buffer }> {
  const { path, fileName, place } = await fileOfEnquiry(db, actor, { id }, deps, now)
  const limitMs = place.limitMs ?? REACH_LIMIT_MS
  const { size } = await within(limitMs, () => lstat(path))
  if (size > mostBytes) throw conflict(`${fileName} is larger than an email from here takes. A manager or a partner changes that in Settings → Email.`, 'files')
  const content = await within(60_000 + size / 1_000, () => readFile(path)).catch(() => {
    throw new UserFacingError('unavailable', `${fileName} couldn’t be read, so nothing was sent. It may be open in another program.`, 'files')
  })
  return { id, name: fileName, content }
}
