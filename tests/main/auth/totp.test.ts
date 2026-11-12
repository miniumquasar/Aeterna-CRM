/**
 * The optional second factor at sign-in (OD-33 (b); C13.5d): the codes
 * (RFC 4226 / RFC 6238), and through the real channels a person with it off
 * signing in as today, setting it up (the secret shown once, never stored in
 * plain text or audited), a person with it on unable to sign in without a
 * valid code (no session, wrong codes counted towards the lock, a code never
 * accepted twice), the code with a temporary password, and turning it off,
 * by the person or by a partner for a lost phone. Made-up people only.
 */
import { describe, expect, it } from 'vitest'
import { LOCK_AFTER_FAILURES, REAUTH_MINUTES, TOTP_PERIOD_SECONDS } from '@shared/contracts/auth'
import { hashPasswordAsync } from '@main/auth/passwords'
import { base32Decode, base32Encode, hotp, matchingStep, otpauthUri, totpCode, totpStep } from '@main/auth/totp'
import { TEST_PASSWORD, minutes, practice, type Practice, useCheapHashes } from './helpers'

useCheapHashes()

const STAFF = { username: 'sam.staff', password: TEST_PASSWORD }

const events = (p: Practice): Array<{ outcome: string; detail: string | null }> =>
  p.db.prepare('SELECT outcome, detail FROM sign_in_events ORDER BY id').all() as Array<{ outcome: string; detail: string | null }>

const openSessions = (p: Practice): number => p.count('SELECT count(*) AS n FROM sessions WHERE ended_at IS NULL')

/** Signs the member of staff in, turns their second factor on, signs out; returns the secret's bytes. */
async function staffWithSecondFactor(p: Practice): Promise<Buffer> {
  await p.signIn('staff')
  const setup = await p.ipc.ok('account.beginSecondFactor', undefined)
  const secret = base32Decode(setup.secret)
  await p.ipc.ok('account.confirmSecondFactor', { code: totpCode(secret, p.clock.now) })
  await p.ipc.ok('auth.signOut', undefined)
  // The next code: the one that turned it on can't be used again.
  p.clock.advance(TOTP_PERIOD_SECONDS * 1000)
  return secret
}

describe('the codes', () => {
  it('match RFC 4226’s HOTP test values', () => {
    const secret = Buffer.from('12345678901234567890')
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
    expect(expected.map((_, counter) => hotp(secret, counter))).toEqual(expected)
  })

  it('use 30-second steps, as RFC 6238 does', () => {
    // RFC 6238's first test time, 59 seconds: step 1, whose six-digit code is RFC 4226's for counter 1.
    const secret = Buffer.from('12345678901234567890')
    expect(totpStep(new Date(59_000))).toBe(1)
    expect(totpCode(secret, new Date(59_000))).toBe('287082')
    expect(totpStep(new Date(60_000))).toBe(2)
  })

  it('writes and reads base32, ignoring spaces and case', () => {
    const bytes = Buffer.from('12345678901234567890')
    const text = base32Encode(bytes)
    expect(text).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    expect(base32Decode(text.toLowerCase().replace(/(.{4})/g, '$1 '))).toEqual(bytes)
    expect(() => base32Decode('not base32 1')).toThrow()
  })

  it('accepts a code one step either side of now, never an older one or one already used', () => {
    const secret = Buffer.from('12345678901234567890')
    const now = new Date('2026-10-20T09:00:15.000Z')
    const step = totpStep(now)
    const at = (s: number): string => hotp(secret, s)
    expect(matchingStep(secret, at(step), now, null)).toBe(step)
    expect(matchingStep(secret, at(step - 1), now, null)).toBe(step - 1)
    expect(matchingStep(secret, at(step + 1), now, null)).toBe(step + 1)
    expect(matchingStep(secret, at(step - 2), now, null)).toBeNull()
    expect(matchingStep(secret, at(step + 2), now, null)).toBeNull()
    expect(matchingStep(secret, at(step), now, step)).toBeNull()
    expect(matchingStep(secret, at(step + 1), now, step)).toBe(step + 1)
    expect(matchingStep(secret, '12345', now, null)).toBeNull()
  })

  it('builds the key URI an authenticator app reads', () => {
    expect(otpauthUri('ABCDEFGH', 'sam.staff')).toBe('otpauth://totp/AETERNA%20CRM%3Asam.staff?secret=ABCDEFGH&issuer=AETERNA%20CRM&algorithm=SHA1&digits=6&period=30')
  })
})

