/**
 * Keeping a backup folder tidy: a stored document, or a client folder's
 * file, that no backup in the folder lists any more is removed. If a backup file there can't be read at all,
 * or one made with this key can't be read with it, nothing is removed (it
 * may need one of them); a document written in the last day is left alone
 * too (another PC may be mid-backup to the same folder).
 *
 * A backup made with another key (the app's own folder keeps those made
 * before a restore changed the key) can't be read here, but it can only need
 * documents stored with its own key: while one is in the folder, only a
 * document stored with this key is ever removed, so it stays whole.
 */
import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { madeWith, type BackupKeys } from './crypto'
import { blobsNeeded, headerIsGenuine, readBackupHeader, readIndex } from './file'
import { backupFilesIn, blobPath, blobsIn } from './store'

const DAY = 24 * 3_600_000

export interface CleanUp {
  removed: number
  kept: number
  /** Why nothing was removed, when that happened. */
  skipped: string | null
}

/**
 * What every backup in the folder made with this key lists as stored there,
 * and whether any backup there was made with another. Throws if a backup
 * can't be read with this key.
 */
async function referencedBlobs(store: string, keys: BackupKeys, fingerprint: string): Promise<{ referenced: Set<string>; otherKeys: boolean }> {
  const referenced = new Set<string>()
  let otherKeys = false
  for (const f of backupFilesIn(store)) {
    const path = join(store, f)
    const { header, dataStart } = await readBackupHeader(path)
    if (header.keyFingerprint !== fingerprint) {
      otherKeys = true
      continue
    }
    if (!headerIsGenuine(keys, header)) throw new Error(`${f} can’t be read with this key`)
    for (const name of blobsNeeded(await readIndex(path, keys, header, dataStart))) referenced.add(name)
  }
  return { referenced, otherKeys }
}

export async function cleanUpStore(store: string, keys: BackupKeys, fingerprint: string, now = Date.now()): Promise<CleanUp> {
  let found: { referenced: Set<string>; otherKeys: boolean }
  try {
    found = await referencedBlobs(store, keys, fingerprint)
  } catch (err) {
    return { removed: 0, kept: 0, skipped: `${(err as Error).message}, so no stored documents were removed.` }
  }
  const { referenced, otherKeys } = found
  let removed = 0
  for (const name of blobsIn(store)) {
    if (referenced.has(name)) continue
    const p = blobPath(store, name)
    try {
      if (now - statSync(p).mtimeMs < DAY) continue
      if (otherKeys && !(await madeWith(keys, 'document', p))) continue
      rmSync(p, { force: true })
      removed++
    } catch {
      // Already gone.
    }
  }
  return { removed, kept: referenced.size, skipped: null }
}
