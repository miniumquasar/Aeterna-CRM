/**
 * The VAT return submit flow (P8.41; 07 §28, §30.3, §30.7; OD-51, OD-36).
 * A fake HTTP layer plays HMRC's VAT (MTD) 1.0 answers (shapes after HMRC's
 * OpenAPI file, every identifier made up) through the real HmrcClient, on a
 * migrated test database with made-up clients. Nothing reaches HMRC.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { REAUTH_REQUIRED_FIELD } from '@shared/contracts/auth'
import { clearAllReauth, grantReauth, type ReauthContext } from '../../../../src/main/auth/reauth'
import type { Db } from '../../../../src/main/db/connection'
import { raiseIssue } from '../../../../src/main/access/issues'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import { RECEIPT_MISSING_KIND, receiptMissingIssueKey } from '../../../../src/main/integrations/hmrc/sync/service'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcRequestInit, HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import {
  BLOCKED_MESSAGE,
  NOT_RETURNED,
  VAT_AGENT_DECLARATION,
  VAT_AGENT_DECLARATION_VERSION,
  checkUnsettledReturns,
  filingGraceEnds,
  listVatReturns,
  markSendingReturnsUnknown,
  submissionBlock,
  submitVatReturn,
  type SubmitVatReturnInput,
  type VatReturnDeps
} from '../../../../src/main/integrations/hmrc/vat-return'
import { NOW, TODAY, manager, partner, practice, staff, type Practice } from '../../compliance/helpers'

const VRN = '101747696'
const KEY = '26C3'
const ARN = 'AARN9999999'
const RECEIPT = { processingDate: '2026-10-27T10:00:05.000Z', formBundleNumber: '256660290587', paymentIndicator: 'BANK', chargeRefNumber: 'aCxFaNx0FZsCvyWF' }

const BOXES: VatReturnBoxes = { box1: 125_000, box2: 0, box3: 125_000, box4: 50_000, box5: 75_000, box6: 600_000, box7: 250_000, box8: 0, box9: 0 }
const HMRC_BOXES = {
  vatDueSales: 1250,
  vatDueAcquisitions: 0,
  totalVatDue: 1250,
  vatReclaimedCurrPeriod: 500,
  netVatDue: 750,
  totalValueSalesExVAT: 6000,
  totalValuePurchasesExVAT: 2500,
  totalValueGoodsSuppliedExVAT: 0,
  totalAcquisitionsExVAT: 0
}

type PostMode = 'accept' | 'timeout-after-accept' | 'duplicate' | 'insolvent' | 'server-error' | 'no-receipt'

interface Sent {
  url: string
  init: HmrcRequestInit
  /** The return rows as they stood when the request left. */
  rowsThen: Array<{ state: string }>
}

let p: Practice
let db: Db
let clock: number
let sent: Sent[]
let postMode: PostMode
/** What the fake HMRC holds for the period. */
let hmrc: { fulfilled: boolean; held: Record<string, number> | null }
let clientId: number
let obligationId: number
let connectionId: number
let documentsRoot: string
let ctx: ReauthContext

const now = (): Date => new Date(clock)
const posts = (): Sent[] => sent.filter((s) => s.init.method === 'POST')
const rows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM vat_returns ORDER BY id').all() as Array<Record<string, unknown>>

const json = (status: number, body?: unknown): HmrcResponse => {
  const text = body === undefined ? '' : JSON.stringify(body)
  return { status, headers: new Headers({ 'X-CorrelationId': `corr-${sent.length}` }), text: async () => text }
}

