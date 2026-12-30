/**
 * The README a backup folder carries (src/main/backup/store.ts): it says
 * what is in the folder, the client folders' files among it, and is written
 * again whenever it would say something else.
 */
import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ensureStore, README, readme } from '@main/backup/store'
import { cleanUp, scratch } from './helpers'

afterEach(cleanUp)

it('says what the folder holds, and is brought up to date without being written each time', () => {
  const store = scratch()
  const file = join(store, README)
  const words = (): string => readFileSync(file, 'utf8')
  ensureStore(store, '0123-ABCD')
  expect(words()).toBe(readme('0123-ABCD'))
  expect(words().replace(/\s+/g, ' ')).toContain('the lists of stored documents and of files in the client folders; the files themselves are in the "documents" folder')
  const before = new Date('2026-01-01T00:00:00Z')
  utimesSync(file, before, before)
  ensureStore(store, '0123-ABCD')
  expect(statSync(file).mtime).toEqual(before)
  // An earlier version's words, which name the same key, and then another key.
  writeFileSync(file, 'These backups need the database key with the fingerprint 0123-ABCD.')
  ensureStore(store, '0123-ABCD')
  expect(words()).toBe(readme('0123-ABCD'))
  ensureStore(store, '4567-EF01')
  expect(words()).toBe(readme('4567-EF01'))
})
