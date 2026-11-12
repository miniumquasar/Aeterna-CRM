/**
 * Password hashing with scrypt (Node's own crypto: no native module to build
 * per platform). Stored as `scrypt$N$r$p$salt$hash`, so the cost can rise
 * later and old hashes still verify. Comparison is constant-time.
 *
 * The `…Async` functions run scrypt on libuv's thread pool (`crypto.scrypt`),
 * so the main process keeps answering IPC and window events meanwhile
 * (GAP-TRD-10). They make and read the same stored form as the synchronous
 * ones, which go once every caller has moved (P2.10, P2.11).
 */
import { randomBytes, scrypt, scryptSync, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblem } from '@shared/contracts/auth'

export { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordProblem }

export interface ScryptCost {
  N: number
  r: number
  p: number
}

/** About 100 ms on a modest PC. */
export const DEFAULT_COST: ScryptCost = { N: 2 ** 15, r: 8, p: 1 }
const KEY_BYTES = 32
const SALT_BYTES = 16

function options(cost: ScryptCost): ScryptOptions {
  return { N: cost.N, r: cost.r, p: cost.p, maxmem: 256 * cost.N * cost.r + 1024 * 1024 }
}

function derive(password: string, salt: Buffer, cost: ScryptCost): Buffer {
  return scryptSync(password.normalize('NFKC'), salt, KEY_BYTES, options(cost))
}

function deriveAsync(password: string, salt: Buffer, cost: ScryptCost): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, options(cost), (err, key) => (err ? reject(err) : resolve(key)))
  })
}

function encode(cost: ScryptCost, salt: Buffer, hash: Buffer): string {
  return ['scrypt', cost.N, cost.r, cost.p, salt.toString('base64'), hash.toString('base64')].join('$')
}

interface Stored {
  cost: ScryptCost
  salt: Buffer
  expected: Buffer
}

/** The parts of a stored hash, or null when it is malformed. */
function decode(stored: string | null | undefined): Stored | null {
  const parts = (stored ?? '').split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const [N, r, p] = parts.slice(1, 4).map(Number)
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0)) return null
  const expected = Buffer.from(parts[5], 'base64')
  if (expected.length !== KEY_BYTES) return null
  return { cost: { N, r, p }, salt: Buffer.from(parts[4], 'base64'), expected }
}

let costForNewHashes: ScryptCost = DEFAULT_COST

/**
 * Tests only: a cheaper cost for hashes made from now on. Verifying always
 * reads the cost stored in each hash, so nothing else changes.
 */
export function setCostForNewHashes(cost: ScryptCost): void {
  costForNewHashes = cost
}

export function hashPassword(password: string, cost: ScryptCost = costForNewHashes): string {
  const salt = randomBytes(SALT_BYTES)
  return encode(cost, salt, derive(password, salt, cost))
}

/** hashPassword() off the main thread. */
export async function hashPasswordAsync(password: string, cost: ScryptCost = costForNewHashes): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  return encode(cost, salt, await deriveAsync(password, salt, cost))
}

/** True when `password` matches `stored`. A malformed stored value never matches. */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  const parts = decode(stored)
  if (!parts) return false
  return timingSafeEqual(derive(password, parts.salt, parts.cost), parts.expected)
}

/** verifyPassword() off the main thread. */
export async function verifyPasswordAsync(password: string, stored: string | null | undefined): Promise<boolean> {
  const parts = decode(stored)
  if (!parts) return false
  return timingSafeEqual(await deriveAsync(password, parts.salt, parts.cost), parts.expected)
}

/** A hash to verify against when the username is unknown, so the time taken doesn't tell. */
let decoy: string | null = null
export function decoyHash(): string {
  decoy ??= hashPassword(randomBytes(12).toString('hex'))
  return decoy
}

/** decoyHash() made off the main thread: the same cost, so an unknown name still takes as long as a real one. */
let decoyAsync: Promise<string> | null = null
export function decoyHashAsync(): Promise<string> {
  decoyAsync ??= decoy !== null ? Promise.resolve(decoy) : hashPasswordAsync(randomBytes(12).toString('hex'))
  return decoyAsync
}