const request: HmrcRequest = async (url, init) => {
  sent.push({ url, init, rowsThen: db.prepare('SELECT state FROM vat_returns ORDER BY id').all() as Array<{ state: string }> })
  clock += 50
  const path = new URL(url).pathname
  if (init.method === 'POST' && path.endsWith('/returns')) {
    if (postMode === 'accept') {
      hmrc = { fulfilled: true, held: HMRC_BOXES }
      return json(201, RECEIPT)
    }
    if (postMode === 'timeout-after-accept') {
      hmrc = { fulfilled: true, held: HMRC_BOXES }
      const e = new Error('The operation timed out.')
      e.name = 'TimeoutError'
      throw e
    }
    if (postMode === 'no-receipt') {
      hmrc = { fulfilled: true, held: HMRC_BOXES }
      return json(201, {})
    }
    if (postMode === 'duplicate') return json(403, { code: 'DUPLICATE_SUBMISSION', message: 'The VAT return was already submitted for the given period.' })
    if (postMode === 'insolvent') return json(403, { code: 'RULE_INSOLVENT_TRADER', message: 'The client is an insolvent trader.' })
    return json(500, { code: 'SERVER_ERROR', message: 'Internal server error' })
  }
  if (init.method === 'GET' && path.endsWith('/obligations')) {
    return json(200, { obligations: [{ periodKey: KEY, start: '2026-07-01', end: '2026-09-30', due: '2026-11-07', status: hmrc.fulfilled ? 'F' : 'O', ...(hmrc.fulfilled ? { received: TODAY } : {}) }] })
  }
  if (init.method === 'GET' && path.includes('/returns/')) return hmrc.held ? json(200, { periodKey: KEY, ...hmrc.held }) : json(404, { code: 'NOT_FOUND', message: 'Not found' })
  return json(404, { code: 'MATCHING_RESOURCE_NOT_FOUND', message: 'Not found' })
}

const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({
  method: i.method,
  environment: i.environment,
  headers: { 'Gov-Client-Connection-Method': i.method, 'Gov-Vendor-Version': 'aeterna-crm=1.0.0' },
  omissions: [],
  blocked: false,
  blockedBy: []
})

function deps(over: Partial<VatReturnDeps> = {}, onDb: Db = db): VatReturnDeps {
  const client = new HmrcClient({
    db,
    environment: 'sandbox',
    userTokens: { accessToken: async (id) => `user-${id}`, forget: () => undefined },
    applicationTokens: { get: async () => ({ accessToken: 'app' }), forget: () => undefined },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request,
    now,
    sleep: async (ms) => void (clock += ms),
    random: () => 0,
    deprecationNotice: () => undefined
  })
  return { db: onDb, hmrc: client, environment: 'sandbox', now, documentsRoot, ...over }
}

const input = (over: Partial<SubmitVatReturnInput> = {}): SubmitVatReturnInput => ({
  connectionId,
  clientId,
  obligationId,
  boxes: BOXES,
  approval: { approvedOn: '2026-10-26', method: 'Email' },
  declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION },
  ...over
})

const addObligation = (start: string, end: string, due: string, key: string, status = 'open'): number =>
  Number(
    db
      .prepare("INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key) VALUES ('sandbox', ?, ?, ?, ?, ?, ?)")
      .run(clientId, start, end, due, status, key).lastInsertRowid
  )

/** The deadline for the period ended 30 Sep 2026 and the submission log. */
const vatDeadline = (): { id: number; status: string; reference: string | null } =>
  db.prepare("SELECT id, status, reference FROM deadlines WHERE client_id = ? AND kind = 'vat_return' AND period_end = '2026-09-30'").get(clientId) as never
const logRows = (): Array<{ reference: string | null; notes: string | null; amount_pence: number | null }> =>
  db.prepare('SELECT reference, notes, amount_pence FROM hmrc_submission_log WHERE client_id = ?').all(clientId) as never

async function refusedWith(promise: Promise<unknown>): Promise<{ code: string; message: string; field?: string }> {
  try {
    await promise
  } catch (err) {
    return err as { code: string; message: string; field?: string }
  }
  throw new Error('Expected a refusal')
}

beforeEach(async () => {
  p = practice()
  db = p.db
  clock = NOW.getTime()
  sent = []
  postMode = 'accept'
  hmrc = { fulfilled: false, held: null }
  clientId = await p.client('Alder Bakeries Ltd', { yearEnd: { month: 3, day: 31 }, vatStagger: '1', vatNumber: VRN, assignedToId: staff.id }, ['vat'])
  obligationId = addObligation('2026-07-01', '2026-09-30', '2026-11-07', KEY)
  connectionId = saveConnection(db, { environment: 'sandbox', arn: ARN, scopes: ['read:vat', 'write:vat'], refreshToken: 'rt-made-up', grantedAt: NOW, connectedBy: partner.id }).id
  documentsRoot = mkdtempSync(join(tmpdir(), 'aeterna-vat-receipts-'))
  ctx = { session: { id: 'session-1' }, now }
  grantReauth('session-1', NOW)
})

