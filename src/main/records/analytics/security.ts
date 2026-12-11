/**
 * Security → Overview and the sign-in history, from the practice's own
 * records and the domains that protect them:
 *
 *   database     the backup domain's health check (locked, not saving, low on space)
 *   disk         on a Mac only, whether FileVault is on (app/filevault.ts; P9.76e,
 *                OD-142, M-026 with M-024's advice): advice, never a block
 *   licence      the licence service's status
 *   backups      the backup domain's overview (partners and managers)
 *   recovery     whether the key's recovery sheet is saved or printed
 *   vault        what the references domain says, once it registers a source;
 *                until then, not set up yet
 *   audit log    the aml domain's hash-chain check, kept for ten minutes
 *   you          your last sign-in before this one, wrong passwords, idle time
 *   people       who can sign in, by role, and the accounts that need a look
 *   sign-ins     every attempt (sign_in_events) and every session's end
 *                (sessions): staff their own, partners and managers everyone's
 *
 * The sentence at the top names what needs attention now first, then what
 * needs a look, in each tile's own words.
 */
import type { AuditChainReport } from '@shared/contracts/aml'
import {
  SIGN_IN_DAY_CHOICES,
  type SecurityOverview,
  type SecurityPeople,
  type SecurityTile,
  type SecurityTone,
  type SignInHistory,
  type SignInHistoryEvent,
  type SignInKind,
  type SignInQuery
} from '@shared/contracts/analytics'
import { signInFailureLabel, signInFailureNote } from '@shared/domain/auth'
import type { PersonRef } from '@shared/contracts/clients'
import { formatCivilDate, formatInstant } from '@shared/domain/dates'
import type { Role } from '@shared/domain/roles'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { seesAllClients } from '../../access/policy'
import { fileVaultState, type FileVaultState } from '../../app/filevault'
import { listInvites } from '../../auth/invites'
import { idleMinutesFor } from '../../auth/sessions'
import { backupEnvironment } from '../../backup/environment'
import { recoveryStatus } from '../../backup/recovery'
import { backupOverview } from '../../backup/service'
import type { Db } from '../../db/connection'
import { UserFacingError } from '../../ipc/errors'
import { record } from '../../ipc/input'
import { databaseStatus } from '../../ipc/system'
import { licenceService } from '../../licence/runtime'
import { checkAuditChain } from '../aml'
import { vaultStatusSource } from './registry'

const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const when = (iso: string): string => formatInstant(iso, { time: true })
const MB = 1024 * 1024
const bytes = (n: number): string => (n >= 1024 * MB ? `${(n / (1024 * MB)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / MB))} MB`)

// ── Tiles ────────────────────────────────────────────────────────────────────

function databaseTile(db: Db, manager: boolean, now: Date): SecurityOverview['database'] {
  const s = databaseStatus(db, manager, now)
  const free = s.freeBytes !== null ? ` ${bytes(s.freeBytes)} free on its drive.` : ''
  if (s.health === 'ok') return { tone: 'ok', text: `Encrypted on this PC and saving normally.${free}`, freeBytes: s.freeBytes }
  return { tone: s.health === 'low_space' ? 'attention' : 'problem', text: s.healthMessage ?? 'The database needs a look.', freeBytes: s.freeBytes }
}

/**
 * The Mac's disk-encryption tile, from whether FileVault is on: in order when
 * it is, a look when it is off, 'Not in use' when it couldn't be read (a
 * standard account may get no answer), and none off a Mac. The Mac's internal
 * disk is always encrypted; FileVault is what locks it with a password
 * (M-024's advice). Advice only: it never blocks anything.
 */
function diskTile(state: FileVaultState): SecurityTile | null {
  switch (state) {
    case 'on':
      return { tone: 'ok', text: 'FileVault is on: the Mac’s internal disk is encrypted, and stays locked until someone signs in to the Mac.' }
    case 'off':
      return {
        tone: 'attention',
        text: 'FileVault is off. The Mac’s internal disk is encrypted, but only FileVault locks it with a password, so whoever has the Mac may be able to read files kept outside the practice’s encrypted database. Turn on FileVault in System Settings → Privacy & Security.'
      }
    case 'unknown':
      return { tone: 'off', text: 'Whether FileVault is on couldn’t be read on this Mac; a standard account may not be told. Look in System Settings → Privacy & Security → FileVault.' }
    case 'not-mac':
      return null
  }
}

