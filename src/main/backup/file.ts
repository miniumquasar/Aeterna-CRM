/**
 * The backup file.
 *
 *   AETBAK03 (8 bytes) · header length (4 bytes, big-endian) · header (JSON)
 *   · the database (as it was on disk: already encrypted with the key)
 *   · the list of stored documents, and of the client folders' files
 *     (encrypted, see crypto.ts)
 *
 * The header can be read without the key — when a backup was made, by which
 * version, how many clients and documents, and the fingerprint of the key it
 * needs (the one printed on the recovery sheet) — and is authenticated with
 * the key, so a changed header is refused once the key is given. The two
 * parts carry SHA-256 checksums in the header.
 *
 * The header also anchors the audit log (OD-12, GAP-SC-10): it holds the
 * chain's head (app_meta.audit_head, the newest entry's id and hash) as it
 * was in the database copied into the backup, so a restore can check that
 * the database it puts back still ends where it did when the backup was
 * made (anchoredHeadProblem()).
 *
 * The documents themselves are not in this file: they are kept once each, in
 * the "documents" folder beside it (store.ts), shared by every backup there.
 * So are the client folders' files (08 §5.6), when the practice keeps client
 * folders: the header says whether the backup holds them.
 */
import { createHash } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import type { BackupKind } from '@shared/contracts/backup'
import { AUDIT_HEAD_KEY } from '../access/audit'
import type { Db } from '../db/connection'
import { BackupCryptoError, canonicalJson, headerMac, macMatches, openBuffer, readChunk, sealBuffer, type BackupKeys } from './crypto'

export const MAGIC = Buffer.from('AETBAK03', 'ascii')
/** Backups from the earlier build of AETERNA CRM (the 5.0 line this build replaced), whose schema this version can't open. */
const EARLIER_MAGIC = Buffer.from('AETBAK02', 'ascii')
const PREFIX = MAGIC.length + 4
const MAX_HEADER = 64 * 1024

export interface BackupHeader {
  format: 'aeterna-crm-backup'
  version: 3
  createdAt: string
  appVersion: string
  /** The newest schema change in the database ('0301_backups'). */
  migration: string | null
  /** As printed under the key on the recovery sheet ('4415-DECD'). */
  keyFingerprint: string
  kind: BackupKind
  counts: { clients: number; users: number }
  documents: { listed: number; stored: number; bytes: number; missing: number }
  database: { bytes: number; sha256: string }
  index: { bytes: number; sha256: string }
  /**
   * The audit chain's head in the backed-up database at the moment of the
   * backup (null: it had none). Not in backups made before P2.47, which
   * restore without the check.
   */
  auditHead?: AuditAnchor | null
  /**
   * What the backup holds of the client folders (block 11B, 08 §5.6). Not in
   * a backup made before them, nor in one made while they are switched off.
   */
  clientFolders?: ClientFoldersHeld
  mac: string
}

/**
 * What a backup holds of the client folders' files. `included`: every file
 * that could be read, `missing` counting those that couldn't. `unreachable`:
 * their place couldn't be reached, so the backup was made without them.
 * `no_room`: the backup folder's drive hadn't room for them, so again
 * without them. `none`: the practice has chosen no place for them.
 */
export interface ClientFoldersHeld {
  state: 'none' | 'included' | 'unreachable' | 'no_room'
  listed: number
  stored: number
  bytes: number
  missing: number
}

/** The newest audit entry's id and hash, as app_meta.audit_head holds them. */
export interface AuditAnchor {
  id: number
  hash: string
}

const isAnchor = (v: unknown): v is AuditAnchor => {
  const a = v as Partial<AuditAnchor> | null
  return !!a && typeof a === 'object' && Number.isSafeInteger(a.id) && (a.id as number) > 0 && typeof a.hash === 'string' && /^[0-9a-f]{64}$/.test(a.hash)
}

/** The audit chain's head recorded in a database (null: none, or not readable as one). */
export function auditHeadIn(db: Db): AuditAnchor | null {
  const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_HEAD_KEY) as { value: string } | undefined
  if (!row) return null
  try {
    const v = JSON.parse(row.value) as unknown
    return isAnchor(v) ? { id: v.id, hash: v.hash } : null
  } catch {
    return null
  }
}

/**
 * Why a database taken from a backup doesn't match the audit head the
 * backup's header anchors, in words for the screen; null when it matches or
 * the backup anchors none (made before P2.47). Check the header is genuine
 * first (headerIsGenuine), or the anchor proves nothing.
 */
