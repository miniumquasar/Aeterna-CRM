/**
 * Touch ID on a Mac (OD-133 (b), decided by the owner on 11 Dec 2026; block
 * 9G): it signs a person back in after the idle sign-out, and nothing else.
 *
 *  - Only on a Mac (`platform === 'darwin'`) where macOS says it can ask
 *    (`systemPreferences.canPromptTouchID()`): not every Mac has Touch ID,
 *    and a closed lid hides it. Everywhere else, Windows included, nothing
 *    here is offered, nothing asks macOS, and Electron isn't even loaded.
 *  - Only for the window's own last session, ended by the idle sign-out
 *    (`end_reason = 'idle'`) within TOUCH_ID_RESUME_HOURS, and only for the
 *    person whose session it was. Never for the first sign-in of a run, a
 *    session someone ended (signing out, access turned off, a closed window),
 *    or another person: the window remembers its last session in memory only,
 *    so a restart forgets it.
 *  - Only for a person who turned it on for themselves on this Mac (off by
 *    default), kept in the settings table under `touchId` / `<this Mac>:<id>`,
 *    where `<this Mac>` is a hash of the Mac's own identifier and the macOS
 *    account. Another Mac that opens the same data never finds it. The value
 *    names the person's own record (their `created_at`), so a later person
 *    given a removed person's id never inherits the choice, and removing a
 *    person removes it on every Mac (P9.68o).
 *  - Never while the account is locked, its access is off, its password is
 *    temporary, or its password changed after the session ended; and, for a
 *    person whose second factor is on, only when the session that ended had
 *    proved it (Touch ID stands in for the password and the code only as the
 *    resumption of a session that had both; P9.68m).
 *  - Read again when macOS answers, at the time it answers: the sheet may
 *    stay open for minutes, and the new session starts then (P9.68m).
 *  - Touch ID only says the person is there. It never reads, derives or
 *    stores the database key or a password, and doesn't touch the Keychain.
 *    A failed or cancelled prompt, or one macOS can't show, changes nothing:
 *    the password always works instead, and a failure doesn't count towards
 *    the lock. A sign-in by Touch ID opens no protected action: those still
 *    ask for the password (reauth.ts).
 *  - The sign-in is recorded as a password sign-in is: sign_in_events, with
 *    TOUCH_ID_SIGN_IN_DETAIL. Turning it on or off is an audit entry.
 *
 * The system (the platform, macOS's two calls, the Mac's key) is set with
 * setTouchIdSystem() in tests; the default loads Electron only on a Mac.
 * Owned by the auth domain.
 */
import { createHash } from 'node:crypto'
import { userInfo } from 'node:os'
import type { Actor, Role } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import type { Db } from '../db/connection'
import type { SessionsRow, UsersRow } from '../db/schema.generated'
import { deleteSetting, getSetting, setSetting } from '../db/settings'
import { UserFacingError, invalid } from '../ipc/errors'
import { record } from '../ipc/input'
import { readMachineIdentity } from '../licence/machine'
import { lockInfo } from './lockout'
import { startSession, type SignedIn } from './service'
import { secondFactorOn } from './totp'

/** How long after the idle sign-out Touch ID may sign the same person back in. After that, the password. */
export const TOUCH_ID_RESUME_HOURS = 8

/** macOS shows it as "AETERNA CRM is trying to …". */
export const TOUCH_ID_REASON = 'sign you back in after a while without use'

/** The sign-in history's detail for a sign-in by Touch ID. */
export const TOUCH_ID_SIGN_IN_DETAIL = 'Touch ID, after the idle sign-out'

/** The prompt failed, was cancelled, or macOS couldn't show it. */
export const TOUCH_ID_FAILED = 'Touch ID didn’t sign you in. Enter your password to carry on.'

/** Asked although nothing here may be signed back in with Touch ID. */
export const TOUCH_ID_NOT_OFFERED = 'Touch ID can’t sign you in here. Enter your password to carry on.'

/** Turning it on where macOS can't ask. */
export const TOUCH_ID_UNAVAILABLE = 'Touch ID isn’t available on this computer.'

/** The settings group that holds each person's choice on each Mac. */
export const TOUCH_ID_GROUP = 'touchId'

/** Whether Touch ID can be offered here, and the person's own choice on this Mac. */
export interface TouchIdSetting {
  available: boolean
  on: boolean
}

/** What this module needs from the operating system. */
export interface TouchIdSystem {
  readonly platform: NodeJS.Platform
  /** macOS's canPromptTouchID(); never called off a Mac. */
  canPrompt(): Promise<boolean>
  /** macOS's promptTouchID(reason): resolves when the person is recognised, rejects otherwise. */
  prompt(reason: string): Promise<void>
  /** This Mac and macOS account, as the settings key holds it. */
  macKey(): string
}

/** The key for a Mac's identifier and a macOS account: a hash, so neither is stored. */
export function macKeyFor(machineId: string, osUser: string): string {
  return createHash('sha256').update('AETERNA-CRM/touch-id/v1\0').update(machineId).update('\0').update(osUser).digest('hex').slice(0, 32)
}

