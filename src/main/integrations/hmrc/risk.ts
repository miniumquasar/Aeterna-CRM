/**
 * Reasons a client is at risk, from what HMRC last said (07 §27.2 rows 1215
 * and 1217, §30.5 Risk; C10.16, P8.66). The analytics domain's Risk screen
 * reads them through its registry; src/main/app/cross-domain.ts registers
 * them, as it does the Companies House and authorisation reasons, so this
 * module never imports analytics and analytics never reads these tables.
 *
 *   vat_penalty_points    late-submission points at HMRC's threshold (a £200
 *                         penalty for each further late return) or one short
 *                         of it (vat_penalties.active_points, threshold)
 *   vat_late_payment      late-payment penalties still accruing
 *                         (vat_penalties.lpp_estimated_pence > 0)
 *   vat_overdue           VAT still owed after HMRC's due date
 *                         (vat_liabilities.outstanding_pence > 0, due_date
 *                         before today in London)
 *   hmrc_authorisation_lost
 *                         an authorisation the CRM held is gone at HMRC: the
 *                         client's record for the service was active and is
 *                         now removed, no connection is authorised, and the
 *                         practice did not end it itself (deauthorise() marks
 *                         the client's requests `deauthorised` when it does)
 *
 * Only the environment in use counts (sandbox data never scores a client in
 * production, nor the reverse). Each reason has points, a label and where to
 * deal with it: the client file's HMRC tab, or its references for an
 * authorisation. Amounts are HMRC's own, in whole pence; the words never
 * hold a VRN, a NINO or a period key.
 */
import { formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { LATE_SUBMISSION_PENALTY_PENCE } from '@shared/domain/hmrc/hints'
import { formatPence } from '@shared/domain/money'
import type { Db } from '../../db/connection'
import type { HmrcEnvironment } from './config'
import { currentEnvironment } from './settings'

/** Points on the Risk scale (out of 100, like RISK_POINTS) for each HMRC reason. */
export const HMRC_RISK_POINTS = {
  /** Points at HMRC's threshold: each further late return costs £200. */
  penaltyThreshold: 15,
  /** One point short of the threshold: the next late return brings the first £200. */
  penaltyNear: 8,
  latePaymentAccruing: 12,
  vatOverdue: 12,
  authorisationLost: 10
} as const

/** The codes, stable for the Risk filter and its counts. */
export const HMRC_RISK_CODES = {
  penaltyPoints: 'vat_penalty_points',
  latePayment: 'vat_late_payment',
  vatOverdue: 'vat_overdue',
  authorisationLost: 'hmrc_authorisation_lost'
} as const

export interface HmrcRiskReason {
  clientId: number
  code: string
  points: number
  label: string
  /** Where to deal with it, as the renderer's navigate() takes it. */
  target: { route: 'clientFile'; params: { clientId: number; tab: string }; label: string }
}

const hmrcTab = (clientId: number): HmrcRiskReason['target'] => ({ route: 'clientFile', params: { clientId, tab: 'hmrc' }, label: 'Open the client’s HMRC tab' })
const referencesTab = (clientId: number): HmrcRiskReason['target'] => ({ route: 'clientFile', params: { clientId, tab: 'references' }, label: 'Open the client’s references' })

const PENALTY = formatPence(LATE_SUBMISSION_PENALTY_PENCE, { whole: true })

const ids = (clientIds: readonly number[]): string => JSON.stringify(clientIds)

/** Late-submission points at or one short of HMRC's threshold. */
export function penaltyPointReasons(db: Db, environment: HmrcEnvironment, clientIds: readonly number[]): HmrcRiskReason[] {
  const rows = db
    .prepare(
      `SELECT client_id, active_points, threshold FROM vat_penalties
       WHERE environment = ? AND client_id IN (SELECT value FROM json_each(?)) AND threshold IS NOT NULL AND active_points >= threshold - 1 AND active_points > 0`
    )
    .all(environment, ids(clientIds)) as Array<{ client_id: number; active_points: number; threshold: number }>
  return rows.map((r) => {
    const at = r.active_points >= r.threshold
    return {
      clientId: r.client_id,
      code: HMRC_RISK_CODES.penaltyPoints,
      points: at ? HMRC_RISK_POINTS.penaltyThreshold : HMRC_RISK_POINTS.penaltyNear,
      label: at
        ? `${r.active_points} VAT penalty points, at HMRC’s threshold of ${r.threshold}: each late return now costs ${PENALTY}`
        : `${r.active_points} VAT penalty point${r.active_points === 1 ? '' : 's'} of ${r.threshold}: the next late return brings a ${PENALTY} penalty`,
      target: hmrcTab(r.client_id)
    }
  })
}

/** Late-payment penalties HMRC estimates are still building up. */
export function latePaymentReasons(db: Db, environment: HmrcEnvironment, clientIds: readonly number[]): HmrcRiskReason[] {
  const rows = db
    .prepare(
      `SELECT client_id, lpp_estimated_pence FROM vat_penalties
       WHERE environment = ? AND client_id IN (SELECT value FROM json_each(?)) AND lpp_estimated_pence > 0`
    )
    .all(environment, ids(clientIds)) as Array<{ client_id: number; lpp_estimated_pence: number }>
  return rows.map((r) => ({
    clientId: r.client_id,
    code: HMRC_RISK_CODES.latePayment,
    points: HMRC_RISK_POINTS.latePaymentAccruing,
    label: `VAT late-payment penalties accruing: ${formatPence(r.lpp_estimated_pence)} estimated by HMRC so far`,
    target: hmrcTab(r.client_id)
  }))
}

/** VAT still owed after HMRC's due date, one reason per client. */
export function overdueLiabilityReasons(db: Db, environment: HmrcEnvironment, clientIds: readonly number[], today: CivilDate): HmrcRiskReason[] {
  const rows = db
    .prepare(
      `SELECT client_id, count(*) AS n, sum(outstanding_pence) AS pence, min(due_date) AS oldest FROM vat_liabilities
       WHERE environment = ? AND client_id IN (SELECT value FROM json_each(?)) AND outstanding_pence > 0 AND due_date IS NOT NULL AND due_date < ?
       GROUP BY client_id`
    )
    .all(environment, ids(clientIds), today) as Array<{ client_id: number; n: number; pence: number; oldest: CivilDate }>
  return rows.map((r) => ({
    clientId: r.client_id,
    code: HMRC_RISK_CODES.vatOverdue,
    points: HMRC_RISK_POINTS.vatOverdue,
    label:
      r.n === 1
        ? `${formatPence(r.pence)} of VAT overdue at HMRC, due ${formatCivilDate(r.oldest, 'long')}`
        : `${formatPence(r.pence)} of VAT overdue at HMRC on ${r.n} charges, the oldest due ${formatCivilDate(r.oldest, 'long')}`,
    target: hmrcTab(r.client_id)
  }))
}

/** The references record each HMRC service is kept under (references' hmrcAuthorisationServiceKey). */
const SERVICE_KEYS = `CASE r.service WHEN 'MTD-VAT' THEN json_array('vat') ELSE json_array('mtd_income_tax_main', 'mtd_income_tax_supporting') END`
const SERVICE_NAMES: Readonly<Record<string, string>> = { 'MTD-VAT': 'VAT', 'MTD-IT': 'Income Tax' }

/** Authorisations HMRC has taken away: once active, now removed, none authorised, not ended by the practice. */
export function authorisationLostReasons(db: Db, environment: HmrcEnvironment, clientIds: readonly number[]): HmrcRiskReason[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT r.client_id, r.service FROM hmrc_relationships r
       WHERE r.environment = ? AND r.client_id IN (SELECT value FROM json_each(?)) AND r.state = 'not_authorised'
         AND NOT EXISTS (SELECT 1 FROM hmrc_relationships o WHERE o.environment = r.environment AND o.client_id = r.client_id AND o.service = r.service AND o.state = 'ok')
         AND EXISTS (SELECT 1 FROM agent_authorisations a WHERE a.client_id = r.client_id AND a.service IN (SELECT value FROM json_each(${SERVICE_KEYS}))
                     AND a.status = 'removed' AND a.authorised_on IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM agent_authorisations a WHERE a.client_id = r.client_id AND a.service IN (SELECT value FROM json_each(${SERVICE_KEYS}))
                         AND a.status IN ('active', 'requested', 'code_posted'))
         AND NOT EXISTS (SELECT 1 FROM hmrc_invitations i WHERE i.environment = r.environment AND i.client_id = r.client_id AND i.service = r.service
                         AND i.status = 'deauthorised' AND i.updated_at >= r.state_since)
       ORDER BY r.client_id, r.service`
    )
    .all(environment, ids(clientIds)) as Array<{ client_id: number; service: string }>
  const byClient = new Map<number, string[]>()
  for (const r of rows) byClient.set(r.client_id, [...(byClient.get(r.client_id) ?? []), SERVICE_NAMES[r.service] ?? r.service])
  return [...byClient].map(([clientId, services]) => ({
    clientId,
    code: HMRC_RISK_CODES.authorisationLost,
    points: HMRC_RISK_POINTS.authorisationLost,
    label: `HMRC no longer authorises the practice for ${services.join(' and ')}: ask the client to authorise it again`,
    target: referencesTab(clientId)
  }))
}

/** Every HMRC reason for these clients, in the environment in use, as of `now`. */
export function hmrcRiskReasons(db: Db, clientIds: readonly number[], now: Date = new Date()): HmrcRiskReason[] {
  if (!clientIds.length) return []
  const environment = currentEnvironment(db)
  return [
    ...penaltyPointReasons(db, environment, clientIds),
    ...latePaymentReasons(db, environment, clientIds),
    ...overdueLiabilityReasons(db, environment, clientIds, todayInLondon(now)),
    ...authorisationLostReasons(db, environment, clientIds)
  ]
}