export function anchoredHeadProblem(header: BackupHeader, head: AuditAnchor | null): string | null {
  if (header.auditHead === undefined) return null
  const anchored = header.auditHead
  if (anchored === null && head === null) return null
  if (anchored !== null && head !== null && anchored.id === head.id && anchored.hash === head.hash) return null
  return 'The audit log in this backup’s database doesn’t end where it did when the backup was made, so it has been changed since and isn’t trusted. Try another backup.'
}

export interface IndexEntry {
  /** Where the file sits inside the documents folder, or inside the client folders' place, with forward slashes ('CL0001/letter.pdf'). */
  rel: string
  size?: number
  sha256?: string
  blob?: string
  /** For a file in the client folders: when its content last changed, as an instant, so that one put back has its own date. */
  modified?: string
  /** Why the file isn't in the backup. */
  missing?: 'unreadable'
}

export interface BackupIndex {
  version: 1
  entries: IndexEntry[]
  /** The client folders' files, by their place inside the folder they are kept in; absent when the backup holds none. */
  folders?: IndexEntry[]
}

/** The names of every file in the backup folder a list needs: the documents' and the client folders'. */
export function blobsNeeded(index: BackupIndex): string[] {
  return [...index.entries, ...(index.folders ?? [])].flatMap((e) => (e.blob ? [e.blob] : []))
}

export class BackupFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupFileError'
  }
}

const hashOf = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

/** The fields the MAC covers: everything in the header but the MAC. */
const macFields = (h: BackupHeader): Omit<BackupHeader, 'mac'> => {
  const { mac: _mac, ...rest } = h
  return rest
}

export function sealIndex(keys: BackupKeys, index: BackupIndex): Buffer {
  return sealBuffer(keys, 'index', Buffer.from(JSON.stringify(index), 'utf8'))
}

async function readAt(fh: FileHandle, length: number, position: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length)
  let filled = 0
  while (filled < length) {
    const { bytesRead } = await fh.read(buf, filled, length - filled, position + filled)
    if (bytesRead === 0) break
    filled += bytesRead
  }
  return buf.subarray(0, filled)
}

/**
 * Writes header, database and document list to `target` (which must not
 * exist). The database copy is hashed first, then copied, and hashed again on
 * the way, so a copy that changed in between is refused.
 */
