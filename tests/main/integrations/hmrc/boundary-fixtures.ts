/**
 * The made-up practice the HMRC boundary test (boundary.test.ts) and the HMRC
 * channels' client-scoping fixtures (tests/main/access/hmrc.test.ts, P8.42c)
 * share: the licence and its HMRC block, the values HMRC holds that must
 * never come back (PLANTED), a stand-in for HMRC whose every answer is full
 * of them, and the records a channel needs to have something to show. Made-up
 * data only; nothing here reaches HMRC or the network.
 */
import type { Db } from '@main/db/connection'
import { SEALED } from '@main/records/clients'
import { encryptField } from '@main/security/field-crypto'
import { confirmHmrcIdentity, vatFingerprint } from '@main/integrations/hmrc'
import { previewHmrcUpdates } from '@main/integrations/hmrc/preview'
import { VAT_AGENT_DECLARATION_VERSION } from '@main/integrations/hmrc/vat-return'
import { closeRun, noTotals, openRun, writeClientResult } from '@main/integrations/hmrc/sync/ledger'
import { raiseIssue } from '@main/access/issues'
import { heldIssueKey } from '@main/records/compliance'
import type { HmrcRequest } from '@main/integrations/hmrc/oauth/authorize'
import { actorFor } from '../../../helpers/db'
import { issueHmrcSecret } from '../../../../tools/licence-generator/issue'
import { vendor } from '../../licence/helpers'

/**
 * The practice's licence, made up: a key from the licence helpers' stand-in
 * for Bitopi, and the HMRC block delivered with it (OD-32 (a), C7.1a), signed
 * with the same stand-in key, whose public key the handlers are given as the
 * keys they trust (HmrcHandlerWiring.trustedKeys).
 */
export const SIGNER = vendor()
export const LICENCE_KEY = SIGNER.key({ serial: 7101, issuedOn: '2026-11-02' })
export const LICENCE_SECRET = 'planted-licence-block-secret-4d7a19e0b6'
export const LICENCE_BLOCK = issueHmrcSecret({ privateKey: SIGNER.privateKey, licenceKey: LICENCE_KEY, generation: 1, issuedOn: '2026-11-02', secret: LICENCE_SECRET })

/** What HMRC holds for the practice, made up, and long enough that one can't turn up by chance. */
export const PLANTED = {
  sandboxSecret: 'planted-sandbox-secret-5b1e9c0d7a',
  productionSecret: 'planted-production-secret-2f84ae61c3',
  accessToken: 'planted-access-token-91d0c7e4b2',
  refreshToken: 'planted-refresh-token-6ac3f05d18',
  hmrcAccessToken: 'planted-hmrc-body-access-token-0e7d42a9f5',
  hmrcRefreshToken: 'planted-hmrc-body-refresh-token-c18b6d3e70',
  periodKey: '#P3K',
  /** The secret inside the HMRC block, and the block's own text: neither may come back either. */
  licenceSecret: LICENCE_SECRET,
  licenceBlock: LICENCE_BLOCK
}
export const SECRETS = Object.entries(PLANTED)

/** A made-up authorisation request id, in HMRC's shape. */
export const INVITATION = 'CS5AK7O8FPC43'

/**
 * The business name HMRC's stand-in returns for the VAT number, made up. Check a UK VAT number is where the name
 * comes from (OD-78: `/information` has none), so the name the identity confirmation shows is the check's.
 */
export const BUSINESS_NAME = 'Alder Boundary Ltd'

/** A made-up Pay now journey id, in HMRC's shape (a version 4 UUID). */
export const JOURNEY = '2d8f6c1a-4b7e-4c3d-9a5f-0e1b2c3d4e5f'

/**
 * A stand-in for HMRC that answers every call with success and a body full of
 * what must not come back: tokens, a client secret and period keys, in the
 * shapes HMRC's token endpoint and VAT API use, plus a test user's fields so
 * the sandbox tools have something to read.
 */
