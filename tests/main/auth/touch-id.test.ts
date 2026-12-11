/**
 * Touch ID on a Mac (OD-133 (b), src/main/auth/touch-id.ts): only after the
 * idle sign-out, only the same person, only when they turned it on for
 * themselves on this Mac, with the password always the way back; and on
 * Windows nothing at all (no offer, no prompt, nothing stored).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_IDLE_MINUTES, IDLE_GRACE_SECONDS } from '@shared/domain/auth'
import {
  TOUCH_ID_FAILED,
  TOUCH_ID_GROUP,
  TOUCH_ID_NOT_OFFERED,
  TOUCH_ID_REASON,
  TOUCH_ID_RESUME_HOURS,
  TOUCH_ID_SIGN_IN_DETAIL,
  TOUCH_ID_UNAVAILABLE,
  clearTouchIdState,
  electronTouchIdSystem,
  macKeyFor,
  rememberWindowSession,
  setTouchIdChoice,
  setTouchIdSystem,
  signInWithTouchId,
  touchIdAvailable,
  touchIdOffer,
  touchIdSetting,
  type TouchIdSystem
} from '@main/auth/touch-id'
import { minutes, practice, useCheapHashes, type Practice } from './helpers'

useCheapHashes()

afterEach(() => {
  setTouchIdSystem(null)
  clearTouchIdState()
})

interface FakeSystem extends TouchIdSystem {
  asked: number
  prompts: string[]
}

/** A Mac (or, with platform, another system) whose Touch ID answers as told. */
function fakeSystem(o: { platform?: NodeJS.Platform; canPrompt?: boolean | 'throws'; recognised?: boolean; key?: string; whileAsking?: () => void } = {}): FakeSystem {
  const s: FakeSystem = {
    platform: o.platform ?? 'darwin',
    asked: 0,
    prompts: [],
    async canPrompt() {
      s.asked += 1
      if (o.canPrompt === 'throws') throw new Error('no LocalAuthentication')
      return o.canPrompt ?? true
    },
    async prompt(reason) {
      s.prompts.push(reason)
      o.whileAsking?.()
      if (o.recognised === false) throw new Error('User canceled')
    },
    macKey: () => o.key ?? macKeyFor('darwin:test-mac', 'tester')
  }
  setTouchIdSystem(s)
  return s
}

const grace = IDLE_GRACE_SECONDS * 1000

/** Sam signs in on the window, which remembers the session, then the idle sign-out ends it. */
async function idleSignedOut(p: Practice): Promise<string> {
  await p.signIn('staff')
  const { id } = p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }
  rememberWindowSession(p.ipc.senderId, id, p.users.staff.id)
  p.clock.advance(minutes(DEFAULT_IDLE_MINUTES) + grace + 1000)
  expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: false })
  expect(p.db.prepare('SELECT end_reason FROM sessions WHERE id = ?').get(id)).toEqual({ end_reason: 'idle' })
  return id
}

async function turnOn(p: Practice): Promise<void> {
  expect(await setTouchIdChoice(p.db, p.users.staff, { on: true }, p.clock.now)).toEqual({ available: true, on: true })
}

describe('on Windows, nothing changes', () => {
  it('offers nothing, asks nothing, stores nothing and signs nobody in', async () => {
    const p = practice()
    const win = fakeSystem({ platform: 'win32' })
    await idleSignedOut(p)
    expect(await touchIdAvailable()).toBe(false)
    expect(await touchIdSetting(p.db, p.users.staff)).toEqual({ available: false, on: false })
    await expect(setTouchIdChoice(p.db, p.users.staff, { on: true }, p.clock.now)).rejects.toMatchObject({ code: 'unavailable', message: TOUCH_ID_UNAVAILABLE })
    expect(await setTouchIdChoice(p.db, p.users.staff, { on: false }, p.clock.now)).toEqual({ available: false, on: false })
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await expect(signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)).rejects.toMatchObject({ code: 'invalid', message: TOUCH_ID_NOT_OFFERED })
    expect(win.asked).toBe(0)
    expect(win.prompts).toEqual([])
    expect(p.count('SELECT count(*) AS n FROM settings WHERE "group" = ?', TOUCH_ID_GROUP)).toBe(0)
    expect(p.count("SELECT count(*) AS n FROM audit_log WHERE action = 'account.setTouchId'")).toBe(0)
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(0)
  })

  it('the real system off a Mac answers no and never prompts', async () => {
    const win = electronTouchIdSystem('win32')
    expect(await win.canPrompt()).toBe(false)
    await expect(win.prompt(TOUCH_ID_REASON)).rejects.toThrow(/only asked for on a Mac/)
    expect(await electronTouchIdSystem('linux').canPrompt()).toBe(false)
  })
})