export async function writeBackupFile(
  target: string,
  keys: BackupKeys,
  fields: Omit<BackupHeader, 'mac' | 'database' | 'index' | 'format' | 'version'>,
  databaseCopy: string,
  sealedIndex: Buffer
): Promise<BackupHeader> {
  const db = await open(databaseCopy, 'r')
  let out: FileHandle | null = null
  try {
    const size = (await db.stat()).size
    const first = createHash('sha256')
    for (let pos = 0; pos < size; ) {
      const chunk = await readAt(db, Math.min(1024 * 1024, size - pos), pos)
      if (chunk.length === 0) break
      first.update(chunk)
      pos += chunk.length
    }
    const dbSha = first.digest('hex')
    const unsigned = {
      format: 'aeterna-crm-backup' as const,
      version: 3 as const,
      ...fields,
      database: { bytes: size, sha256: dbSha },
      index: { bytes: sealedIndex.length, sha256: hashOf(sealedIndex) }
    }
    const header: BackupHeader = { ...unsigned, mac: headerMac(keys, unsigned) }
    const json = Buffer.from(canonicalJson(header), 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(json.length)

    out = await open(target, 'wx', 0o600)
    await out.write(Buffer.concat([MAGIC, len, json]))
    const second = createHash('sha256')
    let copied = 0
    for (let pos = 0; pos < size; ) {
      const piece = await readAt(db, Math.min(1024 * 1024, size - pos), pos)
      if (piece.length === 0) break
      second.update(piece)
      await out.write(piece)
      pos += piece.length
      copied += piece.length
    }
    if (copied !== size || second.digest('hex') !== dbSha) throw new BackupFileError('The database copy changed while it was being written into the backup.')
    await out.write(sealedIndex)
    await out.sync()
    return header
  } finally {
    await db.close()
    await out?.close()
  }
}

/** Reads and checks the header. Needs no key; the MAC is checked by headerIsGenuine. */
export async function readBackupHeader(path: string): Promise<{ header: BackupHeader; dataStart: number; fileSize: number }> {
  const fh = await open(path, 'r')
  try {
    const fileSize = (await fh.stat()).size
    const prefix = await readChunk(fh, PREFIX)
    if (prefix.length >= EARLIER_MAGIC.length && prefix.subarray(0, EARLIER_MAGIC.length).equals(EARLIER_MAGIC)) {
      throw new BackupFileError('This backup was made by the earlier build of AETERNA CRM, which this one replaced, and can’t be restored here. To bring that data in, import the master client workbook in Settings → Import.')
    }
    if (prefix.length < PREFIX || !prefix.subarray(0, MAGIC.length).equals(MAGIC)) throw new BackupFileError('This isn’t an AETERNA CRM backup file.')
    const length = prefix.readUInt32BE(MAGIC.length)
    if (length <= 2 || length > MAX_HEADER) throw new BackupFileError('The backup file’s header is damaged.')
    const raw = await readChunk(fh, length)
    let header: BackupHeader
    try {
      header = JSON.parse(raw.toString('utf8')) as BackupHeader
    } catch {
      throw new BackupFileError('The backup file’s header is damaged.')
    }
    if (header?.format !== 'aeterna-crm-backup') throw new BackupFileError('This isn’t an AETERNA CRM backup file.')
    if (header.version !== 3) throw new BackupFileError('This backup was made by a newer version of AETERNA CRM. Install the latest version, then restore it.')
    if (header.auditHead !== undefined && header.auditHead !== null && !isAnchor(header.auditHead)) throw new BackupFileError('The backup file’s header is damaged.')
    const dataStart = PREFIX + length
    const dbBytes = Number(header.database?.bytes)
    const indexBytes = Number(header.index?.bytes)
    if (!Number.isSafeInteger(dbBytes) || !Number.isSafeInteger(indexBytes) || dbBytes <= 0 || indexBytes <= 0) {
      throw new BackupFileError('The backup file’s header is damaged.')
    }
    if (dataStart + dbBytes + indexBytes !== fileSize) {
      throw new BackupFileError(
        dataStart + dbBytes + indexBytes > fileSize
          ? 'The backup file is incomplete: it is shorter than its header says. It may not have finished copying.'
          : 'The backup file has extra data after its end, so it isn’t trusted.'
      )
    }
    return { header, dataStart, fileSize }
  } finally {
    await fh.close()
  }
}

/** True when the header was made with this key and hasn't been changed. */
export const headerIsGenuine = (keys: BackupKeys, header: BackupHeader): boolean => macMatches(keys, macFields(header), header.mac)

/** Copies the database out of the backup, checking its checksum. */
export async function extractDatabase(path: string, header: BackupHeader, dataStart: number, target: string): Promise<void> {
  const src = await open(path, 'r')
  let out: FileHandle | null = null
  try {
    out = await open(target, 'w', 0o600)
    const hash = createHash('sha256')
    let pos = dataStart
    const end = dataStart + header.database.bytes
    while (pos < end) {
      const piece = await readAt(src, Math.min(1024 * 1024, end - pos), pos)
      if (piece.length === 0) throw new BackupFileError('The backup file is cut short.')
      hash.update(piece)
      await out.write(piece)
      pos += piece.length
    }
    await out.sync()
    if (hash.digest('hex') !== header.database.sha256) throw new BackupFileError('The database in this backup is damaged (its checksum doesn’t match).')
  } finally {
    await src.close()
    await out?.close()
  }
}

/** The list of documents in the backup (needs the key). */
export async function readIndex(path: string, keys: BackupKeys, header: BackupHeader, dataStart: number): Promise<BackupIndex> {
  const fh = await open(path, 'r')
  try {
    const sealed = await readAt(fh, header.index.bytes, dataStart + header.database.bytes)
    if (sealed.length !== header.index.bytes || hashOf(sealed) !== header.index.sha256) {
      throw new BackupFileError('The list of documents in this backup is damaged (its checksum doesn’t match).')
    }
    let index: BackupIndex
    try {
      index = JSON.parse(openBuffer(keys, 'index', sealed).toString('utf8')) as BackupIndex
    } catch (err) {
      if (err instanceof BackupCryptoError) throw new BackupFileError('The list of documents in this backup can’t be opened with this key.')
      throw new BackupFileError('The list of documents in this backup is damaged.')
    }
    if (index?.version !== 1 || !Array.isArray(index.entries) || (index.folders !== undefined && !Array.isArray(index.folders))) throw new BackupFileError('The list of documents in this backup is damaged.')
    return index
  } finally {
    await fh.close()
  }
}

/** The parts of a relative path from a backup's list, or null if it could leave the documents folder. */
export function safeParts(rel: unknown): string[] | null {
  if (typeof rel !== 'string' || !rel || rel.length > 1024) return null
  const parts = rel.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..' || /[\\:\0]/.test(p))) return null
  return parts
}
