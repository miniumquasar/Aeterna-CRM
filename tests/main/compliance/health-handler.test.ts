/**
 * The channel deadlines.health (P7.18a), called through the real registry:
 * managers and partners get deadlineHealth()'s counts, staff are refused
 * (forbidden), a signed-out window is refused (unauthenticated), the channel
 * still answers while the app is read-only, and nothing is audited or
 * written. deadlineHealth() itself is tested in health.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { deadlineHealth } from '@main/records/compliance/health'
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
