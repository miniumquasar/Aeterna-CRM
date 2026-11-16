/**
 * The PC's identity (07 §56.2, OD-107): a random id and an Ed25519 key pair,
 * one per PC and per Windows or Mac account, kept in the PC folder
 * (src/main/app/pc-folder.ts) as `pc-identity.json`:
 *
 *   { "version": 1, "id": "<26 base32>", "publicKey": "<base64url>",
 *     "wrappedPrivateKey": "<base64>", "createdAt": "…" }
 *
 * `id` is 16 random bytes in Crockford's base 32 (26 characters, no I, L, O
 * or U). `publicKey` is the key pair's raw public half in base64url, as the
 * licence keys are written (src/main/licence/ed25519.ts). The private half,
 * in PKCS #8, is sealed by the key protector passed in (`osKeyProtector()`
 * in production, as the audit key is), so it opens only for this account on
 * this PC, and it is never held anywhere but this file and memory.
 *
 * The identity never travels: never on a share (a PC folder that
 * `dataRootKind` calls `network` is refused, with nothing written), never in
 * a backup (backups hold only the database and the documents), and it is
 * not HMRC's device id, which stays as it is
 * (src/main/integrations/hmrc/platform.ts).
 *
 *   What `loadPcIdentity` finds                    Result
 *   A PC folder on a network share                 refused (network-folder), nothing written
 *   No key store (Linux `basic_text`)              no_key_store, nothing written
 *   No file                                        a new identity: ready, created
 *   A file this account unseals                    the same identity: ready
 *   A file it can't unseal (another account,
 *     a copied folder: a cloned PC)                set aside, a new identity: replaced 'unsealable'
 *   A damaged file (not JSON, a field missing
 *     or malformed, a private half that doesn't
 *     match its public half)                       set aside, a new identity: replaced 'damaged'
 *   A file from a newer version                    refused (newer-version), the file left as it was
 *   A file that can't be read, or set aside        refused (unreadable, cannot-set-aside)
 *   A new identity that can't be sealed or written refused (cannot-write), no file left behind
 *
 * A file set aside is renamed `pc-identity.json.set-aside-<stamp>`, never
 * deleted. Every write goes through a temporary name, flushed, and a rename
 * (src/main/system/atomic-write.ts), so the file is whole or absent.
 *
 * `sign` signs exactly the bytes it is given: a caller that signs (the lease,
 * the audit stretches, snapshots, pairing) puts its own context first, so a
 * signature made for one purpose can't be passed off as another's.
 *
 * Nothing imports this module yet (pinned by tests/main/app/pc-identity.test.ts);
 * the lease (P9.43) is its first user.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { KeyProtector } from '../db/key-file'
import { fromBase64Url, publicKeyFromRaw, rawPublicKey, signEd25519, toBase64Url, verifyEd25519 } from '../licence/ed25519'
import { renameWithRetry, writeFileAtomic } from '../system/atomic-write'
import { dataRootKind, type RootProbe } from './paths'

/** The file's name in the PC folder. */
export const PC_IDENTITY_FILE = 'pc-identity.json'

/** Crockford's base 32, as the licence keys and the recovery sheet use. */
const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const ID_BYTES = 16
/** 16 bytes are 128 bits: 26 characters of 5 bits, the last one padded with two zero bits. */
export const PC_ID_LENGTH = Math.ceil((ID_BYTES * 8) / 5)
const ID_PATTERN = new RegExp(`^[${ID_ALPHABET}]{${PC_ID_LENGTH}}$`)

interface PcIdentityFileContents {
  version: 1
  id: string
  /** The raw 32-byte public key, in base64url. */
  publicKey: string
  /** The private key in PKCS #8 (DER, base64), sealed by the key store, in base64. */
  wrappedPrivateKey: string
  createdAt: string
}