export const LEAKY_BODY = JSON.stringify({
  access_token: PLANTED.hmrcAccessToken,
  refresh_token: PLANTED.hmrcRefreshToken,
  token_type: 'bearer',
  expires_in: 14400,
  scope: 'read:vat write:vat hello',
  client_secret: PLANTED.sandboxSecret,
  periodKey: PLANTED.periodKey,
  obligations: [{ periodKey: PLANTED.periodKey, start: '2026-01-01', end: '2026-03-31', due: '2026-05-07', status: 'O' }],
  message: 'Hello User',
  userId: '945350439195',
  password: 'bLohysg8utsa',
  userFullName: 'Ida Walsh',
  emailAddress: 'ida.walsh@example.com',
  organisationDetails: { name: 'Company ABF123', address: { line1: '1 Abbey Road', postcode: 'TS1 1AA' } },
  vrn: '666119668',
  services: [{ key: 'mtd-vat', name: 'MTD VAT', allowedUserTypes: ['organisation'] }],
  code: 'OK',
  errors: [{ code: 'NOTE', message: `period ${PLANTED.periodKey}` }],
  // An authorisation request, so the hmrcAgent channels have one to read (HMRC's Agent Authorisation 2.0 shape).
  _links: { self: { href: `/agents/XARN1234567/invitations/${INVITATION}` } },
  service: ['MTD-VAT'],
  status: 'Pending',
  agentType: 'main',
  clientActionUrl: 'https://test-www.tax.service.gov.uk/agent-client-relationships/appoint-someone-to-deal-with-HMRC-for-you/12345678/agent-1/vat',
  expiresOn: '2026-11-23T00:00:00.00',
  created: '2026-11-02T10:00:00.000',
  // Check a UK VAT number's answer, so hmrcVat.checkNumber has a business to compare (P8.42).
  target: { vatNumber: '101747696', name: BUSINESS_NAME, address: { line1: '1 Abbey Road', postcode: 'TS1 1AA', countryCode: 'GB' } },
  processingDate: '2026-11-02T10:00:00Z',
  // Initiate payment's start and status answers, so the hmrcPay channels have a journey (HMRC's page is the one Pay now may open).
  clientJourneyId: JOURNEY,
  redirectURL: `https://tax.gov.uk/payments/start/${JOURNEY}`,
  taxRegime: 'Vat',
  amountInPence: 0,
  paymentStatus: 'InProgress'
})
export const sentBodies: string[] = []
export const leakyHmrc: HmrcRequest = async (_url, init) => {
  sentBodies.push(String((init as { body?: unknown } | undefined)?.body ?? ''))
  // A Location on every answer, as HMRC gives a new authorisation request's.
  return { status: 200, headers: new Headers({ 'Content-Type': 'application/json', Location: `/agents/XARN1234567/invitations/${INVITATION}` }), text: async () => LEAKY_BODY }
}

/** A VAT client's known facts, made up. */
export const VAT_FACTS = { service: 'MTD-VAT', vrn: '101747696', vatRegistrationDate: '2007-05-18' } as const

/**
 * A VAT client: the VAT number on the record and one open, ended period
 * (with the planted period key, which must never come back). Returns the
 * period's id; called again for the same client, the same period.
 */
export function vatPeriod(db: Db, clientId: number): number {
  db.prepare('UPDATE clients SET vat_number = ? WHERE id = ?').run(VAT_FACTS.vrn, clientId)
  db.prepare(
    `INSERT OR IGNORE INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key)
     VALUES ('sandbox', ?, '2026-01-01', '2026-03-31', '2026-05-07', 'open', ?)`
  ).run(clientId, PLANTED.periodKey)
  return (db.prepare("SELECT id FROM vat_obligations WHERE client_id = ? AND environment = 'sandbox' AND period_key = ?").get(clientId, PLANTED.periodKey) as { id: number }).id
}

/** A made-up National Insurance number, which no Income Tax answer may carry. */
export const ITSA_NINO = 'TC663795B'

