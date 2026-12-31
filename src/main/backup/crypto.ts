/**
 * Encryption for backups, on Node's built-in crypto (no OS keychain).
 *
 *   keys       derived with HKDF-SHA256 from the database key — the key on the
 *              recovery sheet — so a backup and that sheet are all a new PC needs:
 *                header   authenticates the backup file's header
 *                names    names stored documents without revealing their content
 *                content  one key per encrypted stream, from a random 16-byte salt
 *   streams    a document or the backup's list of documents is encrypted as
 *                salt (16) · chunk 0 · chunk 1 · …
 *              each chunk is up to 1 MiB of AES-256-GCM ciphertext and its 16-byte
 *              tag. The nonce is the chunk's number; the chunk's number, its
 *              purpose and whether it is the last are authenticated with it, so a
 *              chunk moved, removed, added or cut off is refused.
 *
 * Large documents are streamed a chunk at a time, never read whole.
 *
 * The same stream format keeps the documents folder encrypted at rest
 * (`documentKeys()`, purpose 'stored', GAP-SC-15, OD-13): one content key per
 * file, from its own random salt, under a key derived from the database key
 * with its own HKDF info, so a stored document's key is never a backup's.
 * Such a file starts with a fixed 16-byte mark before the salt, so an
 * encrypted file is told from a plain one left by an earlier version even
 * when it has been damaged.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'

export const CHUNK = 1024 * 1024
const SALT_BYTES = 16
const TAG_BYTES = 16
/** The mark a document encrypted at rest starts with (purpose 'stored' only). */
const STORED_MARK = Buffer.from('AETERNA-DOC-v1\n\0', 'latin1')
const lead = (purpose: Purpose): Buffer => (purpose === 'stored' ? STORED_MARK : Buffer.alloc(0))

/** What an encrypted stream holds; part of what each chunk is authenticated against. */
export type Purpose = 'document' | 'index' | 'stored'

export class BackupCryptoError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupCryptoError'
  }
}

/** What an encrypted stream needs: its content key, from the stream's salt. */
export interface ContentKeys {
  content: (salt: Buffer) => Buffer
}

export interface BackupKeys extends ContentKeys {
  header: Buffer
  names: Buffer
}

const derive = (databaseKey: Buffer, salt: Buffer | string, info: string): Buffer =>
  Buffer.from(hkdfSync('sha256', databaseKey, typeof salt === 'string' ? Buffer.from(salt) : salt, Buffer.from(info), 32))

/** The backup keys for a 64-hex database key. */
export function backupKeys(databaseKeyHex: string): BackupKeys {
  if (!/^[0-9a-f]{64}$/.test(databaseKeyHex)) throw new BackupCryptoError('Backups need the database’s key.')
  const ikm = Buffer.from(databaseKeyHex, 'hex')
  return {
    header: derive(ikm, 'aeterna-crm/backup', 'backup-header-v3'),
    names: derive(ikm, 'aeterna-crm/backup', 'backup-document-names-v3'),
    content: (salt) => derive(ikm, salt, 'backup-content-v3')
  }
}

/** The keys a stored document in the documents folder is encrypted with at rest, for a 64-hex database key. */
export function documentKeys(databaseKeyHex: string): ContentKeys {
  if (!/^[0-9a-f]{64}$/.test(databaseKeyHex)) throw new BackupCryptoError('Stored documents need the database’s key.')
  const ikm = Buffer.from(databaseKeyHex, 'hex')
  return { content: (salt) => derive(ikm, salt, 'stored-document-content-v1') }
}

/** A stored document's name in the backup folder: keyed, so it says nothing about the content. */
export const blobName = (keys: BackupKeys, sha256: string): string => createHmac('sha256', keys.names).update(sha256).digest('hex')

const nonce = (index: number): Buffer => {
  const n = Buffer.alloc(12)
  n.writeBigUInt64BE(BigInt(index), 4)
  return n
}

const aad = (purpose: Purpose, index: number, final: boolean): Buffer => {
  const b = Buffer.alloc(9)
  b.writeBigUInt64BE(BigInt(index), 0)
  b[8] = final ? 1 : 0
  return Buffer.concat([Buffer.from(`aeterna-backup:${purpose}:`), b])
}