function licenceTile(now: Date): SecurityOverview['licence'] {
  const service = licenceService()
  if (!service) return { tone: 'off', text: 'The licence check hasn’t started on this copy.', state: null, validUntil: null, licensedTo: null }
  const s = service.status(now)
  const until = s.validUntil ? formatCivilDate(s.validUntil, 'long') : null
  const days = `${plural(s.daysRemaining, 'day')} left`
  const base = { state: s.state, validUntil: s.validUntil, licensedTo: s.licensedTo }
  switch (s.state) {
    case 'licensed':
      return { ...base, tone: s.remind ? 'attention' : 'ok', text: `Licensed to ${s.licensedTo ?? 'the practice'} until ${until}: ${days}${s.remind ? '. Renew soon.' : '.'}` }
    case 'trial':
      return { ...base, tone: s.remind ? 'attention' : 'ok', text: `Free trial until ${until}: ${days}. Every feature works${s.remind ? '; enter a licence key soon' : ''}.` }
    case 'grace':
      return { ...base, tone: 'problem', text: `The licence ended on ${until}. Everything keeps working until ${s.graceEndsOn ? formatCivilDate(s.graceEndsOn, 'long') : 'grace ends'}, then the app is read-only. Enter a renewal key.` }
    case 'expired':
      return { ...base, tone: 'problem', text: `The licence ended on ${until} and the app is read-only. Enter a renewal key to carry on.` }
    case 'trial_expired':
      return { ...base, tone: 'problem', text: 'The free trial has ended and the app is read-only. Enter a licence key to carry on.' }
  }
}

function backupsTile(db: Db, actor: Actor, now: Date): SecurityOverview['backups'] {
  const r = backupEnvironment(db)
  if (!r.ok) return { tone: 'off', text: r.reason, lastBackupAt: null, nextDue: null, count: 0 }
  const o = backupOverview(db, actor, r.env, now)
  const base = { lastBackupAt: o.lastBackup?.at ?? null, nextDue: o.nextDue, count: o.count }
  if (!o.available) return { ...base, tone: 'off', text: o.unavailableReason ?? 'Backups can’t be made here.' }
  if (o.lastError) return { ...base, tone: 'problem', text: `The automatic backup on ${when(o.lastError.at)} didn’t work: ${o.lastError.message} Back up now, or check the folder in Settings → Backups.` }
  if (!o.lastBackup) return { ...base, tone: 'attention', text: 'No backup has been made yet. Back up now in Settings → Backups, and choose a folder on another drive.' }
  const age = (now.getTime() - Date.parse(o.lastBackup.at)) / 86_400_000
  const last = `Last backup ${when(o.lastBackup.at)} (${o.lastBackup.kind === 'automatic' ? 'automatic' : 'by hand'}); ${plural(o.count, 'backup')} kept.`
  if (!o.settings.automatic) return { ...base, tone: 'attention', text: `${last} Automatic backups are off: turn them on in Settings → Backups.` }
  if (age > 2) return { ...base, tone: 'attention', text: `${last} The last one is over ${Math.floor(age)} days old; check the backup folder.` }
  const same = o.folder.sameDriveAsData ? ' The folder is on the same drive as the database: choose one on another drive.' : ''
  return { ...base, tone: same ? 'attention' : 'ok', text: `${last}${o.nextDue ? ` Next due ${when(o.nextDue)}.` : ''}${same}` }
}

function recoveryTile(db: Db, actor: Actor): SecurityOverview['recovery'] {
  const r = backupEnvironment(db)
  const s = recoveryStatus(db, actor, r.ok ? r.env.fingerprint : null)
  const base = { needed: s.needed, fingerprint: s.fingerprint, canPrint: s.canPrint }
  if (!s.fingerprint) return { ...base, tone: 'off', text: 'This copy isn’t using its own encryption key file, so there is no sheet to keep.' }
  if (s.last) return { ...base, tone: 'ok', text: `${s.last.method === 'pdf' ? 'Saved as a PDF' : 'Printed'} for this key by ${s.last.by}, ${when(s.last.at)}. Keep it sealed and locked away, apart from this PC and its backups.` }
  return {
    ...base,
    tone: 'problem',
    text: s.keyChanged ? 'The sheet on file is for an earlier key. Save or print it again: without it, a backup can’t be restored on another PC.' : 'Not saved or printed yet. Without it, a backup can’t be restored on another PC and a lost key file can’t be recovered.'
  }
}

