/**
 * Security (records/analytics/security.ts): the overview's tiles and the
 * sentence that says what needs a look first; who can sign in; the sign-in
 * history read from the sign-in events and sessions, scoped to the person
 * for staff; the vault tile until a source is registered. Through the
 * registry both are for managers and partners, as the Security route is, and
 * a member of staff is refused (OD-3 (a), GAP-05). Made-up people only.
 *
 * P9.76e: on a Mac the overview gains a disk-encryption tile from whether
 * FileVault is on (given here, as fileVaultState would read it); advice only.
 * Off a Mac ('not-mac') the answer has no disk key and is as it was.
 *
 * P9.76l (pass 361, CE1-1): no test here runs fdesetup, on any machine. A
 * direct call passes the disk state ('not-mac' for today's answer), and the
 * calls that take the default (the registry's security.overview and the
 * Windows proof) run with process.platform reading 'win32', so on a Mac too
 * the default is 'not-mac' and nothing is run.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { needsALook, registerVaultStatusSource, securityOverview, signInHistory } from '@main/records/analytics'
import { LOCK_AFTER_FAILURES, signInFailureLabel, signInFailureNote, TOTP_PERIOD_SECONDS } from '@shared/domain/auth'
import { base32Decode, totpCode } from '@main/auth/totp'
import { TEST_PASSWORD } from '../../helpers/db'
import { manager, NOW, partner, practice, staff, type Practice } from './helpers'

/** Runs `fn` with process.platform reading 'win32', the real descriptor put back after (as tests/main/app/full-screen.test.ts does). */
async function onWindows<T>(fn: () => T | Promise<T>): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(process, 'platform') as PropertyDescriptor
  Object.defineProperty(process, 'platform', { ...real, value: 'win32' })
  try {
    return await fn()
  } finally {
    Object.defineProperty(process, 'platform', real)
  }
}

/** Sign-ins as the app records them: through auth.signIn, with a wrong password and an unknown username on the way. */
async function signingIn(p: Practice): Promise<void> {
  // A minute passes between steps, as it would, so the history has an order.
  let minute = -20
  const tick = (): void => p.setNow(new Date(NOW.getTime() + ++minute * 60_000))
  p.ipc.signOut()
  tick()
  expect((await p.ipc.call('auth.signIn', { username: 'morgan.manager', password: 'wrong one' })).ok).toBe(false)
  tick()
  expect((await p.ipc.call('auth.signIn', { username: 'morgan.manager', password: 'wrong two' })).ok).toBe(false)
  tick()
  expect((await p.ipc.call('auth.signIn', { username: 'nobody.here', password: 'x' })).ok).toBe(false)
  tick()
  await p.ipc.ok('auth.signIn', { username: 'morgan.manager', password: TEST_PASSWORD })
  tick()
  await p.ipc.ok('auth.signOut', undefined)
  tick()
  await p.ipc.ok('auth.signIn', { username: 'sam.staff', password: TEST_PASSWORD })
  tick()
  await p.ipc.ok('auth.signOut', undefined)
  tick()
  await p.ipc.ok('auth.signIn', { username: 'pat.partner', password: TEST_PASSWORD })
  tick()
  await p.ipc.ok('auth.signOut', undefined)
  tick()
  await p.ipc.ok('auth.signIn', { username: 'pat.partner', password: TEST_PASSWORD })
  p.setNow(NOW)
}

