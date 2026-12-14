/**
 * A fresh in-memory practice database for a test: every migration applied,
 * and three people seeded — a partner, a manager and a member of staff —
 * with TEST_PASSWORD (hashed cheaply, for speed). Field sealing is ready
 * with a fixed test key.
 *
 * The database is reached through the gate's handle (07 §53.11, P9.22), as the
 * app will reach it, so production never runs on something the tests don't use.
 *
 *   const { db } = createTestDb()
 *   const actor = actorFor('staff')
 */
import type { Actor, Role } from '@shared/domain/roles'
import { hashPasswordAsync, setCostForNewHashes, type ScryptCost } from '@main/auth/passwords'
import { openMemoryDatabase, type Db } from '@main/db/connection'
import { createDatabaseGate } from '@main/db/gate'
import { migrate } from '@main/db/migrate'
import { MIGRATIONS } from '@main/db/migrations'
import { initFieldCrypto } from '@main/security/field-crypto'

export const TEST_PASSWORD = 'correct horse battery'
export const TEST_DB_KEY = '0123456789abcdef'.repeat(4)
/** Far cheaper than the real cost; only for tests. */
export const TEST_SCRYPT_COST: ScryptCost = { N: 2 ** 10, r: 8, p: 1 }

const SEEDED: Record<Role, Actor> = {
  partner: { id: 1, username: 'pat.partner', name: 'Pat Partner', role: 'partner' },
  manager: { id: 2, username: 'morgan.manager', name: 'Morgan Manager', role: 'manager' },
  staff: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' }
}

/**
 * TEST_PASSWORD hashed at TEST_SCRYPT_COST, made once on the thread pool when
 * this module loads, so the synchronous helpers can seed people with it.
 */
export const TEST_PASSWORD_HASH: string = await hashPasswordAsync(TEST_PASSWORD, TEST_SCRYPT_COST)

export interface TestDb {
  db: Db
  users: Record<Role, Actor>
}

export function createTestDb(options: { seedUsers?: boolean; firmName?: string | null } = {}): TestDb {
  const connection = openMemoryDatabase()
  migrate(connection, MIGRATIONS)
  // A gate of its own for each test database, so one test's handle never reaches another's connection.
  const gate = createDatabaseGate()
  gate.attach(connection)
  const db = gate.handle
  initFieldCrypto(TEST_DB_KEY)
  // People created through the handlers (first partner, invites, resets) hash cheaply too.
  setCostForNewHashes(TEST_SCRYPT_COST)
  if (options.seedUsers !== false) {
    const insert = db.prepare('INSERT INTO users (id, username, name, role, password_hash) VALUES (?, ?, ?, ?, ?)')
    for (const u of Object.values(SEEDED)) insert.run(u.id, u.username, u.name, u.role, TEST_PASSWORD_HASH)
  }
  const firm = options.firmName === undefined ? 'Test Practice LLP' : options.firmName
  if (firm !== null) db.prepare('INSERT INTO firm (id, name) VALUES (1, ?)').run(firm)
  return { db, users: { ...SEEDED } }
}

/** The seeded person with that role, as handlers see them. */
export function actorFor(role: Role): Actor {
  return { ...SEEDED[role] }
}

let nextCode = 1

/** Adds a client (for tests that need one) and returns its id. */
export function addClient(db: Db, values: { name?: string; assignedTo?: number | null; code?: string; type?: string; status?: string } = {}): number {
  const code = values.code ?? `TC${String(nextCode++).padStart(4, '0')}`
  const r = db
    .prepare('INSERT INTO clients (code, name, type, status, assigned_to) VALUES (?, ?, ?, ?, ?)')
    .run(code, values.name ?? `Client ${code}`, values.type ?? 'company', values.status ?? 'active', values.assignedTo ?? null)
  return Number(r.lastInsertRowid)
}
