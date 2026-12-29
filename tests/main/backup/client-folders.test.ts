/**
 * The client folders' files in a backup's own list (block 11B; 08 §5.6): read
 * back as they were written, counted among what the backup folder must hold,
 * and kept by the tidy. Real files in scratch folders; names and content are
 * made up.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backupKeys } from '@main/backup/crypto'
import { blobsNeeded, readBackupHeader, readIndex, sealIndex, writeBackupFile, type BackupIndex } from '@main/backup/file'
import { cleanUpStore } from '@main/backup/maintain'
import { blobPath, blobsIn } from '@main/backup/store'
import { keyFingerprint } from '@main/security/recovery-sheet'
import { cleanUp, KEY, scratch } from './helpers'

afterEach(cleanUp)

const keys = backupKeys(KEY)
const NOW = new Date('2026-12-27T09:00:00Z')
const listOf = async (path: string): Promise<BackupIndex> => {
  const { header, dataStart } = await readBackupHeader(path)
  return readIndex(path, keys, header, dataStart)
}

const LETTER = 'CL0001 Made Up Trading Ltd/General/Letter.pdf'

describe('a backup’s list of client-folder files', () => {
  /** A backup file written with this list, and nothing else worth reading. */
  const written = async (index: unknown, store = scratch()): Promise<string> => {
    const database = join(store, 'made-up.db')
    writeFileSync(database, 'not a database, and never opened')
    const path = join(store, 'A backup.aeterna')
    const none = { counts: { clients: 0, users: 0 }, documents: { listed: 0, stored: 0, bytes: 0, missing: 0 } }
    const fields = { createdAt: NOW.toISOString(), appVersion: '1', migration: null, keyFingerprint: keyFingerprint(KEY), kind: 'manual' as const, ...none }
    await writeBackupFile(path, keys, fields, database, sealIndex(keys, index as BackupIndex))
    return path
  }

  it('is read back as it was written, and absent from a backup made without them', async () => {
    const folders = [{ rel: LETTER, size: 3, sha256: 'a'.repeat(64), blob: 'b'.repeat(64) }]
    expect(await listOf(await written({ version: 1, entries: [], folders }))).toEqual({ version: 1, entries: [], folders })
    expect((await listOf(await written({ version: 1, entries: [] }))).folders).toBeUndefined()
    await expect(written({ version: 1, entries: [], folders: 'none' }).then(listOf)).rejects.toThrow('The list of documents in this backup is damaged.')
  })

  it('counts among what the backup folder must hold, with the documents', () => {
    const entry = (rel: string, blob?: string) => ({ rel, ...(blob ? { blob } : { missing: 'unreadable' as const }) })
    expect(blobsNeeded({ version: 1, entries: [entry('a', 'A'), entry('b')], folders: [entry('c', 'C'), entry('d'), entry('e', 'A')] })).toEqual(['A', 'C', 'A'])
    expect(blobsNeeded({ version: 1, entries: [entry('a', 'A')] })).toEqual(['A'])
  })

  it('keeps what it names through the tidy, and lets go what no backup names', async () => {
    const store = scratch()
    const [aDocument, aFile, unnamed] = ['a', 'b', 'c'].map((letter) => letter.repeat(64))
    for (const blob of [aDocument, aFile, unnamed]) {
      mkdirSync(dirname(blobPath(store, blob)), { recursive: true })
      writeFileSync(blobPath(store, blob), 'made up')
    }
    const path = await written({ version: 1, entries: [{ rel: 'a.pdf', blob: aDocument }], folders: [{ rel: LETTER, blob: aFile }] }, store)
    const later = Date.now() + 3 * 86_400_000
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), later)).toEqual({ removed: 1, kept: 2, skipped: null })
    expect(blobsIn(store).sort()).toEqual([aDocument, aFile])
    rmSync(path)
    expect(await cleanUpStore(store, keys, keyFingerprint(KEY), later)).toMatchObject({ removed: 2 })
  })
})
