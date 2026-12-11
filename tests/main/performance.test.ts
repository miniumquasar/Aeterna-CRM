/**
 * The main thread's budget for list and summary reads (P4.10; GAP-TRD-10,
 * 04_TRD.md §6.4). SQLite runs synchronously on the main process thread, so
 * while a read runs, every window's calls and events wait for it.
 *
 * A practice as the app keeps it, an encrypted database file on disk, at the
 * scale of tests/main/clients/list.test.ts (5,000 clients, spread over the
 * three people, every type and every status) with 20,000 entries of work in
 * progress across them and the year. Each list and summary read the screens
 * make is called through the real registry, as a partner sees it (everyone's
 * clients): once to warm up, then RUNS times. The middle of those timings
 * must be within BUDGET_MS; a read over it fails with its timings. Each test
 * also notes its timings, so a run shows how close each read is.
 *
 * Security → Overview's Mac tile asks fileVaultState(), which on a Mac runs
 * /usr/bin/fdesetup; these reads are timed, not the tile, so it stands in as
 * 'not-mac' here and nothing is run on any machine (P9.76l, pass 361).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as FileVault from '@main/app/filevault'
import type { Channel, Req } from '@shared/ipc/contract'
import { CLIENT_STATUSES } from '@shared/domain/client-status'
import { CLIENT_TYPES } from '@shared/domain/clients'
import { TEST_PASSWORD, actorFor } from '../helpers/db'
import { createTestIpc, type TestIpc } from '../helpers/ipc'
import { cleanUp, practice, type Practice } from './backup/helpers'

vi.mock('@main/app/filevault', async (importOriginal) => ({ ...(await importOriginal<typeof FileVault>()), fileVaultState: () => 'not-mac' }))

/** The budget (04_TRD.md §6.4), in milliseconds, confirmed by the owner on 3 Dec 2026 (P4.10). */
const BUDGET_MS = 200
/** Timed calls per read, after one to warm up. */
const RUNS = 5
const CLIENTS = 5_000
const WIP_ENTRIES = 20_000

/** Every practice-wide list and summary read, with what its screen first asks for. */
const READS: Array<{ channel: Channel; req: unknown; as?: string }> = [
  { channel: 'clients.list', req: { view: 'all' } },
  { channel: 'clients.list', req: { view: 'all', search: 'client 4999' }, as: 'clients.list, searching' },
  { channel: 'home.summary', req: undefined },
  { channel: 'wip.list', req: {} },
  { channel: 'wip.summary', req: undefined },
  { channel: 'invoices.list', req: {} },
  { channel: 'receipts.list', req: {} },
  { channel: 'billing.summary', req: undefined },
  { channel: 'tasks.list', req: {} },
  { channel: 'tasks.summary', req: undefined },
  { channel: 'deadlines.list', req: {} },
  { channel: 'deadlines.summary', req: undefined },
  { channel: 'aml.list', req: {} },
  { channel: 'aml.summary', req: undefined },
  { channel: 'risk.report', req: undefined },
  { channel: 'reports.practice', req: undefined },
  { channel: 'issues.list', req: {} },
  { channel: 'issues.summary', req: undefined },
  { channel: 'onboarding.gaps', req: undefined },
  { channel: 'import.heldSummary', req: undefined },
  { channel: 'import.heldList', req: { kind: 'email' } },
  { channel: 'comms.summary', req: undefined },
  { channel: 'templates.list', req: undefined },
  { channel: 'notifications.list', req: undefined },
  { channel: 'audit.list', req: {} },
  { channel: 'people.list', req: undefined },
  { channel: 'security.overview', req: undefined },
  { channel: 'practice.overview', req: undefined }
]

let p: Practice
let ipc: TestIpc

/** 5,000 clients and 20,000 entries of work in progress, made up, written in one transaction. */
function fill(db: Practice['db']): void {
  const people = [actorFor('partner').id, actorFor('manager').id, actorFor('staff').id]
  const types = CLIENT_TYPES
  const statuses = CLIENT_STATUSES
  const client = db.prepare('INSERT INTO clients (code, name, type, status, assigned_to) VALUES (?, ?, ?, ?, ?)')
  const wip = db.prepare(
    "INSERT INTO wip_entries (client_id, entry_date, kind, description, minutes, rate_pence, value_pence, person_id) VALUES (?, ?, 'time', ?, ?, ?, ?, ?)"
  )
  db.transaction(() => {
    const first = Number((db.prepare('SELECT coalesce(max(id), 0) AS n FROM clients').get() as { n: number }).n) + 1
    for (let i = 1; i <= CLIENTS; i++) client.run(`PF${String(i).padStart(5, '0')}`, `Made Up Client ${i} Ltd`, types[i % types.length], statuses[i % statuses.length], people[i % people.length])
    for (let i = 0; i < WIP_ENTRIES; i++) {
      const day = new Date(Date.UTC(2026, 0, 1) + (i % 300) * 86_400_000).toISOString().slice(0, 10)
      const minutes = 15 + (i % 8) * 15
      wip.run(first + (i % CLIENTS), day, `Made-up work ${i}`, minutes, 12_000, minutes * 200, people[i % people.length])
    }
  })()
}

beforeAll(async () => {
  p = practice()
  fill(p.db)
  ipc = createTestIpc(p.db)
  await ipc.ok('auth.signIn', { username: actorFor('partner').username, password: TEST_PASSWORD })
}, 120_000)

afterAll(() => cleanUp())

describe(`list and summary reads at ${CLIENTS.toLocaleString('en-GB')} clients and ${WIP_ENTRIES.toLocaleString('en-GB')} entries of work in progress`, () => {
  it('hold the made-up practice', () => {
    expect(p.db.prepare("SELECT count(*) AS n FROM clients WHERE code LIKE 'PF%'").get()).toEqual({ n: CLIENTS })
    expect(p.db.prepare('SELECT count(*) AS n FROM wip_entries').get()).toEqual({ n: WIP_ENTRIES })
  })

  it.for(READS.map((r) => [r.as ?? r.channel, r] as const))(`%s finishes within ${BUDGET_MS} ms`, async ([, read], { annotate }) => {
    const call = (): Promise<unknown> => ipc.ok(read.channel, read.req as Req<typeof read.channel>)
    await call()
    const times: number[] = []
    for (let i = 0; i < RUNS; i++) {
      const started = performance.now()
      await call()
      times.push(performance.now() - started)
    }
    const sorted = [...times].sort((a, b) => a - b)
    const median = sorted[Math.floor(RUNS / 2)]
    const worst = sorted[RUNS - 1]
    const timings = `median ${median.toFixed(1)} ms, worst ${worst.toFixed(1)} ms over ${RUNS} runs (${times.map((t) => t.toFixed(1)).join(', ')})`
    await annotate(timings)
    expect(median, `${read.as ?? read.channel} took ${timings}; the budget is ${BUDGET_MS} ms`).toBeLessThanOrEqual(BUDGET_MS)
  })
})
