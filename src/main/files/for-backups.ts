/**
 * The client folders, as a backup asks for them (block 11B; 08 §5.6;
 * docs/04_TRD.md §9.6). Owned by the files domain.
 *
 * The backup domain is below this one and knows nothing of the practice's
 * place, so registerFilesHandlers() hands it clientFoldersForBackup() while
 * client folders are switched on. It is asked as each backup is made: where
 * the place is on this PC, every file in it, and, when a file can't be read,
 * whether the place is still there.
 *
 * The files are those the scan would index (walk.ts), from the top of the
 * place down (one level more than in a client's folder), so loose files and
 * folders that are no client's are in the backup too. The marker is not: a place is marked when it is chosen, never
 * by putting files back. What the walk couldn't look at, or could see and
 * not list, is counted, so a backup never seems to hold what it doesn't.
 */
import type { ClientFoldersSource } from '../backup/client-folders'
import type { DataPaths } from '../app/paths'
import type { Db } from '../db/connection'
import { locationState, readMarker } from './location'
import { foldName } from './names'
import { puttingBack } from './put-back'
import { filesUnder, MAX_DEPTH, type WalkOptions } from './walk'

/** The most files one backup lists: a limit for the app's memory, far past any practice's client folders. */
export const MOST_BACKED_UP = 1_000_000

/** True when a client whose folder has this name has a file of this content that is sealed now: a backup made before the sealing holds it as the plain file it was. */
function sealedIn(db: Db, folderName: string, sha256: string): boolean {
  const names = db.prepare("SELECT ff.folder_name FROM client_files f JOIN file_folders ff ON ff.id = f.folder_id WHERE f.state = 'sealed' AND f.sha256 = ?").pluck().all(sha256) as string[]
  return names.some((name) => foldName(name) === foldName(folderName))
}

/** True when an enquiry that is still one has the folder of this name. One that was erased, or is a client now, has not. */
function enquiryHas(db: Db, folderName: string): boolean {
  const names = db.prepare("SELECT folder_name FROM file_folders WHERE kind = 'enquiry'").pluck().all() as string[]
  return names.some((name) => foldName(name) === foldName(folderName))
}

/** Where the client folders are for a backup, and what is in them. A place this PC can't use for now is one that can't be reached. */
export async function clientFoldersForBackup(db: Db, paths: Pick<DataPaths, 'pcFolder'>, walk: WalkOptions = {}): Promise<ClientFoldersSource> {
  const where = await locationState(db, paths)
  if (where.state === 'unset') return { state: 'none' }
  if (where.state !== 'ready') return { state: 'unreachable' }
  const { path: root, id } = where
  return {
    state: 'ready',
    root,
    async list() {
      // An enquiry's folder lies one level further down than a client's, and its files are as deep in it.
      const { files, report } = await filesUnder(root, { mostFiles: MOST_BACKED_UP, maxDepth: MAX_DEPTH + 2, ...walk })
      // Stopped by one failure after another, or the place itself couldn't be read: it has gone.
      if (report.stopped === 'failures' || report.unread.includes('')) return null
      const notListed = report.unread.length + report.notIndexable + report.tooDeep + (report.stopped === 'too_many' ? 1 : 0)
      return { files: files.map(({ relPath, diskPath, size, modifiedAt }) => ({ rel: relPath, onDisk: diskPath, size, modifiedAt })), unread: notListed }
    },
    async reachable() {
      const marker = await readMarker(root)
      return marker.state === 'ok' && marker.id === id
    },
    puttingBack: () => puttingBack(root, { isSealed: (folderName, sha256) => sealedIn(db, folderName, sha256), isEnquiry: (folderName) => enquiryHas(db, folderName) })
  }
}