describe('the overview', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => registerVaultStatusSource(null))

  it('describes each tile and says first what needs a look', async () => {
    await signingIn(p)
    const o = securityOverview(p.db, partner, NOW, 'not-mac')
    expect(o.database).toMatchObject({ tone: 'ok' })
    expect(o.database.text).toContain('Encrypted on this PC and saving normally.')
    // No licence service runs in tests, and an in-memory database has no file to back up or key to keep a sheet for.
    expect(o.licence).toMatchObject({ tone: 'off', state: null })
    expect(o.backups).toMatchObject({ tone: 'off', lastBackupAt: null, count: 0 })
    expect(o.recovery).toMatchObject({ tone: 'off', needed: false, fingerprint: null, canPrint: true })
    expect(o.vault).toMatchObject({ tone: 'off', setUp: false, logins: 0 })
    expect(o.vault?.text).toContain('Not set up yet.')
    expect(o.audit).toMatchObject({ tone: 'ok' })
    expect(o.audit?.report.ok).toBe(true)
    expect(o.audit?.text).toMatch(/^Intact: all \d+ entries match the chain/)
    expect(o.attention).toBe('Everything here is in order.')
    expect(o.worst).toBe('ok')
    expect(o.people).toEqual({ total: 3, partners: 1, managers: 1, staff: 1, accessOff: 0, locked: 0, temporaryPasswords: 0, noPassword: 0, invites: 0, signedInNow: 1 })
    expect(o.signIns).toMatchObject({ last30Days: 4, failed30Days: 3 })
    expect(o.signIns.lastFailedAt).not.toBeNull()
    // The partner signed in twice: the latest is this one, so the one before it is the last time.
    expect(o.you.lastSignIn).not.toBeNull()
    expect(o.you).toMatchObject({ failed30Days: 0, idleMinutes: 30 })
  })

  it('shows staff the database, the licence and their own account only', async () => {
    await signingIn(p)
    const o = securityOverview(p.db, staff, NOW, 'not-mac')
    expect(o.backups).toBeNull()
    expect(o.recovery).toBeNull()
    expect(o.vault).toBeNull()
    expect(o.audit).toBeNull()
    expect(o.people).toBeNull()
    expect(o.signIns).toMatchObject({ last30Days: 1, failed30Days: 0, lastFailedAt: null })
    const theirs = securityOverview(p.db, manager, NOW, 'not-mac')
    expect(theirs.you.failed30Days).toBe(2)
  })

  it('counts the accounts that need a look', async () => {
    await p.ok('partner', 'people.invite', { name: 'New Person', role: 'staff', expiresInDays: 7 })
    await p.ok('partner', 'people.setAccess', { id: manager.id, active: false })
    // A temporary password (people.resetPassword asks for the partner's password again) and a lock after wrong passwords.
    p.db.prepare('UPDATE users SET must_change_password = 1, locked_at = ? WHERE id = ?').run(NOW.toISOString(), staff.id)
    const o = securityOverview(p.db, partner, NOW, 'not-mac')
    expect(o.people).toMatchObject({ total: 2, partners: 1, managers: 0, staff: 1, accessOff: 1, locked: 1, temporaryPasswords: 1, noPassword: 0, invites: 1 })
  })

  it('takes the vault tile from a registered source, and the audit tile from the chain check', () => {
    registerVaultStatusSource(() => ({ tone: 'attention', text: 'Locked. 12 logins stored; 2 with no password stored.', setUp: true, unlocked: false, locksAt: null, logins: 12, noUserId: 0, noPassword: 2 }))
    const o = securityOverview(p.db, partner, NOW, 'not-mac')
    expect(o.vault).toMatchObject({ tone: 'attention', setUp: true, logins: 12 })
    expect(o.attention).toBe('One thing needs a look: the vault.')
    expect(o.worst).toBe('attention')
  })

  it('writes the sentence at the top from the tiles’ names', () => {
    expect(needsALook([{ name: 'the database', tone: 'ok' }])).toEqual({ text: 'Everything here is in order.', worst: 'ok' })
    expect(needsALook([{ name: 'the database', tone: 'problem' }, { name: 'backups', tone: 'attention' }, { name: 'the vault', tone: 'off' }])).toEqual({ text: 'One thing needs attention now: the database. One more needs a look: backups.', worst: 'problem' })
    expect(needsALook([{ name: 'a', tone: 'problem' }, { name: 'b', tone: 'problem' }, { name: 'c', tone: 'problem' }])).toEqual({ text: '3 things need attention now: a, b and c.', worst: 'problem' })
    expect(needsALook([{ name: 'a', tone: 'attention' }, { name: 'b', tone: 'attention' }])).toEqual({ text: '2 things need a look: a and b.', worst: 'attention' })
  })

  it('answers managers and partners through the registry, and refuses staff, as the Security route does', async () => {
    // The handler takes fileVaultState()'s default: read as off a Mac, so fdesetup never runs here.
    await onWindows(async () => {
      const o = await p.ok('manager', 'security.overview', undefined)
      expect(o.people).not.toBeNull()
      expect(o.backups).not.toBeNull()
      expect('disk' in o).toBe(false)
      expect((await p.ok('partner', 'security.overview', undefined)).people).not.toBeNull()
      expect(await p.refused('staff', 'security.overview', undefined)).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can see the Security overview.' })
    })
  })
})

