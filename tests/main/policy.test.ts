import { describe, expect, it } from 'vitest'
import { SYSTEM_ACTOR } from '@main/access/audit'
import { assertClientAccess, clientScopeSql, personIdOf, requirePartnerToDelete, requireRole, seesAllClients, type Role } from '@main/access/policy'
import { UserFacingError } from '@main/ipc/errors'
import { actorFor, addClient, createTestDb } from '../helpers/db'

const ROLES: Role[] = ['partner', 'manager', 'staff']

/** The error code a call refuses with, or null when it lets the actor through. */
function code(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (err) {
    return err instanceof UserFacingError ? err.code : 'not a UserFacingError'
  }
}

/** A database with one client assigned to staff, one to the manager and one to nobody. */
function threeClients(): { db: ReturnType<typeof createTestDb>['db']; mine: number; theirs: number; nobodys: number } {
  const { db, users } = createTestDb()
  const mine = addClient(db, { assignedTo: users.staff.id, name: 'Mine' })
  const theirs = addClient(db, { assignedTo: users.manager.id, name: 'Theirs' })
  const nobodys = addClient(db, { name: 'Nobody’s' })
  return { db, mine, theirs, nobodys }
}

describe('requireRole', () => {
  // Every actor against every minimum: null where the actor is let through.
  const matrix: Array<[Role, Role, string | null]> = [
    ['partner', 'partner', null],
    ['partner', 'manager', null],
    ['partner', 'staff', null],
    ['manager', 'partner', 'forbidden'],
    ['manager', 'manager', null],
    ['manager', 'staff', null],
    ['staff', 'partner', 'forbidden'],
    ['staff', 'manager', 'forbidden'],
    ['staff', 'staff', null]
  ]

  it.each(matrix)('a %s asked for %s or above gets %s', (role, minimum, expected) => {
    expect(code(() => requireRole(actorFor(role), minimum))).toBe(expected)
  })

  it.each(ROLES)('returns the %s it lets through', (role) => {
    const actor = actorFor(role)
    expect(requireRole(actor, 'staff')).toBe(actor)
  })

  it.each(ROLES)('refuses nobody signed in, whatever the minimum (%s)', (minimum) => {
    expect(code(() => requireRole(null, minimum))).toBe('unauthenticated')
    expect(() => requireRole(null, minimum)).toThrow('Sign in to carry on.')
  })

  it('names who can do it, and what, in the refusal', () => {
    expect(() => requireRole(actorFor('staff'), 'manager', 'assign clients')).toThrow('Only a manager or a partner can assign clients.')
    expect(() => requireRole(actorFor('manager'), 'partner', 'change the licence')).toThrow('Only a partner can change the licence.')
    expect(() => requireRole(actorFor('staff'), 'partner')).toThrow('Only a partner can do that.')
  })
})

describe('requirePartnerToDelete', () => {
  it('lets a partner through and returns them', () => {
    const partner = actorFor('partner')
    expect(requirePartnerToDelete(partner, 'an invoice')).toBe(partner)
  })

  it.each(['manager', 'staff'] as const)('refuses a %s and names the record', (role) => {
    expect(code(() => requirePartnerToDelete(actorFor(role), 'an invoice'))).toBe('forbidden')
    expect(() => requirePartnerToDelete(actorFor(role), 'an invoice')).toThrow('Only a partner can delete an invoice.')
  })

  it('refuses nobody signed in', () => {
    expect(code(() => requirePartnerToDelete(null, 'an invoice'))).toBe('unauthenticated')
  })
})

describe('seesAllClients', () => {
  it.each([
    ['partner', true],
    ['manager', true],
    ['staff', false]
  ] as const)('for a %s is %s', (role, expected) => {
    expect(seesAllClients(actorFor(role))).toBe(expected)
  })
})

