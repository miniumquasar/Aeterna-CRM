/**
 * What becomes of an enquiry's folder (block 11C; 08 §5.1, §6;
 * docs/04_TRD.md §9.20). Owned by the files domain; the intake domain calls it.
 *
 * It becomes the client's. handOver() moves the folder on the disk from
 * `Enquiries` to the top of the place, under the name a new client's folder has,
 * and gives back the way to undo that. The caller then writes the conversion
 * in one transaction, in which takeOver() makes the folder's record the
 * client's; if that is refused, the folder goes back where it was. So a file
 * that Word has open stops the conversion before anything is written
 * (Windows doesn't rename a folder while a program has a file in it open),
 * and every file keeps its record. The sub-folders only a client's folder has
 * are made when something is first filed in them (subFolderOnDisk()).
 *
 * Or it is erased, with the enquiry. eraseFolder() is the one place where
 * the app deletes files from the client folders, besides the plain copy of a
 * file it has just sealed (08 §5.7). It takes an enquiry's folder by its
 * record and nothing else can be named to it: only a folder of the kind
 * `enquiry`, only while the practice's own marker is in the place, and only a
 * real folder straight under a real `Enquiries`. A link inside is removed as a
 * link, and what it leads to is never touched. If something in it can't be
 * removed (a program has it open) the record stays, and the folder is tried
 * again another day.
 */
import { lstat, readdir, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import { nowIso } from '../db/sql'
import { conflict } from '../ipc/errors'
import { isTransientLock } from '../system/atomic-write'
import { enquiryFolder } from './enquiry-folders'
import { folderPath } from './folders'
import { codeOf, practiceLocation, REACH_LIMIT_MS, readMarker, within } from './location'
import { clientFolderName, ENQUIRIES_FOLDER, foldName, folderNameWithEnd } from './names'
import { NOT_REACHED } from './place'
import { tagBySource } from './tags'

export const FOLDER_IN_USE = 'The enquiry’s folder couldn’t be moved: a file in it is open in another program, or the folder is open in a window. Close them, then try again.'
export const FOLDER_NOT_THERE = 'The enquiry’s folder isn’t in the client folders any more. Open the folder from the enquiry, which makes it again, then try again.'

/** What these need of this PC. */
export interface HandOverDeps {
  /** This PC's path to the place, found ready just now. */
  root: string
  limitMs?: number
  /** Stand-ins for the steps that change the disk (tests). */
  rename?: (from: string, to: string) => Promise<void>
  remove?: (path: string) => Promise<void>
}

/** The folder, moved: the name it has now, and the way to put it back. */
export interface HandedOver {
  folderName: string
  undo(): Promise<void>
}

/** Codes that say another program holds something: Windows gives EPERM and EBUSY for a folder with a file open. */
const IN_USE = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'])

/** Tries a step again for about a second while another program briefly holds something in it (a virus scanner, the search indexer). */
async function patiently(step: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step()
    } catch (err) {
      if (attempt >= 6 || !isTransientLock(err)) throw err
      await new Promise((resolve) => setTimeout(resolve, Math.min(400, 25 * 2 ** attempt)))
    }
  }
}

/** A name for the client's folder that no folder's record has and nothing at the top of the place has. */
function freeClientName(db: Db, code: string, name: string, onDisk: readonly string[]): string {
  const taken = new Set([...onDisk, ...(db.prepare("SELECT folder_name FROM file_folders WHERE kind = 'client'").pluck().all() as string[])].map(foldName))
  const plain = clientFolderName(code, name)
  let found = plain
  for (let n = 2; taken.has(foldName(found)); n++) found = folderNameWithEnd(plain, `(${n})`)
  return found
}

/**
 * Moves an enquiry's folder to where the folder of the client it becomes is
 * kept. `deps` is null when the place can't be reached from this PC. A folder
 * that was never made has nothing to move, so only its name is settled; one
 * that was made must be there to be moved, or the conversion is refused.
 */
