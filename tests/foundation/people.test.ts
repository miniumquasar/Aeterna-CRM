import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { AuthService } from '../../src/main/auth/service'
import { spokenDuration } from '../../src/shared/time'

const FAST = { N: 2 ** 10, r: 8, p: 1 }
const PW = 'correct horse battery'

/** A practice with one partner signed in, a fake clock and the audit entries kept. Made-up people only. */
function setup() {
  const db = freshDb()
  let clock = Date.parse('2026-10-12T09:00:00Z')
  const log: Array<{ action: string; recordId: string | number | null; detail: unknown; table: string }> = []
  const auth = new AuthService(db, {
    now: () => clock,
    kdf: FAST,
    audit: (_i, _n, action, recordId, detail, table) => log.push({ action, recordId, detail, table: table ?? 'users' })
  })
  const partner = auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
  /** Someone joins with an invite, then the partner signs back in. */
  const join = (name: string, username: string, role: 'partner' | 'manager' | 'staff') => {
    const { inviteKey } = auth.generateInvite('', role)
    auth.logout()
    const who = auth.acceptInvite(inviteKey, { name, username, password: 'another long phrase' })
    auth.logout()
    auth.login('partner.p', PW)
    return who
  }
  return { db, auth, log, partner, join, advance: (ms: number) => (clock += ms), actions: () => log.map((l) => l.action) }
}

