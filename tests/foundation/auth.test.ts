import { describe, expect, it } from 'vitest'
import { freshDb } from '../import/helpers'
import { AuthService } from '../../src/main/auth/service'
import { hashPassword, passwordProblem, verifyPassword } from '../../src/main/auth/passwords'
import { createBaseDatabase } from '../../scripts/base-schema'
import Database from 'better-sqlite3-multiple-ciphers'
import { applyMigrations } from '../../src/main/db/migrate'
import { resolve } from 'node:path'

const BASE_SCHEMA = process.env.CRM_DATABASE_TS ?? resolve(__dirname, '../../src/main/database.ts')

const FAST = { N: 2 ** 10, r: 8, p: 1 }
const PW = 'correct horse battery'

function setup() {
  const db = freshDb()
  let clock = Date.parse('2026-10-06T09:00:00Z')
  const log: string[] = []
  const auth = new AuthService(db, { now: () => clock, kdf: FAST, audit: (_i, _n, action) => log.push(action) })
  return { db, auth, log, advance: (ms: number) => (clock += ms) }
}

describe('passwords', () => {
  it('hashes with scrypt, verifies, and explains weak choices', () => {
    const h = hashPassword(PW, FAST)
    expect(h.startsWith('scrypt$1$1024$8$1$')).toBe(true)
    expect(verifyPassword(PW, h)).toBe(true)
    expect(verifyPassword('wrong password', h)).toBe(false)
    expect(verifyPassword(PW, 'nonsense')).toBe(false)
    expect(passwordProblem('short')).toMatch(/at least 10/)
    expect(passwordProblem('aaaaaaaaaaaa')).toMatch(/repeated/)
    expect(passwordProblem('arifpassphrase1', { username: 'arif' })).toMatch(/name or username/)
    expect(passwordProblem(PW)).toBeNull()
  })
})