describe('the Mac’s disk-encryption tile (P9.76e)', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => registerVaultStatusSource(null))

  /** The overview's keys, in order, as they were before the disk tile (3fe6939). */
  const TODAY_KEYS = ['attention', 'worst', 'database', 'licence', 'backups', 'recovery', 'vault', 'audit', 'signIns', 'you', 'people', 'checkedAt']

  it('is in order when FileVault is on, beside the database, and the sentence at the top is as before', () => {
    const o = securityOverview(p.db, partner, NOW, 'on')
    expect(o.disk).toEqual({ tone: 'ok', text: 'FileVault is on: the Mac’s internal disk is encrypted, and stays locked until someone signs in to the Mac.' })
    expect(Object.keys(o)).toEqual(['attention', 'worst', 'database', 'disk', ...TODAY_KEYS.slice(3)])
    expect(o.attention).toBe('Everything here is in order.')
    expect(o.worst).toBe('ok')
  })

  it('needs a look when FileVault is off, says where to turn it on, and changes nothing else', () => {
    const on = securityOverview(p.db, partner, NOW, 'on')
    const off = securityOverview(p.db, partner, NOW, 'off')
    expect(off.disk?.tone).toBe('attention')
    expect(off.disk?.text).toContain('The Mac’s internal disk is encrypted, but only FileVault locks it with a password')
    expect(off.disk?.text).toMatch(/Turn on FileVault in System Settings → Privacy & Security\.$/)
    expect(off.attention).toBe('One thing needs a look: disk encryption.')
    expect(off.worst).toBe('attention')
    // Advice only: every other tile is as it is with FileVault on.
    const rest = ({ disk: _d, attention: _a, worst: _w, ...others }: typeof on): object => others
    expect(rest(off)).toEqual(rest(on))
  })

  it('says it couldn’t be read when fdesetup gave no answer, without asking for a look', () => {
    const o = securityOverview(p.db, partner, NOW, 'unknown')
    expect(o.disk).toEqual({ tone: 'off', text: 'Whether FileVault is on couldn’t be read on this Mac; a standard account may not be told. Look in System Settings → Privacy & Security → FileVault.' })
    expect(o.attention).toBe('Everything here is in order.')
  })

  it('is named in its place in the sentence at the top, after the database', () => {
    registerVaultStatusSource(() => ({ tone: 'attention', text: 'Locked.', setUp: true, unlocked: false, locksAt: null, logins: 1, noUserId: 0, noPassword: 0 }))
    expect(securityOverview(p.db, partner, NOW, 'off').attention).toBe('2 things need a look: disk encryption and the vault.')
  })

  it('stays synchronous, as start-up’s cross-domain check calls it', () => {
    const o = securityOverview(p.db, partner, NOW, 'on')
    expect(o).not.toBeInstanceOf(Promise)
    expect(o.disk).toBeDefined()
  })

  it('on Windows (not a Mac) is left out: no disk key, and the answer is today’s', async () => {
    const notMac = securityOverview(p.db, partner, NOW, 'not-mac')
    expect('disk' in notMac).toBe(false)
    expect(Object.keys(notMac)).toEqual(TODAY_KEYS)
    expect(notMac.attention).toBe('Everything here is in order.')
    // The same as the Mac's answer with the disk tile taken out, and as the default on Windows, whatever machine runs the test.
    const { disk: _disk, ...withoutDisk } = securityOverview(p.db, partner, NOW, 'on')
    expect(notMac).toStrictEqual(withoutDisk)
    expect(await onWindows(() => securityOverview(p.db, partner, NOW))).toStrictEqual(notMac)
    // Staff's answer has no disk key either.
    expect('disk' in securityOverview(p.db, staff, NOW, 'not-mac')).toBe(false)
  })
})