describe('people', () => {
  it('lists everyone with what is under their name, their lock and password state — never a hash', () => {
    const { db, auth, join, advance } = setup()
    const sam = join('Sam Staff', 'sam.s', 'staff')
    const mia = join('Mia Manager', 'mia.m', 'manager')
    db.exec("INSERT INTO clients (ref, client_name, assigned_to) VALUES ('M1', 'Made Up One Ltd', 'Sam Staff'), ('M2', 'Made Up Two Ltd', ' sam staff ')")
    db.exec("INSERT INTO tasks (client_ref, description, due_date, assigned_to) VALUES ('M1', 'A job', '2026-11-01', 'Sam Staff')")
    auth.logout()
    for (let i = 0; i < 5; i++) expect(() => auth.login('mia.m', 'not her password')).toThrow(/don’t match/)
    auth.login('partner.p', PW)
    const { temporaryPassword } = auth.resetPassword(sam.id)

    const people = auth.listPeople()
    expect(JSON.stringify(people)).not.toContain('scrypt$')
    const byName = Object.fromEntries(people.map((p) => [p.name, p]))
    expect(byName['Sam Staff']).toMatchObject({ role: 'staff', active: true, clients: 2, holds: ['2 clients', '1 task'], mustChangePassword: true, lockedUntil: null, noPassword: false })
    expect(byName['Mia Manager'].lockedUntil).toBe('2026-10-12T09:05:00.000Z')
    expect(byName['Partner P']).toMatchObject({ role: 'partner', clients: 0, holds: [] })
    advance(5 * 60_000 + 1)
    expect(auth.listPeople().find((p) => p.id === mia.id)?.lockedUntil).toBeNull() // the pause has worn off

    // Managers see the list; staff don't.
    auth.logout()
    auth.login('mia.m', 'another long phrase')
    expect(auth.listPeople()).toHaveLength(3)
    expect(() => auth.setRole(sam.id, 'manager')).toThrow(/permission/)
    auth.logout()
    auth.login('sam.s', temporaryPassword)
    expect(() => auth.listPeople()).toThrow(/permission/)
    expect(() => auth.listInvites()).toThrow(/permission/)
  })

  it('shows invites waiting and expired; a cancelled code stops working at once', () => {
    const { auth, log, advance } = setup()
    const first = auth.generateInvite('new.person@example.com', 'staff')
    advance(60_000)
    const second = auth.generateInvite('', 'manager')
    expect(() => auth.generateInvite('not an address', 'staff')).toThrow(/doesn’t look right/)
    expect(() => auth.generateInvite('', 'owner' as never)).toThrow(/partner, manager or staff/)

    let invites = auth.listInvites()
    expect(invites.map((i) => [i.email, i.role, i.createdBy, i.expired])).toEqual([['', 'manager', 'Partner P', false], ['new.person@example.com', 'staff', 'Partner P', false]])

    const [secondRow, firstRow] = invites
    auth.cancelInvite(secondRow.id)
    auth.cancelInvite(secondRow.id) // again: nothing more happens
    expect(log.filter((l) => l.action === 'Cancelled an invite')).toEqual([{ action: 'Cancelled an invite', recordId: secondRow.id, detail: { email: '', role: 'manager' }, table: 'user_invites' }])
    expect(log.find((l) => l.action === 'Created an invite')).toMatchObject({ table: 'user_invites', detail: { email: 'new.person@example.com', role: 'staff' } })
    auth.logout()
    expect(() => auth.acceptInvite(second.inviteKey, { name: 'Late Joiner', username: 'late.j', password: 'a long enough phrase' })).toThrow(/isn’t valid/)

    // Used: can't be cancelled, and it leaves the list.
    auth.acceptInvite(first.inviteKey, { name: 'New Person', username: 'new.p', password: 'a long enough phrase' })
    auth.logout()
    auth.login('partner.p', PW)
    expect(() => auth.cancelInvite(firstRow.id)).toThrow(/already been used.*turn off their access/)
    expect(auth.listInvites()).toEqual([])

    // An expired invite stays listed, marked, until a partner clears it.
    auth.generateInvite('', 'staff')
    advance(7 * 86_400_000 + 1)
    invites = auth.listInvites()
    expect(invites.map((i) => i.expired)).toEqual([true])
    auth.cancelInvite(invites[0].id)
    expect(auth.listInvites()).toEqual([])
    expect(() => auth.cancelInvite(9999)).toThrow(/no longer exists/)
  })

  it('needs another partner for any change to your own role or access, and keeps one active partner', () => {
    const { auth, join, log, actions } = setup()
    const me = auth.current()!
    expect(() => auth.setRole(me.id, 'manager')).toThrow('The practice needs at least one active partner.')
    expect(() => auth.setAccess(me.id, false)).toThrow('The practice needs at least one active partner.')
    const q = join('Partner Q', 'partner.q', 'partner')
    expect(() => auth.setRole(me.id, 'manager')).toThrow('Another partner must change your role.')
    expect(() => auth.setAccess(me.id, false)).toThrow(/can’t turn off your own access/)
    expect(() => auth.resetPassword(me.id)).toThrow(/Change password/)
    expect(() => auth.deleteUser(me.id)).toThrow(/your own account/)

    const sam = join('Sam Staff', 'sam.s', 'staff')
    log.length = 0
    auth.setRole(sam.id, 'staff') // unchanged: nothing recorded
    auth.setRole(sam.id, 'manager')
    auth.setAccess(sam.id, false)
    auth.setAccess(sam.id, true)
    auth.updateRole(sam.id, 'staff', false)
    auth.setRole(q.id, 'manager')
    expect(actions()).toEqual([
      'Changed a person’s role', 'Turned off a person’s access', 'Turned a person’s access back on', 'Changed a person’s role and access', 'Changed a person’s role'
    ])
    expect(log[1].detail).toEqual({ name: 'Sam Staff', before: { role: 'manager', active: 1 }, after: { role: 'manager', active: 0 } })
    expect(() => auth.setRole(sam.id, 'owner' as never)).toThrow(/partner, manager or staff/)
    expect(() => auth.setAccess(sam.id, 'yes' as never)).toThrow(/whether they can sign in/)
    // Access off: they can't sign in.
    auth.logout()
    expect(() => auth.login('sam.s', 'another long phrase')).toThrow(/don’t match/)
  })

  it('lets a partner lift the pause after too many wrong passwords', () => {
    const { auth, join, log } = setup()
    const sam = join('Sam Staff', 'sam.s', 'staff')
    auth.logout()
    for (let i = 0; i < 5; i++) expect(() => auth.login('sam.s', 'wrong password!')).toThrow(/don’t match/)
    expect(() => auth.login('sam.s', 'another long phrase')).toThrow(/Try again in 5 minutes/)
    auth.login('partner.p', PW)
    auth.unlock(sam.id)
    auth.unlock(sam.id) // not locked now: nothing recorded
    expect(log.filter((l) => l.action === 'Unlocked a person’s account')).toEqual([
      { action: 'Unlocked a person’s account', recordId: sam.id, detail: { name: 'Sam Staff', failed_attempts: 5 }, table: 'users' }
    ])
    auth.logout()
    expect(auth.login('sam.s', 'another long phrase').id).toBe(sam.id)
    expect(() => auth.unlock(sam.id)).toThrow(/permission/)
  })
})

describe('signing out', () => {
  it('remembers why the app signed someone out until someone signs in', () => {
    const { auth, actions } = setup()
    auth.logout({ reason: 'idle', afterSeconds: 1800 })
    expect(actions().at(-1)).toBe('Signed out after 30 minutes without use')
    expect(auth.status().signedOut).toEqual({ reason: 'idle', afterSeconds: 1800 })
    auth.logout() // the window's own sign-out after the app's: nobody is signed in, the notice stays
    expect(auth.status().signedOut).toEqual({ reason: 'idle', afterSeconds: 1800 })
    auth.login('partner.p', PW)
    expect(auth.status().signedOut).toBeNull()
    auth.logout()
    expect(auth.status().signedOut).toBeNull() // signing out yourself leaves no notice
  })

  it('says the time in plain words', () => {
    expect([1800, 3600, 7200, 300, 20, 90, 1].map(spokenDuration)).toEqual(['30 minutes', '1 hour', '2 hours', '5 minutes', '20 seconds', '90 seconds', '1 second'])
  })
})
