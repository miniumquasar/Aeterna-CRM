/**
 * The licence key format (version 2), shared by the app (which verifies)
 * and the vendor tool (which signs). Pure functions; no I/O.
 *
 * A key is the signed payload followed by its 64-byte Ed25519 signature,
 * written in Crockford base32 and shown in groups of 8. Crockford base32
 * ignores case and reads O as 0 and I or L as 1, so keys survive being read
 * aloud or retyped. A key for "Example Accountants Ltd" is about 170
 * characters; it is pasted, not typed.
 *
 * Signed payload (19 bytes + the firm's name)
 *   0      format version (high nibble, = 2) | signing-key id (low nibble, 0–15)
 *   1      product (high nibble, 1 = CRM)    | key type (low nibble: 1 term, 2 clock reset)
 *   2      term unit (bit 7: 0 months, 1 days) | term amount (bits 0–6, 1–127)
 *   3–5    serial number, 24-bit, unique per signing key
 *   6–7    issue date, days since 2024-01-01 (big-endian)
 *   8–9    first day covered, days since 2024-01-01 (big-endian)
 *   10–17  machine code (64-bit); all zeros = valid on any PC
 *   18     length of the firm's name in bytes (0–100)
 *   19…    the firm's name, UTF-8
 * Signature (64 bytes): Ed25519 over "AETERNA-CRM/licence/v2\0" ‖ payload
 *
 * Every field is signed, so changing one character (the firm's name, a
 * date) breaks the key. Each key says exactly which days it covers, so the
 * same key gives the same answer on every PC: a new PC needs only the
 * current key.
 *
 * Version 1 keys (128 characters, no firm name, no start date) are
 * recognised only to say they need replacing.
 *
 * The HMRC block (OD-32 (a), C7.1a) travels with a licence key and carries
 * the vendor's production HMRC client secret, sealed to that key; see its
 * section at the end of this file. The key format itself is unchanged.
 */
import { createCipheriv, createDecipheriv, hkdfSync, type KeyObject } from 'node:crypto'
import { KEY_ALPHABET, OLDER_KEY_CHARS, groupKey, normaliseKeyText } from '../../shared/domain/licence-keys'
import { verifyEd25519 } from './ed25519'

export const FORMAT_VERSION = 2
export const PRODUCT_CRM = 1
/** Payload bytes before the firm's name. */
export const FIXED_BYTES = 19
export const SIGNATURE_BYTES = 64
export const MACHINE_BYTES = 8
export const MAX_FIRM_BYTES = 100
export const SIGNING_DOMAIN = 'AETERNA-CRM/licence/v2\0'

const CHECK_SYMBOLS = KEY_ALPHABET + '*~$=U'
const EPOCH_MS = Date.UTC(2024, 0, 1)
const DAY_MS = 86_400_000

export type KeyType = 'term' | 'clock_reset'
export interface Term {
  unit: 'months' | 'days'
  amount: number
}

export interface LicencePayload {
  version: number
  signingKeyId: number
  product: number
  type: KeyType
  term: Term
  serial: number
  /** YYYY-MM-DD: when the key was issued. */
  issuedOn: string
  /** YYYY-MM-DD: the first day the key covers. */
  startsOn: string
  /** 8 bytes, or null when the key works on any PC. */
  machine: Uint8Array | null
  /** The licensed firm, exactly as signed. Empty only on clock-reset keys. */
  firm: string
}

// ── Crockford base32 ─────────────────────────────────────────────────────────

/** Upper-cases, drops separators and maps the look-alikes Crockford allows. */
export const normaliseCode = normaliseKeyText