function seal(key: Buffer, purpose: Purpose, index: number, final: boolean, plain: Buffer): Buffer {
  const cipher = createCipheriv('aes-256-gcm', key, nonce(index), { authTagLength: TAG_BYTES })
  cipher.setAAD(aad(purpose, index, final))
  return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
}

function unseal(key: Buffer, purpose: Purpose, index: number, final: boolean, sealed: Buffer): Buffer {
  if (sealed.length < TAG_BYTES) throw new BackupCryptoError('The encrypted data is cut short.')
  // The tag's length is fixed here, so a shorter one is refused rather than checked only as far as it goes.
  const decipher = createDecipheriv('aes-256-gcm', key, nonce(index), { authTagLength: TAG_BYTES })
  decipher.setAAD(aad(purpose, index, final))
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES))
  try {
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()])
  } catch {
    throw new BackupCryptoError('The encrypted data was changed or damaged, or this isn’t the key it was made with.')
  }
}

/** Encrypts a small buffer (the list of documents) in the stream format. */
export function sealBuffer(keys: ContentKeys, purpose: Purpose, plain: Buffer): Buffer {
  const salt = randomBytes(SALT_BYTES)
  const key = keys.content(salt)
  const parts: Buffer[] = [lead(purpose), salt]
  const count = Math.max(1, Math.ceil(plain.length / CHUNK))
  for (let i = 0; i < count; i++) parts.push(seal(key, purpose, i, i === count - 1, plain.subarray(i * CHUNK, (i + 1) * CHUNK)))
  return Buffer.concat(parts)
}

export function openBuffer(keys: ContentKeys, purpose: Purpose, sealed: Buffer): Buffer {
  const mark = lead(purpose)
  if (!sealed.subarray(0, mark.length).equals(mark)) throw new BackupCryptoError('This isn’t an encrypted document.')
  const data = sealed.subarray(mark.length)
  if (data.length < SALT_BYTES + TAG_BYTES) throw new BackupCryptoError('The encrypted data is cut short.')
  const key = keys.content(data.subarray(0, SALT_BYTES))
  const out: Buffer[] = []
  let offset = SALT_BYTES
  for (let i = 0; offset < data.length; i++) {
    const len = Math.min(CHUNK + TAG_BYTES, data.length - offset)
    out.push(unseal(key, purpose, i, offset + len === data.length, data.subarray(offset, offset + len)))
    offset += len
  }
  return Buffer.concat(out)
}

/** Reads until `size` bytes or the end of the file. */
export async function readChunk(fh: FileHandle, size = CHUNK): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(size)
  let filled = 0
  while (filled < size) {
    const { bytesRead } = await fh.read(buf, filled, size - filled, null)
    if (bytesRead === 0) break
    filled += bytesRead
  }
  return filled === size ? buf : buf.subarray(0, filled)
}

/** SHA-256 of a file, streamed. */
export async function hashFile(path: string): Promise<{ sha256: string; bytes: number }> {
  const fh = await open(path, 'r')
  const hash = createHash('sha256')
  let bytes = 0
  try {
    for (;;) {
      const chunk = await readChunk(fh)
      if (chunk.length === 0) break
      hash.update(chunk)
      bytes += chunk.length
      if (chunk.length < CHUNK) break
    }
  } finally {
    await fh.close()
  }
  return { sha256: hash.digest('hex'), bytes }
}

/** What is read a chunk at a time: a file by its path, or bytes the app holds itself and that never lie plain on the disk (a file of an email). */
async function sourceOf(source: string | Buffer): Promise<{ next: () => Promise<Buffer>; close: () => Promise<void> }> {
  if (typeof source !== 'string') {
    let at = 0
    return { next: () => Promise.resolve(source.subarray(at, (at += CHUNK))), close: () => Promise.resolve() }
  }
  const file = await open(source, 'r')
  return { next: () => readChunk(file), close: () => file.close() }
}

/**
 * Encrypts a file, or bytes, into `target` (which must not exist yet). Returns
 * the SHA-256 and size of what was read, so the caller can check the file
 * didn't change.
 */
