/**
 * Ed25519 on Node's own crypto (no other library): the app verifies with a
 * public key, the vendor tool signs with the private one. Public keys are
 * passed around as their raw 32 bytes in base64url, as public-keys.ts and
 * the vendor's key files hold them.
 */
import { createPublicKey, sign, verify, type KeyObject } from 'node:crypto'

/** The DER header of an Ed25519 SubjectPublicKeyInfo; the raw key follows it. */
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
export const PUBLIC_KEY_BYTES = 32
export const SIGNATURE_BYTES = 64

export function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url')
}

export function fromBase64Url(text: string): Uint8Array {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('Not base64url text.')
  return new Uint8Array(Buffer.from(text, 'base64url'))
}

/** A public key object from its raw 32 bytes. */
export function publicKeyFromRaw(raw: Uint8Array): KeyObject {
  if (raw.length !== PUBLIC_KEY_BYTES) throw new Error(`An Ed25519 public key is ${PUBLIC_KEY_BYTES} bytes.`)
  return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(raw)]), format: 'der', type: 'spki' })
}

/** The raw 32 bytes of an Ed25519 public (or private) key object's public half. */
export function rawPublicKey(key: KeyObject): Uint8Array {
  const pub = key.type === 'private' ? createPublicKey(key) : key
  if (pub.asymmetricKeyType !== 'ed25519') throw new Error('Not an Ed25519 key.')
  const der = pub.export({ format: 'der', type: 'spki' })
  return new Uint8Array(der.subarray(der.length - PUBLIC_KEY_BYTES))
}

export function signEd25519(privateKey: KeyObject, message: Uint8Array): Uint8Array {
  return new Uint8Array(sign(null, Buffer.from(message), privateKey))
}

/** True only for a signature made by this key over exactly this message. Never throws. */
export function verifyEd25519(publicKey: KeyObject, message: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== SIGNATURE_BYTES) return false
  try {
    return verify(null, Buffer.from(message), publicKey, Buffer.from(signature))
  } catch {
    return false
  }
}
