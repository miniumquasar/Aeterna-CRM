/**
 * Password hashing with scrypt from Node's built-in crypto (memory-hard, no
 * native module to build per platform). The parameters are stored with each
 * hash, so they can be raised later without breaking existing passwords.
 *
 *   stored   "scrypt$1$<N>$<r>$<p>$<salt b64url>$<hash b64url>"
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export interface ScryptParams {
  N: number
  r: number
  p: number
}

/** Interactive sign-in strength: about 128 MB and a fraction of a second. */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 }
export const MIN_PASSWORD_LENGTH = 10

const KEYLEN = 32
const maxmem = (k: ScryptParams): number => 256 * k.r * k.N + 64 * 1024 * 1024

export function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password.normalize('NFKC'), salt, KEYLEN, { ...params, maxmem: maxmem(params) })
  return ['scrypt', '1', params.N, params.r, params.p, salt.toString('base64url'), hash.toString('base64url')].join('$')
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (typeof stored !== 'string') return false
  const parts = stored.split('$')
  if (parts.length !== 7 || parts[0] !== 'scrypt' || parts[1] !== '1') return false
  const params = { N: Number(parts[2]), r: Number(parts[3]), p: Number(parts[4]) }
  if (![params.N, params.r, params.p].every((n) => Number.isInteger(n) && n > 0)) return false
  const expected = Buffer.from(parts[6], 'base64url')
  const actual = scryptSync(String(password ?? '').normalize('NFKC'), Buffer.from(parts[5], 'base64url'), expected.length, { ...params, maxmem: maxmem(params) })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** Plain-English reason a password won't do, or null if it's fine. */
export function passwordProblem(password: string, context: { username?: string; name?: string } = {}): string | null {
  const p = String(password ?? '')
  if (p.normalize('NFKC').length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters. A short phrase is easier to remember than a jumble.`
  if (/^(.)\1+$/.test(p)) return 'Use more than one repeated character.'
  const lower = p.toLowerCase()
  for (const v of [context.username, context.name]) {
    if (v && v.length >= 3 && lower.includes(v.toLowerCase())) return 'Don’t include your name or username in the password.'
  }
  if (['password', 'qwerty', '1234567890', 'aeterna', 'letmein'].some((w) => lower.includes(w)) && p.length < 16) return 'That password is too easy to guess.'
  return null
}
