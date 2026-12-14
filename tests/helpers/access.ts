/**
 * Client access, channel by channel (GAP-SC-09): the three classes the
 * access matrix (tests/main/access-matrix.test.ts) puts every channel in,
 * and the check that proves a client-scoped channel keeps a member of staff
 * to the clients assigned to them.
 *
 *  - public: works signed out (`auth: 'public'` in the contract) and carries
 *    no client data.
 *  - no client data: signed in, and reads or changes nothing held against a
 *    client: the practice, its people and settings, the licence, templates,
 *    connections, totals that are the same for everyone allowed to see them,
 *    and whole-database operations (backups, restore, the recovery sheet),
 *    whose rule is a role.
 *  - client-scoped: names a client or a record held against one, or answers
 *    (or writes a file, or changes rows) with records, names or figures drawn
 *    from clients' records. Staff must be refused, or reach only the clients
 *    assigned to them.
 *
 * A client-scoped channel is proved by a fixture in a table passed inline to
 * proveClientScoping(), in any test file:
 *
 *   proveClientScoping({
 *     'clients.get': { arrange: (k) => ({ id: k.clientId }), shows: 'refused' },
 *     'clients.list': { arrange: () => ({}), shows: (page, k) => page.rows.some((r) => r.id === k.clientId) }
 *   })
 *
 * Each fixture runs four times, each on a fresh practice with a client
 * assigned to Sam Staff: as Olly Outsider (staff, not assigned that client),
 * as Sam, as a manager and as a partner. The outsider is refused (forbidden
 * or not_found) and changes nothing, or, where `shows` is a function (lists,
 * summaries, exports), gets an answer without the client. Everyone the
 * channel's `minRole` allows succeeds, and their answer shows the client;
 * anyone below it is refused forbidden. The access matrix reads these tables
 * from the test files' source (provedChannels()), so a channel leaves its
 * pending list only when a fixture proves it.
 *
 * A table also classifies the channels it proves as client-scoped (P1.47a),
 * so a new client-scoped channel takes no entry in the matrix's ACCESS list:
 * it is declared, handled and proved in one task, in its contract
 * (src/shared/contracts/<domain>.ts), its handler (src/main/ipc/<domain>.ts)
 * and a fixture in its domain's file under tests/main/access/. A new public
 * or no-client-data channel is classified in ACCESS instead, in the task
 * that declares it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, it } from 'vitest'
import { roleAtLeast, type Actor, type Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import type { ApiError } from '@shared/ipc/result'
import { createSession } from '@main/auth/service'
import type { Db } from '@main/db/connection'
import { bindSession } from '@main/ipc/context'
import { actorFor, addClient, createTestDb } from './db'
import { createTestIpc, registerAllForTest, type TestIpc } from './ipc'

export type ChannelAccess = 'public' | 'no client data' | 'client-scoped'

export const CHANNEL_ACCESS: readonly ChannelAccess[] = ['public', 'no client data', 'client-scoped']

/** A member of staff, added to every scoping check's practice, whom the client under test isn't assigned to. */
export const OUTSIDER: Actor = { id: 4, username: 'olly.outsider', name: 'Olly Outsider', role: 'staff' }

/** Who a scoping check signs in as: a seeded person by role, or the outsider. */
export type Caller = Role | 'outsider'

/** The order a check calls in: the outsider first, so a leak is the first thing reported. */
export const CALLERS: readonly Caller[] = ['outsider', 'staff', 'manager', 'partner']

/** The instant every scoping check runs at, unless a fixture says otherwise. */
export const SCOPE_AT = '2026-11-02T10:00:00Z'

export interface ScopeKit {
  db: Db
  ipc: TestIpc
  /** The client the check is about, assigned to the seeded member of staff (Sam Staff). */
  clientId: number
  /** A client assigned to the outsider, so their answers have something of their own in them. */
  outsiderClientId: number
  /** The fixed clock every call sees. */
  now(): Date
  /** Signs the window in as a seeded person or the outsider (to arrange records, or for the call). */
  signInAs(who: Caller): void
}

export interface ScopeFixture<C extends Channel> {
  /**
   * Seeds what the call needs on `kit.clientId` and gives the request. Runs
   * signed out; sign in to arrange through channels. `who` is the caller the
   * request is for, so it can name a record of their own (a done notice on
   * their own bell, for notifications.reopen).
   */
  arrange(kit: ScopeKit, who: Caller): Req<C> | Promise<Req<C>>
  /**
   * 'refused' for a single record or a change: the outsider is refused
   * forbidden or not_found. Otherwise whether an answer shows the client's
   * records: the outsider's must not (or they are refused), and an allowed
   * caller's must.
   */
  shows: 'refused' | ((data: Res<C>, kit: ScopeKit) => boolean)
  /** The lowest role the channel serves (default staff); anyone below it is refused forbidden. */
  minRole?: Role
  /** An ISO instant to run at instead of SCOPE_AT. */
  at?: string
}

export type ScopeFixtures = { readonly [C in Channel]?: ScopeFixture<C> }