describe('a person with the second factor off', () => {
  it('signs in with their password alone, as today', async () => {
    const p = practice()
    expect(await p.ipc.ok('auth.signIn', STAFF)).toMatchObject({ signedIn: true, actor: { id: 3 } })
    expect(await p.ipc.ok('auth.signIn', STAFF)).not.toHaveProperty('secondFactor')
    expect(await p.ipc.ok('account.secondFactor', undefined)).toEqual({ on: false, settingUp: false, turnedOnAt: null })
    expect(events(p).at(-1)).toEqual({ outcome: 'success', detail: null })
    expect(p.db.prepare('SELECT second_factor_at FROM sessions WHERE ended_at IS NULL').get()).toEqual({ second_factor_at: null })
  })

  it('still signs in with password alone while a setup is started but not finished', async () => {
    const p = practice()
    await p.signIn('staff')
    await p.ipc.ok('account.beginSecondFactor', undefined)
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.ok('auth.signIn', STAFF)).toMatchObject({ signedIn: true })
  })
})

describe('setting up the second factor', () => {
  it('shows the secret once, keeps it sealed and out of the audit log, and turns on with a first code', async () => {
    const p = practice()
    await p.signIn('staff')
    const setup = await p.ipc.ok('account.beginSecondFactor', undefined)
    expect(setup.secret).toMatch(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/)
    const plain = setup.secret.replace(/ /g, '')
    expect(setup.otpauthUri).toContain(`secret=${plain}`)
    expect(setup.status).toEqual({ on: false, settingUp: true, turnedOnAt: null })

    const stored = JSON.stringify(p.db.prepare('SELECT * FROM user_totp').all())
    expect(stored).not.toContain(plain)
    const secret = base32Decode(setup.secret)

    expect(await p.ipc.call('account.confirmSecondFactor', { code: 'abc' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code' } })
    const wrong = String((Number(totpCode(secret, p.clock.now)) + 1) % 1_000_000).padStart(6, '0')
    expect(await p.ipc.call('account.confirmSecondFactor', { code: wrong })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code' } })
    expect(await p.ipc.ok('account.secondFactor', undefined)).toMatchObject({ on: false, settingUp: true })

    const code = totpCode(secret, p.clock.now)
    expect(await p.ipc.ok('account.confirmSecondFactor', { code: `${code.slice(0, 3)} ${code.slice(3)}` })).toEqual({ on: true, settingUp: false, turnedOnAt: p.clock.now.toISOString() })
    // The session that turned it on counts as signed in with it.
    expect(p.db.prepare('SELECT second_factor_at FROM sessions WHERE ended_at IS NULL').get()).toEqual({ second_factor_at: p.clock.now.toISOString() })

    const audit = p.db.prepare('SELECT action FROM audit_log ORDER BY id').all() as Array<{ action: string }>
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['account.secondFactorSetup', 'account.secondFactorOn']))
    const logged = JSON.stringify(p.db.prepare('SELECT * FROM audit_log').all())
    expect(logged).not.toContain(plain)
    expect(logged).not.toContain(setup.secret)
    expect(logged).not.toContain(code)

    expect(await p.ipc.call('account.beginSecondFactor', undefined)).toMatchObject({ ok: false, error: { code: 'conflict' } })
    expect(await p.ipc.call('account.confirmSecondFactor', { code: totpCode(secret, p.clock.now) })).toMatchObject({ ok: false, error: { code: 'conflict' } })
  })

  it('asks for the password again before a setup starts or the factor is turned off', async () => {
    const p = practice()
    await p.signIn('staff')
    p.clock.advance(minutes(REAUTH_MINUTES + 1))
    expect(await p.ipc.call('account.beginSecondFactor', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    expect(await p.ipc.call('account.turnOffSecondFactor', undefined)).toMatchObject({ ok: false, error: { code: 'forbidden', field: 'reauth' } })
    await p.ipc.ok('auth.reauth', { password: TEST_PASSWORD })
    expect(await p.ipc.ok('account.beginSecondFactor', undefined)).toMatchObject({ status: { settingUp: true } })
  })

  it('replaces the secret when a setup starts again before it is finished', async () => {
    const p = practice()
    await p.signIn('staff')
    const first = base32Decode((await p.ipc.ok('account.beginSecondFactor', undefined)).secret)
    const second = base32Decode((await p.ipc.ok('account.beginSecondFactor', undefined)).secret)
    expect(second).not.toEqual(first)
    expect(await p.ipc.call('account.confirmSecondFactor', { code: totpCode(first, p.clock.now) })).toMatchObject({ ok: false, error: { field: 'code' } })
    expect(await p.ipc.ok('account.confirmSecondFactor', { code: totpCode(second, p.clock.now) })).toMatchObject({ on: true })
  })
})

describe('a person with the second factor on', () => {
  it('can’t sign in without a code: the right password starts no session and asks for one', async () => {
    const p = practice()
    await staffWithSecondFactor(p)
    const before = openSessions(p)
    const answer = await p.ipc.ok('auth.signIn', STAFF)
    expect(answer).toMatchObject({ signedIn: false, actor: null, secondFactor: { username: 'sam.staff', name: 'Sam Staff' } })
    expect(openSessions(p)).toBe(before)
    expect(await p.ipc.call('auth.session', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    // An empty code is the same as none.
    expect(await p.ipc.ok('auth.signIn', { ...STAFF, code: '' })).toMatchObject({ signedIn: false, secondFactor: { username: 'sam.staff' } })
  })

  it('can’t sign in with a wrong, malformed or out-of-date code, nor with a code and the wrong password', async () => {
    const p = practice()
    const secret = await staffWithSecondFactor(p)
    const good = totpCode(secret, p.clock.now)
    const wrong = String((Number(good) + 1) % 1_000_000).padStart(6, '0')
    expect(await p.ipc.call('auth.signIn', { ...STAFF, code: wrong })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code' } })
    expect(events(p).at(-1)).toEqual({ outcome: 'wrong_password', detail: 'Wrong authenticator code' })
    expect(await p.ipc.call('auth.signIn', { ...STAFF, code: '12ab56' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code' } })
    const old = totpCode(secret, new Date(p.clock.now.getTime() - 2 * TOTP_PERIOD_SECONDS * 1000))
    expect(await p.ipc.call('auth.signIn', { ...STAFF, code: old })).toMatchObject({ ok: false, error: { field: 'code' } })
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: 'not my password', code: good })).toMatchObject({ ok: false, error: { code: 'invalid', message: expect.stringMatching(/^That username and password don’t match\./) } })
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE user_id = 3 AND ended_at IS NULL')).toBe(0)
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ signedIn: false })
  })

  it('signs in with the password and a valid code, marking the session, and never takes the same code twice', async () => {
    const p = practice()
    const secret = await staffWithSecondFactor(p)
    const code = totpCode(secret, p.clock.now)
    expect(await p.ipc.ok('auth.signIn', { ...STAFF, code })).toMatchObject({ signedIn: true, actor: { id: 3 } })
    expect(events(p).at(-1)).toEqual({ outcome: 'success', detail: 'With an authenticator code' })
    expect(p.db.prepare('SELECT second_factor_at FROM sessions WHERE user_id = 3 AND ended_at IS NULL').get()).toEqual({ second_factor_at: p.clock.now.toISOString() })
    await p.ipc.ok('auth.signOut', undefined)

    // The same code again, a few seconds later: refused, but not counted as a guess.
    p.clock.advance(5_000)
    expect(await p.ipc.call('auth.signIn', { ...STAFF, code })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code', message: expect.stringMatching(/used already/) } })
    expect(events(p).at(-1)).toEqual({ outcome: 'wrong_password', detail: 'An authenticator code that had been used already' })
    expect(p.db.prepare('SELECT failed_sign_ins FROM users WHERE id = 3').get()).toEqual({ failed_sign_ins: 0 })

    p.clock.advance(TOTP_PERIOD_SECONDS * 1000)
    expect(await p.ipc.ok('auth.signIn', { ...STAFF, code: totpCode(secret, p.clock.now) })).toMatchObject({ signedIn: true })
  })

  it('counts wrong codes towards the lock, warning first, so codes can’t be guessed', async () => {
    const p = practice()
    const secret = await staffWithSecondFactor(p)
    const good = totpCode(secret, p.clock.now)
    const wrongs = [1, 2, 3, 4, 5].map((n) => String((Number(good) + n * 7919) % 1_000_000).padStart(6, '0'))
    const answers: string[] = []
    for (const code of wrongs.slice(0, LOCK_AFTER_FAILURES)) {
      const r = await p.ipc.call('auth.signIn', { ...STAFF, code })
      if (r.ok) throw new Error('expected a refusal')
      answers.push(`${r.error.code}: ${r.error.message}`)
    }
    expect(answers[2]).toMatch(/2 more wrong tries will lock the account\.$/)
    expect(answers[3]).toMatch(/One more wrong try will lock the account\.$/)
    expect(answers[LOCK_AFTER_FAILURES - 1]).toMatch(/^locked: That code doesn’t match\./)
    expect(events(p).at(-1)).toEqual({ outcome: 'wrong_password', detail: `Wrong authenticator code; locked after ${LOCK_AFTER_FAILURES} wrong tries in a row` })
    // Locked: even the right code doesn't sign in.
    expect(await p.ipc.call('auth.signIn', { ...STAFF, code: good })).toMatchObject({ ok: false, error: { code: 'locked' } })
    expect(p.count('SELECT count(*) AS n FROM sessions WHERE user_id = 3')).toBe(1)
  })

  it('asks for the code with a temporary password too', async () => {
    const p = practice()
    const secret = await staffWithSecondFactor(p)
    p.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = 3').run(await hashPasswordAsync('temporary pass 1'))
    expect(await p.ipc.ok('auth.signIn', { username: 'sam.staff', password: 'temporary pass 1' })).toMatchObject({
      signedIn: false,
      passwordChange: { username: 'sam.staff', name: 'Sam Staff', secondFactor: true }
    })
    const change = { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password' }
    expect(await p.ipc.call('auth.completePasswordChange', change)).toMatchObject({ ok: false, error: { code: 'invalid', field: 'code' } })
    expect(await p.ipc.call('auth.completePasswordChange', { ...change, code: '000000' === totpCode(secret, p.clock.now) ? '111111' : '000000' })).toMatchObject({
      ok: false,
      error: { field: 'code' }
    })
    expect(p.db.prepare('SELECT must_change_password FROM users WHERE id = 3').get()).toEqual({ must_change_password: 1 })
    const code = totpCode(secret, p.clock.now)
    expect(await p.ipc.ok('auth.completePasswordChange', { ...change, code })).toMatchObject({ signedIn: true, actor: { id: 3 } })
    expect(p.db.prepare('SELECT second_factor_at FROM sessions WHERE user_id = 3 AND ended_at IS NULL').get()).toEqual({ second_factor_at: p.clock.now.toISOString() })
  })

  it('doesn’t ask a person with it off for a code with a temporary password', async () => {
    const p = practice()
    p.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = 3').run(await hashPasswordAsync('temporary pass 1'))
    const answer = await p.ipc.ok('auth.signIn', { username: 'sam.staff', password: 'temporary pass 1' })
    expect(answer.passwordChange).toEqual({ username: 'sam.staff', name: 'Sam Staff', secondFactor: false })
    expect(await p.ipc.ok('auth.completePasswordChange', { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password' })).toMatchObject({ signedIn: true })
  })
})

describe('turning the second factor off', () => {
  it('lets the person turn it off, after which the password alone signs them in', async () => {
    const p = practice()
    const secret = await staffWithSecondFactor(p)
    await p.ipc.ok('auth.signIn', { ...STAFF, code: totpCode(secret, p.clock.now) })
    expect(await p.ipc.ok('account.turnOffSecondFactor', undefined)).toEqual({ on: false, settingUp: false, turnedOnAt: null })
    expect(p.count('SELECT count(*) AS n FROM user_totp')).toBe(0)
    expect((p.db.prepare("SELECT summary FROM audit_log WHERE action = 'account.secondFactorOff'").get() as { summary: string }).summary).toBe('Turned off the second factor at sign-in')
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.ok('auth.signIn', STAFF)).toMatchObject({ signedIn: true })
  })

  it('lets a partner turn off someone’s second factor for a lost phone, and nobody else', async () => {
    const p = practice()
    await staffWithSecondFactor(p)
    await p.signIn('manager')
    expect(await p.ipc.call('people.turnOffSecondFactor', { id: 3 })).toMatchObject({ ok: false, error: { code: 'forbidden' } })
    expect(p.count('SELECT count(*) AS n FROM user_totp WHERE user_id = 3')).toBe(1)
    await p.signIn('partner')
    expect(await p.ipc.call('people.turnOffSecondFactor', { id: 999 })).toMatchObject({ ok: false, error: { code: 'not_found' } })
    expect(await p.ipc.call('people.turnOffSecondFactor', { id: 'x' } as unknown as { id: number })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'id' } })
    await p.ipc.ok('people.turnOffSecondFactor', { id: 3 })
    expect(p.count('SELECT count(*) AS n FROM user_totp WHERE user_id = 3')).toBe(0)
    expect((p.db.prepare("SELECT summary FROM audit_log WHERE action = 'people.secondFactorOff'").get() as { summary: string }).summary).toBe('Turned off Sam Staff’s second factor at sign-in')
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.ok('auth.signIn', STAFF)).toMatchObject({ signedIn: true })
  })
})

describe('whether each person’s second factor is on (Settings → People)', () => {
  const factorOf = (people: Array<{ id: number; secondFactor: string }>, id: number): string | undefined => people.find((x) => x.id === id)?.secondFactor

  it('reads off, setting up and on in people.list and in every answer about one person, and never anything secret', async () => {
    const p = practice()
    await p.signIn('partner')
    const before = await p.ipc.ok('people.list', undefined)
    expect(before.people.map((x) => x.secondFactor)).toEqual(before.people.map(() => 'off'))

    await p.signIn('manager')
    const setup = await p.ipc.ok('account.beginSecondFactor', undefined)
    await staffWithSecondFactor(p)

    await p.signIn('partner')
    const overview = await p.ipc.ok('people.list', undefined)
    expect(factorOf(overview.people, 1)).toBe('off')
    expect(factorOf(overview.people, 2)).toBe('setting_up')
    expect(factorOf(overview.people, 3)).toBe('on')
    expect(await p.ipc.ok('people.setRole', { id: 3, role: 'manager' })).toMatchObject({ id: 3, secondFactor: 'on' })
    expect(await p.ipc.ok('people.unlock', { id: 2 })).toMatchObject({ id: 2, secondFactor: 'setting_up' })

    const stored = p.db.prepare('SELECT secret_enc, reference FROM user_totp').all() as Array<{ secret_enc: string; reference: string }>
    expect(stored).toHaveLength(2)
    const answer = JSON.stringify(overview)
    for (const secret of [setup.secret, setup.secret.replace(/ /g, ''), ...stored.flatMap((r) => [r.secret_enc, r.reference])]) expect(answer).not.toContain(secret)
    expect(answer).not.toMatch(/secret|reference|otpauth/i)
  })

  it('reads off once a partner has turned someone’s second factor off', async () => {
    const p = practice()
    await staffWithSecondFactor(p)
    await p.signIn('partner')
    expect(factorOf((await p.ipc.ok('people.list', undefined)).people, 3)).toBe('on')
    expect(factorOf((await p.ipc.ok('people.turnOffSecondFactor', { id: 3 })).people, 3)).toBe('off')
    expect(factorOf((await p.ipc.ok('people.list', undefined)).people, 3)).toBe('off')
  })
})
