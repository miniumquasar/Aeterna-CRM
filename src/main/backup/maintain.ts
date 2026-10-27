/**
 * Keeping a backup folder tidy: a stored document no backup in the folder
 * lists any more is removed. If any backup file there can't be read with
 * this key, nothing is removed (it may need one of them); a document written
 * in the last day is left alone too (another PC may be mid-backup to the
 * same folder).
 */
import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BackupKeys } from './crypto'
import { headerIsGenuine, readBackupHeader, readIndex } from './file'
import { backupFilesIn, blobPath, blobsIn } from './store'

const DAY = 24 * 3_600_000

export interface CleanUp {
  removed: number
  kept: number
  /** Why nothing was removed, when that happened. */
  skipped: string | null
}

/** The stored documents every backup in the folder lists. Throws if a backup can't be read with this key. */
async function referencedBlobs(store: string, keys: BackupKeys): Promise<Set<string>> {
  const referenced = new Set<string>()
  for (const f of backupFilesIn(store)) {
    const path = join(store, f)
    const { header, dataStart } = await readBackupHeader(path)
    if (!headerIsGenuine(keys, header)) throw new Error(`${f} was made with a different key`)
    const index = await readIndex(path, keys, header, dataStart)
    for (const e of index.entries) if (e.blob) referenced.add(e.blob)
  }
  return referenced
}

export async function cleanUpStore(store: string, keys: BackupKeys, now = Date.now()): Promise<CleanUp> {
  let referenced: Set<string>
  try {
    referenced = await referencedBlobs(store, keys)
  } catch (err) {
    return { removed: 0, kept: 0, skipped: `${(err as Error).message}, so no stored documents were removed.` }
  }
  let removed = 0
  for (const name of blobsIn(store)) {
    if (referenced.has(name)) continue
    const p = blobPath(store, name)
    try {
      if (now - statSync(p).mtimeMs < DAY) continue
      rmSync(p, { force: true })
      removed++
    } catch {
      // Already gone.
    }
  }
  return { removed, kept: referenced.size, skipped: null }
}
