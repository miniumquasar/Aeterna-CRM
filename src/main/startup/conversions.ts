/**
 * Start-up step 4: one-time conversion of values sealed under an older
 * scheme. This build started with field-crypto v1, so there is no older
 * database value to convert; a later change of scheme adds its conversion to
 * the list, and each runs once, recorded in app_meta, with anything unreadable
 * listed for re-entry rather than dropped.
 *
 * The one file conversion (P2.49, GAP-SC-15, OD-13): documents stored as plain
 * files before P2.48 are encrypted at rest, once. Each file is encrypted under
 * a working name beside it, read back and checked against the original, made
 * durable, then renamed over the plain file, so a crash leaves either the
 * plain file or the encrypted one, never part of either. Each converted
 * document is recorded in app_meta as it goes, and an encrypted file is known
 * by its mark, so a run cut off part-way resumes where it stopped. A file
 * that can't be converted stays plain (it still opens) and is listed in the
 * log; the conversion is then tried again at the next start.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Logger } from '../app/logger'
import { decryptFile, documentKeys, encryptFile, hashFile, isStoredDocument, type ContentKeys } from '../backup/crypto'
import { backupEnvironment } from '../backup/environment'
import type { Db } from '../db/connection'
import { absolutePath, isInside } from '../records/comms/documents'
import { removeWithRetry, renameWithRetry } from '../system/atomic-write'

export interface Conversion {
  /** Recorded in app_meta as conversion:<id> once done. */
  id: string
  /** Returns how many values it converted. */
  run(db: Db, log: Logger): number
}

export const CONVERSIONS: readonly Conversion[] = []

const done = (db: Db, key: string): boolean => !!db.prepare('SELECT 1 FROM app_meta WHERE key = ?').get(key)
const record = (db: Db, key: string, value: unknown): void => {
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value))
}

export function runConversions(db: Db, log: Logger, conversions: readonly Conversion[] = CONVERSIONS): string[] {
  const ran: string[] = []
  for (const c of conversions) {
    const key = `conversion:${c.id}`
    if (done(db, key)) continue
    db.transaction(() => {
      const n = c.run(db, log)
      record(db, key, { converted: n, at: new Date().toISOString() })
      log.info(`Conversion ${c.id}: ${n} value(s) converted.`)
    })()
    ran.push(c.id)
  }
  if (!ran.length) log.info('No older sealed values to convert.')
  return ran
}

// ── Documents stored plain before P2.48 ─────────────────────────────────────

export const STORED_DOCUMENTS_CONVERSION = 'stored-documents-at-rest-v1'
const DONE_KEY = `conversion:${STORED_DOCUMENTS_CONVERSION}`
/** The documents converted so far by a run not yet finished: `{ ids: number[] }`. */
const PROGRESS_KEY = `${DONE_KEY}:progress`

export interface StoredDocumentsDeps {
  /** The data folder's documents folder. */
  documentsDir: string
  /** The database key, 64 hex. */
  databaseKey: string
  now?: () => Date
}

export interface StoredDocumentsResult {
  /** False when it had already run to the end at an earlier start. */
  ran: boolean
  converted: number
  /** Already encrypted (stored since P2.48, or converted before a crash). */
  alreadyEncrypted: number
  /** Not in the documents folder (moved or deleted outside the app); nothing to convert. */
  missing: number
  /** Couldn't be converted; still plain, tried again at the next start. */
  failed: { id: number; relPath: string; reason: string }[]
}

const workingName = (target: string): string => join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.partial`)

/** Encrypts one plain file in place, atomically: the plain file stays until the checked, durable encrypted one replaces it. */
async function encryptInPlace(keys: ContentKeys, path: string): Promise<void> {
  const before = await hashFile(path)
  const working = workingName(path)
  try {
    const written = await encryptFile(keys, 'stored', path, working)
    const check = await decryptFile(keys, 'stored', working, null)
    if (written.sha256 !== before.sha256 || check.sha256 !== before.sha256 || check.bytes !== before.bytes) {
      throw new Error('the file changed while it was being encrypted, or the encrypted copy didn’t read back the same')
    }
    const fh = await open(working, 'r+')
    try {
      await fh.datasync()
    } finally {
      await fh.close()
    }
    renameWithRetry(working, path)
  } catch (err) {
    try {
      removeWithRetry(working)
    } catch {
      /* never written */
    }
    throw err
  }
}

/**
 * Encrypts every document still stored as a plain file, once (P2.49). Runs
 * to the end at most once per installation, recorded as
 * conversion:stored-documents-at-rest-v1; until then each converted document
 * is recorded as it goes, so a run cut off part-way resumes.
 */
export async function convertStoredDocuments(db: Db, log: Logger, deps: StoredDocumentsDeps): Promise<StoredDocumentsResult> {
  const result: StoredDocumentsResult = { ran: false, converted: 0, alreadyEncrypted: 0, missing: 0, failed: [] }
  if (done(db, DONE_KEY)) return result
  result.ran = true
  const keys = documentKeys(deps.databaseKey)
  const progressRow = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(PROGRESS_KEY) as { value: string } | undefined
  const recorded = new Set<number>(progressRow ? ((JSON.parse(progressRow.value) as { ids?: number[] }).ids ?? []) : [])
  const rows = db.prepare('SELECT id, rel_path FROM documents ORDER BY id').all() as { id: number; rel_path: string }[]
  for (const row of rows) {
    const path = absolutePath(deps.documentsDir, row.rel_path)
    try {
      if (!isInside(deps.documentsDir, path)) throw new Error('its stored path is outside the documents folder')
      if (!existsSync(path)) {
        result.missing += 1
        continue
      }
      if (!lstatSync(path).isFile()) throw new Error('it isn’t an ordinary file')
      if (await isStoredDocument(path)) {
        result.alreadyEncrypted += 1
        continue
      }
      if (recorded.has(row.id)) throw new Error('it was converted before, but is a plain file again')
      await encryptInPlace(keys, path)
      recorded.add(row.id)
      record(db, PROGRESS_KEY, { ids: [...recorded].sort((a, b) => a - b) })
      result.converted += 1
    } catch (err) {
      result.failed.push({ id: row.id, relPath: row.rel_path, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  const at = (deps.now ?? (() => new Date()))().toISOString()
  if (result.failed.length) {
    for (const f of result.failed) log.warn(`Document ${f.id} (${f.relPath}) is still stored unencrypted: ${f.reason}. It opens as before; converting it is tried again at the next start.`)
  } else {
    db.transaction(() => {
      record(db, DONE_KEY, { converted: recorded.size, missing: result.missing, at })
      db.prepare('DELETE FROM app_meta WHERE key = ?').run(PROGRESS_KEY)
    })()
  }
  log.info(`Conversion ${STORED_DOCUMENTS_CONVERSION}: ${result.converted} document(s) encrypted, ${result.alreadyEncrypted} already encrypted, ${result.missing} missing, ${result.failed.length} left to try again.`)
  return result
}

/** Step 4's call: the documents folder and key from the open database's environment; nothing to do for one held in memory. */
export async function convertStoredDocumentsAtStart(db: Db, log: Logger): Promise<StoredDocumentsResult | null> {
  if (done(db, DONE_KEY)) return null
  const env = backupEnvironment(db)
  if (!env.ok) {
    if (db.name && db.name !== ':memory:') log.warn(`Documents stored before encryption at rest weren’t converted this time: ${env.reason}`)
    return null
  }
  return convertStoredDocuments(db, log, { documentsDir: env.env.docsDir, databaseKey: env.env.key })
}
