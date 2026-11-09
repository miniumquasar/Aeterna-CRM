/**
 * HMRC's risk reasons (src/main/integrations/hmrc/risk.ts; 07 §30.5, C10.16,
 * P8.66): penalty points at or near the threshold, late-payment penalties
 * accruing, VAT overdue and an authorisation lost, each with points, a label
 * and where to deal with it; a client with none gives none, and only the
 * environment in use counts. Made-up clients and rows only; nothing reaches
 * HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyHmrcRelationship } from '@main/references'
import { HMRC_RISK_CODES, HMRC_RISK_POINTS, authorisationLostReasons, hmrcRiskReasons, latePaymentReasons, overdueLiabilityReasons, penaltyPointReasons } from '@main/integrations/hmrc/risk'
import { day, NOW, practice, resetPlatform, TODAY, type Practice } from '../../analytics/helpers'

const FP = 'a'.repeat(64)
const AT = NOW.toISOString()

function penalties(p: Practice, clientId: number, v: { active: number; threshold: number | null; lppEstimated?: number; environment?: string }): void {
  p.db
    .prepare('INSERT INTO vat_penalties (environment, client_id, active_points, threshold, lpp_estimated_pence) VALUES (?, ?, ?, ?, ?)')
    .run(v.environment ?? 'sandbox', clientId, v.active, v.threshold, v.lppEstimated ?? 0)
}

function liability(p: Practice, clientId: number, v: { outstanding: number | null; due: string | null; environment?: string }): void {
  p.db
    .prepare("INSERT INTO vat_liabilities (environment, client_id, period_start, period_end, charge_type, original_pence, outstanding_pence, due_date) VALUES (?, ?, '2026-04-01', '2026-06-30', 'VAT Return Debit Charge', 100000, ?, ?)")
    .run(v.environment ?? 'sandbox', clientId, v.outstanding, v.due)
}

function relationship(p: Practice, clientId: number, state: 'ok' | 'not_authorised', service = 'MTD-VAT', environment = 'sandbox'): void {
  p.db
    .prepare('INSERT INTO hmrc_relationships (environment, client_id, service, identifier_fp, state, state_since, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(environment, clientId, service, FP, state, AT, AT, AT)
}

/** The references record active (a check found it), then removed (a later check found it gone). */
function lostOnRecord(p: Practice, clientId: number): void {
  applyHmrcRelationship(p.db, null, { kind: 'relationship', clientId, service: 'MTD-VAT', agentType: 'main', state: 'ok' }, new Date(NOW.getTime() - 30 * 86_400_000))
  applyHmrcRelationship(p.db, null, { kind: 'relationship', clientId, service: 'MTD-VAT', agentType: 'main', state: 'not_authorised' }, NOW)
}

