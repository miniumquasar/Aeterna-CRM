/**
 * auth.ts — username and password sign-in, sessions, people, and signing out
 * after a time without use. The rules live in ../auth/service.ts and
 * ../auth/idle.ts. Every other handler checks identity through
 * getCurrentUser() and requireRole() below.
 */
import { app, ipcMain, powerMonitor } from 'electron'
import type { InviteCreated, InviteInput, IpcResult, PeopleOverview, SignedOutNotice, UserRole } from '@shared/types'
import { getDb, logAction } from '../db/schema'
import { idArg, UserFacingError } from '../access/policy'
import { AuthError, AuthService, type SessionUser } from '../auth/service'
import { IdleWatch, idleMinutes, setIdleMinutes } from '../auth/idle'
import { checkNotificationsSoon } from '../services/notifier'
import { sendToRenderer } from '../window-events'

let service: AuthService | null = null
let watch: IdleWatch | null = null

export function getAuth(): AuthService {
  if (!service) {
    service = new AuthService(getDb(), {
      audit: (userId, userName, action, recordId, detail, table) => logAction(userId, userName, action, table ?? 'users', recordId ?? undefined, undefined, detail)
    })
  }
  return service
}

/** The signed-in person, or null. */
export function getCurrentUser(): SessionUser | null {
  return service?.current() ?? null
}

/** Throws unless someone is signed in with one of these roles. */
export function requireRole(roles: readonly UserRole[]): SessionUser {
  return getAuth().requireRole(roles)
}

type Reply<T> = ({ success: true } & T) | { success: false; error: string }

function reply<T extends object>(fn: () => T): Reply<T> {
  try {
    return { success: true, ...fn() }
  } catch (err) {
    if (err instanceof AuthError) return { success: false, error: err.message }
    console.error('[auth]', err)
    return { success: false, error: 'Something went wrong. Nothing was changed.' }
  }
}

/** `{ ok, data }` for Settings → People; refusals keep their own words. */
function result<T>(fn: () => T): IpcResult<T> {
  try {
    return { ok: true, data: fn() }
  } catch (err) {
    if (err instanceof AuthError || err instanceof UserFacingError) return { ok: false, error: err.message }
    console.error('[people]', err)
    return { ok: false, error: 'Something went wrong. Nothing was changed.' }
  }
}

/** After someone signs in: the idle clock starts afresh, and their notifications are brought up to date within seconds. */
function signedIn<T>(value: T): T {
  watch?.touch()
  checkNotificationsSoon()
  return value
}

/** Everything Settings → People shows, for partners and managers. */
function overview(): PeopleOverview {
  const auth = getAuth()
  const me = auth.requireRole(['partner', 'manager'])
  return { people: auth.listPeople(), invites: auth.listInvites(), idleMinutes: idleMinutes(getDb()), canManage: me.role === 'partner' }
}

/** A change, then the overview as it now stands. */
const changed = (fn: () => void): IpcResult<PeopleOverview> =>
  result(() => {
    fn()
    return overview()
  })

const person = (value: unknown): number => idArg(value, 'person')

export function registerAuthHandlers(): void {
  ipcMain.handle('auth:status', () => getAuth().status())
  ipcMain.handle('auth:create-first-partner', (_e, input) => reply(() => signedIn({ user: getAuth().createFirstPartner(input) })))
  ipcMain.handle('auth:login', (_e, username: string, password: string) =>
    reply(() => {
      const { mustChangePassword, ...user } = getAuth().login(username, password)
      return signedIn({ user, mustChangePassword })
    })
  )
  ipcMain.handle('auth:logout', () => {
    getAuth().logout()
    return { success: true }
  })
  ipcMain.handle('auth:change-password', (_e, currentPassword: string, nextPassword: string) =>
    reply(() => {
      getAuth().changePassword(currentPassword, nextPassword)
      return {}
    })
  )
  ipcMain.handle('auth:accept-invite', (_e, code: string, input) => reply(() => signedIn({ user: getAuth().acceptInvite(code, input) })))

  // ── People (Settings → People) ────────────────────────────────────────────
  ipcMain.handle('users:overview', () => result(overview))
  ipcMain.handle('users:invite', (_e, input: InviteInput): IpcResult<InviteCreated> =>
    result(() => {
      const { inviteKey, expiresAt } = getAuth().generateInvite(String(input?.email ?? ''), input?.role)
      return { code: inviteKey, expiresAt }
    })
  )
  ipcMain.handle('users:cancel-invite', (_e, inviteId: unknown) => changed(() => getAuth().cancelInvite(idArg(inviteId, 'invite'))))
  ipcMain.handle('users:set-role', (_e, userId: unknown, role: UserRole) => changed(() => getAuth().setRole(person(userId), role)))
  ipcMain.handle('users:set-access', (_e, userId: unknown, active: boolean) => changed(() => getAuth().setAccess(person(userId), active)))
  ipcMain.handle('users:unlock', (_e, userId: unknown) => changed(() => getAuth().unlock(person(userId))))
  ipcMain.handle('users:reset-password', (_e, userId: unknown) => result(() => getAuth().resetPassword(person(userId))))
  ipcMain.handle('users:remove', (_e, userId: unknown) => changed(() => getAuth().deleteUser(person(userId))))
  ipcMain.handle('users:set-idle-minutes', (_e, minutes: unknown) =>
    changed(() => {
      const me = getAuth().requireRole(['partner'])
      setIdleMinutes(getDb(), { id: me.id, name: me.name, role: me.role }, minutes)
    })
  )

  // Someone used the app. Sent, not invoked: nothing waits for an answer.
  ipcMain.on('session:activity', () => watch?.touch())

  // Development builds only: never answers in an installed app.
  ipcMain.handle('dev:get-first-user', () => (app.isPackaged ? null : getAuth().firstUser()))
}

/** Development builds only: a sign-out time in seconds, so the window tests needn't wait half an hour. */
function testSeconds(): number | null {
  if (app.isPackaged) return null
  const n = Number(process.env.AETERNA_TEST_IDLE_SECONDS)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Starts the idle check (after the window exists). Returns the function that stops it. */
export function startIdleWatch(): () => void {
  const test = testSeconds()
  watch = new IdleWatch({
    limitMs: () => {
      if (test) return test * 1000
      try {
        return idleMinutes(getDb()) * 60_000
      } catch {
        return 30 * 60_000
      }
    },
    signedIn: () => !!getCurrentUser(),
    onWarn: (secondsLeft) => sendToRenderer('session:idle-warning', { secondsLeft }),
    onExpire: (limitSeconds) => {
      const notice: SignedOutNotice = { reason: 'idle', afterSeconds: limitSeconds }
      getAuth().logout(notice)
      sendToRenderer('session:signed-out', notice)
    }
  })
  const timer = setInterval(() => watch?.check(), 5_000)
  // Waking the computer, or unlocking it, checks at once rather than at the next tick.
  const now = (): void => {
    watch?.check()
  }
  powerMonitor.on('resume', now)
  powerMonitor.on('unlock-screen', now)
  return () => {
    clearInterval(timer)
    powerMonitor.off('resume', now)
    powerMonitor.off('unlock-screen', now)
  }
}