afterEach(() => {
  clearAllReauth()
  rmSync(documentsRoot, { recursive: true, force: true })
})

describe('filing a VAT return', () => {
  it('commits the sending row before the POST, sends finalised: true, then records the receipt, files the deadline and keeps the receipt on the client file', async () => {
    expect(vatDeadline().status).toBe('open')
    const r = await submitVatReturn(deps(), manager, ctx, input({ approval: { approvedOn: '2026-10-26', method: 'Email' } }))

    expect(posts()).toHaveLength(1)
    expect(posts()[0].rowsThen).toEqual([{ state: 'sending' }])
    const body = JSON.parse(posts()[0].init.body ?? 'null') as Record<string, unknown>
    expect(body).toEqual({ periodKey: KEY, ...HMRC_BOXES, finalised: true })

    expect(r.state).toBe('accepted')
    expect(r.vatReturn).toMatchObject({
      state: 'accepted',
      boxes: BOXES,
      payloadSha256: createHash('sha256').update(posts()[0].init.body ?? '').digest('hex'),
      declarationVersion: VAT_AGENT_DECLARATION_VERSION,
      confirmedBy: manager.id,
      confirmedAt: NOW.toISOString(),
      clientApprovedOn: '2026-10-26',
      clientApprovalMethod: 'Email',
      processedAt: RECEIPT.processingDate,
      formBundleNumber: RECEIPT.formBundleNumber,
      paymentIndicator: 'BANK',
      chargeRefNumber: RECEIPT.chargeRefNumber,
      refusalCode: null,
      deadlineId: vatDeadline().id
    })
    expect(r.deadlineNote).toContain('is marked filed')
    expect(vatDeadline()).toMatchObject({ status: 'filed', reference: RECEIPT.formBundleNumber })
    expect(logRows()).toEqual([{ reference: RECEIPT.formBundleNumber, notes: 'Filed through the HMRC API.', amount_pence: 75_000 }])

    const doc = db.prepare('SELECT id, file_name, rel_path, category, added_by FROM documents WHERE id = ?').get(r.receiptDocumentId) as { file_name: string; rel_path: string; category: string; added_by: number }
    expect(doc).toMatchObject({ file_name: 'VAT return receipt 2026-09-30.txt', category: 'vat', added_by: manager.id })
    const text = readFileSync(join(documentsRoot, doc.rel_path), 'utf8')
    expect(text).toContain(`Form bundle number: ${RECEIPT.formBundleNumber}`)
    expect(text).toContain('How to pay: Bank payment')
    expect(text).toContain(VAT_AGENT_DECLARATION)
    expect(text).not.toContain(VRN)
    expect(text).not.toContain(KEY)
    // The period key never leaves: not in the result, the row or the audit log.
    expect(JSON.stringify(r)).not.toContain(KEY)
    expect(JSON.stringify(rows())).not.toContain(KEY)
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_log').all())).not.toContain(KEY)
  })

  it('a POST that times out after HMRC accepted: unknown, no second POST, a resubmission refused, then the next read shows it fulfilled and settles it', async () => {
    postMode = 'timeout-after-accept'
    const r = await submitVatReturn(deps(), manager, ctx, input())
    expect(r.state).toBe('unknown')
    expect(r.message).toBe('We didn’t hear back from HMRC. We’re checking whether the return arrived.')
    expect(posts()).toHaveLength(1)
    expect(rows().map((x) => x.state)).toEqual(['unknown'])
    expect(vatDeadline().status).toBe('open')

    const again = await refusedWith(submitVatReturn(deps(), partner, ctx, input()))
    expect(again).toMatchObject({ code: 'conflict', message: BLOCKED_MESSAGE })
    expect(posts()).toHaveLength(1)
    expect(rows()).toHaveLength(1)

    const check = await checkUnsettledReturns(deps(), manager, { connectionId, obligationId })
    expect(check.hmrcStatus).toBe('fulfilled')
    expect(check.settled).toHaveLength(1)
    expect(check.settled[0]).toMatchObject({ state: 'accepted', formBundleNumber: null, chargeRefNumber: null, processedAt: null })
    expect(check.block).toMatchObject({ blocked: false })
    expect(posts()).toHaveLength(1)
    expect(db.prepare('SELECT status, received_on FROM vat_obligations WHERE id = ?').get(obligationId)).toEqual({ status: 'fulfilled', received_on: TODAY })
    expect(vatDeadline().status).toBe('filed')
    expect(logRows()[0]).toMatchObject({ reference: null, notes: 'Filed through the HMRC API. The form bundle number was not returned by HMRC.' })

    const afterCheck = await refusedWith(submitVatReturn(deps(), partner, ctx, input({ override: true })))
    expect(afterCheck.message).toBe('HMRC already shows the return for this period as received.')
    expect(posts()).toHaveLength(1)
  })

  it('a crash between the 201 and the local write leaves the row sending, and start-up makes it unknown, never a silent loss', async () => {
    let crash = true
    const crashing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            if (crash && posts().length > 0 && sql.includes('UPDATE vat_returns SET state = @state')) throw new Error('The app stopped.')
            return target.prepare(sql)
          }
        }
        const v = (target as unknown as Record<PropertyKey, unknown>)[prop]
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      }
    }) as Db
    await expect(submitVatReturn(deps({}, crashing), manager, ctx, input())).rejects.toThrow('The app stopped.')
    crash = false
    expect(posts()).toHaveLength(1)
    expect(rows().map((x) => x.state)).toEqual(['sending'])

    expect(markSendingReturnsUnknown(db, now())).toBe(1)
    expect(rows().map((x) => x.state)).toEqual(['unknown'])
    expect(markSendingReturnsUnknown(db, now())).toBe(0)
    expect((await refusedWith(submitVatReturn(deps(), manager, ctx, input()))).message).toBe(BLOCKED_MESSAGE)
    expect(posts()).toHaveLength(1)
  })

  it('records HMRC’s refusal with its code and lets the period be filed again; a 5xx or a 201 with no receipt is unknown', async () => {
    postMode = 'insolvent'
    const refused = await submitVatReturn(deps(), manager, ctx, input())
    expect(refused.state).toBe('refused')
    expect(refused.vatReturn).toMatchObject({ state: 'refused', refusalCode: 'RULE_INSOLVENT_TRADER', formBundleNumber: null })
    expect(submissionBlock(db, obligationId, now())).toMatchObject({ blocked: false, reason: 'none' })

    postMode = 'server-error'
    const unknown = await submitVatReturn(deps(), manager, ctx, input())
    expect(unknown.state).toBe('unknown')
    expect(posts()).toHaveLength(2)

    const other = addObligation('2026-04-01', '2026-06-30', '2026-08-07', '26C2')
    postMode = 'no-receipt'
    const noReceipt = await submitVatReturn(deps(), manager, ctx, input({ obligationId: other }))
    expect(noReceipt.state).toBe('unknown')
    expect(rows().map((x) => [x.obligation_id, x.state])).toEqual([
      [obligationId, 'refused'],
      [obligationId, 'unknown'],
      [other, 'unknown']
    ])
  })

  it('reads DUPLICATE_SUBMISSION as already filed, the form bundle number and charge reference not returned by HMRC', async () => {
    postMode = 'duplicate'
    hmrc = { fulfilled: false, held: HMRC_BOXES }
    const r = await submitVatReturn(deps(), manager, ctx, input())
    expect(r.state).toBe('accepted')
    expect(r.vatReturn).toMatchObject({ state: 'accepted', formBundleNumber: null, chargeRefNumber: null, refusalCode: null })
    expect(r.message).toContain(`The form bundle number and charge reference were ${NOT_RETURNED}.`)
    expect(r.heldBoxes).toEqual(BOXES)
    expect(vatDeadline().status).toBe('filed')
    const doc = db.prepare('SELECT rel_path FROM documents WHERE id = ?').get(r.receiptDocumentId) as { rel_path: string }
    expect(readFileSync(join(documentsRoot, doc.rel_path), 'utf8')).toContain(`Form bundle number: ${NOT_RETURNED}`)
    expect(posts()).toHaveLength(1)
  })
})

