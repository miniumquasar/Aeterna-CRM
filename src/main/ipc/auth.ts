/**
 * Auth handlers: sign-in and sessions, password re-entry, invitations, your
 * own sign-in, people, the firm's details and the first-run wizard. Owned by
 * the auth domain; the rules live in src/main/auth/.
 *
 * The session is bound to the calling window; the renderer never sees it.
 * Registering also installs the session resolver (idle sign-out, access
 * turned off) and the background check for idle sessions.
 */
import type { SetupStatus, SignOutInput } from '@shared/contracts/auth'
import type { Actor } from '@shared/domain/roles'
import { requireRole } from '../access/policy'
import { runtimeInfo } from '../app/runtime'
import { changeOwnPassword, confirmOwnPassword, getAccount, setOwnIdle } from '../auth/account'
import { firmView, saveFirm } from '../auth/firm'
import { acceptInvite, cancelInvite, checkInvite, createInvite, renewInvite } from '../auth/invites'
import { directory, listPeople, removalCheck, removePerson, resetPassword, setAccess, setIdlePolicy, setRole, unlockPerson, updatePerson } from '../auth/people'
import { grantReauth, requireRecentReauth } from '../auth/reauth'
import { authStatus, createFirstPartner, finishSetup } from '../auth/service'
import { finishSession, registerIdleJob, resolveSession, sessionInfo, touchSession, trackWindowSession } from '../auth/sessions'
import { recordSetupProgress, saveFirmDuringSetup, setupStatus } from '../auth/setup'
import { forgetWindowSession, rememberWindowSession, setTouchIdChoice, signInWithTouchId, touchIdAvailable, touchIdOffer, touchIdSetting, TOUCH_ID_NOT_OFFERED } from '../auth/touch-id'
import {
  beginSecondFactor,
  completePasswordChangeWithSecondFactor,
  confirmSecondFactor,
  secondFactorStatus,
  signInWithSecondFactor,
  turnOffSecondFactor,
  turnOffSecondFactorFor
} from '../auth/totp'
import type { Db } from '../db/connection'
import { isReadOnly } from '../licence/gate'
import { pauseVaultIdleLock } from '../references/vault'
import { setSessionResolver, type HandlerContext } from './context'
import { UserFacingError, invalid, isUserFacingError } from './errors'
import { record } from './input'
import { handle } from './registry'

/**
 * Binds a session that just began to the calling window, ending any other it
 * had, and remembers it as the window's last session (Touch ID after the idle
 * sign-out, src/main/auth/touch-id.ts). `typedPassword` is false only for a
 * sign-in by Touch ID, which opens no protected action.
 */
function bindNewSession(ctx: HandlerContext, sessionId: string, userId: number, now: Date, typedPassword = true): void {
  const previous = ctx.session.id
  if (previous && previous !== sessionId) finishSession(ctx.db, previous, 'signed_out', now)
  ctx.session.bind(sessionId)
  trackWindowSession(sessionId)
  rememberWindowSession(ctx.senderId, sessionId, userId)
  // The password was typed just now, so protected actions are open for a few minutes.
  if (typedPassword) grantReauth(sessionId, now)
}

/** The calling window's session (signed-in channels always have one). */
function sessionOf(ctx: HandlerContext): string {
  const id = ctx.session.id
  if (!id) throw new UserFacingError('unauthenticated', 'Sign in to carry on.')
  return id
}

/** A wrong password that locked the account also signed the person out: tell the window. */
async function signedOutIfLocked<T>(ctx: HandlerContext, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (isUserFacingError(err) && err.code === 'locked') {
      ctx.session.unbind()
      ctx.emit('session.ended', { reason: 'locked' })
    }
    throw err
  }
}

/** Development builds only: the first person who can sign in, to fill in the sign-in screen. */
function devFirstUser(db: Db): { username: string; name: string } | null {
  if (runtimeInfo().packaged) throw new UserFacingError('not_found', 'That isn’t available in this copy of AETERNA CRM.')
  const row = db
    .prepare("SELECT username, name FROM users WHERE active = 1 AND password_hash IS NOT NULL ORDER BY (role = 'partner') DESC, id LIMIT 1")
    .get() as { username: string; name: string } | undefined
  return row ?? null
}

const inviteKey = (ctx: HandlerContext): string => `window:${ctx.senderId}`

const partnerOnly = (actor: Actor | null): Actor => requireRole(actor, 'partner', 'manage people')

/**
 * The vault's idle lock waits while the wizard reports itself not finished,
 * so a long import does not end with a locked vault; setup.finish resumes it
 * (07 §17.2, companion 2).
 */
function holdVaultOpenWhileWizardRuns(ctx: HandlerContext, status: SetupStatus): SetupStatus {
  pauseVaultIdleLock(ctx.db, !status.complete, ctx.now())
  return status
}