describe('assertClientAccess', () => {
  it.each(['partner', 'manager'] as const)('lets a %s reach every client, whoever it is assigned to', (role) => {
    const { db, mine, theirs, nobodys } = threeClients()
    for (const id of [mine, theirs, nobodys]) expect(code(() => assertClientAccess(db, actorFor(role), id))).toBeNull()
  })

  it('lets staff reach only the clients assigned to them', () => {
    const { db, mine, theirs, nobodys } = threeClients()
    expect(code(() => assertClientAccess(db, actorFor('staff'), mine))).toBeNull()
    expect(code(() => assertClientAccess(db, actorFor('staff'), theirs))).toBe('forbidden')
    expect(code(() => assertClientAccess(db, actorFor('staff'), nobodys))).toBe('forbidden')
    expect(() => assertClientAccess(db, actorFor('staff'), theirs)).toThrow('That client isn’t assigned to you. Ask a manager or a partner if you need to work on it.')
  })

  it.each(ROLES)('tells a %s when the client does not exist', (role) => {
    const { db } = threeClients()
    expect(code(() => assertClientAccess(db, actorFor(role), 99999))).toBe('not_found')
    expect(() => assertClientAccess(db, actorFor(role), 99999)).toThrow('That client no longer exists.')
  })

  it('lets the app itself reach every client that is there, as nobody', () => {
    const { db, mine, theirs, nobodys } = threeClients()
    expect(personIdOf(SYSTEM_ACTOR)).toBeNull()
    expect(personIdOf(actorFor('staff'))).toBe(actorFor('staff').id)
    expect([mine, theirs, nobodys].map((id) => code(() => assertClientAccess(db, SYSTEM_ACTOR, id)))).toEqual([null, null, null])
    expect(code(() => assertClientAccess(db, SYSTEM_ACTOR, 999))).toBe('not_found')
  })

  it('refuses nobody signed in before it looks the client up', () => {
    const { db, mine } = threeClients()
    expect(code(() => assertClientAccess(db, null, mine))).toBe('unauthenticated')
    expect(code(() => assertClientAccess(db, null, 99999))).toBe('unauthenticated')
  })
})

describe('clientScopeSql', () => {
  it.each(['partner', 'manager'] as const)('puts no limit on a %s', (role) => {
    expect(clientScopeSql(actorFor(role), 'c')).toEqual({ sql: '1 = 1', params: [] })
  })

  it('limits staff to the clients assigned to them, under the alias given', () => {
    const staff = actorFor('staff')
    expect(clientScopeSql(staff, 'c')).toEqual({ sql: 'c.assigned_to = ?', params: [staff.id] })
    expect(clientScopeSql(staff)).toEqual({ sql: 'clients.assigned_to = ?', params: [staff.id] })
  })

  it.each([
    ['partner', ['Mine', 'Nobody’s', 'Theirs']],
    ['manager', ['Mine', 'Nobody’s', 'Theirs']],
    ['staff', ['Mine']]
  ] as const)('scopes a list query for a %s the way assertClientAccess scopes one client', (role, expected) => {
    const { db } = threeClients()
    const scope = clientScopeSql(actorFor(role), 'c')
    const rows = db.prepare(`SELECT name FROM clients c WHERE ${scope.sql} ORDER BY name`).all(...scope.params) as Array<{ name: string }>
    expect(rows.map((r) => r.name)).toEqual(expected)
  })

  const unsafe = ['c; DROP TABLE clients', 'c d', 'c.d', '1c', '', 'c--', "c'", 'c)', 'clients c']

  it.each(ROLES)('refuses an alias that is not a plain identifier, for a %s too', (role) => {
    for (const alias of unsafe) {
      expect(() => clientScopeSql(actorFor(role), alias), alias).toThrow(`Unsafe table alias: ${alias}`)
    }
  })

  it.each(['c', 'clients', '_c', 'c1', 'Client_2'])('accepts the plain identifier %s', (alias) => {
    expect(clientScopeSql(actorFor('staff'), alias).sql).toBe(`${alias}.assigned_to = ?`)
  })
})
