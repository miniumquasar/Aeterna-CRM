/**
 * Removing a person with HMRC records under them (P8.46b; C9.6, C9.16):
 * `vat_returns.confirmed_by` and `hmrc_payment_journeys.started_by` name a
 * person with no ON DELETE action, so registerHmrcHandlers() adds two
 * person-link checks. Through the real registry, with the rows written in
 * the tables' own shapes: the answer before the removal names them, the
 * removal is refused with that answer and changes nothing, and a person with
 * neither can be removed. Nothing reaches HMRC.
 */
import { describe, expect, it } from 'vitest'
import { addClient } from '../../../helpers/db'
import { practice, useCheapHashes, type Practice } from '../../auth/helpers'

useCheapHashes()

const STAFF = 3
const MANAGER = 2
const AT = '2026-10-20T09:00:00.000Z'

let nextKey = 1

function obligation(p: Practice, clientId: number, environment: 'sandbox' | 'production'): number {
  const key = `A${String(nextKey++).padStart(3, '0')}`
  return Number(
    p.db
      .prepare("INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key) VALUES (?, ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', ?)")
      .run(environment, clientId, key).lastInsertRowid
  )
}

function vatReturn(p: Practice, clientId: number, confirmedBy: number, environment: 'sandbox' | 'production' = 'sandbox'): number {
  const obligationId = obligation(p, clientId, environment)
  return Number(
    p.db
      .prepare(
        `INSERT INTO vat_returns (environment, client_id, obligation_id, box1_pence, box2_pence, box3_pence, box4_pence, box5_pence, box6_pence, box7_pence, box8_pence, box9_pence,
           payload_sha256, declaration_version, confirmed_by, confirmed_at, client_approved_on, client_approval_method, state, created_at, updated_at)
         VALUES (?, ?, ?, 10000, 0, 10000, 4000, 6000, 50000, 20000, 0, 0, ?, 'v1', ?, ?, '2026-10-19', 'Email', 'unknown', ?, ?)`
      )
      .run(environment, clientId, obligationId, 'a'.repeat(64), confirmedBy, AT, AT, AT).lastInsertRowid
  )
}

let nextJourney = 1

function journey(p: Practice, clientId: number, startedBy: number): number {
  const id = `00000000-0000-4000-8000-${String(nextJourney++).padStart(12, '0')}`
  return Number(
    p.db
      .prepare(
        "INSERT INTO hmrc_payment_journeys (environment, client_id, regime, reference_kind, amount_pence, journey_id, started_by, started_at, updated_at) VALUES ('sandbox', ?, 'Vat', 'vrn', 6000, ?, ?, ?, ?)"
      )
      .run(clientId, id, startedBy, AT, AT).lastInsertRowid
  )
}

const auditCount = (p: Practice): number => p.count('SELECT count(*) AS n FROM audit_log')
const personExists = (p: Practice, id: number): boolean => p.count('SELECT count(*) AS n FROM users WHERE id = ?', id) === 1

async function expectRefused(p: Practice, id: number, label: string): Promise<void> {
  const check = await p.ipc.ok('people.removalCheck', { id })
  expect(check.canRemove).toBe(false)
  expect(check.links.map((l) => l.label)).toEqual([label])
  expect(check.reason).toContain(label)
  const before = auditCount(p)
  expect(await p.ipc.call('people.remove', { id })).toMatchObject({ ok: false, error: { code: 'conflict', message: check.reason } })
  expect(personExists(p, id)).toBe(true)
  expect(auditCount(p)).toBe(before)
}

describe('removing a person with HMRC records under them', () => {
  it('names the VAT returns they confirmed, in either environment, and refuses the removal', async () => {
    const p = practice()
    await p.signIn('partner')
    const client = addClient(p.db)
    const first = vatReturn(p, client, STAFF)
    await expectRefused(p, STAFF, '1 VAT return they confirmed')
    vatReturn(p, client, STAFF)
    vatReturn(p, client, STAFF, 'production')
    await expectRefused(p, STAFF, '3 VAT returns they confirmed')
    expect(p.count('SELECT count(*) AS n FROM vat_returns WHERE id = ? AND confirmed_by = ?', first, STAFF)).toBe(1)
  })

  it('names the HMRC payments they started, and refuses the removal', async () => {
    const p = practice()
    await p.signIn('partner')
    const client = addClient(p.db)
    const first = journey(p, client, MANAGER)
    await expectRefused(p, MANAGER, '1 HMRC payment they started')
    journey(p, client, MANAGER)
    await expectRefused(p, MANAGER, '2 HMRC payments they started')
    expect(p.count('SELECT count(*) AS n FROM hmrc_payment_journeys WHERE id = ? AND started_by = ?', first, MANAGER)).toBe(1)
  })

  it('removes a person with neither, while someone else’s HMRC records stay', async () => {
    const p = practice()
    await p.signIn('partner')
    const client = addClient(p.db)
    vatReturn(p, client, MANAGER)
    journey(p, client, MANAGER)
    expect(await p.ipc.ok('people.removalCheck', { id: STAFF })).toEqual({ canRemove: true, links: [], reason: null })
    await p.ipc.ok('people.remove', { id: STAFF })
    expect(personExists(p, STAFF)).toBe(false)
    expect(p.count('SELECT count(*) AS n FROM vat_returns')).toBe(1)
    expect(p.count('SELECT count(*) AS n FROM hmrc_payment_journeys')).toBe(1)
  })
})