function osUser(): string {
  try {
    return userInfo().username || 'user'
  } catch {
    return 'user'
  }
}

/** The real system: Electron's systemPreferences, loaded only on a Mac. */
export function electronTouchIdSystem(platform: NodeJS.Platform = process.platform): TouchIdSystem {
  let key: string | null = null
  return {
    platform,
    async canPrompt() {
      if (platform !== 'darwin') return false
      try {
        const { systemPreferences } = await import('electron')
        return systemPreferences.canPromptTouchID()
      } catch {
        return false
      }
    },
    async prompt(reason) {
      if (platform !== 'darwin') throw new Error('Touch ID is only asked for on a Mac.')
      const { systemPreferences } = await import('electron')
      await systemPreferences.promptTouchID(reason)
    },
    macKey() {
      key ??= macKeyFor(readMachineIdentity('darwin').id, osUser())
      return key
    }
  }
}

let system: TouchIdSystem | null = null

/** Replaces the system (tests); null puts the real one back. */
export function setTouchIdSystem(next: TouchIdSystem | null): void {
  system = next
}

function current(): TouchIdSystem {
  system ??= electronTouchIdSystem()
  return system
}

const onMac = (): boolean => current().platform === 'darwin'

/** True on a Mac where macOS can ask for Touch ID now. Off a Mac it asks nothing. */
export async function touchIdAvailable(): Promise<boolean> {
  if (!onMac()) return false
  try {
    return await current().canPrompt()
  } catch {
    return false
  }
}

// ── The person's choice, on this Mac ────────────────────────────────────────

const keyFor = (userId: number): string => `${current().macKey()}:${userId}`

/**
 * The person's own record, as the choice names it: their `created_at`. An id
 * alone isn't enough, since SQLite gives a removed person's id to the next
 * person added when it was the highest (P9.68o).
 */
function personMark(db: Db, userId: number): string | null {
  const row = db.prepare('SELECT created_at FROM users WHERE id = ?').get(userId) as Pick<UsersRow, 'created_at'> | undefined
  return row?.created_at ?? null
}

/** Whether the person turned Touch ID on for themselves on this Mac. Always false off a Mac. */
export function touchIdChosen(db: Db, userId: number): boolean {
  if (!onMac()) return false
  const value = getSetting<unknown>(db, TOUCH_ID_GROUP, keyFor(userId))
  if (!value || typeof value !== 'object') return false
  const { on, person } = value as { on?: unknown; person?: unknown }
  // Made by this person, not by an earlier holder of the same id (P9.68o).
  const mark = personMark(db, userId)
  return on === true && mark !== null && person === mark
}

/**
 * Removes the person's choice on every Mac (`<any Mac>:<id>`), when the person
 * is removed (people.ts, in the same transaction). A Mac only, like the rest of
 * Touch ID: on Windows the removal runs as before, and a row a Mac left never
 * counts for a later person (touchIdChosen's match).
 */
export function forgetTouchIdChoices(db: Db, userId: number): void {
  if (!onMac()) return
  db.prepare('DELETE FROM settings WHERE "group" = ? AND key LIKE ?').run(TOUCH_ID_GROUP, `%:${userId}`)
}

/** Settings → Your sign-in's view of it. Off a Mac: not available, off. */
export async function touchIdSetting(db: Db, actor: Actor): Promise<TouchIdSetting> {
  const available = await touchIdAvailable()
  return { available, on: available && touchIdChosen(db, actor.id) }
}

/**
 * The person turns it on (where macOS can ask) or off, for themselves, on this
 * Mac; audited. `available` is the caller's own reading of touchIdAvailable(),
 * the one it asked for the password on, so a single reading decides both
 * (P9.68p); without it, it is read here.
 */
export async function setTouchIdChoice(db: Db, actor: Actor, input: unknown, now: Date, reading?: boolean): Promise<TouchIdSetting> {
  const on = record(input).on
  if (typeof on !== 'boolean') throw invalid('Choose whether Touch ID signs you back in.', 'on')
  const available = reading ?? (await touchIdAvailable())
  if (on && !available) throw new UserFacingError('unavailable', TOUCH_ID_UNAVAILABLE)
  if (!onMac()) return { available: false, on: false }
  const was = touchIdChosen(db, actor.id)
  if (was !== on) {
    db.transaction(() => {
      if (on) setSetting(db, TOUCH_ID_GROUP, keyFor(actor.id), { on: true, since: now.toISOString(), person: personMark(db, actor.id) }, actor.id)
      else deleteSetting(db, TOUCH_ID_GROUP, keyFor(actor.id))
      recordChange(
        db,
        actor,
        {
          action: 'account.setTouchId',
          entity: 'user',
          entityId: actor.id,
          summary: on ? 'Turned on Touch ID after the idle sign-out, on this Mac' : 'Turned off Touch ID after the idle sign-out, on this Mac',
          before: { touchId: was },
          after: { touchId: on }
        },
        now
      )
    })()
  }
  return { available, on: available && on }
}

// ── The window's last session ───────────────────────────────────────────────

/** Each window's last session, in memory only: a restart forgets them. */
const lastSessions = new Map<number, { sessionId: string; userId: number }>()