export interface PcIdentity {
  /** 26 characters of Crockford's base 32. */
  id: string
  /** The raw 32-byte Ed25519 public key, in base64url. */
  publicKey: string
  createdAt: string
  /** The identity file's full path. */
  file: string
  /** An Ed25519 signature (64 bytes) over exactly these bytes. */
  sign(message: Uint8Array): Uint8Array
  /** True only for this identity's signature over exactly these bytes. */
  verify(message: Uint8Array, signature: Uint8Array): boolean
}

export type PcIdentityReplaced = 'unsealable' | 'damaged'

export type PcIdentityRefusal = 'network-folder' | 'newer-version' | 'unreadable' | 'cannot-set-aside' | 'cannot-write'

export type PcIdentityResult =
  | {
      state: 'ready'
      identity: PcIdentity
      /** True when this call made the identity (no file, or one set aside). */
      created: boolean
      /** Why an earlier file was set aside; absent when there was none to replace. */
      replaced?: PcIdentityReplaced
      /** The name the earlier file was given, beside the new one. */
      setAsideAs?: string
    }
  /** No key store on this PC: no identity, and nothing written. */
  | { state: 'no_key_store' }
  /** No identity, and nothing written; `message` is for the start-up log. */
  | { state: 'refused'; reason: PcIdentityRefusal; message: string }

export function pcIdentityFile(pcFolder: string): string {
  return join(pcFolder, PC_IDENTITY_FILE)
}

/** 16 random bytes in Crockford's base 32. */
function newId(): string {
  let out = ''
  let value = 0
  let bits = 0
  for (const b of randomBytes(ID_BYTES)) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += ID_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += ID_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** True only for a signature by the holder of this public key (raw, base64url) over exactly these bytes. Never throws. */
export function verifyPcSignature(publicKey: string, message: Uint8Array, signature: Uint8Array): boolean {
  let key: KeyObject
  try {
    key = publicKeyFromRaw(fromBase64Url(publicKey))
  } catch {
    return false
  }
  return verifyEd25519(key, message, signature)
}

function keyStore(protector: KeyProtector | null): KeyProtector | null {
  try {
    return protector?.available() ? protector : null
  } catch {
    return null
  }
}

function identityOf(contents: PcIdentityFileContents, privateKey: KeyObject, file: string): PcIdentity {
  const { id, publicKey, createdAt } = contents
  return {
    id,
    publicKey,
    createdAt,
    file,
    sign: (message) => signEd25519(privateKey, message),
    verify: (message, signature) => verifyPcSignature(publicKey, message, signature)
  }
}

type Reading =
  | { kind: 'ok'; contents: PcIdentityFileContents }
  | { kind: 'damaged' }
  | { kind: 'newer-version' }

/** The file's fields, checked for shape only; the private half is checked once unsealed. */
function parse(text: string): Reading {
  let value: unknown
  try {
    // A byte-order mark, as Notepad may save one, is not part of the JSON.
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { kind: 'damaged' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { kind: 'damaged' }
  const v = value as Record<string, unknown>
  if (typeof v.version === 'number' && Number.isInteger(v.version) && v.version > 1) return { kind: 'newer-version' }
  if (v.version !== 1) return { kind: 'damaged' }
  const { id, publicKey, wrappedPrivateKey, createdAt } = v
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) return { kind: 'damaged' }
  if (typeof publicKey !== 'string' || typeof wrappedPrivateKey !== 'string' || wrappedPrivateKey === '' || typeof createdAt !== 'string') return { kind: 'damaged' }
  try {
    publicKeyFromRaw(fromBase64Url(publicKey))
  } catch {
    return { kind: 'damaged' }
  }
  return { kind: 'ok', contents: { version: 1, id, publicKey, wrappedPrivateKey, createdAt } }
}

/** The private half, unsealed and checked against the public half. */
function unseal(store: KeyProtector, contents: PcIdentityFileContents): { kind: 'ok'; privateKey: KeyObject } | { kind: PcIdentityReplaced } {
  let plain: string
  try {
    plain = store.unprotect(Buffer.from(contents.wrappedPrivateKey, 'base64'))
  } catch {
    return { kind: 'unsealable' }
  }
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(plain, 'base64'), format: 'der', type: 'pkcs8' })
    if (privateKey.asymmetricKeyType !== 'ed25519' || toBase64Url(rawPublicKey(privateKey)) !== contents.publicKey) return { kind: 'damaged' }
    return { kind: 'ok', privateKey }
  } catch {
    return { kind: 'damaged' }
  }
}