function vaultTile(db: Db, actor: Actor, now: Date): SecurityOverview['vault'] {
  const source = vaultStatusSource()
  const tile = source ? source(db, actor, now) : null
  if (tile) return tile
  return {
    tone: 'off',
    text: 'Not set up yet. The vault keeps government sign-ins and authorisation codes sealed under their own passphrase; a partner sets it up in Settings → Vault.',
    setUp: false,
    unlocked: false,
    locksAt: null,
    logins: 0,
    noUserId: 0,
    noPassword: 0
  }
}

/** How long the overview keeps the last chain check before checking again (a long log takes a moment). */
const CHECK_FRESH_MS = 10 * 60_000
let lastCheck: { at: number; headId: number | null; report: AuditChainReport } | null = null

function auditHeadId(db: Db): number | null {
  const row = db.prepare("SELECT value FROM app_meta WHERE key = 'audit_head'").get() as { value: string } | undefined
  if (!row) return null
  try {
    const v = JSON.parse(row.value) as { id?: unknown }
    return typeof v.id === 'number' ? v.id : null
  } catch {
    return null
  }
}

/** The last check when it is recent and nothing was added since; otherwise a new one. */
export function recentAuditCheck(db: Db, actor: Actor, now: Date, fresh = false): AuditChainReport {
  const headId = auditHeadId(db)
  if (!fresh && lastCheck && lastCheck.headId === headId && Date.now() - lastCheck.at < CHECK_FRESH_MS) return lastCheck.report
  const report = checkAuditChain(db, actor, now)
  lastCheck = { at: Date.now(), headId, report }
  return report
}

/** Forgets the cached check (tests). */
export function forgetAuditCheck(): void {
  lastCheck = null
}

function auditTile(db: Db, actor: Actor, now: Date): SecurityOverview['audit'] {
  const report = recentAuditCheck(db, actor, now)
  if (!report.ok) return { tone: 'problem', text: `${report.problem?.message ?? 'The audit log was changed outside the app.'} Keep a copy of the database as it is and speak to whoever looks after this PC.`, report }
  return { tone: 'ok', text: `Intact: all ${plural(report.entries, 'entry', 'entries')} match the chain, checked ${when(report.checkedAt)}.${report.head ? ` Fingerprint ${report.head.fingerprint}.` : ''}`, report }
}

// ── People and sign-ins ─────────────────────────────────────────────────────

interface UserRow {
  id: number
  role: Role
  active: 0 | 1
  locked_at: string | null
  must_change_password: 0 | 1
  password_hash: string | null
}

function peopleSummary(db: Db, now: Date): SecurityPeople {
  const users = db.prepare('SELECT id, role, active, locked_at, must_change_password, password_hash FROM users').all() as UserRow[]
  const active = users.filter((u) => u.active === 1)
  const signedIn = (db.prepare('SELECT count(DISTINCT user_id) AS n FROM sessions WHERE ended_at IS NULL').get() as { n: number }).n
  return {
    total: active.length,
    partners: active.filter((u) => u.role === 'partner').length,
    managers: active.filter((u) => u.role === 'manager').length,
    staff: active.filter((u) => u.role === 'staff').length,
    accessOff: users.length - active.length,
    locked: active.filter((u) => u.locked_at !== null).length,
    temporaryPasswords: active.filter((u) => u.must_change_password === 1 && u.password_hash !== null).length,
    noPassword: active.filter((u) => u.password_hash === null).length,
    invites: listInvites(db, now).filter((i) => !i.expired).length,
    signedInNow: signedIn
  }
}

const FAILED_OUTCOMES = ['wrong_password', 'unknown_user', 'locked', 'access_off'] as const

function signInSummary(db: Db, actor: Actor, manager: boolean, now: Date): Pick<SecurityOverview, 'signIns' | 'you'> {
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString()
  const scope = manager ? '' : ' AND user_id = ?'
  const scopeParams = manager ? [] : [actor.id]
  const failedIn = `outcome IN (${FAILED_OUTCOMES.map((o) => `'${o}'`).join(', ')})`
  const count = (where: string): number => (db.prepare(`SELECT count(*) AS n FROM sign_in_events WHERE ${where} AND created_at >= ?${scope}`).get(since, ...scopeParams) as { n: number }).n
  const lastFailed = (db.prepare(`SELECT max(created_at) AS at FROM sign_in_events WHERE ${failedIn}${scope}`).get(...scopeParams) as { at: string | null }).at
  // The latest successful sign-in is this one; the one before it is the last time.
  const previous = db.prepare("SELECT created_at FROM sign_in_events WHERE user_id = ? AND outcome = 'success' ORDER BY id DESC LIMIT 1 OFFSET 1").get(actor.id) as { created_at: string } | undefined
  const myFailed = (db.prepare(`SELECT count(*) AS n FROM sign_in_events WHERE user_id = ? AND ${failedIn} AND created_at >= ?`).get(actor.id, since) as { n: number }).n
  const own = (db.prepare('SELECT idle_minutes FROM users WHERE id = ?').get(actor.id) as { idle_minutes: number | null } | undefined)?.idle_minutes ?? null
  return {
    signIns: { last30Days: count("outcome = 'success'"), failed30Days: count(failedIn), lastFailedAt: lastFailed },
    you: { lastSignIn: previous?.created_at ?? null, failed30Days: myFailed, idleMinutes: idleMinutesFor(db, own) }
  }
}

