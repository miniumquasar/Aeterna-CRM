/**
 * Preparing a restore on a drive that fills up as a document is written: the
 * restore stops and says the drive is full, and doesn't call the backup's
 * document damaged. Nothing is left waiting. Real files in scratch folders,
 * with one made-up refusal from the drive.
 */
import type * as FsPromises from 'node:fs/promises'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { makeBackup } from '@main/backup/create'
import { restoreMarkerPath, stageRestore, STAGING } from '@main/backup/restore'
import { namedFor } from '@main/backup/store'
import { actorFor } from '../../helpers/db'
import { cleanUp, KEY, practice, scratch } from './helpers'

/** The code a write to a prepared document fails with, or none. */
const drive = vi.hoisted(() => ({ refuses: '' }))
vi.mock('node:fs/promises', async (actual) => {
  const real = await actual<typeof FsPromises>()
  const open = async (...given: Parameters<typeof real.open>): Promise<FsPromises.FileHandle> => {
    const handle = await real.open(...given)
    if (drive.refuses && String(given[0]).endsWith('engagement.pdf') && given[1] === 'w') handle.write = () => Promise.reject(Object.assign(new Error('made up'), { code: drive.refuses }))
    return handle
  }
  return { ...real, open }
})
afterEach(() => {
  drive.refuses = ''
  cleanUp()
})

it.each([
  ['ENOSPC', 'There isn’t enough space on this PC’s drive to prepare the restore. Free some space and try again.'],
  ['EIO', 'The backup couldn’t be prepared for restoring. Nothing was changed.']
])('a write refused with %s stops the restore in its own words', async (code, words) => {
  const p = practice()
  const document = p.addDocument('CL0001/engagement.pdf', 'a stored document')
  const now = new Date('2026-12-27T09:00:00Z')
  const actor = actorFor('partner')
  const made = await makeBackup(
    { db: p.db, dbPath: p.paths.database, docsDir: p.paths.documents, workDir: join(p.paths.root, 'backup-work'), databaseKey: KEY, appVersion: '1.0.0-test', fileName: namedFor('Alder & Birch LLP'), now: () => now },
    scratch(),
    { kind: 'manual', actor, note: null }
  )
  rmSync(document)
  const stage = () => stageRestore(made.path, KEY, { dataDir: p.paths.root, docsDir: p.paths.documents, writeKey: false, actor, now })
  drive.refuses = code
  await expect(stage()).rejects.toThrow(words)
  expect(existsSync(restoreMarkerPath(p.paths.root))).toBe(false)
  expect(existsSync(join(p.paths.root, STAGING))).toBe(false)
  drive.refuses = ''
  await expect(stage()).resolves.toMatchObject({ documents: { toRestore: 1, damaged: 0 }, warnings: [] })
})