/** A fresh practice for one call: the seeded people, the outsider, the client under test and the outsider's own. */
export function scopeKit(at: string = SCOPE_AT): ScopeKit {
  const { db } = createTestDb()
  db.prepare('INSERT INTO users (id, username, name, role, password_hash) SELECT ?, ?, ?, ?, password_hash FROM users WHERE id = ?').run(
    OUTSIDER.id,
    OUTSIDER.username,
    OUTSIDER.name,
    OUTSIDER.role,
    actorFor('staff').id
  )
  const clientId = addClient(db, { name: 'Alder Scoping Ltd', assignedTo: actorFor('staff').id })
  const outsiderClientId = addClient(db, { name: 'Outsider’s Own Ltd', assignedTo: OUTSIDER.id })
  const instant = new Date(at).getTime()
  const now = (): Date => new Date(instant)
  const ipc = createTestIpc(db, { now, register: false })
  return {
    db,
    ipc,
    clientId,
    outsiderClientId,
    now,
    signInAs(who) {
      const id = who === 'outsider' ? OUTSIDER.id : actorFor(who).id
      bindSession(ipc.senderId, createSession(db, id, now()))
    }
  }
}

const describeCaller = (who: Caller): string => (who === 'outsider' ? `${OUTSIDER.name} (staff, not assigned the client)` : `a ${who}`)

const refusal = (error: ApiError): string => `${error.code}: ${error.message}`

/**
 * Runs one fixture as each caller in turn, each on a fresh practice, and
 * throws on the first caller who gets more (or less) than they should.
 * `register` puts the handlers in place before each call (default: every
 * domain's, as the app has them).
 */
export async function checkClientScoping<C extends Channel>(channel: C, fixture: ScopeFixture<C>, options: { register?: () => void } = {}): Promise<void> {
  const minRole = fixture.minRole ?? 'staff'
  const register = options.register ?? registerAllForTest
  for (const who of CALLERS) {
    register()
    const kit = scopeKit(fixture.at)
    const req = await fixture.arrange(kit, who)
    kit.signInAs(who)
    const audited = kit.ipc.auditCount()
    const r = await kit.ipc.call(channel, req)
    const caller = describeCaller(who)
    const role: Role = who === 'outsider' ? 'staff' : who
    if (!roleAtLeast(role, minRole)) {
      if (r.ok || r.error.code !== 'forbidden') throw new Error(`${channel} serves a ${minRole} and above, but ${caller} got ${r.ok ? 'an answer' : refusal(r.error)} rather than forbidden.`)
    } else if (who !== 'outsider') {
      if (!r.ok) throw new Error(`${channel} refused ${caller}, who may use it: ${refusal(r.error)}. Check the fixture’s request.`)
      if (typeof fixture.shows === 'function' && !fixture.shows(r.data, kit)) throw new Error(`${channel} left the client out of ${caller}’s answer, so the fixture proves nothing: check its request and its shows().`)
      continue
    } else if (r.ok) {
      if (fixture.shows === 'refused') throw new Error(`${channel} served ${caller}: it should refuse them forbidden or not_found.`)
      if (fixture.shows(r.data, kit)) throw new Error(`${channel} showed ${caller} the client’s records.`)
      continue
    } else if (r.error.code !== 'forbidden' && r.error.code !== 'not_found') {
      throw new Error(`${channel} refused ${caller} with ${refusal(r.error)}, not forbidden or not_found. Check the fixture’s request.`)
    }
    if (kit.ipc.auditCount() !== audited) throw new Error(`${channel} refused ${caller} but still recorded a change.`)
  }
}

/** The marker the access matrix looks for in test files. */
const PROVE = 'proveClientScoping'

/** One test per fixture: each channel keeps a member of staff to the clients assigned to them. */
export function proveClientScoping(fixtures: ScopeFixtures): void {
  describe('client scoping', () => {
    for (const [channel, fixture] of Object.entries(fixtures) as Array<[Channel, ScopeFixture<Channel>]>) {
      it(`${channel} keeps a member of staff to the clients assigned to them`, () => checkClientScoping(channel, fixture))
    }
  })
}

/**
 * The channel names a source file's proveClientScoping() tables hold. A
 * table that isn't written inline, or a key that isn't a quoted channel name,
 * is an error: the access matrix couldn't tell what it proves.
 */
export function provedInSource(text: string, fileName = 'source.test.ts'): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false, kind)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === PROVE) {
      const table = node.arguments[0]
      if (!table || !ts.isObjectLiteralExpression(table)) throw new Error(`${fileName}: pass ${PROVE}() its table inline, so the access matrix can read which channels it proves.`)
      for (const property of table.properties) {
        if (!property.name || !ts.isStringLiteral(property.name)) {
          throw new Error(`${fileName}: give each entry of a ${PROVE}() table its channel as a quoted name ('clients.get': { … }), so the access matrix can read it.`)
        }
        found.push(property.name.text)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const TESTS_ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Every channel a proveClientScoping() table in the tests proves, with the files (relative to tests/) that prove it. */
export function provedChannels(root: string = TESTS_ROOT): Map<string, string[]> {
  const proved = new Map<string, string[]>()
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.test\.tsx?$/.test(f)).sort()
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    if (!text.includes(PROVE)) continue
    for (const channel of provedInSource(text, file)) proved.set(channel, [...(proved.get(channel) ?? []), file])
  }
  return proved
}