export function base32Encode(bytes: Uint8Array): string {
  let out = ''
  let value = 0
  let bits = 0
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += KEY_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += KEY_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** Decodes exactly `byteLength` bytes. Rejects foreign symbols, wrong lengths and non-zero padding. */
export function base32Decode(text: string, byteLength: number): Uint8Array | null {
  if (text.length !== Math.ceil((byteLength * 8) / 5)) return null
  const out = new Uint8Array(byteLength)
  let value = 0
  let bits = 0
  let i = 0
  for (const ch of text) {
    const v = KEY_ALPHABET.indexOf(ch)
    if (v < 0) return null
    value = (value << 5) | v
    bits += 5
    if (bits >= 8) {
      out[i++] = (value >>> (bits - 8)) & 255
      bits -= 8
      value &= (1 << bits) - 1
    }
  }
  return i === byteLength && value === 0 ? out : null
}

/** Decodes a base32 string of any length that encodes whole bytes; null otherwise. */
function base32DecodeAny(text: string): Uint8Array | null {
  const byteLength = Math.floor((text.length * 5) / 8)
  if (byteLength === 0) return null
  return base32Decode(text, byteLength)
}

export const group = (code: string, size: number): string => code.match(new RegExp(`.{1,${size}}`, 'g'))?.join('-') ?? ''

// ── Dates ────────────────────────────────────────────────────────────────────

export function dayNumber(isoDate: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  if (!m) throw new Error(`Not a date: ${isoDate}`)
  return Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - EPOCH_MS) / DAY_MS)
}

export function dateFromDayNumber(day: number): string {
  return new Date(EPOCH_MS + day * DAY_MS).toISOString().slice(0, 10)
}

// ── The firm's name ──────────────────────────────────────────────────────────

/**
 * A firm's name as it is signed: Unicode-normalised, control characters
 * removed, runs of spaces made single, trimmed. The vendor tool signs exactly
 * this, and the app shows exactly what was signed.
 */
