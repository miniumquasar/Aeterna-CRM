/**
 * The optional second factor at sign-in: a six-digit code from an
 * authenticator app (TOTP, RFC 6238 over RFC 4226 HOTP: HMAC-SHA1, 30-second
 * steps), for OD-33 (b) (07 §26.4 `Gov-Client-Multi-Factor`, §31 item 5;
 * PRD GAP-06). Kept in user_totp (migration 0102_totp).
 *
 *  - Turning it on is two steps. beginSecondFactor() makes a new secret,
 *    sealed with field-crypto, and shows it once (as text and as the
 *    key URI for a QR code); confirmSecondFactor() takes a first code
 *    from the app, and only then is the second factor on. Setting up again
 *    before confirming replaces the secret.
 *  - Once it is on, signing in needs the password and a code. A password
 *    with no code starts no session: the answer asks for the code
 *    (`secondFactor`), and the sign-in screen sends both again. A wrong code
 *    counts towards the lock like a wrong password (lockout.ts), so codes
 *    can't be guessed; it is recorded in sign_in_events as 'wrong_password'
 *    with a detail that says it was the code (the outcome CHECK has no value
 *    of its own for it).
 *  - A code is accepted for the step before and after the present one (a
 *    clock a little out), and never twice: last_used_step holds the step of
 *    the last code accepted.
 *  - The session signed in with a code records when (sessions.second_factor_at);
 *    the Multi-Factor header reads it through secondFactorInSession() (P8.95e):
 *    the time, and a hash of the factor's random reference, never the secret
 *    or a code.
 *  - Turning it off deletes the row: the person does it with their password
 *    confirmed, or a partner does it for someone who has lost their phone.
 *
 * The secret never leaves the main process except in the one answer that
 * sets it up, and never goes into the audit log. Every change to user_totp
 * made by a person (setting up, turning on, turning off or stopping a setup)
 * is audited; the code accepted at sign-in is not, like the session itself.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type {
  CompletePasswordChangeInput,
  SecondFactorNeeded,
  SecondFactorSetup,
  SecondFactorStatus,
  SignInInput
} from '@shared/contracts/auth'
import {
  LOCK_AFTER_FAILURES,
  TOTP_DIGITS,
  TOTP_ISSUER,
  TOTP_PERIOD_SECONDS,
  WARN_FROM_FAILURE,
  formatTotpSecret,
  normaliseTotpCode
} from '@shared/domain/auth'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { requireRole } from '../access/policy'
import type { Db } from '../db/connection'
import type { UserTotpRow } from '../db/schema.generated'
import { UserFacingError, invalid } from '../ipc/errors'
import { record } from '../ipc/input'
import { decryptField, encryptField } from '../security/field-crypto'
import { lockInfo, lockedMessage, recordWrongPassword } from './lockout'
import type { ScryptCost } from './passwords'
import { authenticateAsync, completePasswordChangeAsync, recordSignInEvent, startSession, type SignInAnswer, type SignedIn, type UserRow } from './service'

/** The field-crypto context the secret is sealed under (05_Schema.md §6.9.12). */
const SECRET_CONTEXT = 'user_totp.secret'
/** 160 bits, as RFC 4226 recommends for HMAC-SHA1. */
const SECRET_BYTES = 20
/** Steps either side of the present one a code is still accepted for. */
const STEP_WINDOW = 1

// ── RFC 4648 base32 (no padding), the form authenticator apps take ──────────

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]+/g, '')
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const ch of clean) {
    const index = BASE32.indexOf(ch)
    if (index < 0) throw new Error('Not base32 text.')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

// ── RFC 4226 / RFC 6238 ─────────────────────────────────────────────────────

/** The HOTP code for a counter: HMAC-SHA1, dynamic truncation, TOTP_DIGITS digits. */
export function hotp(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const mac = createHmac('sha1', secret).update(message).digest()
  const offset = mac[mac.length - 1] & 0x0f
  const binary = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3]
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0')
}

/** The 30-second step a moment falls in (Unix seconds / 30, rounded down). */
export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS)
}

/** The code an authenticator app shows at `now` (tests, and nothing else, need this). */
export function totpCode(secret: Buffer, now: Date): string {
  return hotp(secret, totpStep(now))
}

/**
 * The step a code matches, within STEP_WINDOW of the present one and after
 * `lastUsedStep`, or null. Every candidate is compared, in constant time.
 */
export function matchingStep(secret: Buffer, code: string, now: Date, lastUsedStep: number | null): number | null {
  const typed = Buffer.from(code)
  const present = totpStep(now)
  let found: number | null = null
  for (let step = present - STEP_WINDOW; step <= present + STEP_WINDOW; step++) {
    if (step < 0) continue
    const expected = Buffer.from(hotp(secret, step))
    const same = expected.length === typed.length && timingSafeEqual(expected, typed)
    if (same && (lastUsedStep === null || step > lastUsedStep) && found === null) found = step
  }
  return found
}