describe('a missing receipt’s issue (07 §28, P8.65p)', () => {
  /** Raises the issue the look would raise after a restore, for one period of the client. */
  const raiseMissing = (periodEnd: string): string => {
    const key = receiptMissingIssueKey(clientId, periodEnd)
    raiseIssue(db, { dedupeKey: key, source: 'hmrc', kind: RECEIPT_MISSING_KIND, severity: 'warning', title: `A return for the period ending ${periodEnd} has no receipt here.`, clientId, entity: 'client', entityId: clientId }, now())
    return key
  }
  const status = (key: string): string => (db.prepare('SELECT status FROM data_issues WHERE dedupe_key = ?').get(key) as { status: string }).status

  it('is resolved the moment HMRC accepts the return for its period; another period’s stays open', async () => {
    const mine = raiseMissing('2026-09-30')
    const other = raiseMissing('2026-06-30')
    const r = await submitVatReturn(deps(), manager, ctx, input())
    expect(r.state).toBe('accepted')
    expect(status(mine)).toBe('resolved')
    expect(status(other)).toBe('open')
  })

  it('stays open when HMRC refuses the return or its outcome is unknown', async () => {
    const mine = raiseMissing('2026-09-30')
    postMode = 'insolvent'
    expect((await submitVatReturn(deps(), manager, ctx, input())).state).toBe('refused')
    expect(status(mine)).toBe('open')
    postMode = 'server-error'
    expect((await submitVatReturn(deps(), manager, ctx, input())).state).toBe('unknown')
    expect(status(mine)).toBe('open')
  })

  it('is resolved by the recovery that finds HMRC holds the boxes sent, and by a duplicate read as filed', async () => {
    const mine = raiseMissing('2026-09-30')
    postMode = 'timeout-after-accept'
    expect((await submitVatReturn(deps(), manager, ctx, input())).state).toBe('unknown')
    expect(status(mine)).toBe('open')
    const check = await checkUnsettledReturns(deps(), manager, { connectionId, obligationId })
    expect(check.settled).toHaveLength(1)
    expect(status(mine)).toBe('resolved')

    const second = addObligation('2026-04-01', '2026-06-30', '2026-08-07', '26C2')
    const earlier = raiseMissing('2026-06-30')
    postMode = 'duplicate'
    hmrc = { fulfilled: false, held: HMRC_BOXES }
    expect((await submitVatReturn(deps(), manager, ctx, input({ obligationId: second }))).state).toBe('accepted')
    expect(status(earlier)).toBe('resolved')
  })
})

