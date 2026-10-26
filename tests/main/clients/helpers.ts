/**
 * Shared set-up for the clients domain's main-process tests: a practice
 * with made-up clients, called through the real registry.
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export interface Practice extends TestDb {
  ipc: TestIpc
  as(role: Role): TestIpc
  /** A call as `role` that must succeed. */
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  /** A call as `role` that must be refused; returns the refusal. */
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  issues(clientId?: number): Array<{ dedupe_key: string; status: string; title: string; field: string | null; detail: string | null }>
  audit(action: string): Array<{ actor_name: string; summary: string | null; before: unknown; after: unknown; client_id: number | null }>
}

export const NOW = new Date('2026-10-20T10:00:00Z')

export function practice(): Practice {
  const base = createTestDb()
  const ipc = createTestIpc(base.db, { now: () => NOW })
  const as = (role: Role): TestIpc => {
    ipc.signInAs(role)
    return ipc
  }
  return {
    ...base,
    ipc,
    as,
    async ok(role, channel, req) {
      return as(role).ok(channel, req)
    },
    async refused(role, channel, req) {
      const r = await as(role).call(channel, req)
      if (r.ok) throw new Error(`${channel} was allowed for ${role}, but should have been refused.`)
      return r.error
    },
    issues(clientId) {
      return base.db
        .prepare(`SELECT dedupe_key, status, title, field, detail FROM data_issues ${clientId ? 'WHERE client_id = ?' : ''} ORDER BY id`)
        .all(...(clientId ? [clientId] : [])) as ReturnType<Practice['issues']>
    },
    audit(action) {
      const rows = base.db.prepare('SELECT actor_name, summary, before_json, after_json, client_id FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{
        actor_name: string
        summary: string | null
        before_json: string | null
        after_json: string | null
        client_id: number | null
      }>
      return rows.map((r) => ({
        actor_name: r.actor_name,
        summary: r.summary,
        client_id: r.client_id,
        before: r.before_json ? JSON.parse(r.before_json) : null,
        after: r.after_json ? JSON.parse(r.after_json) : null
      }))
    }
  }
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')