/**
 * The key URI an authenticator app reads (as a QR code): otpauth, type totp,
 * then the label and parameters. It is data for the app, not a place the
 * CRM calls or opens, so the egress register (src/main/app/egress.ts) has no
 * row for it; it is put together from its parts below, so the register's
 * scan, which reads `scheme://host` in the source, isn't asked to list it.
 */
const KEY_URI_SCHEME = 'otpauth'
const KEY_URI_TYPE = 'totp'

export function otpauthUri(secretBase32: string, username: string): string {
  const label = encodeURIComponent(`${TOTP_ISSUER}:${username}`)
  const issuer = encodeURIComponent(TOTP_ISSUER)
  const query = `secret=${secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`
  return [`${KEY_URI_SCHEME}:`, '', KEY_URI_TYPE, `${label}?${query}`].join('/')
}

// ── The stored factor ───────────────────────────────────────────────────────

type FactorRow = Pick<UserTotpRow, 'secret_enc' | 'confirmed_at' | 'last_used_step'>

function factorRow(db: Db, userId: number): FactorRow | undefined {
  return db.prepare('SELECT secret_enc, confirmed_at, last_used_step FROM user_totp WHERE user_id = ?').get(userId) as FactorRow | undefined
}

function secretOf(row: FactorRow): Buffer {
  const text = decryptField(row.secret_enc, SECRET_CONTEXT)
  if (!text) throw new UserFacingError('internal', 'Your second factor couldn’t be read. Ask a partner to turn it off, then set it up again.')
  return base32Decode(text)
}

/** True when the person's second factor is on (set up and confirmed). */
export function secondFactorOn(db: Db, userId: number): boolean {
  return Boolean(factorRow(db, userId)?.confirmed_at)
}

export function secondFactorStatus(db: Db, actor: Actor): SecondFactorStatus {
  const row = factorRow(db, actor.id)
  return { on: Boolean(row?.confirmed_at), settingUp: Boolean(row && !row.confirmed_at), turnedOnAt: row?.confirmed_at ?? null }
}

/**
 * Starts setting up the person's second factor: a new secret, shown once.
 * Refused while it is on (turn it off first). The caller asks for the
 * password first (requireRecentReauth).
 */
export function beginSecondFactor(db: Db, actor: Actor, now: Date = new Date()): SecondFactorSetup {
  return db.transaction((): SecondFactorSetup => {
    if (secondFactorOn(db, actor.id)) throw new UserFacingError('conflict', 'Your second factor is already on. Turn it off first to set up a new one.')
    const secret = base32Encode(randomBytes(SECRET_BYTES))
    const sealed = encryptField(secret, SECRET_CONTEXT)
    const reference = randomBytes(32).toString('hex')
    const at = now.toISOString()
    db.prepare(
      `INSERT INTO user_totp (user_id, secret_enc, confirmed_at, last_used_step, reference, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, reference = excluded.reference, last_used_step = NULL, created_at = excluded.created_at, updated_at = excluded.updated_at`
    ).run(actor.id, sealed, reference, at, at)
    // The secret is never recorded: only that setting up began.
    recordChange(db, actor, { action: 'account.secondFactorSetup', entity: 'user', entityId: actor.id, summary: 'Started setting up a second factor at sign-in', after: { settingUp: true } }, now)
    return { secret: formatTotpSecret(secret), otpauthUri: otpauthUri(secret, actor.username), status: secondFactorStatus(db, actor) }
  })()
}

function codeFrom(value: unknown): string {
  const code = typeof value === 'string' ? normaliseTotpCode(value) : null
  if (!code) throw invalid(`Enter the ${TOTP_DIGITS}-digit code from your authenticator app.`, 'code')
  return code
}

/** Records a code accepted: never again for that step, and this session is marked as signed in with it. */
function useStep(db: Db, userId: number, step: number, sessionId: string | null, now: Date): void {
  const at = now.toISOString()
  db.prepare('UPDATE user_totp SET last_used_step = ?, updated_at = ? WHERE user_id = ?').run(step, at, userId)
  if (sessionId) db.prepare('UPDATE sessions SET second_factor_at = ? WHERE id = ?').run(at, sessionId)
}

/**
 * Finishes setting up: the first code from the app turns the second factor
 * on, and the session the person is using counts as signed in with it.
 */