/**
 * An Income Tax client the practice is the main agent for, as the Income Tax
 * sync stores it (made up): the NINO on the record (sealed), an MTD-IT
 * relationship under the connection, this year's status, the tax return
 * obligation, an in-year estimate, the account's balance and the penalties.
 * Called again for the same client, nothing more is added.
 */
export function incomeTax(db: Db, clientId: number, connectionId: number): void {
  const seen = '2026-11-01T09:00:00.000Z'
  db.prepare('UPDATE clients SET nino_enc = ? WHERE id = ?').run(encryptField(ITSA_NINO, SEALED.clientNino), clientId)
  db.prepare(
    `INSERT OR IGNORE INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since)
     VALUES ('sandbox', ?, 'MTD-IT', ?, ?, 'main', 'ok', ?)`
  ).run(clientId, connectionId, 'c'.repeat(64), seen)
  db.prepare(`INSERT OR IGNORE INTO itsa_status (environment, client_id, tax_year, status, first_seen_at, last_seen_at) VALUES ('sandbox', ?, '2026-27', 'mtd_voluntary', ?, ?)`).run(clientId, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO itsa_obligations (environment, client_id, kind, tax_year, period_start, period_end, due_date, status, first_seen_at, last_seen_at)
     VALUES ('sandbox', ?, 'tax_return', '2026-27', '2026-04-06', '2027-04-05', '2028-01-31', 'open', ?, ?)`
  ).run(clientId, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO itsa_calculations (environment, client_id, calculation_id, calculation_type, tax_year, requested_by, calculated_at, outcome, first_seen_at, last_seen_at)
     VALUES ('sandbox', ?, ?, 'in_year', '2026-27', 'customer', '2026-10-20T09:00:00Z', 'processed', ?, ?)`
  ).run(clientId, `${String(clientId).padStart(8, '0')}`, seen, seen)
  db.prepare(
    `INSERT OR IGNORE INTO sa_account_snapshots (environment, client_id, part, summary, details, retrieved_at, changed_at)
     VALUES ('sandbox', ?, 'balance_and_transactions', ?, '[]', ?, ?)`
  ).run(clientId, JSON.stringify({ totalBalancePence: 150_000, nextPaymentsOnAccount: [{ taxYear: '2026-27', description: 'ITSA- POA 1', dueOn: '2027-01-31', outstandingPence: 75_000 }] }), seen, seen)
  db.prepare(`INSERT OR IGNORE INTO sa_penalties (environment, client_id, active_points, threshold, first_seen_at, last_seen_at) VALUES ('sandbox', ?, 1, 4, ?, ?)`).run(clientId, seen, seen)
}

/** A return for the client's period, with the client's approval and the declaration ticked. */
export const vatReturnInput = (clientId: number, obligationId: number, connectionId: number) => ({
  clientId,
  obligationId,
  connectionId,
  boxes: { box1: 10_000, box2: 0, box3: 10_000, box4: 2_000, box5: 8_000, box6: 50_000, box7: 10_000, box8: 0, box9: 0 },
  approval: { approvedOn: '2026-10-30', method: 'Email' },
  declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION }
})

/** A Pay now journey started for the client and not yet settled at HMRC; the one Pay now started, if it has. */
export function payJourney(db: Db, clientId: number, at: Date): number {
  const when = at.toISOString()
  db.prepare(
    `INSERT OR IGNORE INTO hmrc_payment_journeys (environment, client_id, regime, reference_kind, amount_pence, journey_id, status, started_by, started_at, updated_at)
     VALUES ('sandbox', ?, 'Vat', 'vrn', 0, ?, 'InProgress', ?, ?, ?)`
  ).run(clientId, JOURNEY, actorFor('partner').id, when, when)
  return (db.prepare("SELECT id FROM hmrc_payment_journeys WHERE environment = 'sandbox' AND journey_id = ?").get(JOURNEY) as { id: number }).id
}

/**
 * HMRC's side of the client's identity: a VAT relationship for its number,
 * its authorisation `ok` (the confirmation is offered only then, P8.62k),
 * and the business name HMRC returned (P8.62a).
 */