describe('the sign-in history', () => {
  let p: Practice
  beforeEach(async () => {
    p = practice()
    await signingIn(p)
  })

  it('reads every kind of event newest first, in words, for partners and managers', () => {
    const h = signInHistory(p.db, partner, undefined, NOW)
    expect(h.truncated).toBe(false)
    expect(h.events.map((e) => e.kind)).toEqual(['signed_in', 'signed_out', 'signed_in', 'signed_out', 'signed_in', 'signed_out', 'signed_in', 'unknown_user', 'wrong_password', 'wrong_password'])
    const text = (kind: string): string[] => h.events.filter((e) => e.kind === kind).map((e) => e.text)
    expect(text('unknown_user')).toEqual(['Sign-in refused: nobody who can sign in has that username'])
    expect(text('wrong_password')[0]).toMatch(/^Wrong password/)
    expect(h.events.find((e) => e.kind === 'unknown_user')).toMatchObject({ person: null, attempted: 'nobody.here', failed: true })
    expect(h.events.find((e) => e.kind === 'wrong_password')).toMatchObject({ person: { id: manager.id, name: 'Morgan Manager' }, role: 'manager', failed: true })
    expect(h.events.find((e) => e.kind === 'signed_out')).toMatchObject({ person: { id: partner.id, name: 'Pat Partner' }, failed: false, text: 'Signed out' })
    expect(h.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Pat Partner', 'Sam Staff'])
  })

  it('narrows to failed attempts, or to one person, keeps to the limit, and refuses odd choices in a sentence', () => {
    expect(signInHistory(p.db, partner, { failedOnly: true }, NOW).events.map((e) => e.kind)).toEqual(['unknown_user', 'wrong_password', 'wrong_password'])
    const theirs = signInHistory(p.db, partner, { userId: manager.id }, NOW)
    expect(new Set(theirs.events.map((e) => e.person?.name))).toEqual(new Set(['Morgan Manager']))
    expect(signInHistory(p.db, partner, { userId: 999 }, NOW).events).toEqual([])
    const few = signInHistory(p.db, partner, { limit: 3 }, NOW)
    expect(few.events).toHaveLength(3)
    expect(few.truncated).toBe(true)
    expect(() => signInHistory(p.db, partner, { days: 0 }, NOW)).toThrow('Choose how far back to look: 7, 30, 90 or 365 days.')
    expect(() => signInHistory(p.db, partner, { limit: 1001 }, NOW)).toThrow('Show 1 to 1,000 sign-ins.')
    expect(() => signInHistory(p.db, partner, { userId: -1 }, NOW)).toThrow('Choose whose sign-ins to show.')
    // Older events fall out of the period.
    p.db.prepare("UPDATE sign_in_events SET created_at = '2025-01-01T00:00:00.000Z'").run()
    expect(signInHistory(p.db, partner, { days: 7, failedOnly: true }, NOW).events).toEqual([])
  })

  it('shows staff their own account’s events only, whatever they ask for', () => {
    const mine = signInHistory(p.db, staff, undefined, NOW)
    expect(mine.events.map((e) => e.kind)).toEqual(['signed_out', 'signed_in'])
    expect(new Set(mine.events.map((e) => e.person?.name))).toEqual(new Set(['Sam Staff']))
    expect(signInHistory(p.db, staff, { userId: manager.id }, NOW).events).toEqual(mine.events)
  })

  it('answers managers and partners through the registry, and refuses staff, as the Security route does', async () => {
    const everyone = (await p.ok('manager', 'security.signIns', { days: 30 })).events.map((e) => e.person?.name ?? null)
    expect(new Set(everyone)).toEqual(new Set(['Morgan Manager', 'Sam Staff', 'Pat Partner', null]))
    expect((await p.ok('partner', 'security.signIns', { days: 30, userId: staff.id })).events.map((e) => e.person?.name)).toEqual(['Sam Staff', 'Sam Staff'])
    expect(await p.refused('staff', 'security.signIns', { days: 30 })).toEqual({ code: 'forbidden', message: 'Only a manager or a partner can see the sign-in history.' })
  })
})

describe('a wrong authenticator code in the sign-in history (OD-75)', () => {
  it('labels a refused sign-in from its detail: the code when the detail names it, the password otherwise', () => {
    expect(signInFailureLabel('wrong_password', null)).toBe('Wrong password')
    expect(signInFailureLabel('wrong_password', 'Locked after 5 wrong passwords in a row')).toBe('Wrong password')
    expect(signInFailureLabel('wrong_password', 'Wrong authenticator code')).toBe('Wrong authenticator code')
    expect(signInFailureLabel('wrong_password', 'Wrong authenticator code; locked after 5 wrong tries in a row')).toBe('Wrong authenticator code')
    expect(signInFailureLabel('wrong_password', 'An authenticator code that had been used already')).toBe('Wrong authenticator code')
    expect(signInFailureLabel('locked', 'Wrong authenticator code')).toBeNull()
    expect(signInFailureLabel('success', 'With an authenticator code')).toBeNull()
    expect(signInFailureNote('wrong_password', 'Wrong authenticator code')).toBeNull()
    expect(signInFailureNote('wrong_password', 'Wrong authenticator code; locked after 5 wrong tries in a row')).toBe('locked after 5 wrong tries in a row')
    expect(signInFailureNote('wrong_password', 'Locked after 5 wrong passwords in a row')).toBe('Locked after 5 wrong passwords in a row')
    expect(signInFailureNote('wrong_password', null)).toBeNull()
  })

  it('words wrong codes, the one that locks the account among them, as themselves, and a wrong password as before', async () => {
    const p = practice()
    let at = NOW.getTime() - 3_600_000
    const tick = (ms = 60_000): void => p.setNow(new Date((at += ms)))
    const STAFF = { username: 'sam.staff', password: TEST_PASSWORD }
    tick()
    p.ipc.signOut()
    await p.ipc.ok('auth.signIn', STAFF)
    const secret = base32Decode((await p.ipc.ok('account.beginSecondFactor', undefined)).secret)
    await p.ipc.ok('account.confirmSecondFactor', { code: totpCode(secret, p.now()) })
    await p.ipc.ok('auth.signOut', undefined)
    tick(TOTP_PERIOD_SECONDS * 2000)
    expect((await p.ipc.call('auth.signIn', { ...STAFF, password: 'not this one' })).ok).toBe(false)
    const good = totpCode(secret, p.now())
    // The right password and code in between, so the wrong password isn't counted towards the lock below.
    await p.ipc.ok('auth.signIn', { ...STAFF, code: good })
    await p.ipc.ok('auth.signOut', undefined)
    for (let n = 1; n <= LOCK_AFTER_FAILURES; n++) {
      tick(1000)
      const code = String((Number(good) + n * 7919) % 1_000_000).padStart(6, '0')
      expect((await p.ipc.call('auth.signIn', { ...STAFF, code })).ok).toBe(false)
    }

    const stored = p.db.prepare("SELECT DISTINCT outcome FROM sign_in_events WHERE outcome <> 'success'").all()
    expect(stored).toEqual([{ outcome: 'wrong_password' }])
    const refused = signInHistory(p.db, partner, { failedOnly: true }, NOW).events
    expect(refused.every((e) => e.kind === 'wrong_password' && e.failed && e.person?.name === 'Sam Staff')).toBe(true)
    expect(refused.map((e) => e.text)).toEqual([
      `Wrong authenticator code: locked after ${LOCK_AFTER_FAILURES} wrong tries in a row`,
      ...Array.from({ length: LOCK_AFTER_FAILURES - 1 }, () => 'Wrong authenticator code'),
      'Wrong password'
    ])
  })
})