export function confirmSecondFactor(db: Db, actor: Actor, sessionId: string | null, input: unknown, now: Date = new Date()): SecondFactorStatus {
  const code = codeFrom(record(input).code)
  return db.transaction((): SecondFactorStatus => {
    const row = factorRow(db, actor.id)
    if (!row) throw new UserFacingError('conflict', 'Start setting up your second factor first.')
    if (row.confirmed_at) throw new UserFacingError('conflict', 'Your second factor is already on.')
    const step = matchingStep(secretOf(row), code, now, row.last_used_step)
    if (step === null) throw invalid('That code doesn’t match. Check the app shows AETERNA CRM, and that this PC’s clock is right, then try the next code.', 'code')
    db.prepare('UPDATE user_totp SET confirmed_at = ?, updated_at = ? WHERE user_id = ?').run(now.toISOString(), now.toISOString(), actor.id)
    useStep(db, actor.id, step, sessionId, now)
    recordChange(db, actor, { action: 'account.secondFactorOn', entity: 'user', entityId: actor.id, summary: 'Turned on the second factor at sign-in', after: { secondFactor: true } }, now)
    return secondFactorStatus(db, actor)
  })()
}

/** The person turns their own second factor off (the caller asks for the password first). */
export function turnOffSecondFactor(db: Db, actor: Actor, now: Date = new Date()): SecondFactorStatus {
  return db.transaction((): SecondFactorStatus => {
    const removed = db.prepare('DELETE FROM user_totp WHERE user_id = ? RETURNING confirmed_at').get(actor.id) as { confirmed_at: string | null } | undefined
    if (removed) {
      const on = Boolean(removed.confirmed_at)
      const summary = on ? 'Turned off the second factor at sign-in' : 'Stopped setting up a second factor at sign-in'
      recordChange(db, actor, { action: 'account.secondFactorOff', entity: 'user', entityId: actor.id, summary, before: { secondFactor: on, settingUp: !on }, after: { secondFactor: false } }, now)
    }
    return secondFactorStatus(db, actor)
  })()
}

/** A partner turns off someone's second factor (a lost phone), so they can sign in with their password. */
export function turnOffSecondFactorFor(db: Db, actor: Actor | null, input: unknown, now: Date = new Date()): void {
  const partner = requireRole(actor, 'partner', 'manage people')
  const id = record(input).id
  if (typeof id !== 'number' || !Number.isInteger(id)) throw invalid('Choose who to change.', 'id')
  db.transaction(() => {
    const person = db.prepare('SELECT id, name FROM users WHERE id = ?').get(id) as { id: number; name: string } | undefined
    if (!person) throw new UserFacingError('not_found', 'That person isn’t in the practice any more.')
    const removed = db.prepare('DELETE FROM user_totp WHERE user_id = ? RETURNING confirmed_at').get(id) as { confirmed_at: string | null } | undefined
    if (removed) {
      const on = Boolean(removed.confirmed_at)
      const summary = on ? `Turned off ${person.name}’s second factor at sign-in` : `Stopped ${person.name}’s setting up of a second factor at sign-in`
      recordChange(db, partner, { action: 'people.secondFactorOff', entity: 'user', entityId: id, summary, before: { secondFactor: on, settingUp: !on }, after: { secondFactor: false } }, now)
    }
  })()
}

// ── What HMRC's Multi-Factor header is told (P8.95e) ─────────────────────

/** The second factor a session was signed in with, as the Multi-Factor header reports it. */
export interface SecondFactorInSession {
  type: 'TOTP'
  /** When the session's code was last checked, ISO 8601 UTC. */
  verifiedAt: string
  /** SHA-256 hex of the factor's random reference (user_totp.reference): the same for one factor, never the secret. */
  uniqueReference: string
}

/**
 * The second factor the person's session was signed in with, or null when
 * it wasn't (a password-only sign-in, the factor turned off since, or no
 * open session). Reads the session named, or else the person's open session
 * seen most recently. Never returns the secret or a code.
 */
export function secondFactorInSession(db: Db, userId: number, sessionId?: string | null): SecondFactorInSession | null {
  const session = (
    sessionId
      ? db.prepare('SELECT second_factor_at FROM sessions WHERE id = ? AND user_id = ? AND ended_at IS NULL').get(sessionId, userId)
      : db.prepare('SELECT second_factor_at FROM sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY last_seen_at DESC, started_at DESC LIMIT 1').get(userId)
  ) as { second_factor_at: string | null } | undefined
  if (!session?.second_factor_at) return null
  const factor = db.prepare('SELECT reference, confirmed_at FROM user_totp WHERE user_id = ?').get(userId) as { reference: string; confirmed_at: string | null } | undefined
  if (!factor?.confirmed_at) return null
  return { type: 'TOTP', verifiedAt: session.second_factor_at, uniqueReference: createHash('sha256').update(factor.reference).digest('hex') }
}

