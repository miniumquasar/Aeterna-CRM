/**
 * The Pay now hand-off (P8.47; 07 §25.1, §26.2 item 2, §30.2, §30.7; OD-38).
 * A fake Initiate payment client plays HMRC's answers (every identifier made
 * up) on a migrated test database with made-up clients, and a fake browser
 * records what it was asked to open. Nothing reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { PAY_PATH, STATUS_PATH } from '../../../../src/main/integrations/hmrc/apis/payments'
import { HmrcCallError, type HmrcCall, type HmrcResult } from '../../../../src/main/integrations/hmrc/http/client'
import {
  PAGE_REFUSED_MESSAGE,
  PAY_NOW_LABEL,
  SEND_LINK_TO_CLIENT_OFFERED,
  checkInProgressJourneys,
  checkPaymentJourney,
  listClientPaymentJourneys,
  pollPaymentJourney,
  startPayNow,
  type PaymentsFlowDeps
} from '../../../../src/main/integrations/hmrc/payments-flow'
import { SYSTEM_ACTOR } from '../../../../src/main/access/audit'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import { HmrcSyncSchedule } from '../../../../src/main/integrations/hmrc/sync/schedule'
import { actorFor, addClient, createTestDb } from '../../../helpers/db'

const JOURNEY = 'a218f71d-9bf2-438e-851c-71d50866c2e9'
const JOURNEY_2 = 'b318f71d-9bf2-438e-851c-71d50866c2ea'
const PAGE = 'https://tax.gov.uk/payments/start/jhdugiuygdwuygsxajvbh'
const NOW = new Date('2026-10-27T10:00:00Z')

const staff = actorFor('staff')
const manager = actorFor('manager')

type Reply = HmrcResult | Error

const ok = (status: number, body: unknown): HmrcResult => ({ status, body, nothingHeld: false, correlationId: null, deprecation: null, sunset: null, link: null, location: null })
const started = (journeyId = JOURNEY, redirectURL = PAGE): HmrcResult => ok(201, { clientJourneyId: journeyId, redirectURL })
const status = (paymentStatus: string, journeyId = JOURNEY): HmrcResult =>
  ok(200, { clientJourneyId: journeyId, taxRegime: 'Vat', amountInPence: 145_300, paymentStatus, bankAccount: { sortCode: '000000', accountNumber: '00000000' } })
const gone = (): Error => new HmrcCallError('failed', 'Not found', { hmrc: { status: 404, code: 'UNKNOWN', message: 'gone', has: () => false } as never })

let db: Db
let replies: Reply[]
let calls: HmrcCall[]
let opened: string[]
let slept: number[]
let clock: Date
let clientId: number

function deps(o: Partial<PaymentsFlowDeps> = {}): PaymentsFlowDeps {
  return {
    db,
    environment: 'sandbox',
    now: () => clock,
    hmrc: {
      async call(c) {
        calls.push(c)
        const r = replies.shift()
        if (!r) throw new Error(`No fake reply for ${c.method} ${c.path}`)
        if (r instanceof Error) throw r
        return r as never
      }
    },
    openBrowser: async (url) => {
      opened.push(url)
    },
    sleep: async (ms) => {
      slept.push(ms)
      clock = new Date(clock.getTime() + ms)
    },
    ...o
  }
}

const rows = () => db.prepare('SELECT * FROM hmrc_payment_journeys ORDER BY id').all() as Array<Record<string, unknown>>

beforeEach(() => {
  db = createTestDb().db
  replies = []
  calls = []
  opened = []
  slept = []
  clock = NOW
  clientId = addClient(db, { name: 'Made Up Trading Ltd', assignedTo: staff.id })
  db.prepare('UPDATE clients SET vat_number = ?, utr = ? WHERE id = ?').run('GB 123 4567 82', '12345 67890', clientId)
})

afterEach(() => {
  db.close()
})

describe('Pay now', () => {
  it('starts a journey, records it, and opens HMRC’s checked payment page', async () => {
    replies.push(started())
    const r = await startPayNow(deps(), staff, { clientId, regime: 'Vat', amountPence: 145_300 })
    expect(r.opened).toBe(true)
    expect(opened).toEqual([PAGE])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ api: 'initiate-payment', method: 'POST', path: PAY_PATH, kind: 'interactive', userId: staff.id, clientId })
    expect(calls[0].body).toEqual({ taxRegime: 'Vat', reference: '123456782', amountInPence: 145_300 })
    expect(r.journey).toMatchObject({ clientId, regime: 'Vat', referenceKind: 'vrn', amountPence: 145_300, journeyId: JOURNEY, status: 'InProgress', startedBy: staff.id, statusCheckedAt: null })
    const [row] = rows()
    expect(row).toMatchObject({ environment: 'sandbox', client_id: clientId, regime: 'Vat', status: 'InProgress', started_at: NOW.toISOString() })
    const audit = db.prepare("SELECT actor_name, client_id, summary FROM audit_log WHERE action = 'hmrcPay.start'").all() as Array<{ client_id: number; summary: string }>
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ client_id: clientId })
  })

  it('keeps no card, bank, page address or reference, and returns no link to send on', async () => {
    replies.push(started())
    const r = await startPayNow(deps(), staff, { clientId, regime: 'Vat' })
    const stored = JSON.stringify(rows()) + JSON.stringify(r)
    for (const secret of [PAGE, 'jhdugiuygdwuygsxajvbh', '123456782', 'sortCode', 'accountNumber']) expect(stored).not.toContain(secret)
    expect(SEND_LINK_TO_CLIENT_OFFERED).toBe(false)
    expect(PAY_NOW_LABEL).toBe('Open HMRC’s payment page (you will be paying)')
  })

  it('fills the amount from a VAT liability, and pays Self Assessment against the UTR', async () => {
    const liability = Number(
      db.prepare("INSERT INTO vat_liabilities (environment, client_id, charge_type, original_pence, outstanding_pence) VALUES ('sandbox', ?, 'VAT Return Debit Charge', 200000, 75000)").run(clientId)
        .lastInsertRowid
    )
    replies.push(started(), started(JOURNEY_2))
    const vat = await startPayNow(deps(), manager, { clientId, regime: 'Vat', vatLiabilityId: liability })
    expect(calls[0].body).toMatchObject({ amountInPence: 75_000 })
    expect(vat.journey.amountPence).toBe(75_000)
    const sa = await startPayNow(deps(), manager, { clientId, regime: 'SelfAssessment', amountPence: 0 })
    expect(calls[1].body).toEqual({ taxRegime: 'SelfAssessment', reference: '1234567890', amountInPence: 0 })
    expect(sa.journey).toMatchObject({ regime: 'SelfAssessment', referenceKind: 'utr', amountPence: 0 })
    expect(listClientPaymentJourneys(db, 'sandbox', clientId).map((j) => j.journeyId)).toEqual([JOURNEY, JOURNEY_2])
  })

  it('opens only HMRC’s own payment page: anything else is refused, never opened and not recorded', async () => {
    for (const page of [
      'https://tax.gov.uk.example.com/payments/start/abc',
      'https://evil-tax.gov.uk/payments/start/abc',
      'https://www.gov.uk/payments/start/abc',
      'https://tax.gov.uk/payments/other/abc',
      'https://tax.gov.uk:8443/payments/start/abc',
      'https://test-www.tax.service.gov.uk/pay/initiate-journey?traceId=12345678',
      'https://evil.example/pay/x',
      'https://test-www.tax.service.gov.uk/oauth/other'
    ]) {
      replies.push(started(JOURNEY, page))
      await expect(startPayNow(deps(), staff, { clientId, regime: 'Vat' })).rejects.toMatchObject({ code: 'conflict', message: PAGE_REFUSED_MESSAGE })
    }
    expect(opened).toEqual([])
    expect(rows()).toEqual([])
  })

  it('refuses before calling HMRC: another person’s client for staff, no VAT number, a liability not the client’s', async () => {
    const other = addClient(db, { name: 'Someone Else Ltd', assignedTo: manager.id })
    await expect(startPayNow(deps(), staff, { clientId: other, regime: 'Vat' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(startPayNow(deps(), manager, { clientId: other, regime: 'Vat' })).rejects.toMatchObject({ code: 'invalid', field: 'vat_number' })
    await expect(startPayNow(deps(), staff, { clientId, regime: 'Vat', vatLiabilityId: 9999 })).rejects.toMatchObject({ code: 'not_found' })
    await expect(startPayNow(deps(), staff, { clientId, regime: 'SelfAssessment', vatLiabilityId: 1 })).rejects.toMatchObject({ code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('records nothing when HMRC’s answer can’t be read, and nothing has been paid', async () => {
    replies.push(ok(201, { redirectURL: PAGE }))
    await expect(startPayNow(deps(), staff, { clientId, regime: 'Vat' })).rejects.toMatchObject({ outcome: 'outcome-unknown' })
    expect(rows()).toEqual([])
    expect(opened).toEqual([])
  })

  it('keeps the journey when the browser can’t open, and says so', async () => {
    replies.push(started())
    const r = await startPayNow(deps({ openBrowser: async () => Promise.reject(new Error('no browser')) }), staff, { clientId, regime: 'Vat' })
    expect(r.opened).toBe(false)
    expect(r.message).toContain('couldn’t be opened')
    expect(rows()).toHaveLength(1)
  })
})

describe('the status', () => {
  async function started1(): Promise<number> {
    replies.push(started())
    return (await startPayNow(deps(), staff, { clientId, regime: 'Vat', amountPence: 145_300 })).journey.id
  }

  it('polls until HMRC’s ledger shows it completed, recording each look', async () => {
    const id = await started1()
    replies.push(status('InProgress'), status('InProgress'), status('Completed'))
    const r = await pollPaymentJourney(deps(), staff, id, { schedule: [1000, 2000, 3000, 4000, 5000] })
    expect(r).toMatchObject({ heldByHmrc: true, changed: true })
    expect(r.journey.status).toBe('Completed')
    expect(slept).toEqual([1000, 2000, 3000])
    expect(calls.slice(1).map((c) => [c.method, c.path, c.query])).toEqual(Array(3).fill(['GET', STATUS_PATH, { clientJourneyId: JOURNEY }]))
    const [row] = rows()
    expect(row).toMatchObject({ status: 'Completed', status_checked_at: new Date(NOW.getTime() + 6000).toISOString(), updated_at: new Date(NOW.getTime() + 6000).toISOString() })
    // A final status is never read again.
    const again = await checkPaymentJourney(deps(), staff, id)
    expect(again).toMatchObject({ changed: false })
    expect(calls).toHaveLength(4)
  })

  it('records a failure, and leaves an unfinished journey in progress when the schedule runs out', async () => {
    const id = await started1()
    replies.push(status('InProgress'), status('InProgress'))
    const r = await pollPaymentJourney(deps(), staff, id, { schedule: [1000, 1000] })
    expect(r).toMatchObject({ changed: false })
    expect(rows()[0]).toMatchObject({ status: 'InProgress', status_checked_at: new Date(NOW.getTime() + 2000).toISOString(), updated_at: NOW.toISOString() })
    replies.push(status('Failed'))
    const f = await checkPaymentJourney(deps(), staff, id)
    expect(f).toMatchObject({ changed: true, journey: { status: 'Failed' } })
  })

  it('stops when HMRC no longer holds the journey, leaving the row as it was', async () => {
    const id = await started1()
    replies.push(gone())
    const r = await pollPaymentJourney(deps(), SYSTEM_ACTOR, id, { schedule: [1000, 1000, 1000] })
    expect(r).toMatchObject({ heldByHmrc: false, journey: { status: 'InProgress', statusCheckedAt: null } })
    expect(slept).toEqual([1000])
  })

  it('a person checks only a client they may see', async () => {
    const other = addClient(db, { name: 'Someone Else Ltd', assignedTo: manager.id })
    db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run('123456782', other)
    replies.push(started())
    const { journey } = await startPayNow(deps(), manager, { clientId: other, regime: 'Vat' })
    await expect(checkPaymentJourney(deps(), staff, journey.id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(checkPaymentJourney(deps({ environment: 'production' }), manager, journey.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('the background look reads every journey in progress once, as a batch call', async () => {
    await started1()
    replies.push(started(JOURNEY_2))
    await startPayNow(deps(), staff, { clientId, regime: 'Vat' })
    replies.push(status('Completed'), status('InProgress', JOURNEY_2))
    const out = await checkInProgressJourneys(deps())
    expect(out.map((o) => o.journey.status)).toEqual(['Completed', 'InProgress'])
    expect(calls.slice(2).every((c) => c.kind === 'batch' && c.userId === null)).toBe(true)
    replies.push(status('Completed', JOURNEY_2))
    expect((await checkInProgressJourneys(deps())).map((o) => o.journey.journeyId)).toEqual([JOURNEY_2])
  })
})

describe('the sync schedule’s look at journeys left in progress (P8.60c)', () => {
  it('reads a journey whose tab was closed as a batch call under the person who connected, until HMRC answers', async () => {
    saveConnection(db, { environment: 'sandbox', arn: 'AARN1234567', scopes: ['read:vat'], refreshToken: 'rt-0', grantedAt: NOW, connectedBy: manager.id })
    replies.push(started())
    await startPayNow(deps(), staff, { clientId, regime: 'Vat', amountPence: 145_300 })
    const looks: string[] = []
    const schedule = new HmrcSyncSchedule({
      db: () => db,
      environment: () => 'sandbox',
      look: async (_db, _env, input) => {
        looks.push(input.trigger)
        return { runId: 0 } as never
      },
      payments: () => deps(),
      deviceId: () => 'device-1',
      now: () => clock
    })
    replies.push(status('InProgress'))
    await schedule.tick()
    expect(rows()[0]).toMatchObject({ status: 'InProgress', status_checked_at: NOW.toISOString() })
    clock = new Date(NOW.getTime() + 3_600_000)
    replies.push(status('Completed'))
    await schedule.tick()
    expect(rows()[0]).toMatchObject({ status: 'Completed', status_checked_at: clock.toISOString() })
    expect(calls.slice(1).every((c) => c.kind === 'batch' && c.userId === manager.id)).toBe(true)
    // A final status is never read again.
    await schedule.tick()
    expect(calls).toHaveLength(3)
    expect(looks).toEqual(['startup', 'daily', 'daily'])
  })

  it('records a failure, and a person’s poll is their own interactive call', async () => {
    replies.push(started())
    const { journey } = await startPayNow(deps(), staff, { clientId, regime: 'Vat' })
    replies.push(status('Failed'))
    const r = await pollPaymentJourney(deps(), staff, journey.id, { schedule: [1000] })
    expect(r.journey.status).toBe('Failed')
    expect(calls[1]).toMatchObject({ kind: 'interactive', userId: staff.id })
  })
})
