/**
 * The channel deadlines.health (P7.18a), called through the real registry:
 * managers and partners get deadlineHealth()'s counts, staff are refused
 * (forbidden), a signed-out window is refused (unauthenticated), the channel
 * still answers while the app is read-only, and nothing is audited or
 * written. The background deadline check (C6.18d): each run writes when it
 * finished, and the channel judges it late only while the job runs.
 * deadlineHealth() itself is tested in health.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { getSetting } from '@main/db/settings'
import { DEADLINE_CHECK } from '@main/ipc/compliance'
import { startJobs, stopJobs } from '@main/jobs'
import { DEADLINE_CHECK_LAST_RUN, deadlineHealth } from '@main/records/compliance/health'
import { createTestIpc } from '../../helpers/ipc'
import { NOW, TODAY, practice, type Practice } from './helpers'

/** Every table's rows, to show nothing changed. */
function everything(p: Practice): string {
  const tables = p.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sessions' ORDER BY name").all() as Array<{ name: string }>
  return JSON.stringify(tables.map((t) => [t.name, p.db.prepare(`SELECT * FROM "${t.name}"`).all()]))
}

/** A practice with two made-up clients, one of them with an open deadline already overdue. */
async function seeded(): Promise<Practice> {
  const p = practice()
  const first = await p.client('Hazel Example Ltd', { company_number: '01234567' })
  await p.client('Rowan Example Ltd')
  p.db
    .prepare(
      "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, created_at, updated_at) VALUES (?, 'accounts', '2025-03-31', '2025-12-31', 'Made up for the test', 'imported', ?, ?)"
    )
    .run(first, NOW.toISOString(), NOW.toISOString())
  return p
}

describe('deadlines.health', () => {
  it('gives managers and partners the health check’s counts, worked out on the practice’s day', async () => {
    const p = await seeded()
    const expected = deadlineHealth(p.db, NOW)
    expect(expected.today).toBe(TODAY)
    expect(expected.checks.length).toBeGreaterThan(0)

    expect(await p.ok('manager', 'deadlines.health', undefined)).toEqual(expected)
    expect(await p.ok('partner', 'deadlines.health', undefined)).toEqual(expected)
  })

  it('refuses staff (forbidden) and a signed-out window (unauthenticated)', async () => {
    const p = await seeded()
    expect((await p.refused('staff', 'deadlines.health', undefined)).code).toBe('forbidden')

    p.ipc.signOut()
    const r = await p.ipc.call('deadlines.health', undefined)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.code).toBe('unauthenticated')
  })

  it('still answers while the app is read-only, and still refuses staff there', async () => {
    const p = await seeded()
    const expected = deadlineHealth(p.db, NOW)
    // The same practice, opened read-only: a write is refused, the health check is not.
    const readOnly = createTestIpc(p.db, { readOnly: true, now: () => NOW })
    readOnly.signInAs('partner')
    const write = await readOnly.call('onboarding.recheck', undefined)
    expect(write.ok).toBe(false)
    if (!write.ok) expect(write.error.code).toBe('read_only')

    expect(await readOnly.ok('deadlines.health', undefined)).toEqual(expected)
    readOnly.signInAs('manager')
    expect(await readOnly.ok('deadlines.health', undefined)).toEqual(expected)
    readOnly.signInAs('staff')
    const staff = await readOnly.call('deadlines.health', undefined)
    expect(staff.ok).toBe(false)
    if (!staff.ok) expect(staff.error.code).toBe('forbidden')
  })

  it('audits nothing and writes nothing, whether allowed or refused', async () => {
    const p = await seeded()
    p.as('manager')
    const audited = p.ipc.auditCount()
    const before = everything(p)

    await p.ok('manager', 'deadlines.health', undefined)
    await p.ok('partner', 'deadlines.health', undefined)
    await p.refused('staff', 'deadlines.health', undefined)

    expect(p.ipc.auditCount()).toBe(audited)
    expect(everything(p)).toBe(before)
  })
})

describe('the background deadline check’s last run (C6.18d)', () => {
  const HOUR = 60 * 60_000
  afterEach(() => {
    stopJobs()
    vi.useRealTimers()
  })

  /** The practice's clock and the job's, moved together. */
  function clocked(p: Practice): { at: () => Date; move: (ms: number) => Promise<void>; stall: (ms: number) => void } {
    let at = NOW
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    expect(startJobs({ db: p.db, log: createMemoryLogger(), now: () => at, emit: () => undefined }, [DEADLINE_CHECK.name])).toEqual([DEADLINE_CHECK.name])
    return {
      at: () => at,
      async move(ms) {
        at = new Date(at.getTime() + ms)
        p.setNow(at)
        await vi.advanceTimersByTimeAsync(ms)
      },
      /** Time passes and no run comes round: the job is stuck. */
      stall(ms) {
        at = new Date(at.getTime() + ms)
        p.setNow(at)
      }
    }
  }

  const lastRun = (p: Practice): unknown => getSetting(p.db, DEADLINE_CHECK_LAST_RUN.group, DEADLINE_CHECK_LAST_RUN.key)
  const late = async (p: Practice): Promise<{ late: boolean; hours: number }> => {
    const health = await p.ok('manager', 'deadlines.health', undefined)
    return { late: health.backgroundCheck.late, hours: health.checks.find((c) => c.id === 'deadline_check_late')!.count }
  }

  it('each run writes when it finished, even when nothing changed, and the channel returns it', async () => {
    const p = await seeded()
    const clock = clocked(p)
    expect(lastRun(p)).toBeUndefined()
    await clock.move(DEADLINE_CHECK.firstRunAfterMs)
    const first = clock.at().toISOString()
    expect(lastRun(p)).toBe(first)

    await clock.move(DEADLINE_CHECK.everyMs)
    const second = clock.at().toISOString()
    expect(lastRun(p)).toBe(second)
    expect((await p.ok('manager', 'deadlines.health', undefined)).backgroundCheck).toEqual({ lastRunAt: second, late: false })
  })

  it('is late after more than 7 hours running with no run finished, and late again 7 hours after the last one', async () => {
    const p = await seeded()
    const clock = clocked(p)
    // Started at NOW; no run comes round (stuck), so nothing is written.
    clock.stall(7 * HOUR)
    expect(await late(p)).toEqual({ late: false, hours: 0 })
    clock.stall(30 * 60_000)
    expect(lastRun(p)).toBeUndefined()
    expect(await late(p)).toEqual({ late: true, hours: 7 })

    // The next run comes round and finishes: fresh again.
    await clock.move(DEADLINE_CHECK.firstRunAfterMs)
    const finished = clock.at().toISOString()
    expect(lastRun(p)).toBe(finished)
    expect(await late(p)).toEqual({ late: false, hours: 0 })

    // Then stuck for eight hours after it.
    clock.stall(8 * HOUR + 60_000)
    expect((await p.ok('manager', 'deadlines.health', undefined)).backgroundCheck).toEqual({ lastRunAt: finished, late: true })
    expect(await late(p)).toEqual({ late: true, hours: 8 })
  })

  it('is not judged once the job stops (the database closed), however old the last run', async () => {
    const p = await seeded()
    const clock = clocked(p)
    await clock.move(DEADLINE_CHECK.firstRunAfterMs)
    const finished = clock.at().toISOString()
    stopJobs()
    await clock.move(30 * HOUR)
    expect((await p.ok('manager', 'deadlines.health', undefined)).backgroundCheck).toEqual({ lastRunAt: finished, late: false })
  })
})
