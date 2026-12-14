/**
 * Shared set-up for the aml domain's main-process tests: a practice with
 * made-up clients, called through the real registry on a fixed day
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
  /** A made-up client added through the clients domain's own channels (as a partner). */
  client(name: string, values?: Record<string, unknown>, type?: string): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; before: unknown; after: unknown }>
  notifications(): Array<{ kind: string; title: string; recipient_id: number | null; audience: string | null; subject_key: string | null; done_at: string | null }>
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
    async client(name, values = {}, type = 'company') {
      const { id } = await p.ok('partner', 'clients.quickAdd', { name, type: type as never, assignedToId: (values.assignedToId as number | undefined) ?? null })
      const rest = { ...values }
      delete rest.assignedToId
      if (Object.keys(rest).length) await p.ok('partner', 'clients.update', { id, values: rest })
      return id
    },
    audit(action) {
      return (
        base.db.prepare('SELECT actor_name, summary, client_id, before_json, after_json FROM audit_log WHERE action = ? ORDER BY id').all(action) as Array<{
          actor_name: string
          summary: string | null
          client_id: number | null
          before_json: string | null
          after_json: string | null
        }>
      ).map((r) => ({ actor_name: r.actor_name, summary: r.summary, client_id: r.client_id, before: r.before_json ? JSON.parse(r.before_json) : null, after: r.after_json ? JSON.parse(r.after_json) : null }))
    },
    notifications() {
      return base.db.prepare('SELECT kind, title, recipient_id, audience, subject_key, done_at FROM notifications ORDER BY id').all() as ReturnType<Practice['notifications']>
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

/** A low-risk, verified passport check, as the form sends it. */
export const verifiedCheck = (clientId: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  clientId,
  kind: 'cdd',
  checkedOn: '2026-10-20',
  riskLevel: 'low',
  riskReasons: 'UK trading company, known directors, usual activity.',
  idType: 'passport',
  idNumber: '533845612',
  idExpiresOn: '2031-05-04',
  verificationMethod: 'in_person',
  pepOutcome: 'clear',
  sanctionsOutcome: 'clear',
  outcome: 'verified',
  ...over
})
