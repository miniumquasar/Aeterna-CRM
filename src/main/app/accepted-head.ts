/**
 * Older data refused on a shared network folder (07 §58.3, §62 row 10,
 * §55.2; P9.53). The NAS's administrator, and anything that can write to the
 * share, can put an older file in place of the database. So each PC keeps,
 * in its own PC folder, the newest audit entry it has accepted from that
 * folder, and refuses a database whose chain no longer holds it.
 *
 *   <pcFolder>/keys/accepted-<dataRootDigest>.json
 *     { "version": 1, "id": 42, "hash": "<64 hex>", "at": "…" }
 *
 * The file sits beside the folder's database key and audit key and is named
 * by the same digest of the root's real path (dataRootDigest(), P9.46), so a
 * mapped drive and its share's UNC path name the same record. It is written
 * whole under a temporary name, flushed, then renamed into place.
 *
 * Start-up step 3 (src/main/index.ts), for a network root with the
 * networkFolders switch on only:
 *   - right after the database opens, before the pre-upgrade copy and the
 *     migrations, checkAcceptedHead() reads the record. With none (this PC's
 *     first start on that folder) the check passes; with one, a database
 *     whose `audit_log` has no row with that id and that hash is refused
 *     with §58.3's words (OlderDataError, a plain error, so the error window
 *     shows them). The check only reads: nothing in the folder is written or
 *     renamed, and the record is left as it was;
 *   - once step 3 has finished, recordAcceptedHead() records the newest
 *     entry, and it does so again at quit, before the lease is let go.
 * A record is only ever moved along the chain it names: a database that
 * doesn't hold it never replaces it. An empty log records nothing.
 *
 * A record that can't be read (damaged, or from a newer version) is reported
 * as `unreadable` and the check passes: the file is in this PC's own folder,
 * which the share's administrator can't reach, and it is written again once
 * step 3 has finished. For a local root, or with the switch off, nothing here
 * is called, and no record is read or written.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Db } from '../db/connection'
import { writeFileAtomic } from '../system/atomic-write'
import { PlainError } from './plain-error'
import { dataRootDigest, PC_KEYS_FOLDER, type RootProbe } from './paths'

/** §58.3's words, shown by the error window when an older copy is refused. */
export const OLDER_DATA_REFUSED = 'This PC has seen newer data than the folder now holds. Someone may have put an older copy in its place. Nothing has been changed.'

/** A database older than the newest entry this PC has accepted from the folder. */
export class OlderDataError extends PlainError {
  /** The record the database doesn't hold. */
  readonly accepted: AcceptedHead

  constructor(accepted: AcceptedHead) {
    super(OLDER_DATA_REFUSED)
    this.name = 'OlderDataError'
    this.accepted = accepted
  }
}

/** The record's contents: the newest audit entry this PC has accepted, and when it was recorded. */
export interface AcceptedHead {
  version: 1
  id: number
  hash: string
  at: string
}

/** An audit entry, as the record names it. */
export interface AuditEntryRef {
  id: number
  hash: string
}

/**
 * What the check found: no record (this PC's first start on the folder), a
 * record that can't be read, or a record the database holds.
 */
export type AcceptedHeadCheck = { state: 'first_start' } | { state: 'unreadable' } | { state: 'holds'; accepted: AcceptedHead }

/** What recording did: wrote the newest entry, or wrote nothing, with why. */
export type AcceptedHeadRecord =
  | { state: 'recorded'; head: AcceptedHead }
  /** The log is empty (or there is none yet): nothing to record. */
  | { state: 'empty_log' }
  /** The database doesn't hold the entry already recorded, so the record is kept. */
  | { state: 'kept'; accepted: AcceptedHead }

const HASH = /^[0-9a-f]{64}$/

/**
 * A network root's record, with the networkFolders switch on (07 §58.3): in
 * this PC's folder, beside the root's database key and audit key, named by the
 * same digest of the root's real path (dataRootDigest(), P9.46).
 */
export function acceptedHeadFile(pcFolder: string, root: string, probe?: RootProbe): string {
  if (!pcFolder.trim()) throw new Error('The newest data this PC has accepted from a network folder is recorded in this PC’s folder, and no PC folder was given.')
  return join(pcFolder, PC_KEYS_FOLDER, `accepted-${dataRootDigest(root, probe)}.json`)
}

/** The record, null when there is none; throws when one is there but can't be read. */
export function readAcceptedHead(file: string): AcceptedHead | null {
  if (!existsSync(file)) return null
  const v = JSON.parse(readFileSync(file, 'utf8')) as Partial<AcceptedHead> | null
  if (!v || v.version !== 1 || !Number.isInteger(v.id) || (v.id ?? 0) <= 0 || typeof v.hash !== 'string' || !HASH.test(v.hash) || typeof v.at !== 'string') {
    throw new Error(`The record of the newest data this PC has accepted (${file}) isn’t in the expected form.`)
  }
  return { version: 1, id: v.id as number, hash: v.hash, at: v.at }
}

function hasAuditLog(db: Db): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'").get() !== undefined
}

/** True when the database's `audit_log` has a row with that id and that hash; false without the table. */
export function holdsAuditEntry(db: Db, entry: AuditEntryRef): boolean {
  if (!hasAuditLog(db)) return false
  return db.prepare('SELECT 1 FROM audit_log WHERE id = ? AND hash = ?').get(entry.id, entry.hash) !== undefined
}

/** The newest entry of the database's `audit_log`, null for an empty log or none. */
export function newestAuditEntry(db: Db): AuditEntryRef | null {
  if (!hasAuditLog(db)) return null
  const row = db.prepare('SELECT id, hash FROM audit_log ORDER BY id DESC LIMIT 1').get() as AuditEntryRef | undefined
  return row ? { id: row.id, hash: row.hash } : null
}

/**
 * Start-up step 3's check, right after the database opens: throws
 * OlderDataError when the record names an entry the database doesn't hold.
 * It only reads, the database and the record alike.
 */
export function checkAcceptedHead(db: Db, file: string): AcceptedHeadCheck {
  let accepted: AcceptedHead | null
  try {
    accepted = readAcceptedHead(file)
  } catch {
    return { state: 'unreadable' }
  }
  if (!accepted) return { state: 'first_start' }
  if (!holdsAuditEntry(db, accepted)) throw new OlderDataError(accepted)
  return { state: 'holds', accepted }
}

/**
 * Records the database's newest audit entry as the newest this PC has
 * accepted, through a temporary name and a rename. Nothing is written for an
 * empty log, or when the database doesn't hold the entry already recorded.
 */
export function recordAcceptedHead(db: Db, file: string, now: Date): AcceptedHeadRecord {
  let accepted: AcceptedHead | null = null
  try {
    accepted = readAcceptedHead(file)
  } catch {
    // An unreadable record is replaced by the newest entry (the check passed it).
  }
  if (accepted && !holdsAuditEntry(db, accepted)) return { state: 'kept', accepted }
  const newest = newestAuditEntry(db)
  if (!newest) return { state: 'empty_log' }
  const head: AcceptedHead = { version: 1, id: newest.id, hash: newest.hash, at: now.toISOString() }
  mkdirSync(dirname(file), { recursive: true })
  writeFileAtomic(file, `${JSON.stringify(head, null, 2)}\n`, { mode: 0o600 })
  return { state: 'recorded', head }
}
