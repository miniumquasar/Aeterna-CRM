/**
 * Shared set-up for the compliance domain's main-process tests: a practice
 * with made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026).
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export const NOW = new Date('2026-10-27T10:00:00Z')
export const TODAY = '2026-10-27'

export interface Practice extends TestDb {
  ipc: TestIpc
  as(role: Role): TestIpc
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  /** A made-up client added through the clients domain's own channels (as a partner), with any values and services. */
  client(name: string, values?: Record<string, unknown>, services?: string[], type?: string): Promise<number>
  deadlines(clientId: number): Array<{ id: number; kind: string; period_end: string; due_date: string; status: string; assignee_id: number | null; basis: string; source: string }>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; after: unknown }>
  setNow(at: Date): void
}

export function practice(options: { readOnly?: boolean } = {}): Practice {
  const base = createTestDb()
  let now = NOW
  const ipc = createTestIpc(base.db, { now: () => now, readOnly: options.readOnly })
  const as = (role: Role): TestIpc => {
    ipc.signInAs(role)
    return ipc
  }
  const p: Practice = {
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
    async client(name, values = {}, services = [], type = 'company') {
      const { id } = await p.ok('partner', 'clients.quickAdd', { name, type: type as never, assignedToId: (values.assignedToId as number | undefined) ?? null })
      const rest = { ...values }
      delete rest.assignedToId
      if (Object.keys(rest).length) await p.ok('partner', 'clients.update', { id, values: rest })
      for (const service of services) await p.ok('partner', 'clients.saveService', { clientId: id, values: { service, frequency: 'annual' } })
      return id
    },
    deadlines(clientId) {
      return base.db
        .prepare('SELECT id, kind, period_end, due_date, status, assignee_id, basis, source FROM deadlines WHERE client_id = ? ORDER BY due_date, kind, id')
        .all(clientId) as ReturnType<Practice['deadlines']>
    },
    audit(action) {
      return (
        base.db.prepare('SELECT actor_name, summary, client_id, after_json FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{
          actor_name: string
          summary: string | null
          client_id: number | null
          after_json: string | null
        }>
      ).map((r) => ({ actor_name: r.actor_name, summary: r.summary, client_id: r.client_id, after: r.after_json ? JSON.parse(r.after_json) : null }))
    },
    setNow(at) {
      now = at
    }
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')
