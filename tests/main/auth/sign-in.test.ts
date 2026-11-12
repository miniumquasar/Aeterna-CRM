/**
 * Signing in: the same answer for unknown names and wrong passwords, the
 * lock after repeated wrong passwords (with its warnings), a lock that lifts
 * by itself only when no other partner could lift it, access turned off,
 * and temporary passwords. Made-up people only.
 */
import { describe, expect, it } from 'vitest'
import { LOCK_AFTER_FAILURES, SELF_UNLOCK_MINUTES } from '@shared/contracts/auth'
import { DEFAULT_COST, hashPasswordAsync, verifyPasswordAsync } from '@main/auth/passwords'
import { authenticateAsync, completePasswordChangeAsync, signIn } from '@main/auth/service'
import { START, TEST_PASSWORD, minutes, practice, useCheapHashes } from './helpers'

useCheapHashes()

const events = (p: ReturnType<typeof practice>): Array<{ outcome: string; detail: string | null }> =>
  p.db.prepare('SELECT outcome, detail FROM sign_in_events ORDER BY id').all() as Array<{ outcome: string; detail: string | null }>

describe('signing in', () => {
  it('warns as the lock nears, then locks the account after five wrong passwords in a row', async () => {
    const p = practice()
    const tries: string[] = []
    for (let i = 1; i <= LOCK_AFTER_FAILURES; i++) {
      const r = await p.ipc.call('auth.signIn', { username: 'sam.staff', password: `wrong password ${i}` })
      if (r.ok) throw new Error('expected a refusal')
      tries.push(`${r.error.code}: ${r.error.message}`)
    }
    expect(tries[0]).toBe('invalid: That username and password don’t match. Check them and try again.')
    expect(tries[1]).toBe(tries[0])
    expect(tries[2]).toMatch(/^invalid: .*2 more wrong passwords will lock the account\.$/)
    expect(tries[3]).toMatch(/One more wrong password will lock the account\.$/)
    expect(tries[4]).toMatch(/^locked: That was the fifth wrong password in a row, so the account is now locked\. Ask a partner to unlock it in Settings → People\.$/)
    expect(events(p).at(-1)).toEqual({ outcome: 'wrong_password', detail: 'Locked after 5 wrong passwords in a row' })

    // Locked: refused whatever the password, so a guess can't be tested.
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: TEST_PASSWORD })).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringMatching(/locked after too many wrong passwords/) } })
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: 'another guess!' })).toMatchObject({ ok: false, error: { code: 'locked' } })
    expect(events(p).slice(-2)).toEqual([
      { outcome: 'locked', detail: 'The right password, but the account is locked' },
      { outcome: 'locked', detail: null }
    ])
    expect(p.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 })
  })

  it('starts the count again after a good password', async () => {
    const p = practice()
    for (let i = 0; i < 4; i++) await p.ipc.call('auth.signIn', { username: 'sam.staff', password: 'not it at all' })
    await p.signIn('staff')
    expect(p.db.prepare('SELECT failed_sign_ins FROM users WHERE id = 3').get()).toEqual({ failed_sign_ins: 0 })
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: 'not it at all' })).toMatchObject({ ok: false, error: { code: 'invalid', message: 'That username and password don’t match. Check them and try again.' } })
  })

  it('gives unknown names the same answer, and from the third a hint about the username', async () => {
    const p = practice()
    const first = await p.ipc.call('auth.signIn', { username: 'nobody.here', password: 'some password' })
    expect(first).toMatchObject({ ok: false, error: { code: 'invalid', message: 'That username and password don’t match. Check them and try again.' } })
    await p.ipc.call('auth.signIn', { username: 'nobody.here', password: 'some password' })
    const third = await p.ipc.call('auth.signIn', { username: 'NOBODY.HERE', password: 'some password' })
    expect(third).toMatchObject({ ok: false, error: { message: expect.stringMatching(/a partner can see it in Settings → People/) } })
    // An hour later the hint has gone.
    p.clock.advance(minutes(61))
    expect(await p.ipc.call('auth.signIn', { username: 'nobody.here', password: 'some password' })).toEqual(first)
  })

  it('asks for both fields, naming the empty one', async () => {
    const p = practice()
    expect(await p.ipc.call('auth.signIn', { username: '  ', password: 'x' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'username' } })
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: '' })).toMatchObject({ ok: false, error: { code: 'invalid', field: 'password' } })
  })

  it('lets the only partner’s lock lift by itself after 15 minutes, and says when', async () => {
    const p = practice()
    p.db.prepare("UPDATE users SET role = 'manager' WHERE id = 2").run()
    for (let i = 0; i < LOCK_AFTER_FAILURES - 1; i++) await p.ipc.call('auth.signIn', { username: 'pat.partner', password: 'not it at all' })
    const locking = await p.ipc.call('auth.signIn', { username: 'pat.partner', password: 'not it at all' })
    // 09:00 UTC on 20 Oct 2026 is 10:00 in London; the lock lifts at 10:15.
    expect(locking).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringMatching(/As no other partner can unlock it, it unlocks by itself at 10:15\.$/) } })
    p.clock.advance(minutes(SELF_UNLOCK_MINUTES - 1))
    expect(await p.ipc.call('auth.signIn', { username: 'pat.partner', password: TEST_PASSWORD })).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringMatching(/at 10:15/) } })
    p.clock.advance(minutes(1))
    expect(await p.ipc.ok('auth.signIn', { username: 'pat.partner', password: TEST_PASSWORD })).toMatchObject({ signedIn: true })
    expect(events(p).at(-1)).toEqual({ outcome: 'success', detail: 'The lock had lifted by itself' })
    expect(p.db.prepare('SELECT locked_at, failed_sign_ins FROM users WHERE id = 1').get()).toEqual({ locked_at: null, failed_sign_ins: 0 })
  })

  it('keeps a lock in place while another partner could lift it', async () => {
    const p = practice()
    p.db.prepare("UPDATE users SET role = 'partner' WHERE id = 2").run()
    for (let i = 0; i < LOCK_AFTER_FAILURES; i++) await p.ipc.call('auth.signIn', { username: 'pat.partner', password: 'not it at all' })
    p.clock.advance(minutes(60))
    expect(await p.ipc.call('auth.signIn', { username: 'pat.partner', password: TEST_PASSWORD })).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringMatching(/Ask a partner to unlock it/) } })
  })

  it('refuses a person whose access is off, but only with the right password', async () => {
    const p = practice()
    p.db.prepare('UPDATE users SET active = 0 WHERE id = 3').run()
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: 'not it at all' })).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(await p.ipc.call('auth.signIn', { username: 'sam.staff', password: TEST_PASSWORD })).toMatchObject({
      ok: false,
      error: { code: 'forbidden', message: 'Your access to AETERNA CRM is turned off. Ask a partner if you need it back.' }
    })
    expect(events(p).map((e) => e.outcome)).toEqual(['wrong_password', 'access_off'])
  })

  it('replaces a temporary password before anything else, with no session until then', async () => {
    const p = practice()
    p.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = 3').run(await hashPasswordAsync('temporary pass 1'))
    const answer = await p.ipc.ok('auth.signIn', { username: 'sam.staff', password: 'temporary pass 1' })
    expect(answer).toMatchObject({ signedIn: false, passwordChange: { username: 'sam.staff', name: 'Sam Staff' } })
    expect(p.db.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 })
    expect(await p.ipc.call('auth.session', undefined)).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })

    const change = (newPassword: string, currentPassword = 'temporary pass 1') => p.ipc.call('auth.completePasswordChange', { username: 'sam.staff', currentPassword, newPassword })
    expect(await change('temporary pass 1')).toMatchObject({ ok: false, error: { field: 'newPassword', message: expect.stringMatching(/not the temporary one/) } })
    expect(await change('sam.staff')).toMatchObject({ ok: false, error: { field: 'newPassword' } })
    expect(await change('my own new password', 'wrong temporary')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    const before = p.ipc.auditCount()
    expect(await p.ipc.ok('auth.completePasswordChange', { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password' })).toMatchObject({
      signedIn: true,
      actor: { id: 3 }
    })
    expect(p.ipc.auditCount()).toBe(before + 1)
    expect(p.db.prepare('SELECT must_change_password FROM users WHERE id = 3').get()).toEqual({ must_change_password: 0 })
    expect(events(p).at(-1)).toEqual({ outcome: 'success', detail: 'Chose a new password in place of a temporary one' })
    // Signing in as usual afterwards.
    await p.ipc.ok('auth.signOut', undefined)
    expect(await p.ipc.ok('auth.signIn', { username: 'sam.staff', password: 'my own new password' })).toMatchObject({ signedIn: true })
    expect(await p.ipc.call('auth.completePasswordChange', { username: 'sam.staff', currentPassword: 'my own new password', newPassword: 'another new one' })).toMatchObject({
      ok: false,
      error: { code: 'conflict' }
    })
  })

  it('ends the window’s earlier session when someone else signs in on it', async () => {
    const p = practice()
    await p.signIn('staff')
    await p.signIn('manager')
    expect(p.db.prepare('SELECT user_id, end_reason FROM sessions ORDER BY rowid').all()).toEqual([
      { user_id: 3, end_reason: 'signed_out' },
      { user_id: 2, end_reason: null }
    ])
    expect(await p.ipc.ok('auth.status', undefined)).toMatchObject({ actor: { id: 2 } })
  })
})