/**
 * The sentence at the top, in the tiles' own words: what needs attention now
 * first, then what needs a look, each by name.
 */
export function needsALook(tiles: ReadonlyArray<{ name: string; tone: SecurityTone }>): { text: string; worst: SecurityTone } {
  const now = tiles.filter((t) => t.tone === 'problem').map((t) => t.name)
  const look = tiles.filter((t) => t.tone === 'attention').map((t) => t.name)
  if (!now.length && !look.length) return { text: 'Everything here is in order.', worst: 'ok' }
  const and = (xs: readonly string[]): string => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
  const count = (n: number, first: boolean): string => (n === 1 ? (first ? 'One thing needs' : 'One more needs') : `${n} ${first ? 'things' : 'more'} need`)
  const parts: string[] = []
  if (now.length) parts.push(`${count(now.length, true)} attention now: ${and(now)}.`)
  if (look.length) parts.push(`${count(look.length, !now.length)} a look: ${and(look)}.`)
  return { text: parts.join(' '), worst: now.length ? 'problem' : 'attention' }
}

/**
 * Security → Overview. `disk` is whether FileVault is on, read once a run on a
 * Mac (fileVaultState, synchronous, so this stays synchronous); off a Mac it
 * is 'not-mac' and the answer has no disk tile, exactly as before.
 */
export function securityOverview(db: Db, actor: Actor, now: Date = new Date(), disk: FileVaultState = fileVaultState()): SecurityOverview {
  const manager = seesAllClients(actor)
  const database = databaseTile(db, manager, now)
  const diskEncryption = diskTile(disk)
  const licence = licenceTile(now)
  const backups = manager ? backupsTile(db, actor, now) : null
  const recovery = manager ? recoveryTile(db, actor) : null
  const vault = manager ? vaultTile(db, actor, now) : null
  const audit = manager ? auditTile(db, actor, now) : null
  const tiles: Array<{ name: string; tone: SecurityTone }> = [
    { name: 'the database', tone: database.tone },
    ...(diskEncryption ? [{ name: 'disk encryption', tone: diskEncryption.tone }] : []),
    { name: 'the licence', tone: licence.tone },
    ...(backups ? [{ name: 'backups', tone: backups.tone }] : []),
    ...(recovery ? [{ name: 'the recovery sheet', tone: recovery.tone }] : []),
    ...(vault ? [{ name: 'the vault', tone: vault.tone }] : []),
    ...(audit ? [{ name: 'the audit log', tone: audit.tone }] : [])
  ]
  const look = needsALook(tiles)
  return {
    attention: look.text,
    worst: look.worst,
    database,
    ...(diskEncryption ? { disk: diskEncryption } : {}),
    licence,
    backups,
    recovery,
    vault,
    audit,
    ...signInSummary(db, actor, manager, now),
    people: manager ? peopleSummary(db, now) : null,
    checkedAt: now.toISOString()
  }
}

// ── Sign-in history ─────────────────────────────────────────────────────────

const EVENT_WORDS: Record<Exclude<SignInKind, 'signed_in' | 'wrong_password'>, string> = {
  unknown_user: 'Sign-in refused: nobody who can sign in has that username',
  locked: 'Sign-in refused: the account is paused after wrong passwords',
  access_off: 'Sign-in refused: access is switched off',
  signed_out: 'Signed out',
  idle: 'Signed out after a time without use',
  window_closed: 'Signed out when the window closed',
  expired: 'Signed out: the session expired',
  access_removed: 'Signed out: access was switched off',
  app_restarted: 'Signed out when the app restarted'
}

const FAILED_KINDS: ReadonlySet<SignInKind> = new Set(['wrong_password', 'unknown_user', 'locked', 'access_off'])