export function cleanFirmName(name: string): string {
  return Array.from(String(name ?? '').normalize('NFC'), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

const utf8 = new TextEncoder()

/** Bytes a firm's name takes in a key. */
export const firmBytes = (name: string): number => utf8.encode(cleanFirmName(name)).length

// ── Payload ──────────────────────────────────────────────────────────────────

export function encodePayload(p: LicencePayload): Uint8Array {
  const issued = dayNumber(p.issuedOn)
  const starts = dayNumber(p.startsOn)
  const typeCode = p.type === 'term' ? 1 : 2
  const firm = utf8.encode(cleanFirmName(p.firm))
  if (p.version !== FORMAT_VERSION) throw new Error(`Only format version ${FORMAT_VERSION} keys can be issued`)
  if (p.signingKeyId < 0 || p.signingKeyId > 15) throw new Error('Signing key id must be 0–15')
  if (p.serial < 1 || p.serial > 0xffffff) throw new Error('Serial must be 1–16777215')
  if (p.term.amount < 1 || p.term.amount > 127) throw new Error('Term must be 1–127 months or days')
  if (issued < 0 || issued > 0xffff || starts < 0 || starts > 0xffff) throw new Error('Date out of range')
  if (p.machine && p.machine.length !== MACHINE_BYTES) throw new Error('Machine code must be 8 bytes')
  if (firm.length > MAX_FIRM_BYTES) throw new Error(`The firm's name must fit in ${MAX_FIRM_BYTES} bytes`)
  if (p.type === 'term' && cleanFirmName(p.firm).length < 2) throw new Error('A licence key must name the firm')
  const b = new Uint8Array(FIXED_BYTES + firm.length)
  b[0] = (p.version << 4) | p.signingKeyId
  b[1] = (p.product << 4) | typeCode
  b[2] = (p.term.unit === 'days' ? 0x80 : 0) | p.term.amount
  b[3] = (p.serial >>> 16) & 255
  b[4] = (p.serial >>> 8) & 255
  b[5] = p.serial & 255
  b[6] = (issued >>> 8) & 255
  b[7] = issued & 255
  b[8] = (starts >>> 8) & 255
  b[9] = starts & 255
  if (p.machine) b.set(p.machine, 10)
  b[18] = firm.length
  b.set(firm, FIXED_BYTES)
  return b
}

export type PayloadProblem = 'unsupported_version' | 'wrong_product' | 'unknown_type' | 'bad_term' | 'bad_serial' | 'bad_firm'

const strictUtf8 = new TextDecoder('utf-8', { fatal: true })

export function decodePayload(b: Uint8Array): { payload: LicencePayload } | { problem: PayloadProblem } {
  const version = b[0] >> 4
  if (version !== FORMAT_VERSION) return { problem: 'unsupported_version' }
  const product = b[1] >> 4
  if (product !== PRODUCT_CRM) return { problem: 'wrong_product' }
  const typeCode = b[1] & 15
  if (typeCode !== 1 && typeCode !== 2) return { problem: 'unknown_type' }
  const amount = b[2] & 0x7f
  if (amount < 1) return { problem: 'bad_term' }
  const serial = (b[3] << 16) | (b[4] << 8) | b[5]
  if (serial < 1) return { problem: 'bad_serial' }
  if (b.length < FIXED_BYTES || b[18] !== b.length - FIXED_BYTES || b[18] > MAX_FIRM_BYTES) return { problem: 'bad_firm' }
  let firm: string
  try {
    firm = strictUtf8.decode(b.slice(FIXED_BYTES))
  } catch {
    return { problem: 'bad_firm' }
  }
  const type: KeyType = typeCode === 1 ? 'term' : 'clock_reset'
  if (firm !== cleanFirmName(firm) || (type === 'term' && firm.length < 2)) return { problem: 'bad_firm' }
  const machine = b.slice(10, 18)
  return {
    payload: {
      version,
      signingKeyId: b[0] & 15,
      product,
      type,
      term: { unit: b[2] & 0x80 ? 'days' : 'months', amount },
      serial,
      issuedOn: dateFromDayNumber((b[6] << 8) | b[7]),
      startsOn: dateFromDayNumber((b[8] << 8) | b[9]),
      machine: machine.some((x) => x !== 0) ? machine : null,
      firm
    }
  }
}

export function signingInput(payload: Uint8Array): Uint8Array {
  const domain = utf8.encode(SIGNING_DOMAIN)
  const out = new Uint8Array(domain.length + payload.length)
  out.set(domain)
  out.set(payload, domain.length)
  return out
}

// ── Keys ─────────────────────────────────────────────────────────────────────

export function assembleKey(payload: Uint8Array, signature: Uint8Array): string {
  if (payload.length < FIXED_BYTES || signature.length !== SIGNATURE_BYTES) throw new Error('Bad key parts')
  const bytes = new Uint8Array(payload.length + SIGNATURE_BYTES)
  bytes.set(payload)
  bytes.set(signature, payload.length)
  return groupKey(base32Encode(bytes))
}

export interface KeyParts {
  /** The key as stored: normalised, no separators. */
  canonical: string
  payload: Uint8Array
  signature: Uint8Array
}

/** Splits a typed or pasted key into its parts; null if it cannot be a version 2 key. */
export function splitKey(input: string): KeyParts | null {
  const canonical = normaliseCode(input)
  const bytes = base32DecodeAny(canonical)
  if (!bytes || bytes.length < FIXED_BYTES + SIGNATURE_BYTES || bytes.length > FIXED_BYTES + MAX_FIRM_BYTES + SIGNATURE_BYTES) return null
  const payload = bytes.slice(0, bytes.length - SIGNATURE_BYTES)
  if (payload[18] !== payload.length - FIXED_BYTES) return null
  return { canonical, payload, signature: bytes.slice(payload.length) }
}

/** `${signingKeyId}:${serial}` read straight from a payload's bytes (before or without verification). */
export function keyIdOf(payload: Uint8Array): string {
  return `${payload[0] & 15}:${(payload[3] << 16) | (payload[4] << 8) | payload[5]}`
}

/** A complete key in the older format 1 (no firm name), which this version no longer accepts. */
export function isLegacyKey(input: string): boolean {
  const canonical = normaliseCode(input)
  if (canonical.length !== OLDER_KEY_CHARS) return false
  const bytes = base32Decode(canonical, 80)
  return !!bytes && bytes[0] >> 4 === 1
}

export const termLabel = (t: Term): string => `${t.amount} ${t.unit === 'months' ? (t.amount === 1 ? 'month' : 'months') : t.amount === 1 ? 'day' : 'days'}`

/** The licence number as Bitopi quotes it: '000012', or '1/000012' under signing key 1. */
export const serialLabel = (signingKeyId: number, serial: number): string => `${signingKeyId ? `${signingKeyId}/` : ''}${String(serial).padStart(6, '0')}`

// ── Machine codes ────────────────────────────────────────────────────────────

/** 8 bytes → 13 symbols + a Crockford mod-37 check symbol, grouped 5-5-4. */
export function formatMachineCode(bytes: Uint8Array): string {
  if (bytes.length !== MACHINE_BYTES) throw new Error('Machine code must be 8 bytes')
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  const check = CHECK_SYMBOLS[Number(n % 37n)]
  const code = base32Encode(bytes) + check
  return `${code.slice(0, 5)}-${code.slice(5, 10)}-${code.slice(10)}`
}

export function parseMachineCode(input: string): Uint8Array | null {
  const s = normaliseCode(input)
  if (s.length !== 14) return null
  const bytes = base32Decode(s.slice(0, 13), MACHINE_BYTES)
  if (!bytes) return null
  return formatMachineCode(bytes).replace(/-/g, '') === s ? bytes : null
}

// ── The HMRC block (OD-32 (a), C7.1a) ────────────────────────────────────────

/**
 * The vendor's production HMRC client secret, delivered with a licence key
 * (07 §31 item 6). HMRC gives a vendor one production application, and its
 * secret goes in every token request, so it ships to every firm.
 *
 * Design (P8.1a):
 *   - The licence key format stays at version 2, so every key already
 *     issued, the key box and the key lengths are unchanged. The secret is
 *     a companion block, issued and pasted with the key it belongs to.
 *   - Bound: the block names the licence's signing key id and serial, and is
 *     signed with the same vendor key under its own domain, so it opens only
 *     with that licence key and cannot be forged or moved to another key.
 *   - Sealed: AES-256-GCM, its key made with HKDF-SHA256 from the licence
 *     key's bytes, the header bound in as associated data. An email holding
 *     the block alone reveals nothing; the app stores the opened secret
 *     sealed again with field-crypto (the HMRC settings, settings.ts).
 *   - Rotated by licence update: a generation number, raised by the vendor
 *     each time the secret is changed at the Developer Hub. A block of a
 *     higher generation replaces the stored secret, the same generation
 *     leaves it (a renewal re-delivers it bound to the new key), a lower one
 *     is stale and refused (`hmrcSecretChange`).
 *
 * The risk, recorded: the app must open the secret to use it, so anyone
 * with a licensed copy and its key can recover it; sealing keeps it out of
 * emails, backups and the database file, not out of a determined holder of
 * a licence. HMRC says a desktop secret "may be discoverable" (KB §B3). If
 * it leaks, the vendor rotates it at the Developer Hub and issues every firm
 * a block of the next generation; OD-32 (b) (a vendor service holding the
 * secret) replaces this before more than about 10 firms are live.
 *
 * Block (22 bytes + the sealed secret + 16-byte tag)
 *   0      block version (high nibble, = 1) | signing-key id (low nibble)
 *   1      product (high nibble, 1 = CRM)    | kind (low nibble, 10 = HMRC client secret)
 *   2–4    the licence key's serial, 24-bit
 *   5–6    generation, 1–65535 (big-endian)
 *   7–8    issue date, days since 2024-01-01 (big-endian)
 *   9–20   nonce, 12 bytes
 *   21     length of the secret in bytes (8–200)
 *   22…    the sealed secret, then the 16-byte GCM tag
 * Signature (64 bytes): Ed25519 over "AETERNA-CRM/hmrc-secret/v1\0" ‖ block
 * Written in Crockford base32 in groups of 8, like a key.
 */
export const HMRC_BLOCK_VERSION = 1
export const HMRC_BLOCK_KIND = 10
export const HMRC_BLOCK_FIXED = 22
export const HMRC_NONCE_BYTES = 12
export const HMRC_TAG_BYTES = 16
export const HMRC_SECRET_MIN_BYTES = 8
export const HMRC_SECRET_MAX_BYTES = 200
export const HMRC_SIGNING_DOMAIN = 'AETERNA-CRM/hmrc-secret/v1\0'
const HMRC_SEAL_SALT = utf8.encode('AETERNA-CRM/hmrc-secret/v1 seal')
const HMRC_SEAL_INFO = utf8.encode('aes-256-gcm')
/** The shape the HMRC settings accept for a client secret (settings.ts). */
const HMRC_SECRET_SHAPE = /^[A-Za-z0-9_\-+/=.]+$/

export interface HmrcBlockHeader {
  signingKeyId: number
  /** The serial of the licence key the block belongs to. */
  serial: number
  generation: number
  /** YYYY-MM-DD. */
  issuedOn: string
}

export interface HmrcSecretInput {
  /** The licence key the block goes with, as issued or as typed. */
  licenceKey: string
  generation: number
  issuedOn: string
  secret: string
  /** 12 fresh random bytes; the issuer makes them. */
  nonce: Uint8Array
}

/** The licence key's bytes (payload ‖ signature), or null when it isn't a version 2 key. */
function licenceBytes(licenceKey: string): { keyId: number; serial: number; bytes: Uint8Array } | null {
  const parts = splitKey(licenceKey)
  if (!parts || parts.payload[0] >> 4 !== FORMAT_VERSION) return null
  const bytes = new Uint8Array(parts.payload.length + parts.signature.length)
  bytes.set(parts.payload)
  bytes.set(parts.signature, parts.payload.length)
  const [keyId, serial] = keyIdOf(parts.payload).split(':').map(Number)
  return { keyId, serial, bytes }
}

const sealKey = (licence: Uint8Array): Buffer => Buffer.from(hkdfSync('sha256', licence, HMRC_SEAL_SALT, HMRC_SEAL_INFO, 32))

/** The block's bytes before the signature: the header and the secret sealed to the licence key. */
export function sealHmrcSecret(o: HmrcSecretInput): Uint8Array {
  const licence = licenceBytes(o.licenceKey)
  if (!licence) throw new Error('An HMRC block goes with a version 2 licence key')
  const secret = utf8.encode(o.secret)
  if (!HMRC_SECRET_SHAPE.test(o.secret) || secret.length < HMRC_SECRET_MIN_BYTES || secret.length > HMRC_SECRET_MAX_BYTES)
    throw new Error(`The client secret must be ${HMRC_SECRET_MIN_BYTES}–${HMRC_SECRET_MAX_BYTES} letters, digits or symbols, with no spaces`)
  if (!Number.isInteger(o.generation) || o.generation < 1 || o.generation > 0xffff) throw new Error('Generation must be 1–65535')
  if (o.nonce.length !== HMRC_NONCE_BYTES) throw new Error('The nonce must be 12 bytes')
  const issued = dayNumber(o.issuedOn)
  if (issued < 0 || issued > 0xffff) throw new Error('Date out of range')
  const header = new Uint8Array(HMRC_BLOCK_FIXED)
  header[0] = (HMRC_BLOCK_VERSION << 4) | licence.keyId
  header[1] = (PRODUCT_CRM << 4) | HMRC_BLOCK_KIND
  header[2] = (licence.serial >>> 16) & 255
  header[3] = (licence.serial >>> 8) & 255
  header[4] = licence.serial & 255
  header[5] = (o.generation >>> 8) & 255
  header[6] = o.generation & 255
  header[7] = (issued >>> 8) & 255
  header[8] = issued & 255
  header.set(o.nonce, 9)
  header[21] = secret.length
  const cipher = createCipheriv('aes-256-gcm', sealKey(licence.bytes), o.nonce, { authTagLength: HMRC_TAG_BYTES })
  cipher.setAAD(header)
  const sealed = Buffer.concat([cipher.update(secret), cipher.final(), cipher.getAuthTag()])
  const out = new Uint8Array(HMRC_BLOCK_FIXED + sealed.length)
  out.set(header)
  out.set(sealed, HMRC_BLOCK_FIXED)
  return out
}

export function hmrcSigningInput(body: Uint8Array): Uint8Array {
  const domain = utf8.encode(HMRC_SIGNING_DOMAIN)
  const out = new Uint8Array(domain.length + body.length)
  out.set(domain)
  out.set(body, domain.length)
  return out
}

/** The block as delivered: grouped Crockford base32. */
export function assembleHmrcBlock(body: Uint8Array, signature: Uint8Array): string {
  if (body.length < HMRC_BLOCK_FIXED + HMRC_SECRET_MIN_BYTES + HMRC_TAG_BYTES || signature.length !== SIGNATURE_BYTES) throw new Error('Bad block parts')
  const bytes = new Uint8Array(body.length + SIGNATURE_BYTES)
  bytes.set(body)
  bytes.set(signature, body.length)
  return groupKey(base32Encode(bytes))
}

export interface HmrcBlockParts {
  canonical: string
  body: Uint8Array
  signature: Uint8Array
}

/** Splits a typed or pasted block into its parts; null if it cannot be one. */
export function splitHmrcBlock(input: string): HmrcBlockParts | null {
  const canonical = normaliseCode(input)
  const bytes = base32DecodeAny(canonical)
  if (!bytes || bytes.length < HMRC_BLOCK_FIXED + SIGNATURE_BYTES) return null
  const length = bytes[21]
  if (bytes.length !== HMRC_BLOCK_FIXED + length + HMRC_TAG_BYTES + SIGNATURE_BYTES) return null
  const body = bytes.slice(0, bytes.length - SIGNATURE_BYTES)
  return { canonical, body, signature: bytes.slice(body.length) }
}

export type HmrcBlockProblem =
  | 'not_a_block'
  | 'unsupported_version'
  | 'wrong_product'
  | 'unknown_kind'
  /** It belongs to another licence key, or the licence key isn't a version 2 key. */
  | 'other_licence'
  /** No trusted signing key made it, or it was changed after signing. */
  | 'not_bitopi'
  | 'will_not_open'

export interface OpenedHmrcBlock extends HmrcBlockHeader {
  secret: string
}

/**
 * Checks and opens a block against the licence key it came with. `trusted`
 * gives the public key for a signing key id, or null when it isn't trusted.
 */
export function openHmrcBlock(input: string, licenceKey: string, trusted: (signingKeyId: number) => KeyObject | null): { block: OpenedHmrcBlock } | { problem: HmrcBlockProblem } {
  const parts = splitHmrcBlock(input)
  if (!parts) return { problem: 'not_a_block' }
  const b = parts.body
  if (b[0] >> 4 !== HMRC_BLOCK_VERSION) return { problem: 'unsupported_version' }
  if (b[1] >> 4 !== PRODUCT_CRM) return { problem: 'wrong_product' }
  if ((b[1] & 15) !== HMRC_BLOCK_KIND) return { problem: 'unknown_kind' }
  const header: HmrcBlockHeader = {
    signingKeyId: b[0] & 15,
    serial: (b[2] << 16) | (b[3] << 8) | b[4],
    generation: (b[5] << 8) | b[6],
    issuedOn: dateFromDayNumber((b[7] << 8) | b[8])
  }
  const licence = licenceBytes(licenceKey)
  if (!licence || licence.keyId !== header.signingKeyId || licence.serial !== header.serial) return { problem: 'other_licence' }
  const signer = trusted(header.signingKeyId)
  if (!signer || !verifyEd25519(signer, hmrcSigningInput(b), parts.signature)) return { problem: 'not_bitopi' }
  if (header.generation < 1 || b[21] < HMRC_SECRET_MIN_BYTES || b[21] > HMRC_SECRET_MAX_BYTES) return { problem: 'will_not_open' }
  try {
    // The tag's length is fixed here, so a shorter one is refused rather than checked only as far as it goes.
    const decipher = createDecipheriv('aes-256-gcm', sealKey(licence.bytes), b.slice(9, 21), { authTagLength: HMRC_TAG_BYTES })
    decipher.setAAD(b.slice(0, HMRC_BLOCK_FIXED))
    decipher.setAuthTag(b.slice(b.length - HMRC_TAG_BYTES))
    const plain = Buffer.concat([decipher.update(b.slice(HMRC_BLOCK_FIXED, b.length - HMRC_TAG_BYTES)), decipher.final()])
    const secret = strictUtf8.decode(plain)
    if (!HMRC_SECRET_SHAPE.test(secret)) return { problem: 'will_not_open' }
    return { block: { ...header, secret } }
  } catch {
    return { problem: 'will_not_open' }
  }
}

/**
 * What a newly entered block does to the secret already stored: a higher
 * generation replaces it, the same generation leaves it, a lower one is
 * stale (an old email re-entered) and is refused.
 */
export function hmrcSecretChange(stored: { generation: number } | null, incoming: { generation: number }): 'replace' | 'same' | 'stale' {
  if (!stored || incoming.generation > stored.generation) return 'replace'
  return incoming.generation === stored.generation ? 'same' : 'stale'
}