export function registerAuthHandlers(): void {
  setSessionResolver(resolveSession)
  registerIdleJob()

  // ── Signing in and out ────────────────────────────────────────────────────
  handle('auth.status', (_req, ctx) => authStatus(ctx.db, ctx.actor))

  handle('auth.signIn', async (req, ctx) => {
    const now = ctx.now()
    // The password, and the authenticator app's code when the person's second factor is on.
    const answer = await signInWithSecondFactor(ctx.db, req, now)
    if (answer.kind === 'passwordChange') return { ...authStatus(ctx.db, ctx.actor), passwordChange: answer.person }
    if (answer.kind === 'secondFactor') return { ...authStatus(ctx.db, ctx.actor), secondFactor: answer.person }
    bindNewSession(ctx, answer.sessionId, answer.actor.id, now)
    return authStatus(ctx.db, answer.actor)
  })

  handle('auth.completePasswordChange', async (req, ctx) => {
    const now = ctx.now()
    const { actor, sessionId } = await completePasswordChangeWithSecondFactor(ctx.db, req, now)
    bindNewSession(ctx, sessionId, actor.id, now)
    return authStatus(ctx.db, actor)
  })

  handle('auth.signOut', (req, ctx) => {
    const id = ctx.session.id
    const reason = (req as SignOutInput | undefined)?.reason === 'idle' ? 'idle' : 'signed_out'
    if (id) {
      finishSession(ctx.db, id, reason, ctx.now())
      ctx.session.unbind()
    }
    // A sign-out the person chose leaves nothing for Touch ID to sign back in to.
    if (reason !== 'idle') forgetWindowSession(ctx.senderId)
    return authStatus(ctx.db, null)
  })

  // ── Touch ID after the idle sign-out (a Mac only; OD-133 (b)) ────────────
  // Off a Mac both answer no without asking anything. Never while the licence leaves the app read-only.
  handle('touchId.offer', async (_req, ctx) => ({
    offer: !ctx.actor && !isReadOnly() && (await touchIdOffer(ctx.db, ctx.senderId, ctx.now()))
  }))

  handle('touchId.signIn', async (_req, ctx) => {
    if (ctx.session.id) throw invalid(TOUCH_ID_NOT_OFFERED)
    // The time is read again when macOS answers (P9.68m): the new session starts then. The window is bound
    // as it starts, with nothing awaited between (P9.68p): a session that appeared on the window while macOS
    // asked keeps its place, and a second call at the same time is refused before anything is recorded.
    const { actor } = await signInWithTouchId(ctx.db, ctx.senderId, () => ctx.now(), {
      signedIn: () => !!ctx.session.id,
      bind: ({ actor: person, sessionId, at }) => bindNewSession(ctx, sessionId, person.id, at, false)
    })
    return authStatus(ctx.db, actor)
  })

  handle('auth.activity', (_req, ctx) => {
    const id = sessionOf(ctx)
    const now = ctx.now()
    touchSession(ctx.db, id, now)
    return sessionInfo(ctx.db, id, now)
  })

  handle('auth.session', (_req, ctx) => sessionInfo(ctx.db, sessionOf(ctx), ctx.now()))

  handle('auth.reauth', async (req, ctx) => {
    const actor = ctx.requireActor()
    sessionOf(ctx)
    const now = ctx.now()
    const password = req && typeof req === 'object' ? (req as { password?: unknown }).password : undefined
    await signedOutIfLocked(ctx, () => confirmOwnPassword(ctx.db, actor, password, now, 'password', 'Wrong password when asked for it again'))
    // Read again after the check: the session may have ended while the password was being hashed.
    const id = sessionOf(ctx)
    touchSession(ctx.db, id, now)
    return { until: grantReauth(id, now).toISOString() }
  })

  // ── Invitations, accepted on this PC ──────────────────────────────────────
  handle('auth.checkInvite', (req, ctx) => checkInvite(ctx.db, req, inviteKey(ctx), ctx.now()))

  handle('auth.acceptInvite', async (req, ctx) => {
    const now = ctx.now()
    const { actor, sessionId } = await acceptInvite(ctx.db, req, inviteKey(ctx), now)
    bindNewSession(ctx, sessionId, actor.id, now)
    return authStatus(ctx.db, actor)
  })

  handle('dev.firstUser', (_req, ctx) => devFirstUser(ctx.db))

  // ── Your sign-in ──────────────────────────────────────────────────────────
  handle('account.get', (_req, ctx) => getAccount(ctx.db, ctx.requireActor()))

  handle('account.changePassword', (req, ctx) => {
    const actor = ctx.requireActor()
    return signedOutIfLocked(ctx, () => changeOwnPassword(ctx.db, actor, ctx.session.id, req, ctx.now()))
  })

  handle('account.setIdle', (req, ctx) => setOwnIdle(ctx.db, ctx.requireActor(), req, ctx.now()))

  handle('touchId.setting', (_req, ctx) => touchIdSetting(ctx.db, ctx.requireActor()))

  handle('touchId.setChoice', async (req, ctx) => {
    const actor = ctx.requireActor()
    // Turning it on asks for the password first, where it can be turned on at all. One reading of whether
    // macOS can ask decides both the password step and the save (P9.68p).
    const available = await touchIdAvailable()
    if (record(req).on === true && available) requireRecentReauth(ctx, 'turn on Touch ID')
    return setTouchIdChoice(ctx.db, actor, req, ctx.now(), available)
  })

  // The second factor at sign-in (src/main/auth/totp.ts): the secret leaves the main process only in beginSecondFactor's answer.
  handle('account.secondFactor', (_req, ctx) => secondFactorStatus(ctx.db, ctx.requireActor()))

  handle('account.beginSecondFactor', (_req, ctx) => {
    const actor = ctx.requireActor()
    requireRecentReauth(ctx, 'set up a second factor')
    return beginSecondFactor(ctx.db, actor, ctx.now())
  })

  handle('account.confirmSecondFactor', (req, ctx) => confirmSecondFactor(ctx.db, ctx.requireActor(), ctx.session.id, req, ctx.now()))

  handle('account.turnOffSecondFactor', (_req, ctx) => {
    const actor = ctx.requireActor()
    requireRecentReauth(ctx, 'turn off your second factor')
    return turnOffSecondFactor(ctx.db, actor, ctx.now())
  })

  // ── People (partners) ─────────────────────────────────────────────────────
  handle('people.list', (_req, ctx) => listPeople(ctx.db, ctx.actor, ctx.now()))

  handle('people.directory', (_req, ctx) => {
    ctx.requireActor()
    return directory(ctx.db)
  })

  handle('people.invite', (req, ctx) => createInvite(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.renewInvite', (req, ctx) => renewInvite(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.cancelInvite', (req, ctx) => {
    cancelInvite(ctx.db, ctx.actor, req, ctx.now())
    return listPeople(ctx.db, ctx.actor, ctx.now())
  })

  handle('people.update', (req, ctx) => updatePerson(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.setRole', (req, ctx) => setRole(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.setAccess', (req, ctx) => setAccess(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.unlock', (req, ctx) => unlockPerson(ctx.db, ctx.actor, req, ctx.now()))

  handle('people.resetPassword', (req, ctx) => {
    partnerOnly(ctx.actor)
    requireRecentReauth(ctx, 'set a temporary password')
    return resetPassword(ctx.db, ctx.actor, req, ctx.now())
  })

  handle('people.removalCheck', (req, ctx) => removalCheck(ctx.db, ctx.actor, req))

  handle('people.remove', (req, ctx) => {
    removePerson(ctx.db, ctx.actor, req, ctx.now())
    return listPeople(ctx.db, ctx.actor, ctx.now())
  })

  handle('people.setIdlePolicy', (req, ctx) => {
    setIdlePolicy(ctx.db, ctx.actor, req, ctx.now())
    return listPeople(ctx.db, ctx.actor, ctx.now())
  })

  handle('people.turnOffSecondFactor', (req, ctx) => {
    partnerOnly(ctx.actor)
    requireRecentReauth(ctx, 'turn off someone’s second factor')
    turnOffSecondFactorFor(ctx.db, ctx.actor, req, ctx.now())
    return listPeople(ctx.db, ctx.actor, ctx.now())
  })

  // ── The firm's details ────────────────────────────────────────────────────
  handle('firm.get', (_req, ctx) => firmView(ctx.db, ctx.requireActor()))

  handle('firm.update', (req, ctx) => saveFirm(ctx.db, ctx.requireActor(), req, ctx.now()))

  // ── First-run setup ───────────────────────────────────────────────────────
  handle('setup.status', (_req, ctx) => holdVaultOpenWhileWizardRuns(ctx, setupStatus(ctx.db, ctx.actor)))

  handle('setup.saveFirm', (req, ctx) => saveFirmDuringSetup(ctx.db, req, ctx.now()))

  handle('setup.createFirstPartner', async (req, ctx) => {
    const now = ctx.now()
    const { actor, sessionId } = await createFirstPartner(ctx.db, req, now)
    bindNewSession(ctx, sessionId, actor.id, now)
    return authStatus(ctx.db, actor)
  })

  handle('setup.progress', (req, ctx) => holdVaultOpenWhileWizardRuns(ctx, recordSetupProgress(ctx.db, ctx.requireActor(), req)))

  handle('setup.finish', (_req, ctx) => {
    const now = ctx.now()
    finishSetup(ctx.db, ctx.actor, now)
    // The wizard is done: the vault locks itself again after VAULT_IDLE_MINUTES without use.
    pauseVaultIdleLock(ctx.db, false, now)
    return authStatus(ctx.db, ctx.actor)
  })
}