export function identityShown(db: Db, clientId: number, at: Date): { clientId: number; businessName: string } {
  vatPeriod(db, clientId)
  const fp = vatFingerprint(VAT_FACTS.vrn)
  const when = at.toISOString()
  if (!db.prepare("SELECT 1 FROM hmrc_relationships WHERE environment = 'sandbox' AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ?").get(clientId, fp)) {
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
       VALUES ('sandbox', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
    ).run(clientId, fp, when, when, when)
  }
  // An earlier channel's authorisation check may have left another state: the identity is confirmed on an accepted authorisation.
  db.prepare("UPDATE hmrc_relationships SET state = 'ok', state_since = ?, updated_at = ? WHERE environment = 'sandbox' AND client_id = ? AND service = 'MTD-VAT' AND identifier_fp = ? AND state <> 'ok'").run(
    when,
    when,
    clientId,
    fp
  )
  db.prepare(
    `INSERT OR IGNORE INTO vat_customer_info (environment, client_id, effective_registration_date, business_name, first_seen_at, last_seen_at) VALUES ('sandbox', ?, NULL, ?, ?, ?)`
  ).run(clientId, BUSINESS_NAME, when, when)
  return { clientId, businessName: BUSINESS_NAME }
}

/** The identity confirmed by a partner, and the first of HMRC's suggestions a person may apply, as the screen would send it back. */
export function suggestionShown(db: Db, clientId: number, at: Date): { clientId: number; id: string; value: string | number | null } {
  identityShown(db, clientId, at)
  confirmHmrcIdentity(db, actorFor('partner'), { environment: 'sandbox', clientId, now: at })
  const s = previewHmrcUpdates(db, actorFor('partner'), { environment: 'sandbox', clientId, now: at }).suggestions.find((x) => x.action !== null)
  if (!s) throw new Error('HMRC’s stand-in record suggests nothing to apply.')
  return { clientId, id: s.id, value: s.value }
}

const DAY_MS = 86_400_000

/**
 * Shadow looks for a client (P8.63b): `looks` of them, a day apart, the first
 * 15 days ago, each with one difference unless `clean`. Returns the last
 * look's result id.
 */
export function shadowLooks(db: Db, clientId: number, at: Date, o: { looks?: number; clean?: boolean } = {}): number {
  const looks = o.looks ?? 1
  let resultId = 0
  for (let i = 0; i < looks; i++) {
    const when = new Date(at.getTime() - (15 - i) * DAY_MS)
    const run = openRun(db, { environment: 'sandbox', trigger: 'daily', pcName: 'BOUNDARY-PC', appVersion: '1.0.0', now: when })
    if (!run) throw new Error('A look was already running.')
    writeClientResult(db, {
      runId: run.runId,
      environment: 'sandbox',
      clientId,
      service: 'MTD-VAT',
      outcome: 'shadow',
      calls: 1,
      obligationsSeen: 1,
      diff: o.clean
        ? []
        : [{ kind: 'vat_return', periodEnd: '2026-03-31', change: 'closed', dueBefore: '2026-05-07', dueAfter: '2026-05-07', statusBefore: 'open', statusAfter: 'filed' }]
    })
    closeRun(db, run.runId, { outcome: 'shadow', totals: { ...noTotals(), clientsDue: 1, clientsDone: 1 } }, when)
    resultId = (db.prepare('SELECT id FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?').get(run.runId, clientId) as { id: number }).id
  }
  return resultId
}

/** A change to one of the client's deadlines the per-client breaker held for a partner (P8.63b). */
export function heldChange(db: Db, clientId: number, at: Date): { clientId: number } {
  raiseIssue(
    db,
    {
      dedupeKey: heldIssueKey(clientId, 1),
      source: 'hmrc',
      kind: 'hmrc_change_held',
      title: 'A change to this deadline is held for a partner to accept or reject.',
      detail: 'VAT return to 31 March 2026: closed as received. Held because it closes old periods.',
      clientId,
      entity: 'deadline',
      entityId: 1
    },
    at
  )
  return { clientId }
}