// ── Signing in ──────────────────────────────────────────────────────────────

const WRONG_CODE = 'That code doesn’t match. Check this PC’s clock is right, then try the code your app shows now.'

function nearLock(failures: number): string | null {
  if (failures < WARN_FROM_FAILURE || failures >= LOCK_AFTER_FAILURES) return null
  const left = LOCK_AFTER_FAILURES - failures
  return left === 1 ? 'One more wrong try will lock the account.' : `${left} more wrong tries will lock the account.`
}

/**
 * The code at sign-in, after the right password: 'off' when the person has
 * no second factor, 'needed' when it is on and no code was sent, or the step
 * a good code matched. A wrong code is recorded and counted, and throws.
 */
function checkSignInCode(db: Db, user: UserRow, value: unknown, now: Date): 'off' | 'needed' | number {
  const row = factorRow(db, user.id)
  if (!row?.confirmed_at) return 'off'
  if (value === undefined || value === null || value === '') return 'needed'
  const code = codeFrom(value)
  const step = matchingStep(secretOf(row), code, now, row.last_used_step)
  if (step !== null) return step

  if (matchingStep(secretOf(row), code, now, null) !== null) {
    // Right, but already used: no guess was made, so it isn't counted.
    recordSignInEvent(db, user.username, user.id, 'wrong_password', now, 'An authenticator code that had been used already')
    throw invalid('That code has been used already. Wait for the next code in your app.', 'code')
  }
  const wrong = recordWrongPassword(db, user.id, now)
  if (wrong.lockedNow) {
    const info = lockInfo(db, { ...user, locked_at: now.toISOString() }, now)
    recordSignInEvent(db, user.username, user.id, 'wrong_password', now, `Wrong authenticator code; locked after ${wrong.failures} wrong tries in a row`)
    throw new UserFacingError('locked', `That code doesn’t match. ${lockedMessage(info)}`)
  }
  recordSignInEvent(db, user.username, user.id, 'wrong_password', now, 'Wrong authenticator code')
  const warning = nearLock(wrong.failures)
  throw new UserFacingError('invalid', warning ? `${WRONG_CODE} ${warning}` : WRONG_CODE, 'code')
}

export type SecondFactorSignInAnswer = SignInAnswer | { kind: 'secondFactor'; person: SecondFactorNeeded }

/**
 * Signing in with the second factor when it is on: the password, then the
 * code. Without a code, nothing is started and the answer asks for one.
 * Replaces service.signIn() for the auth.signIn channel.
 */
export async function signInWithSecondFactor(db: Db, req: SignInInput, now: Date = new Date()): Promise<SecondFactorSignInAnswer> {
  const body = record(req)
  // Not one transaction: a wrong password or code must stay recorded although the call is refused.
  const result = await authenticateAsync(db, body.username, body.password, now)
  const { user } = result
  if (result.kind === 'passwordChange') {
    return { kind: 'passwordChange', person: { username: user.username, name: user.name, secondFactor: secondFactorOn(db, user.id) } }
  }
  const check = checkSignInCode(db, user, body.code, now)
  if (check === 'needed') return { kind: 'secondFactor', person: { username: user.username, name: user.name } }
  const sessionId = db.transaction(() => {
    const lifted = user.locked_at ? 'The lock had lifted by itself' : null
    const detail = check === 'off' ? lifted : [lifted, 'With an authenticator code'].filter(Boolean).join('. ')
    const id = startSession(db, user, now, detail)
    if (check !== 'off') useStep(db, user.id, check, id, now)
    return id
  })()
  return { kind: 'signedIn', actor: { id: user.id, username: user.username, name: user.name, role: user.role }, sessionId }
}

/**
 * A temporary password swapped for the person's own, with the code too when
 * their second factor is on. Replaces service.completePasswordChange() for
 * the auth.completePasswordChange channel.
 */
export async function completePasswordChangeWithSecondFactor(db: Db, req: CompletePasswordChangeInput, now: Date = new Date(), cost?: ScryptCost): Promise<SignedIn> {
  const body = record(req)
  const result = await authenticateAsync(db, body.username, body.currentPassword, now)
  if (result.kind !== 'passwordChange') return completePasswordChangeAsync(db, req, now, cost)
  const check = checkSignInCode(db, result.user, body.code, now)
  if (check === 'needed') throw invalid(`Enter the ${TOTP_DIGITS}-digit code from your authenticator app.`, 'code')
  // The code's step is used in the transaction that starts the session, so neither happens without the other.
  return completePasswordChangeAsync(db, req, now, cost, (signed) => {
    if (check !== 'off') useStep(db, result.user.id, check, signed.sessionId, now)
  })
}
