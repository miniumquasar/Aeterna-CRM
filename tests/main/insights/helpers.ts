/**
 * Shared set-up for the insights domain's main-process tests: a practice
 * with made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026), with deadlines and tasks due a chosen number
 * of days from today.
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { addDays } from '@shared/domain/dates'
import type { HealthDeps } from '@main/records/insights'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export const NOW = new Date('2026-10-27T10:00:00Z')
export const TODAY = '2026-10-27'

/** Today plus `days`, as a civil date. */
export const local = (days = 0): string => addDays(TODAY, days)

export interface Practice extends TestDb {
  ipc: TestIpc
  as(role: Role): TestIpc
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  /** A made-up client added through the clients domain's own channels (as a partner). */
  client(name: string, values?: Record<string, unknown>, services?: string[], type?: string): Promise<number>
  /** A deadline due `days` from today, written straight to the table (the rules that make them are compliance's). */
  deadline(clientId: number, kind: string, days: number, assigneeId?: number | null): number
  /** A task through the work domain's channel. */
  task(values: Record<string, unknown>): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; after: unknown }>
  setNow(at: Date): void
  now(): Date
}

let nextPeriod = 1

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
    deadline(clientId, kind, days, assigneeId = null) {
      // Each gets its own period end, so the (client, kind, period) key never clashes.
      const periodEnd = addDays('2020-01-01', nextPeriod++)
      const r = base.db
        .prepare("INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id) VALUES (?, ?, ?, ?, 'A made-up deadline for a test.', 'manual', ?)")
        .run(clientId, kind, periodEnd, local(days), assigneeId)
      return Number(r.lastInsertRowid)
    },
    async task(values) {
      const t = await p.ok('partner', 'tasks.save', { values: values as never })
      return t.id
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
    },
    now: () => now
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')

/** Facts for Home and Activity, as a test wants them. */
export function facts(over: Partial<HealthDeps> = {}): HealthDeps {
  return {
    database: () => ({ health: 'ok', message: null, freeBytes: 120 * 1024 * 1024 * 1024 }),
    licence: () => ({
      state: 'trial',
      readOnly: false,
      validUntil: local(40),
      daysRemaining: 41,
      periodDays: 60,
      remind: false,
      trialStartedOn: local(-19),
      trialEndsOn: local(40),
      trialChosenAt: null,
      pendingFrom: null,
      graceEndsOn: null,
      licensedTo: null,
      today: TODAY,
      clockWarning: false,
      trialForfeited: false,
      configured: true,
      development: true
    }),
    backup: () => ({ available: true, unavailableReason: null, lastBackup: { at: '2026-10-26T23:30:00.000Z', kind: 'automatic', fileName: 'x.aeternabackup' }, nextDue: '2026-10-27T23:30:00.000Z', lastError: null, automatic: true, problem: null }),
    notices: () => [],
    ...over
  }
}