describe('the checks before anything is written or sent', () => {
  it('refuses staff, a missing re-entry of the password, an unended period, broken boxes, a missing or future approval and an unticked or old declaration', async () => {
    const f = deps()
    expect((await refusedWith(submitVatReturn(f, staff, ctx, input()))).code).toBe('forbidden')
    expect(await refusedWith(submitVatReturn(f, manager, { session: { id: 'other-session' }, now }, input()))).toMatchObject({ code: 'forbidden', field: REAUTH_REQUIRED_FIELD })
    const running = addObligation('2026-10-01', TODAY, '2026-12-07', '26C4')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ obligationId: running })))).message).toContain('its return can be sent from the day after')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ boxes: { ...BOXES, box3: 1 } })))).field).toBe('box3')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ approval: undefined as never })))).field).toBe('approval')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ approval: { approvedOn: '2026-10-28', method: 'Email' } })))).field).toBe('approval.approvedOn')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ approval: { approvedOn: '2026-10-26', method: '  ' } })))).field).toBe('approval.method')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ approval: { approvedOn: '2026-10-26', method: 'Email', documentId: 999 } })))).field).toBe('approval.documentId')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ declaration: { confirmed: false, version: VAT_AGENT_DECLARATION_VERSION } })))).field).toBe('declaration')
    expect((await refusedWith(submitVatReturn(f, manager, ctx, input({ declaration: { confirmed: true, version: 'vat-agent-0' } })))).code).toBe('conflict')
    expect(sent).toHaveLength(0)
    expect(rows()).toHaveLength(0)
  })
})