describe('on a Mac', () => {
  it('is off by default, and offered after the idle sign-out once the person turns it on', async () => {
    const p = practice()
    fakeSystem()
    expect(await touchIdSetting(p.db, p.users.staff)).toEqual({ available: true, on: false })
    await idleSignedOut(p)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await turnOn(p)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(true)
    const entry = p.db.prepare("SELECT summary, after_json FROM audit_log WHERE action = 'account.setTouchId'").get() as { summary: string; after_json: string }
    expect(entry.summary).toBe('Turned on Touch ID after the idle sign-out, on this Mac')
    expect(JSON.parse(entry.after_json)).toEqual({ touchId: true })
    // The key names neither the Mac's identifier nor the macOS account.
    const { key } = p.db.prepare('SELECT key FROM settings WHERE "group" = ?').get(TOUCH_ID_GROUP) as { key: string }
    expect(key).toMatch(/^[0-9a-f]{32}:3$/)
    expect(key).not.toContain('tester')
  })

  it('signs the same person back in, recorded as Touch ID, with no password re-entry proof', async () => {
    const p = practice()
    const mac = fakeSystem()
    await turnOn(p)
    await idleSignedOut(p)
    const signed = await signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)
    expect(signed.actor).toEqual(p.users.staff)
    expect(mac.prompts).toEqual([TOUCH_ID_REASON])
    expect(p.db.prepare('SELECT user_id, ended_at FROM sessions WHERE id = ?').get(signed.sessionId)).toEqual({ user_id: p.users.staff.id, ended_at: null })
    expect(p.db.prepare('SELECT outcome, detail FROM sign_in_events ORDER BY id DESC LIMIT 1').get()).toEqual({ outcome: 'success', detail: TOUCH_ID_SIGN_IN_DETAIL })
  })

  it('is never for the first sign-in, a session someone ended, or one still open', async () => {
    const p = practice()
    fakeSystem()
    await turnOn(p)
    // Nothing remembered on this window: the first sign-in of the run.
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await p.signIn('staff')
    const { id } = p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }
    rememberWindowSession(p.ipc.senderId, id, p.users.staff.id)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await p.ipc.ok('auth.signOut', undefined)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    // Another window's idle sign-out isn't this window's.
    await idleSignedOut(p)
    expect(await touchIdOffer(p.db, p.window().senderId, p.clock.now)).toBe(false)
  })

  it('is only for the person whose session it was, and only on the Mac where they turned it on', async () => {
    const p = practice()
    fakeSystem()
    await setTouchIdChoice(p.db, p.users.manager, { on: true }, p.clock.now)
    await idleSignedOut(p)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await turnOn(p)
    fakeSystem({ key: macKeyFor('darwin:another-mac', 'tester') })
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
  })

  it('falls back to the password when the prompt fails or is cancelled, without counting towards the lock', async () => {
    const p = practice()
    fakeSystem({ recognised: false })
    await turnOn(p)
    await idleSignedOut(p)
    await expect(signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)).rejects.toMatchObject({ code: 'invalid', message: TOUCH_ID_FAILED })
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(0)
    expect(p.db.prepare('SELECT failed_sign_ins, locked_at FROM users WHERE id = 3').get()).toEqual({ failed_sign_ins: 0, locked_at: null })
    // The password still works.
    await p.signIn('staff')
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: true })
  })

  it('is not offered, and macOS isn’t asked to prompt, when macOS says it can’t ask', async () => {
    for (const canPrompt of [false, 'throws'] as const) {
      const p = practice()
      await turnOnWith(p)
      const mac = fakeSystem({ canPrompt })
      await idleSignedOut(p)
      expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
      await expect(signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)).rejects.toMatchObject({ message: TOUCH_ID_NOT_OFFERED })
      expect(mac.prompts).toEqual([])
      expect(await touchIdSetting(p.db, p.users.staff)).toEqual({ available: false, on: false })
      clearTouchIdState()
    }
  })

  it('stops once the account is locked, turned off, reset or its password changed, and after the time allowed', async () => {
    const cases: Array<[string, (p: Practice) => void]> = [
      ['locked', (p) => p.db.prepare('UPDATE users SET locked_at = ?, failed_sign_ins = 5 WHERE id = 3').run(p.clock.now.toISOString())],
      ['access off', (p) => p.db.prepare('UPDATE users SET active = 0 WHERE id = 3').run()],
      ['temporary password', (p) => p.db.prepare('UPDATE users SET must_change_password = 1 WHERE id = 3').run()],
      ['password changed', (p) => p.db.prepare('UPDATE users SET password_changed_at = ? WHERE id = 3').run(new Date(p.clock.now.getTime() + 1000).toISOString())],
      ['too late', (p) => p.clock.advance(TOUCH_ID_RESUME_HOURS * 3_600_000 + 1000)]
    ]
    for (const [why, change] of cases) {
      const p = practice()
      fakeSystem()
      await turnOn(p)
      await idleSignedOut(p)
      expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now), why).toBe(true)
      change(p)
      if (why === 'password changed') p.clock.advance(2000)
      expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now), why).toBe(false)
      clearTouchIdState()
    }
  })

  it('is never for a remembered session that ended any other way than the idle sign-out (P9.68m)', async () => {
    for (const reason of ['signed_out', 'expired', 'window_closed', 'access_removed', 'app_restarted']) {
      const p = practice()
      fakeSystem()
      await turnOn(p)
      await p.signIn('staff')
      const { id } = p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }
      rememberWindowSession(p.ipc.senderId, id, p.users.staff.id)
      // Ended behind the window's back: the window still remembers the session.
      p.db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ?').run(p.clock.now.toISOString(), reason, id)
      p.clock.advance(1000)
      expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now), reason).toBe(false)
      clearTouchIdState()
    }
  })

  it('reads the time again when macOS answers: the session starts then, and the time allowed can run out while it asks (P9.68m)', async () => {
    const p = practice()
    let wait = minutes(DEFAULT_IDLE_MINUTES) + grace + 60_000
    fakeSystem({ whileAsking: () => p.clock.advance(wait) })
    await turnOn(p)
    await idleSignedOut(p)
    const signed = await signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)
    const at = p.clock.now.toISOString()
    expect(signed.at.toISOString()).toBe(at)
    expect(p.db.prepare('SELECT started_at, last_seen_at FROM sessions WHERE id = ?').get(signed.sessionId)).toEqual({ started_at: at, last_seen_at: at })
    expect(p.db.prepare('SELECT last_sign_in_at FROM users WHERE id = 3').get()).toEqual({ last_sign_in_at: at })

    // Asked a minute before the time allowed ends, answered two minutes later: the password instead.
    const q = practice()
    wait = 120_000
    fakeSystem({ whileAsking: () => q.clock.advance(wait) })
    await turnOn(q)
    await idleSignedOut(q)
    q.clock.advance(TOUCH_ID_RESUME_HOURS * 3_600_000 - 60_000)
    expect(await touchIdOffer(q.db, q.ipc.senderId, q.clock.now)).toBe(true)
    await expect(signInWithTouchId(q.db, q.ipc.senderId, () => q.clock.now)).rejects.toMatchObject({ code: 'invalid', message: TOUCH_ID_NOT_OFFERED })
    expect(q.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(0)
  })

  it('refuses when the person turns it off while macOS asks (P9.68m)', async () => {
    const p = practice()
    fakeSystem({ whileAsking: () => p.db.prepare('DELETE FROM settings WHERE "group" = ?').run(TOUCH_ID_GROUP) })
    await turnOn(p)
    await idleSignedOut(p)
    await expect(signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)).rejects.toMatchObject({ code: 'invalid', message: TOUCH_ID_NOT_OFFERED })
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(0)
  })

  it('with a second factor on, only resumes a session that proved it (P9.68m)', async () => {
    const p = practice()
    fakeSystem()
    await turnOn(p)
    const id = await idleSignedOut(p)
    // The second factor was turned on (say, on another PC) after that session proved nothing.
    p.db.prepare("INSERT INTO user_totp (user_id, secret_enc, confirmed_at, reference) VALUES (3, 'v1:abc', ?, ?)").run(p.clock.now.toISOString(), 'r'.repeat(32))
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(false)
    await expect(signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)).rejects.toMatchObject({ message: TOUCH_ID_NOT_OFFERED })
    // A session that signed in with the code may be resumed.
    p.db.prepare('UPDATE sessions SET second_factor_at = started_at WHERE id = ?').run(id)
    expect(await touchIdOffer(p.db, p.ipc.senderId, p.clock.now)).toBe(true)
    const signed = await signInWithTouchId(p.db, p.ipc.senderId, () => p.clock.now)
    // The new session claims no second factor of its own (HMRC's multi-factor header).
    expect(p.db.prepare('SELECT second_factor_at FROM sessions WHERE id = ?').get(signed.sessionId)).toEqual({ second_factor_at: null })
  })

  it('turns off, audited, and refuses a choice that isn’t on or off', async () => {
    const p = practice()
    fakeSystem()
    await turnOn(p)
    expect(await setTouchIdChoice(p.db, p.users.staff, { on: false }, p.clock.now)).toEqual({ available: true, on: false })
    expect(p.count('SELECT count(*) AS n FROM settings WHERE "group" = ?', TOUCH_ID_GROUP)).toBe(0)
    expect(p.count("SELECT count(*) AS n FROM audit_log WHERE action = 'account.setTouchId'")).toBe(2)
    await expect(setTouchIdChoice(p.db, p.users.staff, { on: 'yes' }, p.clock.now)).rejects.toMatchObject({ code: 'invalid', field: 'on' })
    await expect(setTouchIdChoice(p.db, p.users.staff, undefined, p.clock.now)).rejects.toMatchObject({ code: 'invalid' })
  })
})

/** Turns it on while macOS can ask, before the system changes. */
async function turnOnWith(p: Practice): Promise<void> {
  fakeSystem()
  await turnOn(p)
}
