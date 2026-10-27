/**
 * Shared set-up for the references domain's main-process tests: a practice
 * with made-up clients, called through the real registry on a fixed day
 * (Tuesday 27 October 2026), the vault's key derived cheaply, and a fake
 * platform in place of the system's print and save dialogs.
 */
import type { Role } from '@shared/domain/roles'
import type { Channel, Req, Res } from '@shared/ipc/contract'
import type { BackupPlatform } from '@main/backup/platform'
import { setBackupPlatform } from '@main/backup/platform'
import { createSession } from '@main/auth/service'
import { bindSession } from '@main/ipc/context'
import { setVaultKdf } from '@main/references/vault'
import { TEST_PASSWORD, actorFor, createTestDb, type TestDb } from '../../helpers/db'
import { createTestIpc, type TestIpc } from '../../helpers/ipc'

export const NOW = new Date('2026-10-27T10:00:00Z')
export const TODAY = '2026-10-27'
export const PASSPHRASE = 'correct horse battery staple'
export const OTHER_PASSPHRASE = 'violet lantern under the bridge'

/** Cheap scrypt for every test in this folder. */
setVaultKdf({ N: 2 ** 12, r: 8, p: 1 })

export interface Practice extends TestDb {
  ipc: TestIpc
  as(role: Role): TestIpc
  ok<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<Res<C>>
  refused<C extends Channel>(role: Role, channel: C, req: Req<C>): Promise<{ code: string; message: string; field?: string }>
  /** A made-up client added through the clients domain's own channels (as a partner). */
  client(name: string, values?: Record<string, unknown>, type?: string): Promise<number>
  /** Confirms the role's password on this window (for the protected vault channels). */
  reauth(role: Role): Promise<void>
  /** Sets the vault up as the partner and unlocks it (the key stays in memory). */
  setUpVault(): Promise<void>
  /** Switches storing government sign-ins on, as the partner. */
  switchOn(): Promise<void>
  audit(action: string): Array<{ actor_name: string; summary: string | null; client_id: number | null; before: unknown; after: unknown }>
  auditText(): string
  notifications(): Array<{ kind: string; title: string; recipient_id: number | null; audience: string | null; subject_key: string | null; done_at: string | null }>
  issues(): Array<{ dedupe_key: string; status: string; title: string }>
  now(): Date
  setNow(at: Date): void
  advance(ms: number): void
}

export function practice(options: { readOnly?: boolean } = {}): Practice {
  const base = createTestDb()
  let now = NOW
  const ipc = createTestIpc(base.db, { now: () => now, readOnly: options.readOnly })
  // One session per role, so a password confirmed for a role carries across its calls.
  const sessions: Partial<Record<Role, string>> = {}
  const as = (role: Role): TestIpc => {
    sessions[role] ??= createSession(base.db, actorFor(role).id)
    bindSession(ipc.senderId, sessions[role]!)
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
    async reauth(role) {
      await p.ok(role, 'auth.reauth', { password: TEST_PASSWORD })
    },
    async setUpVault() {
      await p.ok('partner', 'vault.setUp', { passphrase: PASSPHRASE, confirm: PASSPHRASE })
    },
    async switchOn() {
      await p.ok('partner', 'vault.setGovernmentSignIn', { allowed: true })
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
    auditText() {
      return JSON.stringify(base.db.prepare('SELECT * FROM audit_log ORDER BY id').all())
    },
    notifications() {
      return base.db.prepare('SELECT kind, title, recipient_id, audience, subject_key, done_at FROM notifications ORDER BY id').all() as ReturnType<Practice['notifications']>
    },
    issues() {
      return base.db.prepare("SELECT dedupe_key, status, title FROM data_issues WHERE source = 'reference_check' ORDER BY id").all() as ReturnType<Practice['issues']>
    },
    now: () => now,
    setNow(at) {
      now = at
    },
    advance(ms) {
      now = new Date(now.getTime() + ms)
    }
  }
  return p
}

export const staff = actorFor('staff')
export const manager = actorFor('manager')
export const partner = actorFor('partner')

/** A fake platform: records what was printed or saved, answers the save dialog with a path (or null to cancel). */
export function fakePlatform(options: { savePath?: string | null; printOk?: boolean } = {}): BackupPlatform & { printed: string[]; rendered: string[] } {
  const platform = {
    printed: [] as string[],
    rendered: [] as string[],
    chooseFolder: async () => null,
    chooseBackupFile: async () => null,
    chooseSavePath: async () => (options.savePath === undefined ? null : options.savePath),
    openPath: async () => '',
    renderPdf: async (html: string) => {
      platform.rendered.push(html)
      return Buffer.from('%PDF-1.4 fake')
    },
    printHtml: async (html: string) => {
      platform.printed.push(html)
      return options.printOk ?? true
    },
    notify: () => undefined,
    relaunch: () => undefined
  }
  setBackupPlatform(platform)
  return platform
}
