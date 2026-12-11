/**
 * Touch ID's channels (P9.68i, tested by P9.68j; OD-133 (b)): touchId.offer,
 * touchId.signIn, touchId.setting and touchId.setChoice through the real
 * registry. Every sign-in remembers the window's session; a sign-in by Touch
 * ID opens no protected action; turning it on asks for the password first;
 * read-only refuses it (and the offer answers no, P9.68n); a window signed
 * in never asks macOS (P9.68n); the choice belongs to the person, so a
 * newcomer given a removed person's id inherits nothing (P9.68o); one
 * reading of whether macOS can ask decides both the password step and the
 * save, and two sign-ins at once on one window sign in once (P9.68p); the
 * renderer's own idle sign-out leaves the offer, and a password sign-in
 * while macOS asks keeps its place (P9.68q); and on Windows every channel
 * answers no without asking anything.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_IDLE_MINUTES, IDLE_GRACE_SECONDS, REAUTH_MINUTES, REAUTH_REQUIRED_FIELD } from '@shared/domain/auth'
import { TOUCH_ID_FAILED, TOUCH_ID_NOT_OFFERED, TOUCH_ID_REASON, TOUCH_ID_SIGN_IN_DETAIL, clearTouchIdState, macKeyFor, rememberWindowSession, setTouchIdSystem, type TouchIdSystem } from '@main/auth/touch-id'
import { setLicenceService } from '@main/licence/runtime'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'
import { TEST_PASSWORD, minutes, practice, useCheapHashes, type Practice } from './helpers'

useCheapHashes()

afterEach(() => {
  setTouchIdSystem(null)
  clearTouchIdState()
  setLicenceService(null)
})

/** A Mac (or, with platform, another system); `canPrompt` gives macOS's answers in turn, then yes; `whileAsking` runs while the sheet is open. */
function fakeSystem(
  o: { platform?: NodeJS.Platform; recognised?: boolean; canPrompt?: boolean[]; whileAsking?: () => Promise<void> } = {}
): TouchIdSystem & { asked: number; prompts: string[] } {
  const answers = [...(o.canPrompt ?? [])]
  const s = {
    platform: o.platform ?? 'darwin',
    asked: 0,
    prompts: [] as string[],
    async canPrompt() {
      s.asked += 1
      return answers.shift() ?? true
    },
    async prompt(reason: string) {
      s.prompts.push(reason)
      await o.whileAsking?.()
      if (o.recognised === false) throw new Error('User canceled')
    },
    macKey: () => macKeyFor('darwin:test-mac', 'tester')
  }
  setTouchIdSystem(s)
  return s
}

const TOUCH_ID_ROWS = 'SELECT count(*) AS n FROM settings WHERE "group" = \'touchId\''

/** A partner, on a window of their own, removes the member of staff (id 3, the highest id). */
async function partnerRemovesStaff(p: Practice): Promise<TestIpc> {
  const partner = p.window()
  await p.signIn('partner', partner)
  await partner.ok('people.remove', { id: p.users.staff.id })
  expect(p.count('SELECT count(*) AS n FROM users WHERE id = ?', p.users.staff.id)).toBe(0)
  return partner
}

/** Past the idle time and the grace: the next call ends the session as the idle sign-out. */
async function goIdle(p: Practice): Promise<void> {
  p.clock.advance(minutes(DEFAULT_IDLE_MINUTES) + IDLE_GRACE_SECONDS * 1000 + 1000)
  expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: false })
}

describe('Touch ID’s channels on Windows', () => {
  it('offer nothing, ask nothing and store nothing', async () => {
    const p = practice()
    const win = fakeSystem({ platform: 'win32' })
    await p.signIn('staff')
    expect(await p.ipc.ok('touchId.setting', undefined)).toEqual({ available: false, on: false })
    expect(await p.ipc.call('touchId.setChoice', { on: true })).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(await p.ipc.ok('touchId.setChoice', { on: false })).toEqual({ available: false, on: false })
    await goIdle(p)
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    expect(await p.ipc.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { code: 'invalid', message: TOUCH_ID_NOT_OFFERED } })
    expect(win.asked).toBe(0)
    expect(win.prompts).toEqual([])
    expect(p.count('SELECT count(*) AS n FROM settings WHERE "group" = \'touchId\'')).toBe(0)
  })

  it('remove a person as before, leaving the settings table alone (P9.68o)', async () => {
    const p = practice()
    const win = fakeSystem({ platform: 'win32' })
    // A row a Mac left for the member of staff, on data it shares with this PC.
    const key = `${macKeyFor('darwin:test-mac', 'tester')}:${p.users.staff.id}`
    p.db.prepare('INSERT INTO settings ("group", key, value) VALUES (\'touchId\', ?, ?)').run(key, JSON.stringify({ on: true, since: p.clock.now.toISOString(), person: 'x' }))
    await partnerRemovesStaff(p)
    expect(p.count(TOUCH_ID_ROWS)).toBe(1)
    expect(win.asked).toBe(0)
    expect(win.prompts).toEqual([])
  })
})