function readSignInQuery(req: unknown): Required<Pick<SignInQuery, 'days' | 'limit' | 'failedOnly'>> & { userId: number | null } {
  const body = req === undefined || req === null ? {} : record(req)
  const days = body.days === undefined || body.days === null ? 30 : body.days
  if (typeof days !== 'number' || !(SIGN_IN_DAY_CHOICES as readonly number[]).includes(days)) throw new UserFacingError('invalid', 'Choose how far back to look: 7, 30, 90 or 365 days.', 'days')
  const limit = body.limit === undefined || body.limit === null ? 300 : body.limit
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new UserFacingError('invalid', 'Show 1 to 1,000 sign-ins.', 'limit')
  let userId: number | null = null
  if (body.userId !== undefined && body.userId !== null) {
    if (typeof body.userId !== 'number' || !Number.isInteger(body.userId) || body.userId <= 0) throw new UserFacingError('invalid', 'Choose whose sign-ins to show.', 'userId')
    userId = body.userId
  }
  return { days, limit, failedOnly: body.failedOnly === true, userId }
}

interface EventRow {
  id: number
  at: string
  username: string
  user_id: number | null
  outcome: 'success' | 'wrong_password' | 'unknown_user' | 'locked' | 'access_off'
  detail: string | null
}

interface SessionRow {
  id: string
  user_id: number
  ended_at: string
  end_reason: Exclude<SignInKind, 'signed_in' | 'wrong_password' | 'unknown_user' | 'locked' | 'access_off'>
}

/** Sign-ins, sign-outs and refused attempts, newest first: staff their own, partners and managers everyone's. */
export function signInHistory(db: Db, actor: Actor, req: SignInQuery | undefined, now: Date = new Date()): SignInHistory {
  const q = readSignInQuery(req)
  const manager = seesAllClients(actor)
  const since = new Date(now.getTime() - q.days * 86_400_000).toISOString()
  const userId = manager ? q.userId : actor.id
  const users = new Map((db.prepare('SELECT id, name, role FROM users').all() as Array<{ id: number; name: string; role: Role }>).map((u) => [u.id, u]))

  const eventParts = ['created_at >= ?']
  const eventParams: unknown[] = [since]
  if (userId !== null) {
    eventParts.push('user_id = ?')
    eventParams.push(userId)
  }
  if (q.failedOnly) eventParts.push(`outcome IN (${FAILED_OUTCOMES.map((o) => `'${o}'`).join(', ')})`)
  const events = db.prepare(`SELECT id, created_at AS at, username, user_id, outcome, detail FROM sign_in_events WHERE ${eventParts.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...eventParams, q.limit + 1) as EventRow[]

  const sessions = q.failedOnly
    ? []
    : (db
        .prepare(`SELECT id, user_id, ended_at, end_reason FROM sessions WHERE ended_at IS NOT NULL AND ended_at >= ?${userId !== null ? ' AND user_id = ?' : ''} ORDER BY ended_at DESC LIMIT ?`)
        .all(since, ...(userId !== null ? [userId] : []), q.limit + 1) as SessionRow[])

  const out: SignInHistoryEvent[] = []
  for (const e of events) {
    const person = e.user_id !== null ? (users.get(e.user_id) ?? null) : null
    const kind: SignInKind = e.outcome === 'success' ? 'signed_in' : e.outcome
    const note = signInFailureNote(e.outcome, e.detail)
    const text = kind === 'signed_in' ? 'Signed in' : kind === 'wrong_password' ? `${signInFailureLabel(e.outcome, e.detail)}${note ? `: ${note}` : ''}` : `${EVENT_WORDS[kind]}${e.detail ? ` (${e.detail})` : ''}`
    out.push({ id: `event:${e.id}`, at: e.at, kind, failed: FAILED_KINDS.has(kind), person: person ? { id: person.id, name: person.name } : null, attempted: person ? null : e.username, role: person?.role ?? null, text })
  }
  for (const s of sessions) {
    const person = users.get(s.user_id) ?? null
    out.push({ id: `session:${s.id}`, at: s.ended_at, kind: s.end_reason, failed: false, person: person ? { id: person.id, name: person.name } : null, attempted: null, role: person?.role ?? null, text: EVENT_WORDS[s.end_reason] ?? 'Signed out' })
  }
  out.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
  const truncated = out.length > q.limit
  const people = new Map<number, PersonRef>()
  for (const e of out) if (e.person) people.set(e.person.id, e.person)
  return { events: out.slice(0, q.limit), people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB')), truncated }
}

export const canSeeEveryone = (actor: Actor): boolean => roleAtLeast(actor.role, 'manager')