export async function encryptFile(keys: ContentKeys, purpose: Purpose, source: string | Buffer, target: string): Promise<{ sha256: string; bytes: number }> {
  const src = await sourceOf(source)
  let out: FileHandle | null = null
  const hash = createHash('sha256')
  let bytes = 0
  try {
    out = await open(target, 'wx', 0o600)
    const salt = randomBytes(SALT_BYTES)
    const key = keys.content(salt)
    await out.write(Buffer.concat([lead(purpose), salt]))
    let current = await src.next()
    for (let i = 0; ; i++) {
      // Look one chunk ahead: the last chunk is marked as the last.
      const next = current.length === CHUNK ? await src.next() : Buffer.alloc(0)
      const final = next.length === 0
      hash.update(current)
      bytes += current.length
      await out.write(seal(key, purpose, i, final, current))
      if (final) break
      current = next
    }
    await out.sync()
  } finally {
    await src.close()
    await out?.close()
  }
  return { sha256: hash.digest('hex'), bytes }
}

/**
 * Decrypts an encrypted file chunk by chunk, handing each piece of plain text to
 * `sink` (write it somewhere, or null to only check it). Returns the SHA-256 and size.
 */
export async function decryptFile(
  keys: ContentKeys,
  purpose: Purpose,
  source: string,
  sink: ((plain: Buffer) => Promise<void> | void) | null
): Promise<{ sha256: string; bytes: number }> {
  const fh = await open(source, 'r')
  const hash = createHash('sha256')
  let bytes = 0
  try {
    const mark = lead(purpose)
    if (!(await readChunk(fh, mark.length)).equals(mark)) throw new BackupCryptoError('This isn’t an encrypted document.')
    const size = (await fh.stat()).size - mark.length
    if (size < SALT_BYTES + TAG_BYTES) throw new BackupCryptoError('The encrypted file is cut short.')
    const salt = await readChunk(fh, SALT_BYTES)
    const key = keys.content(salt)
    let remaining = size - SALT_BYTES
    for (let i = 0; remaining > 0; i++) {
      const len = Math.min(CHUNK + TAG_BYTES, remaining)
      const sealed = await readChunk(fh, len)
      if (sealed.length !== len) throw new BackupCryptoError('The encrypted file is cut short.')
      remaining -= len
      const plain = unseal(key, purpose, i, remaining === 0, sealed)
      hash.update(plain)
      bytes += plain.length
      if (sink) await sink(plain)
    }
  } finally {
    await fh.close()
  }
  return { sha256: hash.digest('hex'), bytes }
}

/**
 * Whether an encrypted file was made with these keys, from its first chunk
 * alone (a large document isn't read whole). False for another key's file,
 * or one too damaged to tell.
 */
export async function madeWith(keys: ContentKeys, purpose: Purpose, path: string): Promise<boolean> {
  const fh = await open(path, 'r')
  try {
    const mark = lead(purpose)
    if (!(await readChunk(fh, mark.length)).equals(mark)) return false
    const size = (await fh.stat()).size - mark.length
    if (size < SALT_BYTES + TAG_BYTES) return false
    const salt = await readChunk(fh, SALT_BYTES)
    const len = Math.min(CHUNK + TAG_BYTES, size - SALT_BYTES)
    const sealed = await readChunk(fh, len)
    if (sealed.length !== len) return false
    unseal(keys.content(salt), purpose, 0, len === size - SALT_BYTES, sealed)
    return true
  } catch {
    return false
  } finally {
    await fh.close()
  }
}

/** True when the file starts with the mark of a document encrypted at rest (whatever key, intact or not). */
export async function isStoredDocument(path: string): Promise<boolean> {
  const fh = await open(path, 'r')
  try {
    return (await readChunk(fh, STORED_MARK.length)).equals(STORED_MARK)
  } finally {
    await fh.close()
  }
}

/** JSON with object keys sorted, so the same header always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export const headerMac = (keys: BackupKeys, fields: object): string => createHmac('sha256', keys.header).update(canonicalJson(fields)).digest('hex')

export function macMatches(keys: BackupKeys, fields: object, mac: unknown): boolean {
  const expected = Buffer.from(headerMac(keys, fields), 'hex')
  const given = Buffer.from(typeof mac === 'string' ? mac : '', 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}
