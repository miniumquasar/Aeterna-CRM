/**
 * Shared set-up for the analytics domain's main-process tests: a practice
 * with made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026). Everything is seeded through the other
 * domains' own channels, so the figures here are the ones their screens show.
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
import { clearRiskReasonSources, forgetAuditCheck, registerVaultStatusSource } from '@main/records/analytics'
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
  client(name: string, values?: Record<string, unknown>, services?: Array<string | { service: string; frequency?: string; feePence?: number; startsOn?: string }>, type?: string): Promise<number>
  /** A verified, low-risk AML check for a client. */
  aml(clientId: number, values?: Record<string, unknown>): Promise<void>
  /** An issued invoice for a client (gross = net, VAT exempt), with its id. */
  invoice(role: Role, clientId: number, netPence: number, dates: { invoiceDate?: string; dueDate?: string }): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; after: unknown }>
  setNow(at: Date): void
  now(): Date
}

export function practice(options: { readOnly?: boolean } = {}): Practice {
  const base = createTestDb()
  let now = NOW
  clearRiskReasonSources()
  registerVaultStatusSource(null)
  forgetAuditCheck()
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
      for (const s of services) {
        const v = typeof s === 'string' ? { service: s } : s
        await p.ok('partner', 'clients.saveService', { clientId: id, values: { service: v.service, frequency: (v.frequency ?? 'annual') as never, feePence: v.feePence ?? null, startsOn: v.startsOn ?? null } })
      }
      return id
    },
    async aml(clientId, values = {}) {
      await p.ok('partner', 'aml.save', { values: { clientId, kind: 'cdd', checkedOn: TODAY, riskLevel: 'low', outcome: 'verified', ...values } as never })
    },
    async invoice(role, clientId, netPence, dates) {
      const draft = await p.ok(role, 'invoices.save', { values: { clientId, lines: [{ description: 'Fees', netPence, vatRate: 'exempt' }], dueDate: dates.dueDate ?? null } })
      const issued = await p.ok(role, 'invoices.issue', { id: draft.invoice.id, ...(dates.invoiceDate ? { invoiceDate: dates.invoiceDate } : {}) } as never)
      if (dates.dueDate) await p.ok(role, 'invoices.save', { id: issued.invoice.id, values: { dueDate: dates.dueDate } })
      return issued.invoice.id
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

/** `days` from today (27 Oct 2026), as a civil date. */
export const day = (days: number): string => new Date(Date.UTC(2026, 9, 27 + days)).toISOString().slice(0, 10)

/** A platform that answers the save dialog with `path` and "draws" the page as its own text. */
export function fakePlatform(path: string | null): BackupPlatform & { html: string[] } {
  const fake = {
    html: [] as string[],
    chooseFolder: async () => null,
    chooseBackupFile: async () => null,
    chooseSavePath: async () => path,
    openPath: async () => '',
    renderPdf: async (html: string) => {
      fake.html.push(html)
      return Buffer.from(html, 'utf8')
    },
    printHtml: async (html: string) => {
      fake.html.push(html)
      return true
    },
    notify: () => undefined,
    relaunch: () => undefined
  }
  setBackupPlatform(fake)
  return fake
}

export const resetPlatform = (): void => setBackupPlatform(null)
