/**
 * The vault locks whenever a session ends (the owner, 15 Nov 2026): the key
 * is wiped at once and the next person signed in starts with the vault
 * locked, by whichever route the session ended.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSession } from '@main/auth/service'
import { endIdleSessions, endPersonSessions } from '@main/auth/sessions'
import { bindSession, endSessionForSender } from '@main/ipc/context'
import { resetVault } from '@main/references/vault'
import { TEST_PASSWORD, actorFor } from '../../helpers/db'
import { PASSPHRASE, practice, type Practice } from './helpers'

let p: Practice
let secretId: number

beforeEach(async () => {
  p = practice()
  const client = await p.client('Ann Archer', {}, 'individual')
  await p.setUpVault()
  const login = await p.ok('partner', 'vault.saveLogin', { values: { owner: 'client', clientId: client, platform: 'Dext', loginId: 'ann@example.co.uk', secrets: [{ field: 'password', value: 'dext-password' }] } })
  secretId = login.secrets[0].id
})

afterEach(() => resetVault())

/** A new session for the role on the window, as a sign-in after the last one ended. */
function signInAgain(role: 'partner' | 'manager'): void {
  bindSession(p.ipc.senderId, createSession(p.db, actorFor(role).id, p.now()))
}

async function expectLockedFor(role: 'partner' | 'manager'): Promise<void> {
  signInAgain(role)
  const refused = await p.ipc.call('vault.reveal', { secretId })
  expect(refused).toMatchObject({ ok: false, error: { code: 'locked' } })
  expect((await p.ipc.ok('vault.status', undefined)).unlocked).toBe(false)
}

describe('the vault locks when a session ends', () => {
  it('after signing out: the next person finds it locked, and the lock is in the audit log as the system’s', async () => {
    expect((await p.ok('partner', 'vault.reveal', { secretId })).value).toBe('dext-password')
    await p.ok('partner', 'auth.signOut', undefined)
    await expectLockedFor('manager')
    expect(p.audit('vault.lock').map((a) => [a.actor_name, a.summary])).toEqual([['AETERNA CRM', 'The vault locked itself because the person using AETERNA CRM signed out or was signed out']])
  })

  it('after the idle check ends the session', async () => {
    p.as('partner')
    // The helper's sessions start on the real clock: forty minutes on, the practice's half hour has passed.
    expect(endIdleSessions(p.db, new Date(Date.now() + 40 * 60_000)).ended).toHaveLength(1)
    await expectLockedFor('manager')
  })

  it('after the person’s sessions are ended (access off, a reset, removal)', async () => {
    p.as('partner')
    expect(endPersonSessions(p.db, actorFor('partner').id, 'access_removed', p.now())).toBe(1)
    await expectLockedFor('manager')
  })

  it('after the window closes', async () => {
    p.as('partner')
    endSessionForSender(p.db, p.ipc.senderId, p.now())
    await expectLockedFor('partner')
  })

  it('when someone else signs in on the same window', async () => {
    p.as('partner')
    const status = await p.ipc.ok('auth.signIn', { username: actorFor('manager').username, password: TEST_PASSWORD })
    expect(status.actor?.role).toBe('manager')
    const refused = await p.ipc.call('vault.reveal', { secretId })
    expect(refused).toMatchObject({ ok: false, error: { code: 'locked' } })
  })

  it('forgets the passphrase sheet waiting to be printed', async () => {
    expect((await p.ok('partner', 'vault.status', undefined)).sheet.availableUntil).not.toBeNull()
    await p.ok('partner', 'auth.signOut', undefined)
    signInAgain('partner')
    expect((await p.ipc.ok('vault.status', undefined)).sheet.availableUntil).toBeNull()
  })

  it('keeps the pause after five wrong passphrases across a sign-out', async () => {
    await p.ok('manager', 'vault.lock', undefined)
    for (let i = 0; i < 5; i++) expect((await p.refused('manager', 'vault.unlock', { passphrase: 'not the passphrase at all' })).code).toBe('invalid')
    await p.ok('manager', 'auth.signOut', undefined)
    signInAgain('manager')
    const refused = await p.ipc.call('vault.unlock', { passphrase: PASSPHRASE })
    expect(refused).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringContaining('Too many wrong passphrases') } })
  })

  it('stays locked when the session ends while the passphrase is being checked', async () => {
    await p.ok('manager', 'vault.lock', undefined)
    const unlocking = p.as('manager').call('vault.unlock', { passphrase: PASSPHRASE })
    endPersonSessions(p.db, actorFor('manager').id, 'signed_out', p.now())
    expect(await unlocking).toMatchObject({ ok: false, error: { code: 'unauthenticated' } })
    await expectLockedFor('manager')
    expect(p.audit('vault.unlock')).toEqual([])
  })

  it('writes nothing when the vault was already locked', async () => {
    await p.ok('partner', 'vault.lock', undefined)
    const before = p.audit('vault.lock').length
    await p.ok('partner', 'auth.signOut', undefined)
    expect(p.audit('vault.lock')).toHaveLength(before)
  })

  it('leaves the vault open while the same session carries on', async () => {
    await p.ok('partner', 'auth.activity', undefined)
    expect((await p.ok('partner', 'vault.reveal', { secretId })).value).toBe('dext-password')
  })
})
