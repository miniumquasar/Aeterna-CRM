/**
 * Shared set-up for the comms domain's main-process tests: a practice with
 * made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026), a stand-in for Electron and the network, and a
 * temporary data folder for documents.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import { dataPathsFor, setDataPaths, type DataPaths } from '@main/app/paths'
import { resetEmailAccess } from '@main/email/service'
import type { FetchLike, FetchResponse } from '@main/email/microsoft'
import { setCommsPlatform, type CommsPlatform } from '@main/records/comms/platform'
import { actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export const NOW = new Date('2026-10-27T10:00:00Z')
export const TODAY = '2026-10-27'

export interface FakePlatform extends CommsPlatform {
  /** Every mailto: and wa.me link handed to the OS. */
  opened: string[]
  /** Every browser page opened (the Microsoft sign-in). */
  browsed: string[]
  clipboard: string[]
  /** What the file dialog answers next (null: cancelled). */
  chosen: string[] | null
  openedPaths: string[]
  shown: string[]
  /** Replace to stand in for Resend or Microsoft. */
  fetchImpl: FetchLike
}

export function response(status: number, body: unknown, headers: Record<string, string> = {}): FetchResponse {
  return { status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }
}

export function fakePlatform(): FakePlatform {
  const fake: FakePlatform = {
    opened: [],
    browsed: [],
    clipboard: [],
    chosen: null,
    openedPaths: [],
    shown: [],
    fetchImpl: async () => response(500, {}),
    chooseDocuments: async () => fake.chosen,
    openPath: async (p) => {
      fake.openedPaths.push(p)
      return ''
    },
    showInFolder: async (p) => {
      fake.shown.push(p)
    },
    openExternal: async (url) => {
      fake.opened.push(url)
    },
    openBrowser: async (url) => {
      fake.browsed.push(url)
    },
    copyToClipboard: (t) => {
      fake.clipboard.push(t)
    },
    fetch: (url, init) => fake.fetchImpl(url, init)
  }
  setCommsPlatform(fake)
  return fake
}

export interface Practice extends TestDb {
  ipc: TestIpc
  platform: FakePlatform
  paths: DataPaths
  as(role: Role): TestIpc
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  /** A made-up client added through the clients domain's own channels (as a partner). */
  client(name: string, values?: Record<string, unknown>, services?: string[], type?: string): Promise<number>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; before: unknown; after: unknown }>
  setNow(at: Date): void
  /** Removes the temporary data folder. */
  close(): void
}

export function practice(options: { readOnly?: boolean } = {}): Practice {
  const base = createTestDb()
  let now = NOW
  const ipc = createTestIpc(base.db, { now: () => now, readOnly: options.readOnly })
  const root = mkdtempSync(join(tmpdir(), 'aeterna-comms-'))
  const paths = dataPathsFor(root)
  mkdirSync(paths.documents, { recursive: true })
  setDataPaths(paths)
  resetEmailAccess()
  const platform = fakePlatform()
  const as = (role: Role): TestIpc => {
    ipc.signInAs(role)
    return ipc
  }
  const p: Practice = {
    ...base,
    ipc,
    platform,
    paths,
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
    },
    close() {
      rmSync(root, { recursive: true, force: true })
    }
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')
