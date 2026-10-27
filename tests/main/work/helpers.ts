/**
 * Shared set-up for the work domain's main-process tests: a practice with
 * made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026).
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { setBackupPlatform, type BackupPlatform } from '@main/backup/platform'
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
  client(name: string, values?: Record<string, unknown>, services?: string[], type?: string): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; before: unknown; after: unknown }>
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
    setNow(at) {
      now = at
    }
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')

/** A platform that answers the save dialog with `path` and "draws" the page as its own text. */
export function fakePlatform(path: string | null): BackupPlatform & { html: string[]; printed: number } {
  const fake = {
    html: [] as string[],
    printed: 0,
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
      fake.printed += 1
      return true
    },
    notify: () => undefined,
    relaunch: () => undefined
  }
  setBackupPlatform(fake)
  return fake
}

export const resetPlatform = (): void => setBackupPlatform(null)
