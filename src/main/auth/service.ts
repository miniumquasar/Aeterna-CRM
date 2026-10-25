/**
 * Sign-in, sessions, users and invites — username and password only.
 *
 *   sessions   one signed-in person per running app, held in main-process memory
 *   lockout    5 wrong passwords lock the account for 5 minutes, 10 for 30
 *   invites    single-use codes, stored only as a SHA-256 hash, valid 7 days
 *   partners   only partners manage people; the last active partner can't be
 *              removed, deactivated or demoted, and nobody changes their own
 *              role or access (another partner does)
 *
 * Every function is plain TypeScript over the database, so the rules are tested
 * without Electron; ipc/auth.ts connects them to the screens.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { PendingInvite, Person, SignedOutNotice, User, UserRole } from '../../shared/types'
import { spokenDuration } from '../../shared/time'
import { DEFAULT_SCRYPT, hashPassword, passwordProblem, verifyPassword, type ScryptParams } from './passwords'

export class AuthError extends Error {}

export interface SessionUser {
  id: number
  name: string
  email: string
  role: UserRole
  username: string
}

export type AuditFn = (userId: number | null, userName: string | null, action: string, recordId: string | number | null, detail?: unknown, table?: string) => void

export interface AuthOptions {
  now?: () => number
  kdf?: ScryptParams
  audit?: AuditFn
}

interface UserRow {
  id: number
  username: string | null
  name: string
  email: string | null
  role: UserRole
  active: number
  password_hash: string | null
  failed_attempts: number
  locked_until: string | null
  must_change_password: number
  last_login: string | null
  created_at: string
}

const ROLES: readonly UserRole[] = ['partner', 'manager', 'staff']
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,59}$/i
const INVITE_DAYS = 7
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const toUser = (r: UserRow): User & { username: string | null; mustChangePassword: boolean } => ({
  id: r.id,
  email: r.email ?? '',
  name: r.name,
  role: r.role,
  active: r.active,
  last_login: r.last_login,
  created_at: r.created_at,
  username: r.username,
  mustChangePassword: r.must_change_password === 1
})

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')
const normaliseCode = (code: string): string => String(code ?? '').toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')

function newCode(): string {
  const bytes = randomBytes(20)
  let out = ''
  for (const b of bytes) out += CODE_ALPHABET[b & 31]
  return out.match(/.{1,5}/g)!.join('-')
}

export class AuthService {
  private session: SessionUser | null = null
  /** Why the app last signed someone out by itself; cleared when someone signs in. */
  private signedOut: SignedOutNotice | null = null
  private readonly kdf: ScryptParams

  constructor(
    private readonly db: Database,
    private readonly opts: AuthOptions = {}
  ) {
    this.kdf = opts.kdf ?? DEFAULT_SCRYPT
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  private iso(ms = this.now()): string {
    return new Date(ms).toISOString()
  }

  /** One audit entry; `table` when the record isn't a person (an invite). */
  private audit(action: string, recordId: string | number | null, detail?: unknown, who: SessionUser | null = this.session, table?: string): void {
    this.opts.audit?.(who?.id ?? null, who?.name ?? null, action, recordId, detail, table)
  }

  private row(id: number): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined
  }

  private byUsername(username: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(String(username ?? '').trim()) as UserRow | undefined
  }

  private activePartners(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'partner' AND active = 1").get() as { n: number }).n
  }

  private startSession(r: UserRow): SessionUser {
    this.session = { id: r.id, name: r.name, email: r.email ?? '', role: r.role, username: r.username ?? '' }
    this.signedOut = null
    this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login = ? WHERE id = ?').run(this.iso(), r.id)
    return this.session
  }

  private checkNewAccount(input: { name: string; username: string; password: string }): void {
    if (!input.name?.trim()) throw new AuthError('Enter the person’s name.')
    // A member of staff's clients are the ones assigned to their name, so names must be unique.
    if (this.db.prepare('SELECT 1 FROM users WHERE lower(trim(name)) = lower(?)').get(input.name.trim())) {
      throw new AuthError('Someone here already has that name. Add an initial or a surname, so each person’s clients stay their own.')
    }
    if (!USERNAME.test(input.username ?? '')) throw new AuthError('A username is 3 to 60 letters, digits, dots, dashes or underscores.')
    if (this.byUsername(input.username)) throw new AuthError('That username is taken.')
    const problem = passwordProblem(input.password, { username: input.username, name: input.name })
    if (problem) throw new AuthError(problem)
  }

  // ── status and first run ─────────────────────────────────────────────────

  /** First run: nobody can sign in yet (no user has a password). */
  status(): { firstRun: boolean; user: SessionUser | null; signedOut: SignedOutNotice | null } {
    const any = this.db.prepare('SELECT 1 FROM users WHERE password_hash IS NOT NULL AND active = 1 LIMIT 1').get()
    return { firstRun: !any, user: this.session, signedOut: this.session ? null : this.signedOut }
  }

  createFirstPartner(input: { name: string; username: string; email?: string; password: string }): SessionUser {
    if (!this.status().firstRun) throw new AuthError('The practice already has a partner who can sign in.')
    this.checkNewAccount(input)
    const id = Number(
      this.db
        .prepare("INSERT INTO users (username, name, email, role, active, password_hash, password_changed_at) VALUES (?, ?, ?, 'partner', 1, ?, ?)")
        .run(input.username.trim(), input.name.trim(), (input.email ?? '').trim(), hashPassword(input.password, this.kdf), this.iso()).lastInsertRowid
    )
    const session = this.startSession(this.row(id)!)
    this.audit('Created the first partner account', id, { username: input.username }, session)
    return session
  }

  // ── signing in and out ───────────────────────────────────────────────────

  login(username: string, password: string): SessionUser & { mustChangePassword: boolean } {
    const r = this.byUsername(username)
    const refuse = (): never => {
      throw new AuthError('That username and password don’t match.')
    }
    if (!r || !r.active || !r.password_hash) {
      this.audit('Sign-in refused', null, { username: String(username ?? '').slice(0, 60) }, null)
      return refuse()
    }
    if (r.locked_until && Date.parse(r.locked_until) > this.now()) {
      const minutes = Math.ceil((Date.parse(r.locked_until) - this.now()) / 60_000)
      throw new AuthError(`Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}, or ask a partner to reset it.`)
    }
    if (!verifyPassword(password, r.password_hash)) {
      const failures = r.failed_attempts + 1
      const lockMinutes = failures >= 10 ? 30 : failures >= 5 ? 5 : 0
      this.db
        .prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
        .run(failures, lockMinutes ? this.iso(this.now() + lockMinutes * 60_000) : null, r.id)
      this.audit('Sign-in failed', r.id, { failures }, null)
      return refuse()
    }
    const session = this.startSession(r)
    this.audit('Signed in', r.id, undefined, session)
    return { ...session, mustChangePassword: r.must_change_password === 1 }
  }

  /** Signs out; `notice` when the app does it by itself (nobody had used it), shown at the next sign-in screen. */
  logout(notice?: SignedOutNotice): void {
    // Nobody signed in: nothing to do, and an earlier notice stays for the sign-in screen.
    if (!this.session) return
    this.audit(notice ? `Signed out after ${spokenDuration(notice.afterSeconds)} without use` : 'Signed out', this.session.id)
    this.session = null
    this.signedOut = notice ?? null
  }

  current(): SessionUser | null {
    return this.session
  }

  requireRole(roles: readonly UserRole[]): SessionUser {
    if (!this.session) throw new AuthError('Sign in first.')
    if (!roles.includes(this.session.role)) throw new AuthError('You don’t have permission to do that.')
    return this.session
  }

  /** For sensitive actions: the signed-in person types their password again. */
  confirmPassword(password: string): boolean {
    if (!this.session) return false
    const r = this.row(this.session.id)
    const ok = !!r && verifyPassword(password, r.password_hash)
    if (!ok) this.audit('Password re-entry failed', this.session.id)
    return ok
  }

  changePassword(currentPassword: string, nextPassword: string): void {
    const me = this.requireRole(ROLES)
    const r = this.row(me.id)!
    if (!verifyPassword(currentPassword, r.password_hash)) throw new AuthError('Your current password isn’t right.')
    const problem = passwordProblem(nextPassword, { username: r.username ?? undefined, name: r.name })
    if (problem) throw new AuthError(problem)
    if (verifyPassword(nextPassword, r.password_hash)) throw new AuthError('Choose a password different from the current one.')
    this.db
      .prepare("UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = ?, updated_at = datetime('now') WHERE id = ?")
      .run(hashPassword(nextPassword, this.kdf), this.iso(), me.id)
    this.audit('Changed own password', me.id)
  }

  // ── people ───────────────────────────────────────────────────────────────

  /** Everyone with an account, for Settings → People: partners and managers. Never a password hash. */
  listPeople(): Person[] {
    this.requireRole(['partner', 'manager'])
    const rows = this.db.prepare('SELECT * FROM users ORDER BY active DESC, name COLLATE NOCASE').all() as UserRow[]
    return rows.map((r) => {
      const holds = this.assignedTo(r.name)
      const locked = r.locked_until && Date.parse(r.locked_until) > this.now() ? r.locked_until : null
      return {
        id: r.id,
        name: r.name,
        username: r.username,
        email: r.email ?? '',
        role: r.role,
        active: r.active === 1,
        lastLogin: r.last_login,
        createdAt: r.created_at,
        mustChangePassword: r.must_change_password === 1,
        lockedUntil: locked,
        noPassword: !r.password_hash,
        clients: this.count('clients', r.name),
        holds
      }
    })
  }

  /** Invites not yet used or cancelled, newest first; expired ones stay listed until cancelled. */
  listInvites(): PendingInvite[] {
    this.requireRole(['partner', 'manager'])
    const rows = this.db
      .prepare('SELECT id, email, role, created_by, created_at, expires_at FROM user_invites WHERE used_at IS NULL AND cancelled_at IS NULL ORDER BY id DESC')
      .all() as Array<{ id: number; email: string; role: UserRole; created_by: string | null; created_at: string; expires_at: string }>
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      createdBy: r.created_by,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      expired: Date.parse(r.expires_at) <= this.now()
    }))
  }

  /** A partner makes an invite code for one person: shown once, kept only as a hash, valid 7 days. */
  generateInvite(email: string, role: UserRole): { inviteKey: string; expiresAt: string } {
    const me = this.requireRole(['partner'])
    if (!ROLES.includes(role)) throw new AuthError('Choose partner, manager or staff.')
    const address = String(email ?? '').trim()
    if (address && !EMAIL.test(address)) throw new AuthError('That email address doesn’t look right. Leave it empty if you don’t have one.')
    const code = newCode()
    const expiresAt = this.iso(this.now() + INVITE_DAYS * 86_400_000)
    const id = this.db
      .prepare('INSERT INTO user_invites (code_hash, email, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(normaliseCode(code)), address, role, me.name, expiresAt).lastInsertRowid
    this.audit('Created an invite', Number(id), { email: address, role, expires_at: expiresAt }, me, 'user_invites')
    return { inviteKey: code, expiresAt }
  }

  /** A partner cancels an invite: its code stops working at once. */
  cancelInvite(inviteId: number): void {
    const me = this.requireRole(['partner'])
    const invite = this.db.prepare('SELECT id, email, role, used_at, cancelled_at FROM user_invites WHERE id = ?').get(inviteId) as
      | { id: number; email: string; role: UserRole; used_at: string | null; cancelled_at: string | null }
      | undefined
    if (!invite) throw new AuthError('That invite no longer exists.')
    if (invite.used_at) throw new AuthError('That invite has already been used. To stop that person signing in, turn off their access.')
    if (invite.cancelled_at) return
    this.db.prepare('UPDATE user_invites SET cancelled_at = ?, cancelled_by = ? WHERE id = ?').run(this.iso(), me.name, inviteId)
    this.audit('Cancelled an invite', inviteId, { email: invite.email, role: invite.role }, me, 'user_invites')
  }

  acceptInvite(code: string, input: { name: string; username: string; email?: string; password: string }): SessionUser {
    const invite = this.db.prepare('SELECT * FROM user_invites WHERE code_hash = ?').get(sha256(normaliseCode(code))) as
      | { id: number; email: string; role: UserRole; expires_at: string; used_at: string | null; cancelled_at: string | null }
      | undefined
    if (!invite || invite.used_at || invite.cancelled_at || Date.parse(invite.expires_at) <= this.now()) {
      throw new AuthError('That invite code isn’t valid. Ask a partner for a new one.')
    }
    this.checkNewAccount(input)
    const id = this.db.transaction((): number => {
      const newId = Number(
        this.db
          .prepare('INSERT INTO users (username, name, email, role, active, password_hash, password_changed_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
          .run(input.username.trim(), input.name.trim(), (input.email || invite.email || '').trim(), invite.role, hashPassword(input.password, this.kdf), this.iso())
          .lastInsertRowid
      )
      this.db.prepare('UPDATE user_invites SET used_at = ?, used_by_user_id = ? WHERE id = ?').run(this.iso(), newId, invite.id)
      return newId
    })()
    const session = this.startSession(this.row(id)!)
    this.audit('Joined with an invite', id, { role: invite.role }, session)
    return session
  }

  /** A partner changes someone's role. Nobody changes their own; the last active partner stays a partner. */
  setRole(userId: number, role: UserRole): void {
    this.change(userId, { role })
  }

  /** A partner turns someone's access off (they have left) or back on. Never their own. */
  setAccess(userId: number, active: boolean): void {
    this.change(userId, { active })
  }

  /** Role and access together (kept for older callers). */
  updateRole(userId: number, role: UserRole, active?: boolean): void {
    this.change(userId, active === undefined ? { role } : { role, active })
  }

  private change(userId: number, next: { role?: UserRole; active?: boolean }): void {
    const me = this.requireRole(['partner'])
    if (next.role !== undefined && !ROLES.includes(next.role)) throw new AuthError('Choose partner, manager or staff.')
    if (next.active !== undefined && typeof next.active !== 'boolean') throw new AuthError('Choose whether they can sign in.')
    const r = this.row(userId)
    if (!r) throw new AuthError('That person no longer exists.')
    const role = next.role ?? r.role
    const active = next.active ?? r.active === 1
    if (role === r.role && active === (r.active === 1)) return
    const losesPartner = r.role === 'partner' && r.active === 1 && (role !== 'partner' || !active)
    if (losesPartner && this.activePartners() <= 1) throw new AuthError('The practice needs at least one active partner.')
    // Two people for any change to someone's own power: a slip can't lock a partner out of their own practice.
    if (userId === me.id) {
      throw new AuthError(role !== r.role ? 'Another partner must change your role.' : 'You can’t turn off your own access. Another partner can.')
    }
    this.db.prepare("UPDATE users SET role = ?, active = ?, updated_at = datetime('now') WHERE id = ?").run(role, active ? 1 : 0, userId)
    const action =
      role !== r.role && active !== (r.active === 1)
        ? 'Changed a person’s role and access'
        : role !== r.role
          ? 'Changed a person’s role'
          : active
            ? 'Turned a person’s access back on'
            : 'Turned off a person’s access'
    this.audit(action, userId, { name: r.name, before: { role: r.role, active: r.active }, after: { role, active: active ? 1 : 0 } }, me)
  }

  /** A partner lifts the pause after too many wrong passwords. */
  unlock(userId: number): void {
    const me = this.requireRole(['partner'])
    const r = this.row(userId)
    if (!r) throw new AuthError('That person no longer exists.')
    if (!r.failed_attempts && !r.locked_until) return
    this.db.prepare("UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?").run(userId)
    this.audit('Unlocked a person’s account', userId, { name: r.name, failed_attempts: r.failed_attempts }, me)
  }

  deleteUser(userId: number): void {
    const me = this.requireRole(['partner'])
    if (me.id === userId) throw new AuthError('You can’t remove your own account.')
    const r = this.row(userId)
    if (!r) throw new AuthError('That person no longer exists.')
    if (r.role === 'partner' && r.active === 1 && this.activePartners() <= 1) throw new AuthError('The practice needs at least one active partner.')
    // Clients and work are assigned by name. Removing the account would free the name, and
    // whoever joined next under it would see this person's clients and history.
    const held = this.assignedTo(r.name)
    if (held.length) {
      throw new AuthError(
        `${r.name} still has ${held.join(', ')} under their name. When someone leaves, turn off their access instead — ` +
          'their name and history stay theirs. Removing an account is for one made by mistake.'
      )
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(userId)
    this.audit('Removed a person', userId, { name: r.name, role: r.role })
  }

  private count(table: string, name: string): number {
    const exists = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
    if (!exists) return 0
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE lower(trim(assigned_to)) = lower(trim(?))`).get(name) as { n: number }).n
  }

  /** What is assigned to this name, e.g. ['3 clients', '1 task'] — any status, past work included. */
  private assignedTo(name: string): string[] {
    const kinds: ReadonlyArray<[table: string, one: string, many: string]> = [
      ['clients', 'client', 'clients'], ['tasks', 'task', 'tasks'], ['client_services', 'service', 'services'],
      ['compliance_periods', 'deadline', 'deadlines'], ['wip_items', 'work-in-progress item', 'work-in-progress items']
    ]
    const held: string[] = []
    for (const [table, one, many] of kinds) {
      const n = this.count(table, name)
      if (n) held.push(`${n} ${n === 1 ? one : many}`)
    }
    return held
  }

  /** A partner sets a temporary password, shown once; it must be changed at the next sign-in. Not their own. */
  resetPassword(userId: number): { temporaryPassword: string } {
    const me = this.requireRole(['partner'])
    if (userId === me.id) throw new AuthError('To change your own password, use Change password at the foot of the sidebar.')
    const r = this.row(userId)
    if (!r) throw new AuthError('That person no longer exists.')
    const temporaryPassword = newCode().replace(/-/g, '').slice(0, 12)
    this.db
      .prepare("UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?")
      .run(hashPassword(temporaryPassword, this.kdf), userId)
    this.audit('Reset a person’s password', userId, { name: r.name })
    return { temporaryPassword }
  }

  /** Development builds only: the first user, for automation. */
  firstUser(): User | null {
    const r = this.db.prepare('SELECT * FROM users ORDER BY id LIMIT 1').get() as UserRow | undefined
    return r ? toUser(r) : null
  }
}
