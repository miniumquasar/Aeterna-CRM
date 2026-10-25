/**
 * Signing out after a time without use.
 *
 * The screens send a ping when someone uses the app — a key, a click, the
 * mouse, the scroll wheel — at most every few seconds. The main process keeps
 * the time of the last one. A check every few seconds warns a minute before
 * the chosen time is up, then signs out. Nothing the app does by itself (a
 * screen refreshing, a backup running) counts as use.
 *
 * The clock is the wall clock, so time with the computer asleep counts too:
 * wake it after lunch and the app has already signed out.
 *
 * The time is chosen by a partner in Settings → People (app_settings
 * `security.idle_minutes`): 5 minutes to 8 hours, or never. 30 minutes until
 * someone chooses.
 *
 * No Electron here, so the timing is tested on its own; ipc/auth.ts wires it
 * to the window and the sign-in service.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import { writeAudit } from '../access/audit'
import { UserFacingError, type Actor } from '../access/policy'

export const IDLE_SETTING = 'security.idle_minutes'
export const DEFAULT_IDLE_MINUTES = 30
/** The warning comes this long before the sign-out. */
export const WARNING_MS = 60_000

const allowed = (n: number): boolean => Number.isInteger(n) && (n === 0 || (n >= 5 && n <= 480))

/** Minutes without use before the app signs out; 0 = never. */
export function idleMinutes(db: Database): number {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(IDLE_SETTING) as { value: string } | undefined
  const n = row ? Number(row.value) : NaN
  return allowed(n) ? n : DEFAULT_IDLE_MINUTES
}

/** A partner chooses the time; the change is audited with what it was. */
export function setIdleMinutes(db: Database, actor: Actor, minutes: unknown): number {
  if (actor.role !== 'partner') throw new UserFacingError('Only a partner can change when the app signs out.')
  if (typeof minutes !== 'number' || !allowed(minutes)) throw new UserFacingError('Choose a time from the list: 5 minutes to 8 hours, or never.')
  const before = idleMinutes(db)
  if (before === minutes) return minutes
  db.transaction(() => {
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(IDLE_SETTING, String(minutes))
    writeAudit(db, actor, 'Changed when the app signs out', 'app_settings', IDLE_SETTING, { minutes: before }, { minutes })
  })()
  return minutes
}

export interface IdleWatchOptions {
  /** How long without use before signing out, in ms; 0 = never. Read at every check, so a new choice applies at once. */
  limitMs: () => number
  /** Someone is signed in. */
  signedIn: () => boolean
  /** A little before the sign-out. */
  onWarn: (secondsLeft: number) => void
  /** Time is up: sign out. `limitSeconds` is the chosen time, for the notice ("after 30 minutes without use"). */
  onExpire: (limitSeconds: number) => void
  warnMs?: number
  now?: () => number
}

export class IdleWatch {
  private last: number
  private warned = false

  constructor(private readonly opts: IdleWatchOptions) {
    this.last = this.now()
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now()
  }

  /** Someone used the app (or has just signed in). */
  touch(): void {
    this.last = this.now()
    this.warned = false
  }

  /** Called every few seconds, and when the computer wakes. */
  check(): 'nobody' | 'never' | 'fine' | 'warned' | 'signed-out' {
    if (!this.opts.signedIn()) {
      this.warned = false
      return 'nobody'
    }
    const limit = this.opts.limitMs()
    if (!limit) return 'never'
    const idle = this.now() - this.last
    if (idle >= limit) {
      this.warned = false
      this.opts.onExpire(Math.round(limit / 1000))
      return 'signed-out'
    }
    // Never more than half the time: with a short limit the warning would come straight away.
    const lead = Math.min(this.opts.warnMs ?? WARNING_MS, Math.floor(limit / 2))
    if (idle >= limit - lead) {
      if (!this.warned) {
        this.warned = true
        this.opts.onWarn(Math.max(1, Math.ceil((limit - idle) / 1000)))
      }
      return 'warned'
    }
    return 'fine'
  }
}
