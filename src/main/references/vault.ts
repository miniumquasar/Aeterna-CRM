/**
 * The vault: stored logins for the practice and its clients, sealed under a
 * passphrase that is never written anywhere.
 *
 *   key        scrypt(passphrase, salt), derived when a partner or manager
 *              types the passphrase to unlock. Only a verifier (an HMAC of a
 *              fixed label under the key) is stored, in vault_keys, one row
 *              per passphrase version.
 *   secrets    each secret of a login (password, recovery words, backup
 *              codes, …) is AES-256-GCM sealed on its own with a fresh IV and
 *              authenticated against its login's id, field and label, so a
 *              ciphertext copied anywhere else fails to open. Posted
 *              authorisation codes are sealed the same way on their row.
 *   unlocked   the key lives in main-process memory only, and is wiped after
 *              VAULT_IDLE_MINUTES without use, on Lock, and at exit. Five
 *              wrong passphrases in a row pause unlocking for 30 seconds.
 *              While the first-run wizard is open the idle lock waits, so a
 *              long import does not end with a locked vault; setup.finish
 *              starts the idle time again (07 §17.2, companion 2).
 *   the switch a partner switches storing government sign-ins on for the
 *              practice (off on a fresh install).
 *   permission a client's government sign-in is stored only while the
 *              client's written permission is on record; withdrawing it
 *              deletes that client's sign-ins at once, with no key needed.
 *   reveals    every reveal is recorded in the audit log, with whether the
 *              client was present for a client's government sign-in. Secret
 *              values never go into the log.
 *   the sheet  the passphrase just chosen can be printed once, for a short
 *              while, then it is gone from memory too.
 *
 * Losing the passphrase means the stored secrets can't be opened again: a
 * copy of the database and its key file is not enough, which is the point.
 * Every function takes the database, the person acting and the time, so the
 * rules are tested here and the handlers stay thin.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { PersonRef } from '@shared/contracts/clients'
import type {
  CredentialConsent,
  GovernmentSignInSetting,
  RecordConsentsResult,
  VaultChangeResult,
  VaultEntry,
  VaultRevealResult,
  VaultSecretInfo,
  VaultSheetRecord,
  VaultStatus,
  WithdrawConsentResult
} from '@shared/contracts/references'
import { formatInstant, todayInLondon } from '@shared/domain/dates'
import {
  CONSENT_METHODS,
  CONSENT_METHOD_LABELS,
  GOVERNMENT_SIGN_IN_NEEDS_PERMISSION,
  GOVERNMENT_SIGN_IN_SWITCH_OFF,
  LOGIN_KIND_LABELS,
  SECRET_FIELDS,
  SECRET_FIELD_LABELS,
  SHEET_WINDOW_MINUTES,
  VAULT_IDLE_MINUTES,
  isGovernmentSignIn,
  loginFlags,
  passphraseProblem,
  type ConsentMethod,
  type LoginKind,
  type SecretField
} from '@shared/domain/reference-types'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { SYSTEM_ACTOR, recordChange } from '../access/audit'
import { assertClientAccess, requireRole } from '../access/policy'
import { firmName } from '../auth'
import type { BackupPlatform } from '../backup/platform'
import type { Db } from '../db/connection'
import { getSetting, setSetting } from '../db/settings'
import { onSessionEnd } from '../ipc/context'
import { UserFacingError, conflict, forbidden, invalid, notFound } from '../ipc/errors'
import { oneOf, optionalBoolean, optionalText, record, requiredDate, requiredId, requiredText } from '../ipc/input'
import { licensedFileName } from '../licence/gate'
import { writeFileAtomic } from '../system/atomic-write'
import { LIMITS, nowIso, person } from './common'
import { vaultSheetHtml } from './vault-sheet'

// ── Key handling ────────────────────────────────────────────────────────────

export interface KdfParams {
  N: number
  r: number
  p: number
}

/** 128 MiB of memory and about half a second: a passphrase is typed a few times a day. */
export const DEFAULT_KDF: KdfParams = { N: 2 ** 17, r: 8, p: 1 }
const MAX_FAILURES = 5
const PAUSE_MS = 30_000
const VERIFIER_LABEL = 'aeterna-vault-verifier-v1'
const SEALED_PREFIX = 'vault1:'
/** A sealed value's GCM tag, bytes 12 to 27 after its 12-byte IV: the only length it is opened with. */
const TAG_BYTES = 16
const SETTINGS_GROUP = 'vault'

let kdfForNewKeys: KdfParams = DEFAULT_KDF

/** Tests derive keys cheaply; null restores the real cost. */
export function setVaultKdf(kdf: KdfParams | null): void {
  kdfForNewKeys = kdf ?? DEFAULT_KDF
}

interface PendingSheet {
  passphrase: string
  version: number
  untilMs: number
}

interface VaultState {
  key: Buffer | null
  version: number
  lastUseMs: number
  failures: number
  pausedUntilMs: number
  sheet: PendingSheet | null
  /** The first-run wizard is open: the idle lock waits (pauseVaultIdleLock). */
  idlePaused: boolean
}

const fresh = (): VaultState => ({ key: null, version: 0, lastUseMs: 0, failures: 0, pausedUntilMs: 0, sheet: null, idlePaused: false })

let state: VaultState = fresh()

/** Wipes the key and forgets everything held in memory (registration, exit, tests). */
export function resetVault(): void {
  if (state.key) state.key.fill(0)
  state = fresh()
}

interface KeyRow {
  version: number
  salt: string
  n: number
  r: number
  p: number
  verifier: string
}

const keyRow = (db: Db): KeyRow | undefined => db.prepare('SELECT version, salt, n, r, p, verifier FROM vault_keys ORDER BY version DESC LIMIT 1').get() as KeyRow | undefined

const scryptOptions = (kdf: KdfParams) => ({ N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 512 * 1024 * 1024 })

/**
 * scrypt(passphrase, salt), derived on libuv's thread pool, so the main
 * thread keeps answering IPC and window events during the half second.
 */
const deriveKeyAsync = (passphrase: string, salt: Buffer, kdf: KdfParams): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(passphrase.normalize('NFKC'), salt, 32, scryptOptions(kdf), (err, key) => (err ? reject(err) : resolve(key)))
  })

const verifierFor = (key: Buffer): Buffer => createHmac('sha256', key).update(VERIFIER_LABEL).digest()