describe('Touch ID’s channels on a Mac', () => {
  it('turn it on after the password, then sign the same person back in after the idle sign-out, with no re-entry proof', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    expect(await p.ipc.ok('touchId.setting', undefined)).toEqual({ available: true, on: false })
    p.clock.advance(minutes(REAUTH_MINUTES) + 1000)
    expect(await p.ipc.call('touchId.setChoice', { on: true })).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    await p.ipc.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await p.ipc.ok('touchId.setChoice', { on: true })).toEqual({ available: true, on: true })
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    await goIdle(p)
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: true })
    expect(await p.ipc.ok('touchId.signIn', undefined)).toMatchObject({ signedIn: true, actor: { id: p.users.staff.id } })
    expect(mac.prompts).toEqual([TOUCH_ID_REASON])
    expect(await p.ipc.ok('auth.session', undefined)).toMatchObject({ reauthUntil: null })
    expect(p.db.prepare('SELECT outcome, detail FROM sign_in_events ORDER BY id DESC LIMIT 1').get()).toEqual({ outcome: 'success', detail: TOUCH_ID_SIGN_IN_DETAIL })
    // Signed in again: no offer, and no second sign-in on top.
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    expect(await p.ipc.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { message: TOUCH_ID_NOT_OFFERED } })
    expect(mac.prompts).toHaveLength(1)
    // Turning it off asks for nothing.
    p.clock.advance(minutes(REAUTH_MINUTES) + 1000)
    expect(await p.ipc.ok('touchId.setChoice', { on: false })).toEqual({ available: true, on: false })
  })

  it('never after a sign-out the person chose, nor on another window', async () => {
    const p = practice()
    fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    await p.signIn('staff')
    await goIdle(p)
    expect(await p.window().ok('touchId.offer', undefined)).toEqual({ offer: false })
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: true })
  })

  it('falls back to the password when the prompt is cancelled', async () => {
    const p = practice()
    fakeSystem({ recognised: false })
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    await goIdle(p)
    expect(await p.ipc.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { code: 'invalid', message: TOUCH_ID_FAILED } })
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: false })
    await p.signIn('staff')
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: true })
  })

  it('is refused while the app is read-only, and the password still signs in', async () => {
    const p = practice()
    fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    const readOnly = createTestIpc(p.db, { readOnly: true, register: false, now: () => p.clock.now })
    expect(await readOnly.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { code: 'read_only' } })
    await p.signIn('staff', readOnly)
    expect(await readOnly.ok('auth.status', undefined)).toMatchObject({ signedIn: true })
    expect(await readOnly.call('touchId.setChoice', { on: false })).toMatchObject({ ok: false, error: { code: 'read_only' } })
  })

  it('offers nothing while the licence leaves the app read-only (P9.68n, pass 354 T-T1)', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    await goIdle(p)
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: true })
    // Only what the offer reads of the licence: whether the app is read-only now.
    setLicenceService({ isReadOnly: () => true } as unknown as Parameters<typeof setLicenceService>[0])
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    expect(mac.prompts).toEqual([])
  })

  it('reads once whether macOS can ask when it is turned on: no, then yes, saves nothing without the password (P9.68p, pass 363 S-R2)', async () => {
    const p = practice()
    const mac = fakeSystem({ canPrompt: [false, true] })
    await p.signIn('staff')
    p.clock.advance(minutes(REAUTH_MINUTES) + 1000)
    expect(await p.ipc.call('touchId.setChoice', { on: true })).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    expect(mac.asked).toBe(1)
    expect(p.count(TOUCH_ID_ROWS)).toBe(0)
    // Once macOS can ask, the password comes first.
    expect(await p.ipc.call('touchId.setChoice', { on: true })).toMatchObject({ ok: false, error: { code: 'forbidden', field: REAUTH_REQUIRED_FIELD } })
    expect(p.count(TOUCH_ID_ROWS)).toBe(0)
  })

  it('signs in once when asked twice at once on one window (P9.68p, pass 363 S-R3)', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    await goIdle(p)
    const answers = await Promise.all([p.ipc.call('touchId.signIn', undefined), p.ipc.call('touchId.signIn', undefined)])
    expect(answers.filter((a) => a.ok)).toHaveLength(1)
    expect(answers.filter((a) => !a.ok)).toEqual([expect.objectContaining({ error: expect.objectContaining({ code: 'invalid', message: TOUCH_ID_NOT_OFFERED }) })])
    expect(mac.prompts).toHaveLength(2)
    // The one that lost wrote nothing: one Touch ID sign-in, one open session, none ended at once.
    expect(p.count('SELECT count(*) AS n FROM sign_in_events WHERE detail = ?', TOUCH_ID_SIGN_IN_DETAIL)).toBe(1)
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(1)
    expect(p.count("SELECT count(*) AS n FROM sessions WHERE end_reason = 'signed_out'")).toBe(0)
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: true, actor: { id: p.users.staff.id } })
  })

  it('belongs to the person: a newcomer given a removed person’s id inherits nothing (P9.68o, pass 363 S-R1, T-R3)', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    const old = p.db.prepare('SELECT key, value FROM settings WHERE "group" = \'touchId\'').get() as { key: string; value: string }
    await p.ipc.ok('auth.signOut', undefined)
    // Removing the person removes their choice on every Mac.
    const partner = await partnerRemovesStaff(p)
    expect(p.count(TOUCH_ID_ROWS)).toBe(0)
    // SQLite gives the next person the removed person's id, the highest.
    const { code } = await partner.ok('people.invite', { name: 'Kim Newcomer', role: 'staff', expiresInDays: 7 })
    await p.ipc.ok('auth.acceptInvite', { code, name: 'Kim Newcomer', username: 'kim.newcomer', password: 'kim’s own password' })
    expect(p.db.prepare('SELECT id FROM users WHERE username = ?').get('kim.newcomer')).toEqual({ id: p.users.staff.id })
    expect(await p.ipc.ok('touchId.setting', undefined)).toEqual({ available: true, on: false })
    // A row left for the earlier holder of the id (say, removed on a Windows PC) still isn't theirs.
    p.db.prepare('INSERT INTO settings ("group", key, value) VALUES (\'touchId\', ?, ?)').run(old.key, old.value)
    expect(await p.ipc.ok('touchId.setting', undefined)).toEqual({ available: true, on: false })
    await goIdle(p)
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: false })
    expect(await p.ipc.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { code: 'invalid', message: TOUCH_ID_NOT_OFFERED } })
    expect(mac.prompts).toEqual([])
    expect(p.count("SELECT count(*) AS n FROM sign_in_events WHERE detail = ?", TOUCH_ID_SIGN_IN_DETAIL)).toBe(0)
  })

  it('is offered after the renderer’s own idle sign-out, auth.signOut with the idle reason (P9.68q, pass 363 T-T2)', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    // useIdleWarning signs out before the main process's grace ends.
    await p.ipc.ok('auth.signOut', { reason: 'idle' })
    expect(p.db.prepare('SELECT end_reason FROM sessions ORDER BY rowid DESC LIMIT 1').get()).toEqual({ end_reason: 'idle' })
    expect(await p.ipc.ok('touchId.offer', undefined)).toEqual({ offer: true })
    expect(await p.ipc.ok('touchId.signIn', undefined)).toMatchObject({ signedIn: true, actor: { id: p.users.staff.id } })
    expect(mac.prompts).toEqual([TOUCH_ID_REASON])
  })

  it('leaves a password sign-in made while macOS asks in its place, and records nothing (P9.68q, pass 363 T-T2)', async () => {
    for (const lagging of [false, true]) {
      const p = practice()
      let idle = ''
      const mac = fakeSystem({
        whileAsking: async () => {
          await p.signIn('staff')
          // Were the window's memory ever to lag behind its session, only the check after the prompt refuses.
          if (lagging) rememberWindowSession(p.ipc.senderId, idle, p.users.staff.id)
        }
      })
      await p.signIn('staff')
      await p.ipc.ok('touchId.setChoice', { on: true })
      idle = (p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }).id
      await goIdle(p)
      expect(await p.ipc.call('touchId.signIn', undefined), `lagging ${lagging}`).toMatchObject({ ok: false, error: { code: 'invalid', message: TOUCH_ID_NOT_OFFERED } })
      expect(mac.prompts).toHaveLength(1)
      const password = p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }
      expect(p.db.prepare('SELECT ended_at FROM sessions WHERE id = ?').get(password.id)).toEqual({ ended_at: null })
      expect(await p.ipc.ok('auth.session', undefined)).toMatchObject({ reauthUntil: expect.any(String) })
      expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(1)
      expect(p.count('SELECT count(*) AS n FROM sign_in_events WHERE detail = ?', TOUCH_ID_SIGN_IN_DETAIL)).toBe(0)
      expect(p.count("SELECT count(*) AS n FROM sessions WHERE end_reason = 'signed_out'")).toBe(0)
      clearTouchIdState()
    }
  })

  it('never asks macOS on a window that is signed in (P9.68n, pass 354 T-T1)', async () => {
    const p = practice()
    const mac = fakeSystem()
    await p.signIn('staff')
    await p.ipc.ok('touchId.setChoice', { on: true })
    const { id: idle } = p.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 1').get() as { id: string }
    await goIdle(p)
    await p.signIn('staff')
    // Were the window's memory ever to lag behind its session, the bound session still wins.
    rememberWindowSession(p.ipc.senderId, idle, p.users.staff.id)
    expect(await p.ipc.call('touchId.signIn', undefined)).toMatchObject({ ok: false, error: { code: 'invalid', message: TOUCH_ID_NOT_OFFERED } })
    expect(mac.prompts).toEqual([])
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')).toBe(1)
  })
})