describe('HMRC’s risk reasons', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(resetPlatform)

  it('scores penalty points at the threshold and one short of it, and nothing further below', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    const cedar = await p.client('Cedar Ltd')
    const dove = await p.client('Dove Ltd')
    penalties(p, alder, { active: 4, threshold: 4 })
    penalties(p, birch, { active: 3, threshold: 4 })
    penalties(p, cedar, { active: 2, threshold: 4 })
    penalties(p, dove, { active: 3, threshold: null })
    const reasons = penaltyPointReasons(p.db, 'sandbox', [alder, birch, cedar, dove])
    expect(reasons).toEqual([
      {
        clientId: alder,
        code: HMRC_RISK_CODES.penaltyPoints,
        points: HMRC_RISK_POINTS.penaltyThreshold,
        label: '4 VAT penalty points, at HMRC’s threshold of 4: each late return now costs £200',
        target: { route: 'clientFile', params: { clientId: alder, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' }
      },
      {
        clientId: birch,
        code: HMRC_RISK_CODES.penaltyPoints,
        points: HMRC_RISK_POINTS.penaltyNear,
        label: '3 VAT penalty points of 4: the next late return brings a £200 penalty',
        target: { route: 'clientFile', params: { clientId: birch, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' }
      }
    ])
  })

  it('scores late-payment penalties still accruing, with HMRC’s estimate', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    penalties(p, alder, { active: 0, threshold: 4, lppEstimated: 12_345 })
    penalties(p, birch, { active: 0, threshold: 4, lppEstimated: 0 })
    expect(latePaymentReasons(p.db, 'sandbox', [alder, birch])).toEqual([
      {
        clientId: alder,
        code: HMRC_RISK_CODES.latePayment,
        points: HMRC_RISK_POINTS.latePaymentAccruing,
        label: 'VAT late-payment penalties accruing: £123.45 estimated by HMRC so far',
        target: { route: 'clientFile', params: { clientId: alder, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' }
      }
    ])
  })

  it('scores VAT still owed after its due date, once per client, and nothing paid, not yet due or due today', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    const cedar = await p.client('Cedar Ltd')
    liability(p, alder, { outstanding: 50_000, due: day(-40) })
    liability(p, alder, { outstanding: 25_000, due: day(-10) })
    liability(p, alder, { outstanding: 9_999, due: day(5) })
    liability(p, birch, { outstanding: 30_000, due: day(-3) })
    liability(p, cedar, { outstanding: 0, due: day(-60) })
    liability(p, cedar, { outstanding: null, due: day(-60) })
    liability(p, cedar, { outstanding: 10_000, due: TODAY })
    liability(p, cedar, { outstanding: 10_000, due: null })
    const reasons = overdueLiabilityReasons(p.db, 'sandbox', [alder, birch, cedar], TODAY)
    expect(reasons.map((r) => [r.clientId, r.code, r.points, r.label])).toEqual([
      [alder, HMRC_RISK_CODES.vatOverdue, HMRC_RISK_POINTS.vatOverdue, '£750.00 of VAT overdue at HMRC on 2 charges, the oldest due 17 September 2026'],
      [birch, HMRC_RISK_CODES.vatOverdue, HMRC_RISK_POINTS.vatOverdue, '£300.00 of VAT overdue at HMRC, due 24 October 2026']
    ])
    expect(reasons[0].target).toEqual({ route: 'clientFile', params: { clientId: alder, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' })
  })

  it('scores an authorisation HMRC took away, but not one the practice ended, never held, or holds again', async () => {
    const alder = await p.client('Alder Ltd') // lost
    const birch = await p.client('Birch Ltd') // ended by the practice
    const cedar = await p.client('Cedar Ltd') // never active on record
    const dove = await p.client('Dove Ltd') // another connection still authorised
    for (const id of [alder, birch, dove]) lostOnRecord(p, id)
    for (const id of [alder, birch, cedar, dove]) relationship(p, id, 'not_authorised')
    p.db
      .prepare("INSERT INTO hmrc_invitations (environment, invitation_id, client_id, service, status, expires_on, created_at, updated_at) VALUES ('sandbox', 'ABC123', ?, 'MTD-VAT', 'deauthorised', ?, ?, ?)")
      .run(birch, day(10), AT, AT)
    p.db
      .prepare("INSERT INTO hmrc_connections (environment, arn, scopes, granted_at, grant_expires_at, status) VALUES ('sandbox', 'AARN1234567', 'read:vat', ?, '2028-04-27T10:00:00.000Z', 'needs_reconnect')")
      .run(AT)
    const second = (p.db.prepare('SELECT max(id) AS id FROM hmrc_connections').get() as { id: number }).id
    p.db
      .prepare("INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)")
      .run(dove, second, FP, AT)

    expect(authorisationLostReasons(p.db, 'sandbox', [alder, birch, cedar, dove])).toEqual([
      {
        clientId: alder,
        code: HMRC_RISK_CODES.authorisationLost,
        points: HMRC_RISK_POINTS.authorisationLost,
        label: 'HMRC no longer authorises the practice for VAT: ask the client to authorise it again',
        target: { route: 'clientFile', params: { clientId: alder, tab: 'references' }, label: 'Open the client’s references' }
      }
    ])
    // A new request on record takes the reason away.
    p.db.prepare("UPDATE agent_authorisations SET status = 'requested', requested_on = ? WHERE client_id = ?").run(TODAY, alder)
    expect(authorisationLostReasons(p.db, 'sandbox', [alder])).toEqual([])
  })

  it('counts only the environment in use, only the clients asked about, and gives a client with none nothing', async () => {
    const alder = await p.client('Alder Ltd')
    const birch = await p.client('Birch Ltd')
    const clear = await p.client('Clear Ltd')
    penalties(p, alder, { active: 4, threshold: 4, lppEstimated: 500 })
    liability(p, alder, { outstanding: 1_000, due: day(-1) })
    lostOnRecord(p, alder)
    relationship(p, alder, 'not_authorised')
    penalties(p, birch, { active: 5, threshold: 5, lppEstimated: 900, environment: 'production' })
    liability(p, birch, { outstanding: 1_000, due: day(-1), environment: 'production' })

    // The sandbox is in use until a partner chooses production.
    const all = hmrcRiskReasons(p.db, [alder, birch, clear], NOW)
    expect(all.map((r) => [r.clientId, r.code, r.points])).toEqual([
      [alder, HMRC_RISK_CODES.penaltyPoints, HMRC_RISK_POINTS.penaltyThreshold],
      [alder, HMRC_RISK_CODES.latePayment, HMRC_RISK_POINTS.latePaymentAccruing],
      [alder, HMRC_RISK_CODES.vatOverdue, HMRC_RISK_POINTS.vatOverdue],
      [alder, HMRC_RISK_CODES.authorisationLost, HMRC_RISK_POINTS.authorisationLost]
    ])
    expect(all.every((r) => !/\d{9}/.test(r.label))).toBe(true)
    expect(penaltyPointReasons(p.db, 'production', [alder, birch]).map((r) => r.clientId)).toEqual([birch])
    expect(hmrcRiskReasons(p.db, [birch, clear], NOW)).toEqual([])
    expect(hmrcRiskReasons(p.db, [clear], NOW)).toEqual([])
    expect(hmrcRiskReasons(p.db, [], NOW)).toEqual([])
  })
})