const stampOf = (d: Date): string => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

function unusedName(base: string): string {
  let p = base
  for (let i = 2; existsSync(p); i++) p = `${base}-${i}`
  return p
}

/** Makes a new identity, sealed by the key store, and writes it through a temporary name and a rename. */
function create(pcFolder: string, file: string, store: KeyProtector, now: Date): { contents: PcIdentityFileContents; privateKey: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const sealed = store.protect(privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'))
  const contents: PcIdentityFileContents = {
    version: 1,
    id: newId(),
    publicKey: toBase64Url(rawPublicKey(publicKey)),
    wrappedPrivateKey: Buffer.from(sealed).toString('base64'),
    createdAt: now.toISOString()
  }
  mkdirSync(pcFolder, { recursive: true })
  writeFileAtomic(file, `${JSON.stringify(contents, null, 2)}\n`, { mode: 0o600 })
  return { contents, privateKey }
}

export interface PcIdentityOptions {
  /** How `dataRootKind` tells a network folder (tests); the host's own by default. */
  probe?: RootProbe
}

/**
 * This PC's identity, made on the first call and the same on every later
 * one. `protector` is the OS key store (`osKeyProtector()`); null or
 * unavailable means none. `now` dates a new identity and names a file set
 * aside.
 */
export function loadPcIdentity(pcFolder: string, protector: KeyProtector | null, now: Date, options: PcIdentityOptions = {}): PcIdentityResult {
  const file = pcIdentityFile(pcFolder)
  const refuse = (reason: PcIdentityRefusal, message: string): PcIdentityResult => ({ state: 'refused', reason, message })
  if (dataRootKind(pcFolder, options.probe) === 'network')
    return refuse('network-folder', `${pcFolder} is a shared network folder; this PC's identity is kept only on its own disk.`)
  const store = keyStore(protector)
  if (!store) return { state: 'no_key_store' }

  let text: string | null
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return refuse('unreadable', `${file} could not be read: ${(err as Error).message}`)
    text = null
  }

  let replaced: PcIdentityReplaced | undefined
  if (text !== null) {
    const reading = parse(text)
    if (reading.kind === 'newer-version') return refuse('newer-version', `${file} was written by a newer version of the app; it has been left as it is.`)
    if (reading.kind === 'ok') {
      const opened = unseal(store, reading.contents)
      if (opened.kind === 'ok') return { state: 'ready', identity: identityOf(reading.contents, opened.privateKey, file), created: false }
      replaced = opened.kind
    } else {
      replaced = 'damaged'
    }
  }

  let setAsideAs: string | undefined
  if (replaced) {
    const aside = unusedName(`${file}.set-aside-${stampOf(now)}`)
    try {
      renameWithRetry(file, aside)
    } catch (err) {
      return refuse('cannot-set-aside', `${file} could not be set aside to make a new identity: ${(err as Error).message}`)
    }
    setAsideAs = basename(aside)
  }

  let made: ReturnType<typeof create>
  try {
    made = create(pcFolder, file, store, now)
  } catch (err) {
    return refuse('cannot-write', `A new identity could not be written to ${file}: ${(err as Error).message}`)
  }
  const identity = identityOf(made.contents, made.privateKey, file)
  return replaced ? { state: 'ready', identity, created: true, replaced, setAsideAs } : { state: 'ready', identity, created: true }
}