describe('checking passwords off the main thread (GAP-TRD-10)', () => {
  it('makes and reads the stored scrypt form', async () => {
    const made = await hashPasswordAsync('a long passphrase')
    expect(made).toMatch(/^scrypt\$1024\$8\$1\$/)
    expect(await verifyPasswordAsync('a long passphrase', made)).toBe(true)
    const otherCost = await hashPasswordAsync('a long passphrase', { N: 2 ** 11, r: 8, p: 1 })
    expect(otherCost).toMatch(/^scrypt\$2048\$8\$1\$/)
    expect(await verifyPasswordAsync('a long passphrase', otherCost)).toBe(true)
    expect(await verifyPasswordAsync('a long passphrasf', made)).toBe(false)
    expect(await verifyPasswordAsync('anything', 'not a hash')).toBe(false)
    expect(await verifyPasswordAsync('anything', null)).toBe(false)
    expect(await hashPasswordAsync('same')).not.toBe(await hashPasswordAsync('same'))
  })

  it('lets timers run while a real-cost password is checked', async () => {
    const p = practice()
    p.db.prepare('UPDATE users SET password_hash = ? WHERE id = 3').run(await hashPasswordAsync(TEST_PASSWORD, DEFAULT_COST))
    let ticks = 0
    const timer = setInterval(() => ticks++, 1)
    try {
      expect(await signIn(p.db, { username: 'sam.staff', password: TEST_PASSWORD }, START)).toMatchObject({ kind: 'signedIn', actor: { id: 3 } })
    } finally {
      clearInterval(timer)
    }
    expect(ticks).toBeGreaterThan(0)
  })

  it('gives unknown names and wrong passwords the same answer, and keeps the lock', async () => {
    const p = practice()
    const refusal = (username: string, password: string) => authenticateAsync(p.db, username, password, START).then(() => null, (err: Error) => err.message)
    expect(await refusal('nobody.here', 'some password')).toBe(await refusal('pat.partner', 'some password'))
    // Five wrong passwords at once still lock the account, however the checks interleave.
    await Promise.all(Array.from({ length: LOCK_AFTER_FAILURES }, (_, i) => refusal('sam.staff', `wrong password ${i}`)))
    expect(p.db.prepare('SELECT failed_sign_ins, locked_at IS NOT NULL AS locked FROM users WHERE id = 3').get()).toEqual({ failed_sign_ins: LOCK_AFTER_FAILURES, locked: 1 })
    expect(await refusal('sam.staff', TEST_PASSWORD)).toMatch(/locked after too many wrong passwords/)
    expect(events(p).map((e) => e.outcome)).toEqual(['unknown_user', 'wrong_password', ...Array(LOCK_AFTER_FAILURES).fill('wrong_password'), 'locked'])
  })

  it('swaps a temporary password, running the extra step in the same transaction', async () => {
    const p = practice()
    p.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = 3').run(await hashPasswordAsync('temporary pass 1'))
    const change = (newPassword: string, also?: () => void) => completePasswordChangeAsync(p.db, { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword }, START, undefined, also)
    await expect(change('temporary pass 1')).rejects.toMatchObject({ field: 'newPassword', message: expect.stringMatching(/not the temporary one/) })
    await expect(
      change('my own new password', () => {
        throw new Error('the extra step failed')
      })
    ).rejects.toThrow('the extra step failed')
    expect(p.db.prepare('SELECT must_change_password FROM users WHERE id = 3').get()).toEqual({ must_change_password: 1 })
    let ran = 0
    expect(await change('my own new password', () => ran++)).toMatchObject({ actor: { id: 3 } })
    expect(ran).toBe(1)
    expect(await verifyPasswordAsync('my own new password', (p.db.prepare('SELECT password_hash FROM users WHERE id = 3').get() as { password_hash: string }).password_hash)).toBe(true)
    // No longer temporary: refused as conflict, not changed again.
    await expect(completePasswordChangeAsync(p.db, { username: 'sam.staff', currentPassword: 'my own new password', newPassword: 'another new one' }, START)).rejects.toMatchObject({ code: 'conflict' })
  })
})
