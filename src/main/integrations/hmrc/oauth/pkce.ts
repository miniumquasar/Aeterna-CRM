/**
 * PKCE and `state` for HMRC's sign-in (07 §25.3, §26.2 item 2; C7.3).
 *
 * HMRC's user-restricted APIs use OAuth 2.0's authorisation code with PKCE
 * S256 (RFC 7636) and a random `state` (KB §B5, §B8). The verifier stays in
 * the main process until the code is exchanged (P8.4); only its challenge
 * goes into the authorise URL, which never carries the client secret.
 * The structure follows the Microsoft 365 sign-in (src/main/email/microsoft.ts:
 * `pkce()`, 32 random bytes for the verifier, 16 for `state`).
 *
 * Pure: no network, no Electron.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** The only challenge method HMRC is sent. */
export const PKCE_METHOD = 'S256' as const

export interface Pkce {
  /** 43 characters of base64url (RFC 7636 §4.1: 43 to 128 unreserved characters). Never leaves the main process. */
  verifier: string
  /** BASE64URL(SHA-256(verifier)), sent as `code_challenge`. */
  challenge: string
  method: typeof PKCE_METHOD
}

const b64url = (b: Buffer): string => b.toString('base64url')

/** The S256 challenge for a verifier (RFC 7636 §4.2). */
export const challengeFor = (verifier: string): string => b64url(createHash('sha256').update(verifier, 'ascii').digest())

/** A fresh verifier, from 32 random bytes, and its S256 challenge. */
export function createPkce(): Pkce {
  const verifier = b64url(randomBytes(32))
  return { verifier, challenge: challengeFor(verifier), method: PKCE_METHOD }
}

/** A fresh `state`: 16 random bytes, base64url (22 characters). */
export const createState = (): string => b64url(randomBytes(16))

/**
 * Whether the `state` HMRC sent back is the one this sign-in sent, compared
 * in constant time. A missing or empty value never matches.
 */
export function stateMatches(expected: string, received: string | null | undefined): boolean {
  if (!expected || !received) return false
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(received, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