const matches = (key: Buffer, row: KeyRow): boolean => {
  const expected = Buffer.from(row.verifier, 'base64')
  const actual = verifierFor(key)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

const idleMs = VAULT_IDLE_MINUTES * 60_000

const LOCK_SUMMARY = {
  asked: 'Locked the vault',
  idle: `The vault locked itself after ${VAULT_IDLE_MINUTES} minutes without use`,
  session: 'The vault locked itself because the person using AETERNA CRM signed out or was signed out'
} as const

function lockNow(db: Db, actor: Actor | null, now: Date, reason: keyof typeof LOCK_SUMMARY): void {
  if (!state.key) return
  state.key.fill(0)
  state.key = null
  recordChange(db, reason === 'asked' ? actor : SYSTEM_ACTOR, { action: 'vault.lock', entity: 'vault', entityId: state.version, summary: LOCK_SUMMARY[reason] }, now)
}

/** Counts the sessions that have ended: a passphrase still being checked when one ends must not unlock the vault afterwards. */
let sessionsEnded = 0

/**
 * A session ended (sign-out, idle, access off, a closed window, a second
 * sign-in on the window): the key is wiped at once and the passphrase sheet
 * waiting to be printed is forgotten, so the next person starts with the
 * vault locked. The pause after wrong passphrases is kept.
 */
export function lockVaultAtSessionEnd(db: Db, now: Date): void {
  sessionsEnded += 1
  state.sheet = null
  // The wizard's pause belongs to the session that opened it.
  state.idlePaused = false
  if (!state.key) return
  try {
    lockNow(db, null, now, 'session')
  } finally {
    // Whatever the audit entry did, the key is gone.
    if (state.key) {
      state.key.fill(0)
      state.key = null
    }
  }
}

onSessionEnd('references.vault', (db, _ended, now) => lockVaultAtSessionEnd(db, now))

/** True when a session ended since `sinceCount` was read: the key just derived is wiped and must not be kept. */
function sessionEndedSince(sinceCount: number, key: Buffer): boolean {
  if (sessionsEnded === sinceCount) return false
  key.fill(0)
  return true
}

/**
 * The idle check. While the wizard is open (`paused`) the vault counts as in
 * use, so it never locks itself and its lock time keeps moving; Lock, a
 * session ending and exit still wipe the key. The passphrase sheet's window
 * is never stretched.
 */
function expireIfIdle(db: Db, now: Date, paused = state.idlePaused): void {
  if (state.key && paused) state.lastUseMs = Math.max(state.lastUseMs, now.getTime())
  else if (state.key && now.getTime() - state.lastUseMs > idleMs) lockNow(db, null, now, 'idle')
  if (state.sheet && now.getTime() > state.sheet.untilMs) state.sheet = null
}

/**
 * Pauses the idle lock while `setup.status` reports the first-run wizard
 * open, and resumes it at `setup.finish` (07 §17.2, companion 2): a long
 * workbook import must not end with a locked vault at the passwords panel,
 * whose inline unlock stays as the fallback. A key already past its idle
 * time is locked before the pause takes hold; resuming starts the idle time
 * from now, so the vault locks itself VAULT_IDLE_MINUTES later unless used.
 */
export function pauseVaultIdleLock(db: Db, paused: boolean, now: Date): void {
  if (state.idlePaused === paused) return
  if (paused) expireIfIdle(db, now, false)
  else if (state.key) state.lastUseMs = now.getTime()
  state.idlePaused = paused
}

/** The key, for sealing and opening; refuses while locked. Using it keeps the vault open. */
export function vaultKey(db: Db, now: Date): { key: Buffer; version: number } {
  expireIfIdle(db, now)
  if (!state.key) throw new UserFacingError('locked', 'The vault is locked. Unlock it with the vault passphrase first.')
  state.lastUseMs = now.getTime()
  return { key: state.key, version: state.version }
}

/** True while the key is in memory (and not yet idle). */
export function vaultUnlocked(db: Db, now: Date): boolean {
  expireIfIdle(db, now)
  return state.key !== null
}

function seal(key: Buffer, aad: string, plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return SEALED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')
}

function open(key: Buffer, aad: string, stored: string): string | null {
  if (!stored.startsWith(SEALED_PREFIX)) return null
  const raw = Buffer.from(stored.slice(SEALED_PREFIX.length), 'base64')
  if (raw.length < 28) return null
  try {
    // The tag's length is fixed here, so a shorter one is refused rather than checked only as far as it goes.
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: TAG_BYTES })
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

/** Seals a value under the current key (the vault must be unlocked). */
export function sealForVault(db: Db, aad: string, plaintext: string, now: Date): { sealed: string; keyVersion: number } {
  const { key, version } = vaultKey(db, now)
  return { sealed: seal(key, aad, plaintext), keyVersion: version }
}

/** Opens a value sealed under the current key; null when it was changed, copied or sealed under another passphrase. */
export function openFromVault(db: Db, aad: string, stored: string, keyVersion: number, now: Date): string | null {
  const { key, version } = vaultKey(db, now)
  if (keyVersion !== version) return null
  return open(key, aad, stored)
}

const secretAad = (credentialId: number, field: string, label: string): string => `aeterna-vault:secret:${credentialId}:${field}:${label}`

/** Seals one secret of a login under the current key, as the vault stores it (the workbook loader adds a password to a login held without one). */
export function sealSecret(db: Db, credentialId: number, field: SecretField, label: string, value: string, now: Date): { sealed: string; keyVersion: number } {
  return sealForVault(db, secretAad(credentialId, field, label), value, now)
}
export const authorisationCodeAad = (authorisationId: number): string => `aeterna-vault:code:${authorisationId}`

// ── Status ──────────────────────────────────────────────────────────────────

export function governmentSignIn(db: Db): GovernmentSignInSetting {
  const v = getSetting<Partial<GovernmentSignInSetting>>(db, SETTINGS_GROUP, 'governmentSignIn')
  return { allowed: v?.allowed === true, changedBy: v?.changedBy ?? null, changedAt: v?.changedAt ?? null }
}

export const governmentSignInAllowed = (db: Db): boolean => governmentSignIn(db).allowed

function sheetRecord(db: Db): VaultSheetRecord | null {
  const v = getSetting<Partial<VaultSheetRecord>>(db, SETTINGS_GROUP, 'sheet')
  return v && typeof v.at === 'string' && typeof v.by === 'string' && (v.method === 'print' || v.method === 'pdf') && typeof v.keyVersion === 'number' ? (v as VaultSheetRecord) : null
}

/** True once a passphrase exists (the setup wizard's probe). */
export const vaultSetUp = (db: Db): boolean => keyRow(db) !== undefined

export function vaultStatus(db: Db, actor: Actor | null, now: Date): VaultStatus {
  expireIfIdle(db, now)
  const row = keyRow(db)
  const version = row?.version ?? 0
  const sheet = sheetRecord(db)
  const pending = state.sheet && state.sheet.version === version ? state.sheet : null
  const counts = db
    .prepare(
      `SELECT (SELECT count(*) FROM credential_vault) AS logins, (SELECT count(*) FROM credential_consents WHERE withdrawn_on IS NULL) AS consents,
         (SELECT count(*) FROM credential_vault v WHERE v.login_id IS NULL OR NOT EXISTS (SELECT 1 FROM credential_secrets s WHERE s.credential_id = v.id AND s.field = 'password')) AS follow_up`
    )
    .get() as { logins: number; consents: number; follow_up: number }
  const partner = !!actor && actor.role === 'partner'
  return {
    setUp: row !== undefined,
    unlocked: state.key !== null,
    locksAt: state.key ? new Date(state.lastUseMs + idleMs).toISOString() : null,
    keyVersion: version,
    governmentSignIn: governmentSignIn(db),
    sheet: {
      availableUntil: pending && partner ? new Date(pending.untilMs).toISOString() : null,
      last: sheet,
      outOfDate: sheet !== null && sheet.keyVersion !== version
    },
    pausedUntil: state.pausedUntilMs > now.getTime() ? new Date(state.pausedUntilMs).toISOString() : null,
    counts: { logins: counts.logins, clientsWithPermission: counts.consents, toFollowUp: counts.follow_up },
    can: { manage: !!actor && roleAtLeast(actor.role, 'manager'), setUp: partner && row === undefined, administer: partner }
  }
}

// ── Setting up, unlocking, locking ──────────────────────────────────────────

function checkedPassphrase(body: Record<string, unknown>, field: string, confirmField: string | null, against: { current?: string | null } = {}): string {
  const passphrase = body[field]
  if (typeof passphrase !== 'string') throw invalid('Enter a passphrase.', field)
  const problem = passphraseProblem(passphrase, against)
  if (problem) throw invalid(problem, field)
  if (confirmField !== null && body[confirmField] !== passphrase) throw invalid('The two passphrases don’t match. Type the same one in both boxes.', confirmField)
  return passphrase
}

function installKey(key: Buffer, version: number, passphrase: string, now: Date): void {
  if (state.key) state.key.fill(0)
  state.key = key
  state.version = version
  state.lastUseMs = now.getTime()
  state.failures = 0
  state.sheet = { passphrase, version, untilMs: now.getTime() + SHEET_WINDOW_MINUTES * 60_000 }
}

export async function setUpVault(db: Db, actor: Actor, req: unknown, now: Date): Promise<VaultStatus> {
  requireRole(actor, 'partner', 'set up the vault')
  if (keyRow(db)) throw conflict('The vault is already set up. A partner can change its passphrase in Settings → Vault.')
  const body = record(req)
  const passphrase = checkedPassphrase(body, 'passphrase', 'confirm')
  const kdf = kdfForNewKeys
  const salt = randomBytes(16)
  const ended = sessionsEnded
  const key = await deriveKeyAsync(passphrase, salt, kdf)
  try {
    db.transaction(() => {
      // A set-up that finished while this key was being derived wins.
      if (keyRow(db)) throw conflict('The vault was set up while this was being saved. Unlock it with the passphrase chosen then.')
      db.prepare('INSERT INTO vault_keys (version, kdf, salt, n, r, p, verifier, created_by, created_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        'scrypt',
        salt.toString('base64'),
        kdf.N,
        kdf.r,
        kdf.p,
        verifierFor(key).toString('base64'),
        actor.id,
        nowIso(now)
      )
      recordChange(db, actor, { action: 'vault.setUp', entity: 'vault', entityId: 1, summary: 'Set up the vault with its first passphrase', after: { version: 1 } }, now)
    })()
  } catch (err) {
    key.fill(0)
    throw err
  }
  // The passphrase is set either way; the key is kept only if nobody was signed out meanwhile.
  if (!sessionEndedSince(ended, key)) installKey(key, 1, passphrase, now)
  return vaultStatus(db, actor, now)
}

function pausedMessage(now: Date): string {
  return `Too many wrong passphrases. Try again in ${Math.max(1, Math.ceil((state.pausedUntilMs - now.getTime()) / 1000))} seconds.`
}

const PASSPHRASE_MOVED = 'The vault passphrase was changed while this was being checked. Try again with the new passphrase.'

/** Refuses when the passphrase changed while a key was being derived against an older row. */
function assertStillCurrent(db: Db, row: KeyRow): void {
  if (keyRow(db)?.version !== row.version) throw conflict(PASSPHRASE_MOVED)
}

/**
 * Derives the key for a typed passphrase against the current row, off the
 * main thread; a wrong one counts towards the pause.
 */
async function keyForPassphrase(db: Db, actor: Actor, passphrase: string, failedAction: string, now: Date): Promise<{ key: Buffer; row: KeyRow }> {
  const row = keyRow(db)
  if (!row) throw conflict('The vault hasn’t been set up yet. A partner sets it up in Settings → Vault.')
  if (now.getTime() < state.pausedUntilMs) throw new UserFacingError('locked', pausedMessage(now))
  const key = await deriveKeyAsync(passphrase, Buffer.from(row.salt, 'base64'), { N: row.n, r: row.r, p: row.p })
  try {
    assertStillCurrent(db, row)
  } catch (err) {
    key.fill(0)
    throw err
  }
  if (!matches(key, row)) {
    key.fill(0)
    state.failures += 1
    if (state.failures >= MAX_FAILURES) {
      state.failures = 0
      state.pausedUntilMs = now.getTime() + PAUSE_MS
    }
    recordChange(db, actor, { action: failedAction, entity: 'vault', entityId: row.version, summary: 'Typed a wrong vault passphrase' }, now)
    throw invalid('That passphrase isn’t right.', 'passphrase')
  }
  state.failures = 0
  return { key, row }
}

export async function unlockVault(db: Db, actor: Actor, req: unknown, now: Date): Promise<VaultStatus> {
  requireRole(actor, 'manager', 'unlock the vault')
  const body = record(req)
  const passphrase = typeof body.passphrase === 'string' ? body.passphrase : ''
  if (!passphrase) throw invalid('Enter the vault passphrase.', 'passphrase')
  const ended = sessionsEnded
  const { key, row } = await keyForPassphrase(db, actor, passphrase, 'vault.unlockFailed', now)
  // Signed out while the passphrase was being checked: the vault stays locked.
  if (sessionEndedSince(ended, key)) throw new UserFacingError('unauthenticated', 'Sign in to carry on.')
  if (state.key) state.key.fill(0)
  state.key = key
  state.version = row.version
  state.lastUseMs = now.getTime()
  recordChange(db, actor, { action: 'vault.unlock', entity: 'vault', entityId: row.version, summary: 'Unlocked the vault' }, now)
  return vaultStatus(db, actor, now)
}

export function lockVault(db: Db, actor: Actor, now: Date): VaultStatus {
  lockNow(db, actor, now, 'asked')
  return vaultStatus(db, actor, now)
}

export function setGovernmentSignIn(db: Db, actor: Actor, req: unknown, now: Date): VaultStatus {
  requireRole(actor, 'partner', 'change whether government sign-ins are stored')
  const allowed = optionalBoolean(record(req).allowed, 'allowed', 'The switch')
  if (allowed === null) throw invalid('Say whether government sign-ins may be stored.', 'allowed')
  const before = governmentSignIn(db)
  const after: GovernmentSignInSetting = { allowed, changedBy: actor.name, changedAt: nowIso(now) }
  db.transaction(() => {
    setSetting(db, SETTINGS_GROUP, 'governmentSignIn', after, actor.id)
    recordChange(
      db,
      actor,
      { action: 'vault.switch', entity: 'vault', entityId: 'governmentSignIn', summary: allowed ? 'Switched on storing government sign-ins for the practice' : 'Switched off storing government sign-ins for the practice', before, after },
      now
    )
  })()
  return vaultStatus(db, actor, now)
}

// ── Changing the passphrase ─────────────────────────────────────────────────

interface SecretRow {
  id: number
  credential_id: number
  field: SecretField
  label: string
  secret_enc: string
  key_version: number
  reveal_count: number
  last_revealed_at: string | null
  last_revealed_by_name: string | null
  updated_at: string
}

/**
 * Every stored secret and posted code is opened with the current passphrase
 * and sealed again under the new one, in one transaction with the new key
 * row: everything moves or nothing does, and the old passphrase stops
 * working at once. Both keys are derived off the main thread; a change that
 * finished in the meantime refuses this one, so nothing is sealed twice.
 */
export async function changePassphrase(db: Db, actor: Actor, req: unknown, now: Date): Promise<VaultChangeResult> {
  requireRole(actor, 'partner', 'change the vault passphrase')
  const body = record(req)
  const current = typeof body.current === 'string' ? body.current : ''
  if (!current) throw invalid('Enter the current passphrase.', 'current')
  const next = checkedPassphrase(body, 'passphrase', 'confirm', { current })
  const ended = sessionsEnded
  const { key: oldKey, row } = await keyForPassphrase(db, actor, current, 'vault.changePassphraseFailed', now)
  const kdf = kdfForNewKeys
  const salt = randomBytes(16)
  let newKey: Buffer
  try {
    newKey = await deriveKeyAsync(next, salt, kdf)
  } catch (err) {
    oldKey.fill(0)
    throw err
  }
  const version = row.version + 1
  let resealed = 0
  try {
    db.transaction(() => {
      assertStillCurrent(db, row)
      db.prepare('INSERT INTO vault_keys (version, kdf, salt, n, r, p, verifier, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        version,
        'scrypt',
        salt.toString('base64'),
        kdf.N,
        kdf.r,
        kdf.p,
        verifierFor(newKey).toString('base64'),
        actor.id,
        nowIso(now)
      )
      const secrets = db
        .prepare('SELECT s.id, s.credential_id, s.field, s.label, s.secret_enc, s.key_version, v.platform FROM credential_secrets s JOIN credential_vault v ON v.id = s.credential_id ORDER BY s.id')
        .all() as Array<{ id: number; credential_id: number; field: SecretField; label: string; secret_enc: string; key_version: number; platform: string }>
      const updateSecret = db.prepare('UPDATE credential_secrets SET secret_enc = ?, key_version = ?, updated_at = ? WHERE id = ?')
      for (const s of secrets) {
        const value = s.key_version === row.version ? open(oldKey, secretAad(s.credential_id, s.field, s.label), s.secret_enc) : null
        if (value === null) {
          throw conflict(`Nothing was changed: one stored item can’t be opened with the current passphrase (the ${SECRET_FIELD_LABELS[s.field].toLowerCase()} for ${s.platform}). Remove or re-enter it, then change the passphrase.`)
        }
        updateSecret.run(seal(newKey, secretAad(s.credential_id, s.field, s.label), value), version, nowIso(now), s.id)
        resealed += 1
      }
      const codes = db.prepare('SELECT a.id, a.code_enc, a.code_key_version, a.service FROM agent_authorisations a WHERE a.code_enc IS NOT NULL ORDER BY a.id').all() as Array<{ id: number; code_enc: string; code_key_version: number; service: string }>
      const updateCode = db.prepare('UPDATE agent_authorisations SET code_enc = ?, code_key_version = ?, updated_at = ? WHERE id = ?')
      for (const c of codes) {
        const value = c.code_key_version === row.version ? open(oldKey, authorisationCodeAad(c.id), c.code_enc) : null
        if (value === null) throw conflict('Nothing was changed: one posted authorisation code can’t be opened with the current passphrase. Clear or re-enter it, then change the passphrase.')
        updateCode.run(seal(newKey, authorisationCodeAad(c.id), value), version, nowIso(now), c.id)
        resealed += 1
      }
      // The old passphrase's settings go: nothing is sealed under them any more.
      db.prepare('DELETE FROM vault_keys WHERE version < ?').run(version)
      recordChange(
        db,
        actor,
        { action: 'vault.changePassphrase', entity: 'vault', entityId: version, summary: `Changed the vault passphrase and sealed ${resealed.toLocaleString('en-GB')} stored item${resealed === 1 ? '' : 's'} again`, before: { version: row.version }, after: { version, resealed } },
        now
      )
    })()
  } catch (err) {
    newKey.fill(0)
    oldKey.fill(0)
    throw err
  }
  oldKey.fill(0)
  if (!sessionEndedSince(ended, newKey)) installKey(newKey, version, next, now)
  return { status: vaultStatus(db, actor, now), resealed }
}

// ── The passphrase sheet ────────────────────────────────────────────────────

/**
 * Prints the passphrase sheet, or saves it as a PDF. Just after the
 * passphrase is chosen the app still holds it, for one print; at any other
 * time the passphrase is typed in and checked first, so a mistyped one is
 * never put on paper, then printed and not kept. False when the person
 * cancelled.
 */
export async function outputPassphraseSheet(db: Db, actor: Actor, req: unknown, method: 'print' | 'pdf', platform: BackupPlatform, now: Date): Promise<boolean> {
  requireRole(actor, 'partner', 'print the passphrase sheet')
  expireIfIdle(db, now)
  const row = keyRow(db)
  if (!row) throw conflict('The vault hasn’t been set up yet, so there is no passphrase to print.')
  const typed = req && typeof req === 'object' && typeof (req as { passphrase?: unknown }).passphrase === 'string' ? (req as { passphrase: string }).passphrase : ''
  let passphrase: string
  let pending = false
  if (typed) {
    (await keyForPassphrase(db, actor, typed, 'vault.passphraseCheckFailed', now)).key.fill(0)
    passphrase = typed
  } else if (state.sheet && state.sheet.version === row.version) {
    passphrase = state.sheet.passphrase
    pending = true
  } else {
    throw invalid('Type the vault passphrase to print its sheet.', 'passphrase')
  }
  const html = vaultSheetHtml({ passphrase, firmName: firmName(db), printedBy: actor.name, printedAt: formatInstant(now, { time: true }), keyVersion: row.version })
  if (method === 'pdf') {
    const path = await platform.chooseSavePath({ title: 'Save the vault passphrase sheet', defaultPath: licensedFileName('Vault passphrase sheet', 'pdf', firmName(db), now), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (!path) return false
    const pdf = await platform.renderPdf(html)
    writeFileAtomic(path.toLowerCase().endsWith('.pdf') ? path : `${path}.pdf`, pdf, { mode: 0o600 })
  } else if (!(await platform.printHtml(html))) {
    return false
  }
  if (pending) state.sheet = null
  const saved: VaultSheetRecord = { at: nowIso(now), by: actor.name, method, keyVersion: row.version }
  db.transaction(() => {
    setSetting(db, SETTINGS_GROUP, 'sheet', saved, actor.id)
    recordChange(db, actor, { action: method === 'pdf' ? 'vault.saveSheetPdf' : 'vault.printSheet', entity: 'vault', entityId: row.version, summary: method === 'pdf' ? 'Saved the vault passphrase sheet as a PDF' : 'Printed the vault passphrase sheet', after: { version: row.version } }, now)
  })()
  return true
}

// ── The client's permission ─────────────────────────────────────────────────

interface ConsentRow {
  id: number
  client_id: number
  given_on: string
  method: ConsentMethod
  evidence: string | null
  scope: string | null
  notes: string | null
  recorded_by: number | null
  recorded_by_name: string | null
  recorded_at: string
  withdrawn_on: string | null
  withdrawn_by: number | null
  withdrawn_by_name: string | null
}

const SELECT_CONSENT = `
  SELECT c.*, r.name AS recorded_by_name, w.name AS withdrawn_by_name FROM credential_consents c
  LEFT JOIN users r ON r.id = c.recorded_by LEFT JOIN users w ON w.id = c.withdrawn_by`

const toConsent = (r: ConsentRow): CredentialConsent => ({
  id: r.id,
  clientId: r.client_id,
  givenOn: r.given_on,
  method: r.method,
  methodLabel: CONSENT_METHOD_LABELS[r.method],
  evidence: r.evidence,
  scope: r.scope,
  notes: r.notes,
  recordedBy: person(r.recorded_by, r.recorded_by_name),
  recordedAt: r.recorded_at,
  withdrawnOn: r.withdrawn_on,
  withdrawnBy: person(r.withdrawn_by, r.withdrawn_by_name),
  active: r.withdrawn_on === null
})

export function activeConsent(db: Db, clientId: number): CredentialConsent | null {
  const row = db.prepare(`${SELECT_CONSENT} WHERE c.client_id = ? AND c.withdrawn_on IS NULL`).get(clientId) as ConsentRow | undefined
  return row ? toConsent(row) : null
}

export function consentHistory(db: Db, clientId: number): CredentialConsent[] {
  return (db.prepare(`${SELECT_CONSENT} WHERE c.client_id = ? ORDER BY c.recorded_at DESC, c.id DESC`).all(clientId) as ConsentRow[]).map(toConsent)
}

/** Of these clients, the ones whose permission is on record. */
export function clientsWithConsent(db: Db, clientIds: readonly number[]): Set<number> {
  if (clientIds.length === 0) return new Set()
  const rows = db.prepare('SELECT client_id FROM credential_consents WHERE withdrawn_on IS NULL AND client_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(clientIds)) as Array<{ client_id: number }>
  return new Set(rows.map((r) => r.client_id))
}

const clientName = (db: Db, clientId: number): string => (db.prepare('SELECT name FROM clients WHERE id = ?').get(clientId) as { name: string } | undefined)?.name ?? 'the client'

export function recordConsent(db: Db, actor: Actor, req: unknown, now: Date): CredentialConsent {
  requireRole(actor, 'manager', 'record a client’s permission')
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const givenOn = requiredDate(body.givenOn, 'givenOn', 'The date the client gave permission')
  if (givenOn > todayInLondon(now)) throw invalid('The permission date can’t be in the future.', 'givenOn')
  const method = oneOf(body.method, CONSENT_METHODS, 'method', 'How the client gave permission')
  const evidence = optionalText(body.evidence, 'evidence', 'Where the permission is filed', { max: LIMITS.context })
  const scope = optionalText(body.scope, 'scope', 'What it covers', { max: LIMITS.context })
  const notes = optionalText(body.notes, 'notes', 'The notes', { max: LIMITS.notes })
  const existing = activeConsent(db, clientId)
  if (existing) throw conflict(`Permission is already on record for ${clientName(db, clientId)}, given ${existing.givenOn}. Withdraw it before recording a new one.`)
  return db.transaction((): CredentialConsent => {
    const r = db
      .prepare('INSERT INTO credential_consents (client_id, given_on, method, evidence, scope, notes, recorded_by, recorded_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(clientId, givenOn, method, evidence, scope, notes, actor.id, nowIso(now), nowIso(now))
    const consent = toConsent(db.prepare(`${SELECT_CONSENT} WHERE c.id = ?`).get(Number(r.lastInsertRowid)) as ConsentRow)
    recordChange(
      db,
      actor,
      { action: 'vault.recordConsent', entity: 'credential_consent', entityId: consent.id, clientId, summary: `Recorded ${clientName(db, clientId)}’s permission to hold their government sign-in (${CONSENT_METHOD_LABELS[method].toLowerCase()})`, after: { given_on: givenOn, method, evidence, scope } },
      now
    )
    return consent
  })()
}

/** Permission in one step for several clients (a partner): one record each; those with one already are left as they are. */
export function recordConsents(db: Db, actor: Actor, req: unknown, now: Date): RecordConsentsResult {
  requireRole(actor, 'partner', 'record permission for several clients at once')
  const body = record(req)
  if (!Array.isArray(body.clientIds) || body.clientIds.some((id) => typeof id !== 'number' || !Number.isInteger(id) || id < 1)) throw invalid('Choose the clients first.', 'clientIds')
  const clientIds = [...new Set(body.clientIds as number[])]
  if (clientIds.length === 0) throw invalid('Choose the clients first.', 'clientIds')
  if (clientIds.length > 5000) throw invalid('That is more clients than can be recorded at once.', 'clientIds')
  const givenOn = requiredDate(body.givenOn, 'givenOn', 'The date the clients gave permission')
  if (givenOn > todayInLondon(now)) throw invalid('The permission date can’t be in the future.', 'givenOn')
  const method = oneOf(body.method, CONSENT_METHODS, 'method', 'How the clients gave permission')
  const evidence = optionalText(body.evidence, 'evidence', 'Where the permission is filed', { max: LIMITS.context })
  const scope = optionalText(body.scope, 'scope', 'What it covers', { max: LIMITS.context })
  const notes = optionalText(body.notes, 'notes', 'The notes', { max: LIMITS.notes })
  return db.transaction((): RecordConsentsResult => {
    let recorded = 0
    let alreadyOnRecord = 0
    for (const clientId of clientIds) {
      const client = db.prepare('SELECT id, name FROM clients WHERE id = ?').get(clientId) as { id: number; name: string } | undefined
      if (!client) throw notFound('One of the clients no longer exists.')
      if (activeConsent(db, clientId)) {
        alreadyOnRecord += 1
        continue
      }
      const r = db
        .prepare('INSERT INTO credential_consents (client_id, given_on, method, evidence, scope, notes, recorded_by, recorded_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(clientId, givenOn, method, evidence, scope, notes, actor.id, nowIso(now), nowIso(now))
      recordChange(
        db,
        actor,
        { action: 'vault.recordConsent', entity: 'credential_consent', entityId: Number(r.lastInsertRowid), clientId, summary: `Recorded ${client.name}’s permission to hold their government sign-in (${CONSENT_METHOD_LABELS[method].toLowerCase()})`, after: { given_on: givenOn, method, evidence, scope } },
        now
      )
      recorded += 1
    }
    recordChange(db, actor, { action: 'vault.recordConsents', entity: 'credential_consent', entityId: 'several', summary: `Recorded permission for ${recorded.toLocaleString('en-GB')} client${recorded === 1 ? '' : 's'} at once (${alreadyOnRecord} already on record)`, after: { recorded, already_on_record: alreadyOnRecord, given_on: givenOn, method } }, now)
    return { recorded, alreadyOnRecord }
  })()
}

/**
 * Ends the client's permission and deletes their stored government sign-ins
 * at once. Needs no key, so it works while the vault is locked, and the
 * channel stays open while the licence is lapsed.
 */
export function withdrawConsent(db: Db, actor: Actor, req: unknown, now: Date): WithdrawConsentResult {
  requireRole(actor, 'manager', 'withdraw a client’s permission')
  const clientId = requiredId(record(req).clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const active = activeConsent(db, clientId)
  if (!active) throw notFound(`No permission is on record for ${clientName(db, clientId)}.`)
  const today = todayInLondon(now)
  return db.transaction((): WithdrawConsentResult => {
    db.prepare('UPDATE credential_consents SET withdrawn_on = ?, withdrawn_by = ? WHERE id = ?').run(today, actor.id, active.id)
    const removed = db.prepare("DELETE FROM credential_vault WHERE owner = 'client' AND client_id = ? AND kind = 'government_sign_in'").run(clientId).changes
    const consent = toConsent(db.prepare(`${SELECT_CONSENT} WHERE c.id = ?`).get(active.id) as ConsentRow)
    recordChange(
      db,
      actor,
      {
        action: 'vault.withdrawConsent',
        entity: 'credential_consent',
        entityId: active.id,
        clientId,
        summary: `Withdrew ${clientName(db, clientId)}’s permission and deleted ${removed.toLocaleString('en-GB')} stored government sign-in${removed === 1 ? '' : 's'}`,
        before: { given_on: active.givenOn, method: active.method },
        after: { withdrawn_on: today, removed_government_sign_ins: removed }
      },
      now
    )
    return { consent, removedLogins: removed }
  })()
}

/** How many permission records name the person (recorded or withdrew). */
export function countConsentsNaming(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM credential_consents WHERE recorded_by = ? OR withdrawn_by = ?').get(userId, userId) as { n: number }).n
}

/** How many permission records a client has (a record the practice must keep). */
export function countConsents(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM credential_consents WHERE client_id = ?').get(clientId) as { n: number }).n
}

// ── Stored logins ───────────────────────────────────────────────────────────

interface EntryRow {
  id: number
  owner: 'client' | 'practice'
  client_id: number | null
  kind: LoginKind
  platform: string
  login_id: string | null
  url: string | null
  notes: string | null
  updated_at: string
  updated_by_name: string | null
}

const SELECT_ENTRY = 'SELECT v.*, u.name AS updated_by_name FROM credential_vault v LEFT JOIN users u ON u.id = v.updated_by'

function secretsFor(db: Db, ids: number[], currentVersion: number): Map<number, VaultSecretInfo[]> {
  const out = new Map<number, VaultSecretInfo[]>()
  if (ids.length === 0) return out
  const rows = db
    .prepare(
      `SELECT s.*, u.name AS last_revealed_by_name FROM credential_secrets s LEFT JOIN users u ON u.id = s.last_revealed_by
       WHERE s.credential_id IN (SELECT value FROM json_each(?)) ORDER BY s.field, s.label, s.id`
    )
    .all(JSON.stringify(ids)) as SecretRow[]
  for (const r of rows) {
    const list = out.get(r.credential_id) ?? []
    list.push({
      id: r.id,
      field: r.field,
      fieldLabel: SECRET_FIELD_LABELS[r.field],
      label: r.label,
      revealCount: r.reveal_count,
      lastRevealedAt: r.last_revealed_at,
      lastRevealedBy: r.last_revealed_by_name,
      current: r.key_version === currentVersion,
      updatedAt: r.updated_at
    })
    out.set(r.credential_id, list)
  }
  return out
}

function entries(db: Db, rows: EntryRow[]): VaultEntry[] {
  const version = keyRow(db)?.version ?? 0
  const secrets = secretsFor(
    db,
    rows.map((r) => r.id),
    version
  )
  return rows.map((r) => {
    const held = secrets.get(r.id) ?? []
    return {
      id: r.id,
      owner: r.owner,
      clientId: r.client_id,
      kind: r.kind,
      kindLabel: LOGIN_KIND_LABELS[r.kind],
      platform: r.platform,
      loginId: r.login_id,
      url: r.url,
      flags: loginFlags({ loginId: r.login_id, secrets: held }),
      notes: r.notes,
      secrets: held,
      updatedAt: r.updated_at,
      updatedBy: r.updated_by_name
    }
  })
}

/** A client's stored logins (anyone who may work on the client sees what is held; only managers and partners open them). */
export function clientLogins(db: Db, clientId: number): VaultEntry[] {
  return entries(db, db.prepare(`${SELECT_ENTRY} WHERE v.owner = 'client' AND v.client_id = ? ORDER BY (v.kind = 'government_sign_in') DESC, v.platform COLLATE NOCASE, v.login_id`).all(clientId) as EntryRow[])
}

/** The practice's own logins, for managers and partners; empty for anyone else. */
export function practiceLogins(db: Db, actor: Actor): VaultEntry[] {
  if (!roleAtLeast(actor.role, 'manager')) return []
  return entries(db, db.prepare(`${SELECT_ENTRY} WHERE v.owner = 'practice' ORDER BY (v.kind = 'government_sign_in') DESC, v.platform COLLATE NOCASE, v.login_id`).all() as EntryRow[])
}

export function countLogins(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM credential_vault WHERE client_id = ?').get(clientId) as { n: number }).n
}

const auditView = (r: EntryRow | undefined): Record<string, unknown> | null => (r ? { owner: r.owner, client_id: r.client_id, kind: r.kind, platform: r.platform, login_id: r.login_id, url: r.url, notes: r.notes } : null)

export interface CheckedSecret {
  field: SecretField
  label: string
  value: string
}

function checkedSecrets(value: unknown): CheckedSecret[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid('The secrets weren’t sent as a list.', 'secrets')
  return value.map((s: unknown, i) => {
    const body = record(s)
    const field = oneOf(body.field, SECRET_FIELDS, `secrets.${i}.field`, 'The kind of secret')
    const label = optionalText(body.label, `secrets.${i}.label`, 'The secret’s label', { max: LIMITS.label }) ?? ''
    const text = body.value
    if (typeof text !== 'string' || text.length === 0) throw invalid(`Enter the ${SECRET_FIELD_LABELS[field].toLowerCase()}.`, `secrets.${i}.value`)
    if (text.length > LIMITS.secret) throw invalid(`The ${SECRET_FIELD_LABELS[field].toLowerCase()} is too long (${LIMITS.secret.toLocaleString('en-GB')} characters at most).`, `secrets.${i}.value`)
    return { field, label, value: text }
  })
}

/** What a stored login is, from its platform and address. */
export const loginKindFor = (platform: string, url: string | null): LoginKind => (isGovernmentSignIn(platform) || isGovernmentSignIn(url) ? 'government_sign_in' : 'other')

/** Refuses a government sign-in that may not be stored: the switch is off, or the client's permission isn't on record. */
export function assertGovernmentSignInAllowed(db: Db, owner: 'client' | 'practice', clientId: number | null): void {
  if (!governmentSignInAllowed(db)) throw forbidden(GOVERNMENT_SIGN_IN_SWITCH_OFF)
  if (owner === 'client' && clientId !== null && !activeConsent(db, clientId)) throw forbidden(GOVERNMENT_SIGN_IN_NEEDS_PERMISSION)
}

export interface StoreLoginValues {
  owner: 'client' | 'practice'
  clientId: number | null
  platform: string
  loginId: string | null
  url: string | null
  notes: string | null
  secrets: CheckedSecret[]
}

/** Stores a login (checked values), sealing its secrets under the vault key. Inside the caller's transaction. */
export function storeLogin(db: Db, actor: Actor, values: StoreLoginValues, now: Date, summaryPrefix = 'Stored'): VaultEntry {
  const kind = loginKindFor(values.platform, values.url)
  if (kind === 'government_sign_in') assertGovernmentSignInAllowed(db, values.owner, values.clientId)
  const sealed = values.secrets.length ? vaultKey(db, now) : null
  const id = Number(
    db
      .prepare('INSERT INTO credential_vault (owner, client_id, kind, platform, login_id, url, notes, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(values.owner, values.clientId, kind, values.platform, values.loginId, values.url, values.notes, nowIso(now), nowIso(now), actor.id, actor.id).lastInsertRowid
  )
  for (const s of values.secrets) {
    db.prepare('INSERT INTO credential_secrets (credential_id, field, label, secret_enc, key_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id,
      s.field,
      s.label,
      seal(sealed!.key, secretAad(id, s.field, s.label), s.value),
      sealed!.version,
      nowIso(now),
      nowIso(now)
    )
  }
  const row = db.prepare(`${SELECT_ENTRY} WHERE v.id = ?`).get(id) as EntryRow
  recordChange(
    db,
    actor,
    {
      action: 'vault.saveLogin',
      entity: 'credential',
      entityId: id,
      clientId: values.clientId,
      summary: `${summaryPrefix} a ${LOGIN_KIND_LABELS[kind].toLowerCase()} for ${values.platform}${values.clientId ? ` (${clientName(db, values.clientId)})` : ' (the practice)'}`,
      after: { ...auditView(row), fields: values.secrets.map((s) => (s.label ? `${s.field}:${s.label}` : s.field)) }
    },
    now
  )
  return entries(db, [row])[0]
}

export function saveLogin(db: Db, actor: Actor, req: unknown, now: Date): VaultEntry {
  requireRole(actor, 'manager', 'store logins')
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The login')
  const values = record(body.values)
  const before = id ? (db.prepare(`${SELECT_ENTRY} WHERE v.id = ?`).get(id) as EntryRow | undefined) : undefined
  if (id && !before) throw notFound('That stored login no longer exists.')
  const owner = before ? before.owner : oneOf(values.owner, ['client', 'practice'] as const, 'owner', 'Whose login it is')
  let clientId: number | null = before ? before.client_id : null
  if (!before && owner === 'client') clientId = requiredId(values.clientId, 'clientId', 'The client')
  if (clientId !== null) assertClientAccess(db, actor, clientId)

  const platform = 'platform' in values || !before ? requiredText(values.platform, 'platform', 'The platform or website the login is for', { max: LIMITS.platform }) : before.platform
  const loginId = 'loginId' in values || !before ? optionalText(values.loginId, 'loginId', 'The user ID', { max: LIMITS.loginId }) : before.login_id
  const url = 'url' in values || !before ? optionalText(values.url, 'url', 'The web address', { max: LIMITS.url }) : before.url
  if (url && !/^https:\/\//i.test(url)) throw invalid('Use the portal’s full https:// address.', 'url')
  const notes = 'notes' in values || !before ? optionalText(values.notes, 'notes', 'The notes', { max: LIMITS.notes }) : before.notes
  const secrets = checkedSecrets(values.secrets)
  const kind = loginKindFor(platform, url)

  if (!before) {
    return db.transaction(() => storeLogin(db, actor, { owner, clientId, platform, loginId, url, notes, secrets }, now))()
  }
  // A government sign-in needs the switch and the permission: when it becomes one, or when its secrets change.
  if (kind === 'government_sign_in' && (before.kind !== kind || secrets.length > 0)) assertGovernmentSignInAllowed(db, owner, clientId)
  const sealed = secrets.length ? vaultKey(db, now) : null
  return db.transaction((): VaultEntry => {
    db.prepare('UPDATE credential_vault SET kind = ?, platform = ?, login_id = ?, url = ?, notes = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(
      kind,
      platform,
      loginId,
      url,
      notes,
      nowIso(now),
      actor.id,
      before.id
    )
    for (const s of secrets) {
      db.prepare(
        `INSERT INTO credential_secrets (credential_id, field, label, secret_enc, key_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (credential_id, field, label) DO UPDATE SET secret_enc = excluded.secret_enc, key_version = excluded.key_version, updated_at = excluded.updated_at`
      ).run(before.id, s.field, s.label, seal(sealed!.key, secretAad(before.id, s.field, s.label), s.value), sealed!.version, nowIso(now), nowIso(now))
    }
    const after = db.prepare(`${SELECT_ENTRY} WHERE v.id = ?`).get(before.id) as EntryRow
    recordChange(
      db,
      actor,
      {
        action: 'vault.saveLogin',
        entity: 'credential',
        entityId: before.id,
        clientId,
        summary: `Changed the stored login for ${platform}${clientId ? ` (${clientName(db, clientId)})` : ' (the practice)'}`,
        before: auditView(before),
        after: { ...auditView(after), fields: secrets.map((s) => (s.label ? `${s.field}:${s.label}` : s.field)) }
      },
      now
    )
    return entries(db, [after])[0]
  })()
}

export function removeLogin(db: Db, actor: Actor, req: unknown, now: Date): void {
  requireRole(actor, 'manager', 'remove stored logins')
  const id = requiredId(record(req).id, 'id', 'The login')
  const row = db.prepare(`${SELECT_ENTRY} WHERE v.id = ?`).get(id) as EntryRow | undefined
  if (!row) throw notFound('That stored login no longer exists.')
  if (row.client_id !== null) assertClientAccess(db, actor, row.client_id)
  db.transaction(() => {
    db.prepare('DELETE FROM credential_vault WHERE id = ?').run(id)
    recordChange(db, actor, { action: 'vault.removeLogin', entity: 'credential', entityId: id, clientId: row.client_id, summary: `Removed the stored login for ${row.platform}`, before: auditView(row) }, now)
  })()
}

interface SecretWithEntry extends SecretRow {
  owner: 'client' | 'practice'
  client_id: number | null
  kind: LoginKind
  platform: string
}

const secretWithEntry = (db: Db, secretId: number): SecretWithEntry | undefined =>
  db
    .prepare(
      `SELECT s.*, NULL AS last_revealed_by_name, v.owner, v.client_id, v.kind, v.platform FROM credential_secrets s
       JOIN credential_vault v ON v.id = s.credential_id WHERE s.id = ?`
    )
    .get(secretId) as SecretWithEntry | undefined

export function removeSecret(db: Db, actor: Actor, req: unknown, now: Date): void {
  requireRole(actor, 'manager', 'remove stored secrets')
  const id = requiredId(record(req).id, 'id', 'The secret')
  const row = secretWithEntry(db, id)
  if (!row) throw notFound('That secret no longer exists.')
  if (row.client_id !== null) assertClientAccess(db, actor, row.client_id)
  db.transaction(() => {
    db.prepare('DELETE FROM credential_secrets WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      { action: 'vault.removeSecret', entity: 'credential', entityId: row.credential_id, clientId: row.client_id, summary: `Removed the ${SECRET_FIELD_LABELS[row.field].toLowerCase()} stored for ${row.platform}`, before: { platform: row.platform, field: row.field, label: row.label || undefined } },
      now
    )
  })()
}

/** Shows a secret, recording the look (never the value). A client's government sign-in records whether the client was present. */
export function revealSecret(db: Db, actor: Actor, req: unknown, now: Date): VaultRevealResult {
  requireRole(actor, 'manager', 'see stored logins')
  const body = record(req)
  const id = requiredId(body.secretId, 'secretId', 'The secret')
  const clientPresent = optionalBoolean(body.clientPresent, 'clientPresent', 'Whether the client is present')
  const row = secretWithEntry(db, id)
  if (!row) throw notFound('That secret no longer exists.')
  if (row.client_id !== null) assertClientAccess(db, actor, row.client_id)
  const { key, version } = vaultKey(db, now)
  const detail: Record<string, unknown> = { platform: row.platform, kind: row.kind, owner: row.owner, client_id: row.client_id, field: row.field, label: row.label || undefined }
  const government = row.owner === 'client' && row.kind === 'government_sign_in'
  if (government) detail.client_present = clientPresent === true
  if (row.key_version !== version) throw conflict('This secret was sealed under an earlier passphrase and can’t be opened. Enter it again to replace it.')
  const value = open(key, secretAad(row.credential_id, row.field, row.label), row.secret_enc)
  if (value === null) {
    recordChange(db, actor, { action: 'vault.revealFailed', entity: 'credential', entityId: row.credential_id, clientId: row.client_id, summary: `A stored ${SECRET_FIELD_LABELS[row.field].toLowerCase()} for ${row.platform} couldn’t be opened`, after: detail }, now)
    throw conflict('This secret can’t be opened: the stored copy has been changed or damaged. Enter it again to replace it.')
  }
  db.transaction(() => {
    db.prepare('UPDATE credential_secrets SET reveal_count = reveal_count + 1, last_revealed_at = ?, last_revealed_by = ? WHERE id = ?').run(nowIso(now), actor.id, id)
    recordChange(
      db,
      actor,
      {
        action: 'vault.reveal',
        entity: 'credential',
        entityId: row.credential_id,
        clientId: row.client_id,
        summary: `Looked at the ${SECRET_FIELD_LABELS[row.field].toLowerCase()} stored for ${row.platform}${government ? (clientPresent ? ' with the client present' : ' without the client present') : ''}`,
        after: detail
      },
      now
    )
  })()
  return { value, field: row.field, fieldLabel: SECRET_FIELD_LABELS[row.field], clientPresent: government ? clientPresent === true : null }
}

/** For tests: the plain secret of a stored login, straight from the key (never through a handler). */
export function peekSecretForTest(db: Db, secretId: number, now: Date): string | null {
  const row = secretWithEntry(db, secretId)
  if (!row) return null
  const { key } = vaultKey(db, now)
  return open(key, secretAad(row.credential_id, row.field, row.label), row.secret_enc)
}

export type { PersonRef }