describe('the block on a sending or unknown return', () => {
  it('lifts once the period is still open after the filing grace, with bank holidays counted', () => {
    // Tuesday 27 Oct: the second working day after is Thursday 29 Oct; a bank holiday on the Wednesday makes it Friday.
    expect(filingGraceEnds('2026-10-27')).toBe('2026-10-29')
    expect(filingGraceEnds('2026-10-30')).toBe('2026-11-03')
    expect(filingGraceEnds('2026-10-27', (d) => d === '2026-10-28')).toBe('2026-10-30')
    db.prepare(
      `INSERT INTO vat_returns (environment, client_id, obligation_id, box1_pence, box2_pence, box3_pence, box4_pence, box5_pence, box6_pence, box7_pence, box8_pence, box9_pence,
         payload_sha256, declaration_version, confirmed_by, confirmed_at, client_approved_on, client_approval_method, state, created_at, updated_at)
       VALUES ('sandbox', ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, '2026-10-26', 'Email', 'unknown', ?, ?)`
    ).run(clientId, obligationId, 'a'.repeat(64), VAT_AGENT_DECLARATION_VERSION, manager.id, NOW.toISOString(), NOW.toISOString(), NOW.toISOString())
    expect(submissionBlock(db, obligationId, new Date('2026-10-29T22:00:00Z'))).toMatchObject({ blocked: true, graceEnds: '2026-10-29' })
    expect(submissionBlock(db, obligationId, new Date('2026-10-30T09:00:00Z'))).toMatchObject({ blocked: false, reason: 'grace-passed' })
  })

  it('lets a partner override it with the password re-entered, audited; a manager cannot', async () => {
    postMode = 'server-error'
    await submitVatReturn(deps(), manager, ctx, input())
    expect((await refusedWith(submitVatReturn(deps(), manager, ctx, input({ override: true })))).code).toBe('forbidden')
    postMode = 'accept'
    const r = await submitVatReturn(deps(), partner, ctx, input({ override: true }))
    expect(r.state).toBe('accepted')
    expect(posts()).toHaveLength(2)
    const audit = p.audit('hmrcVat.override')
    expect(audit).toHaveLength(1)
    expect(audit[0].summary).toBe('Sent a VAT return for Alder Bakeries Ltd (1 July 2026 to 30 September 2026) while an earlier attempt’s outcome was not known')
    expect(listVatReturns(db, clientId, 'sandbox').map((x) => x.state)).toEqual(['accepted', 'unknown'])
  })
})

describe('the start-up sweep is wired (P8.42b)', () => {
  /** The body of `runner.run(3, 'Database', …)` in the main process's start-up. */
  function databaseStep(): ts.Block {
    const file = resolve(__dirname, '../../../../src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'run' &&
        node.arguments.length >= 3 &&
        ts.isNumericLiteral(node.arguments[0]) &&
        node.arguments[0].text === '3'
      ) {
        const step = node.arguments[2]
        if ((ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 3 was not found in src/main/index.ts.')
    return body
  }

  /** Where in the step a call to `name` starts, or -1. */
  function callAt(body: ts.Block, name: string): number {
    let at = -1
    const visit = (node: ts.Node): void => {
      if (at < 0 && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) at = node.getStart()
      ts.forEachChild(node, visit)
    }
    visit(body)
    return at
  }

  it('calls markSendingReturnsUnknown in step 3, after the migrations and closeAbandonedSessions', () => {
    const body = databaseStep()
    const sweep = callAt(body, 'markSendingReturnsUnknown')
    expect(sweep).toBeGreaterThan(-1)
    expect(callAt(body, 'migrate')).toBeGreaterThan(-1)
    expect(sweep).toBeGreaterThan(callAt(body, 'migrate'))
    expect(sweep).toBeGreaterThan(callAt(body, 'closeAbandonedSessions'))
    // The restore is swapped in by openPracticeDatabase, before the sweep.
    expect(callAt(body, 'openPracticeDatabase')).toBeGreaterThan(-1)
    expect(sweep).toBeGreaterThan(callAt(body, 'openPracticeDatabase'))
  })
})