describe('sign-in', () => {
  it('sets up the first partner once, then signs people in and out', () => {
    const { auth, log } = setup()
    expect(auth.status()).toEqual({ firstRun: true, user: null, signedOut: null })
    expect(() => auth.createFirstPartner({ name: 'Partner P', username: 'pp', password: PW })).toThrow(/3 to 60/)
    const me = auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    expect(me).toMatchObject({ role: 'partner', username: 'partner.p' })
    expect(auth.status().firstRun).toBe(false)
    expect(() => auth.createFirstPartner({ name: 'X', username: 'another', password: PW })).toThrow(/already has a partner/)
    auth.logout()
    expect(auth.current()).toBeNull()
    expect(() => auth.login('partner.p', 'wrong password!')).toThrow('That username and password don’t match.')
    expect(() => auth.login('nobody', PW)).toThrow('That username and password don’t match.')
    expect(auth.login('PARTNER.P', PW).id).toBe(me.id)
    expect(log).toEqual(['Created the first partner account', 'Signed out', 'Sign-in failed', 'Sign-in refused', 'Signed in'])
  })

  it('locks an account after repeated failures, and the lock wears off', () => {
    const { auth, advance } = setup()
    auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    auth.logout()
    for (let i = 0; i < 5; i++) expect(() => auth.login('partner.p', 'wrong password!')).toThrow(/don’t match/)
    expect(() => auth.login('partner.p', PW)).toThrow(/Try again in 5 minutes/)
    advance(5 * 60_000 + 1)
    expect(auth.login('partner.p', PW).username).toBe('partner.p')
  })

  it('invites are single-use and expire; joiners get the invited role', () => {
    const { auth, advance } = setup()
    auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    const { inviteKey } = auth.generateInvite('s@example.com', 'staff')
    const old = auth.generateInvite('t@example.com', 'manager').inviteKey
    auth.logout()
    const staff = auth.acceptInvite(inviteKey.toLowerCase().replace(/-/g, ' '), { name: 'Staff S', username: 'staff.s', password: 'a different phrase' })
    expect(staff.role).toBe('staff')
    expect(() => auth.generateInvite('x@example.com', 'staff')).toThrow(/permission/)
    auth.logout()
    expect(() => auth.acceptInvite(inviteKey, { name: 'Again', username: 'again.x', password: PW })).toThrow(/isn’t valid/)
    advance(8 * 86_400_000)
    expect(() => auth.acceptInvite(old, { name: 'Late', username: 'late.x', password: PW })).toThrow(/isn’t valid/)
  })

  it('keeps names unique, since a member of staff’s clients are those assigned to their name', () => {
    const { auth } = setup()
    auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    const { inviteKey } = auth.generateInvite('', 'staff')
    auth.logout()
    expect(() => auth.acceptInvite(inviteKey, { name: ' partner p ', username: 'second.p', password: 'a different phrase' })).toThrow(/already has that name/)
    expect(auth.acceptInvite(inviteKey, { name: 'Partner P Jones', username: 'second.p', password: 'a different phrase' }).role).toBe('staff')
  })

  it('protects the last partner, resets passwords, and confirms passwords for sensitive actions', () => {
    const { auth, db } = setup()
    const p = auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    expect(() => auth.updateRole(p.id, 'manager')).toThrow(/at least one active partner/)
    expect(() => auth.deleteUser(p.id)).toThrow(/your own account/)
    const code = auth.generateInvite('', 'partner').inviteKey
    auth.logout()
    const q = auth.acceptInvite(code, { name: 'Partner Q', username: 'partner.q', password: 'another long phrase' })
    expect(() => auth.updateRole(q.id, 'manager')).toThrow(/Another partner must change your role/) // never your own
    auth.logout()
    auth.login('partner.p', PW)
    expect(() => auth.updateRole(q.id, 'manager')).not.toThrow() // a second partner exists
    const { temporaryPassword } = auth.resetPassword(q.id)
    auth.logout()
    const back = auth.login('partner.q', temporaryPassword)
    expect(back.mustChangePassword).toBe(true)
    expect(() => auth.changePassword(temporaryPassword, temporaryPassword)).toThrow()
    auth.changePassword(temporaryPassword, 'my own new phrase')
    expect((db.prepare('SELECT must_change_password FROM users WHERE id = ?').get(q.id) as { must_change_password: number }).must_change_password).toBe(0)
    expect(auth.confirmPassword('my own new phrase')).toBe(true)
    expect(auth.confirmPassword('nope')).toBe(false)
    expect(() => auth.requireRole(['partner'])).toThrow(/permission/)
    expect(JSON.stringify(auth.listPeople())).not.toContain('scrypt$')
  })

  it('removes only an account with nothing under its name; when someone leaves, access is turned off', () => {
    const { auth, db } = setup()
    auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    const code = auth.generateInvite('', 'staff').inviteKey
    auth.logout()
    const sam = auth.acceptInvite(code, { name: 'Sam Staff', username: 'sam.s', password: 'another long phrase' })
    auth.logout()
    auth.login('partner.p', PW)
    db.exec("INSERT INTO clients (ref, client_name, assigned_to) VALUES ('X1', 'Made Up Ltd', ' sam staff ')")
    db.exec("INSERT INTO tasks (client_ref, description, due_date, assigned_to) VALUES ('X1', 'Old job', '2025-01-01', 'Sam Staff')")
    // otherwise the next person to join as "Sam Staff" would see Sam's clients and history
    expect(() => auth.deleteUser(sam.id)).toThrow(/Sam Staff still has 1 client, 1 task under their name.*turn off their access/)
    auth.updateRole(sam.id, 'staff', false) // the way to stop someone signing in
    const again = auth.generateInvite('', 'staff').inviteKey
    auth.logout()
    expect(() => auth.acceptInvite(again, { name: 'Sam Staff', username: 'sam.two', password: 'a third long phrase' })).toThrow(/already has that name/)
    auth.login('partner.p', PW)
    db.exec("UPDATE clients SET assigned_to = NULL; UPDATE tasks SET assigned_to = NULL")
    auth.deleteUser(sam.id) // nothing under the name now: an account made by mistake can go
    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 })
  })

  it('extends a users table from an earlier build, keeping everyone', () => {
    const db = new Database(':memory:')
    createBaseDatabase(db, BASE_SCHEMA)
    db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, did TEXT, last_login TEXT, created_at TEXT);
      INSERT INTO users (email, name, role) VALUES ('arif@example.com', 'Arif', 'partner'), ('a@example.com', 'Al', 'staff'), (NULL, 'No Email', 'staff');`)
    applyMigrations(db)
    expect(db.prepare('SELECT username FROM users ORDER BY id').all()).toEqual([{ username: 'arif' }, { username: 'a20' }, { username: 'user3' }])
    const auth = new AuthService(db, { kdf: FAST })
    expect(auth.status().firstRun).toBe(true) // nobody has a password yet
    auth.createFirstPartner({ name: 'Partner P', username: 'partner.p', password: PW })
    expect((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(4)
  })
})