/** A session was bound to the window (every sign-in, by password, invitation or Touch ID). */
export function rememberWindowSession(senderId: number, sessionId: string, userId: number): void {
  lastSessions.set(senderId, { sessionId, userId })
}

/** The window's person signed out, or the window closed: nothing to sign back in to. */
export function forgetWindowSession(senderId: number): void {
  lastSessions.delete(senderId)
}

/** Forgets every window (tests). */
export function clearTouchIdState(): void {
  lastSessions.clear()
}

/** The columns Touch ID reads of the person. */
type Person = Pick<UsersRow, 'id' | 'username' | 'name' | 'password_hash' | 'active' | 'locked_at' | 'must_change_password' | 'password_changed_at'> & { role: Role }

/** The person whose session on this window the idle sign-out ended, if Touch ID may still sign them back in. */
function idleSignedOutPerson(db: Db, senderId: number, now: Date): Person | null {
  const last = lastSessions.get(senderId)
  if (!last) return null
  const session = db.prepare('SELECT user_id, ended_at, end_reason, second_factor_at FROM sessions WHERE id = ?').get(last.sessionId) as
    | Pick<SessionsRow, 'user_id' | 'ended_at' | 'end_reason' | 'second_factor_at'>
    | undefined
  if (!session || session.user_id !== last.userId || session.end_reason !== 'idle' || !session.ended_at) return null
  const ended = Date.parse(session.ended_at)
  if (!Number.isFinite(ended) || ended > now.getTime() || now.getTime() - ended > TOUCH_ID_RESUME_HOURS * 3_600_000) return null
  const person = db
    .prepare('SELECT id, username, name, role, password_hash, active, locked_at, must_change_password, password_changed_at FROM users WHERE id = ?')
    .get(last.userId) as Person | undefined
  if (!person || !person.password_hash || person.active !== 1 || person.must_change_password) return null
  if (person.password_changed_at && Date.parse(person.password_changed_at) > ended) return null
  if (lockInfo(db, person, now).locked) return null
  // A second factor that is on must have been proved by the session that ended (P9.68m).
  if (!session.second_factor_at && secondFactorOn(db, person.id)) return null
  return person
}

/**
 * Whether the window may offer Touch ID now: on a Mac, for its own session the
 * idle sign-out ended, whose person turned it on here, and macOS can ask.
 * Off a Mac it reads nothing and asks nothing.
 */
export async function touchIdOffer(db: Db, senderId: number, now: Date): Promise<boolean> {
  if (!onMac()) return false
  const person = idleSignedOutPerson(db, senderId, now)
  if (!person || !touchIdChosen(db, person.id)) return false
  return touchIdAvailable()
}

/** A sign-in by Touch ID, with the time macOS answered (the session's start). */
export interface TouchIdSignedIn extends SignedIn {
  at: Date
}

/** The calling window, as a sign-in by Touch ID needs it (src/main/ipc/auth.ts; P9.68p). */
export interface TouchIdWindow {
  /** True while the window has a session: someone signed in on it by another route while macOS asked. */
  signedIn(): boolean
  /** Binds the new session to the window; called as soon as it starts, with nothing awaited between. */
  bind(signed: TouchIdSignedIn): void
}

/**
 * Asks macOS for Touch ID and, when the person is recognised, starts a new
 * session for the same person, recorded with TOUCH_ID_SIGN_IN_DETAIL. Refused
 * with TOUCH_ID_NOT_OFFERED where touchIdOffer() is false (macOS isn't asked),
 * and with TOUCH_ID_FAILED when the prompt fails; neither counts towards the lock.
 * `clock` is read before macOS asks and again when it answers: everything after
 * the prompt (the re-check and the new session) uses the second reading.
 * With `window`, a session that appeared on it while macOS asked keeps its
 * place and nothing is recorded, and the new session is bound to it at once,
 * so a second call at the same time finds it signed in (P9.68p).
 */
export async function signInWithTouchId(db: Db, senderId: number, clock: () => Date, window?: TouchIdWindow): Promise<TouchIdSignedIn> {
  if (!(await touchIdOffer(db, senderId, clock()))) throw invalid(TOUCH_ID_NOT_OFFERED)
  try {
    await current().prompt(TOUCH_ID_REASON)
  } catch {
    throw invalid(TOUCH_ID_FAILED)
  }
  // Read again, at the time macOS answered: the account may have been locked, turned off or reset,
  // the choice turned off, or the time allowed passed while the sheet was open.
  const at = clock()
  const person = idleSignedOutPerson(db, senderId, at)
  if (!person || !touchIdChosen(db, person.id)) throw invalid(TOUCH_ID_NOT_OFFERED)
  if (window?.signedIn()) throw invalid(TOUCH_ID_NOT_OFFERED)
  const sessionId = db.transaction(() => startSession(db, person, at, TOUCH_ID_SIGN_IN_DETAIL))()
  const actor: Actor = { id: person.id, username: person.username, name: person.name, role: person.role }
  const signed: TouchIdSignedIn = { actor, sessionId, at }
  window?.bind(signed)
  return signed
}