export async function handOver(db: Db, folderId: number, client: { code: string; name: string }, deps: HandOverDeps | null): Promise<HandedOver> {
  const folder = enquiryFolder(db, folderId)
  const nothingToMove = { folderName: freeClientName(db, client.code, client.name, []), undo: () => Promise.resolve() }
  if (!folder || folder.madeAt === null) return nothingToMove
  if (deps === null) throw conflict(NOT_REACHED)
  const limitMs = deps.limitMs ?? REACH_LIMIT_MS
  let root: string
  let top: string[]
  try {
    root = await within(limitMs, () => realpath(deps.root))
    top = await within(limitMs, () => readdir(root))
  } catch {
    throw conflict(NOT_REACHED)
  }
  const from = folderPath(root, folder)
  const there = await within(limitMs, () => lstat(from)).catch((err: unknown) => codeOf(err))
  if (typeof there === 'string' && there !== 'ENOENT' && there !== 'ENOTDIR') throw conflict(NOT_REACHED)
  if (typeof there === 'string' || !there.isDirectory()) throw conflict(FOLDER_NOT_THERE)
  const folderName = freeClientName(db, client.code, client.name, top)
  const to = join(root, folderName)
  const move = deps.rename ?? rename
  try {
    await patiently(() => within(limitMs, () => move(from, to)))
  } catch (err) {
    throw conflict(IN_USE.has(codeOf(err)) ? FOLDER_IN_USE : NOT_REACHED)
  }
  return { folderName, undo: () => patiently(() => within(limitMs, () => move(to, from))) }
}

/**
 * Makes the enquiry's folder's record the client's, under the name it now has.
 * Runs inside the transaction that converts the enquiry. The record the new
 * client was just given, which has never had a folder, gives way to it. Its
 * files can have tags from now on, and those that came with a message take
 * the one that says so.
 */
export function takeOver(db: Db, folderId: number, clientId: number, folderName: string, actor: Actor, now: Date): void {
  const at = nowIso(now)
  db.prepare("DELETE FROM file_folders WHERE kind = 'client' AND client_id = ? AND made_at IS NULL AND id NOT IN (SELECT folder_id FROM client_files)").run(clientId)
  db.prepare("UPDATE file_folders SET kind = 'client', client_id = ?, folder_name = ?, updated_at = ?, updated_by = ? WHERE id = ? AND kind = 'enquiry'").run(clientId, folderName, at, actor.id, folderId)
  recordChange(db, actor, { action: 'files.folder.handOver', entity: 'file_folder', entityId: folderId, clientId, summary: `Took the enquiry’s folder as the client’s, ${folderName}`, after: { folderName } }, now)
  tagBySource(db, { folderId }, now)
}

export type Erased =
  /** Gone, with its files' records: `files` were in the index. */
  | { erased: true; files: number }
  /** Still there: the place can't be reached, or something in the folder can't be removed just now. */
  | { erased: false; reason: 'not_reached' | 'in_use' }

/** Removes a folder and what is in it. A link is removed as a link: rm() follows none. */
const removeTree = (path: string): Promise<void> => rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })

/**
 * Erases an enquiry's folder from the disk, then its files' records and its
 * own. The caller audits the erasing of the enquiry as a whole. `deps` is null
 * when the place can't be reached from this PC: a folder that was never made
 * is erased all the same, since only its record is there.
 */
export async function eraseFolder(db: Db, folderId: number, deps: HandOverDeps | null): Promise<Erased> {
  const folder = enquiryFolder(db, folderId)
  if (!folder) return { erased: true, files: 0 }
  if (folder.madeAt !== null) {
    if (deps === null) return { erased: false, reason: 'not_reached' }
    const limitMs = deps.limitMs ?? REACH_LIMIT_MS
    try {
      const root = await within(limitMs, () => realpath(deps.root))
      const marker = await readMarker(root, limitMs)
      if (marker.state !== 'ok' || marker.id !== practiceLocation(db)?.id) return { erased: false, reason: 'not_reached' }
      const holder = await within(limitMs, () => lstat(join(root, ENQUIRIES_FOLDER))).catch((err) => (codeOf(err) === 'ENOENT' ? null : Promise.reject(err)))
      if (holder !== null && !holder.isDirectory()) return { erased: false, reason: 'not_reached' }
      const path = folderPath(root, folder)
      const there = holder === null ? null : await within(limitMs, () => lstat(path)).catch((err) => (codeOf(err) === 'ENOENT' ? null : Promise.reject(err)))
      if (there?.isDirectory()) await (deps.remove ?? removeTree)(path)
    } catch (err) {
      return { erased: false, reason: IN_USE.has(codeOf(err)) ? 'in_use' : 'not_reached' }
    }
  }
  const files = db.transaction(() => {
    const gone = db.prepare('DELETE FROM client_files WHERE folder_id = ?').run(folderId).changes
    db.prepare("DELETE FROM file_folders WHERE id = ? AND kind = 'enquiry'").run(folderId)
    return gone
  })()
  return { erased: true, files }
}
