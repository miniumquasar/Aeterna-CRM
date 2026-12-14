/**
 * The VAT return draft kept in the database (P8.45g; 07 §30.3, §30.7, §26.6;
 * OD-68 (a)). A migrated database file opened twice stands for two PCs; a
 * fake HTTP layer plays HMRC's answer to a submitted return through the real
 * HmrcClient. Every client and identifier is made up; nothing reaches HMRC.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VatReturnBoxes } from '@shared/domain/hmrc/vat-return'
import { clearAllReauth, grantReauth, type ReauthContext } from '../../../../src/main/auth/reauth'
import { openDatabase, type Db } from '../../../../src/main/db/connection'
import { migrate } from '../../../../src/main/db/migrate'
import { MIGRATIONS } from '../../../../src/main/db/migrations'
import { saveConnection } from '../../../../src/main/integrations/hmrc/connections'
import type { HeaderSet, HeaderSetInput } from '../../../../src/main/integrations/hmrc/fph/headers'
import { HmrcClient } from '../../../../src/main/integrations/hmrc/http/client'
import type { HmrcRequest } from '../../../../src/main/integrations/hmrc/oauth/authorize'
import type { HmrcResponse } from '../../../../src/main/integrations/hmrc/platform'
import { listVatReturnDrafts, readVatReturnDraft, saveVatReturnDraft, type VatDraftDeps } from '../../../../src/main/integrations/hmrc/vat-drafts'
import { BLOCKED_MESSAGE, VAT_AGENT_DECLARATION_VERSION, submitVatReturn, type VatReturnDeps } from '../../../../src/main/integrations/hmrc/vat-return'
import { initFieldCrypto } from '../../../../src/main/security/field-crypto'
import { TEST_DB_KEY, actorFor, addClient } from '../../../helpers/db'

const NOW = new Date('2026-10-27T10:00:00Z')
const KEY = '26C3'
const BOXES: VatReturnBoxes = { box1: 125_000, box2: 0, box3: 125_000, box4: 50_000, box5: 75_000, box6: 600_000, box7: 250_000, box8: 0, box9: 0 }

const staff = actorFor('staff')
const manager = actorFor('manager')
const partner = actorFor('partner')

type PostMode = 'accept' | 'insolvent' | 'timeout'

let dir: string
let db: Db
let second: Db
let clock: number
let postMode: PostMode
let posts: number
let clientId: number
let othersClientId: number
let obligationId: number
let connectionId: number
let ctx: ReauthContext

const now = (): Date => new Date(clock)
const draftDeps = (onDb: Db = db): VatDraftDeps => ({ db: onDb, environment: 'sandbox', now })
const draftRows = (): Array<Record<string, unknown>> => db.prepare('SELECT * FROM vat_return_drafts ORDER BY id').all() as Array<Record<string, unknown>>
const audit = (): Array<{ actor_name: string; summary: string; after_json: string | null }> =>
  db.prepare("SELECT actor_name, summary, after_json FROM audit_log WHERE action = 'hmrcVat.saveDraft' ORDER BY id").all() as never

const json = (status: number, body: unknown): HmrcResponse => ({ status, headers: new Headers({ 'X-CorrelationId': 'corr-1' }), text: async () => JSON.stringify(body) })

const request: HmrcRequest = async (url, init) => {
  clock += 50
  if (init.method === 'POST' && new URL(url).pathname.endsWith('/returns')) {
    posts += 1
    if (postMode === 'accept') return json(201, { processingDate: '2026-10-27T10:00:05.000Z', formBundleNumber: '256660290587', paymentIndicator: 'BANK', chargeRefNumber: 'aCxFaNx0FZsCvyWF' })
    if (postMode === 'insolvent') return json(403, { code: 'RULE_INSOLVENT_TRADER', message: 'The client is an insolvent trader.' })
    const e = new Error('The operation timed out.')
    e.name = 'TimeoutError'
    throw e
  }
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

function returnDeps(): VatReturnDeps {
  const hmrc = new HmrcClient({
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
  return { db, hmrc, environment: 'sandbox', now, documentsRoot: null }
}

const submit = (): ReturnType<typeof submitVatReturn> =>
  submitVatReturn(returnDeps(), manager, ctx, {
    connectionId,
    clientId,
    obligationId,
    boxes: BOXES,
    approval: { approvedOn: '2026-10-26', method: 'Email' },
    declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION }
  })

function refused(fn: () => unknown): { code: string; message: string; field?: string } {
  try {
    fn()
  } catch (err) {
    return err as { code: string; message: string; field?: string }
  }
  throw new Error('Expected a refusal')
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aeterna-vat-drafts-'))
  const file = join(dir, 'practice.db')
  db = openDatabase({ file, key: TEST_DB_KEY }).db
  migrate(db, MIGRATIONS)
  second = openDatabase({ file, key: TEST_DB_KEY }).db
  initFieldCrypto(TEST_DB_KEY)
  const person = db.prepare('INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, ?)')
  for (const u of [partner, manager, staff]) person.run(u.id, u.username, u.name, u.role)
  clock = NOW.getTime()
  postMode = 'accept'
  posts = 0
  clientId = addClient(db, { name: 'Alder Bakeries Ltd', assignedTo: staff.id })
  db.prepare("UPDATE clients SET vat_number = '101747696' WHERE id = ?").run(clientId)
  othersClientId = addClient(db, { name: 'Birch Joinery Ltd', assignedTo: manager.id })
  obligationId = Number(
    db
      .prepare("INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key) VALUES ('sandbox', ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', ?)")
      .run(clientId, KEY).lastInsertRowid
  )
  connectionId = saveConnection(db, { environment: 'sandbox', arn: 'AARN9999999', scopes: ['read:vat', 'write:vat'], refreshToken: 'rt-made-up', grantedAt: NOW, connectedBy: partner.id }).id
  ctx = { session: { id: 'session-1' }, now }
  grantReauth('session-1', NOW)
})

afterEach(() => {
  clearAllReauth()
  db.close()
  second.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('keeping a VAT return draft', () => {
  it('saves the one draft of the period, and a second connection reads what was prepared and by whom', () => {
    const saved = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES, approval: { approvedOn: '2026-10-26', method: ' Email ' } })
    expect(saved).toMatchObject({
      environment: 'sandbox',
      clientId,
      obligationId,
      boxes: BOXES,
      approval: { approvedOn: '2026-10-26', method: 'Email', documentId: null },
      preparedBy: staff.id,
      preparedByName: staff.name,
      updatedBy: staff.id,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString()
    })

    // Another PC: a manager opens what the member of staff prepared.
    const elsewhere = readVatReturnDraft(draftDeps(second), manager, { clientId, obligationId })
    expect(elsewhere).toEqual(saved)
    expect(listVatReturnDrafts(draftDeps(second), manager, clientId)).toEqual([saved])

    // A later save replaces it: still one row.
    clock += 60_000
    const again = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { ...BOXES, box6: 700_000 } })
    expect(again.id).toBe(saved.id)
    expect(again.boxes.box6).toBe(700_000)
    expect(again.approval).toEqual({ approvedOn: null, method: null, documentId: null })
    expect(again.createdAt).toBe(NOW.toISOString())
    expect(again.updatedAt).toBe(new Date(clock).toISOString())
    expect(draftRows()).toHaveLength(1)

    // The period key never leaves the obligation.
    expect(JSON.stringify(again)).not.toContain(KEY)
    expect(JSON.stringify(draftRows())).not.toContain(KEY)
  })

  it('refuses a member of staff for a client that isn’t theirs, to save or to read', () => {
    const other = Number(
      db
        .prepare("INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key) VALUES ('sandbox', ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', '26D1')")
        .run(othersClientId).lastInsertRowid
    )
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId: othersClientId, obligationId: other, boxes: BOXES }))).toMatchObject({ code: 'forbidden' })
    expect(draftRows()).toHaveLength(0)
    saveVatReturnDraft(draftDeps(), manager, { clientId: othersClientId, obligationId: other, boxes: BOXES })
    expect(refused(() => readVatReturnDraft(draftDeps(), staff, { clientId: othersClientId, obligationId: other }))).toMatchObject({ code: 'forbidden' })
    expect(refused(() => listVatReturnDrafts(draftDeps(), staff, othersClientId))).toMatchObject({ code: 'forbidden' })
    // An obligation of another client is not this client's period.
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId: other, boxes: BOXES }))).toMatchObject({ code: 'not_found' })
  })

  it('keeps a blank box and totals that don’t add up yet, and refuses a box HMRC’s range doesn’t take', () => {
    const half = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 125_000, box3: 1, box4: null } })
    expect(half.boxes).toEqual({ box1: 125_000, box2: null, box3: 1, box4: null, box5: null, box6: null, box7: null, box8: null, box9: null })
    expect(readVatReturnDraft(draftDeps(second), staff, { clientId, obligationId })?.boxes.box2).toBeNull()

    const empty = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId })
    expect(Object.values(empty.boxes).every((v) => v === null)).toBe(true)

    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box6: 600_050 } }))).toMatchObject({ code: 'invalid', field: 'box6' })
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 12.5 } }))).toMatchObject({ code: 'invalid', field: 'box1' })
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box5: -1 } }))).toMatchObject({ code: 'invalid', field: 'box5' })
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, approval: { approvedOn: '2026-10-28' } }))).toMatchObject({ code: 'invalid', field: 'approval.approvedOn' })
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, approval: { documentId: 999 } }))).toMatchObject({ code: 'invalid', field: 'approval.documentId' })
  })

  it('is audited once as prepared and once each time another person takes it over, never per save and never with a figure', () => {
    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 987_654 } })
    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 987_655 } })
    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 987_656 } })
    expect(audit()).toHaveLength(1)
    expect(audit()[0]).toMatchObject({ actor_name: staff.name, summary: 'Prepared a VAT return draft for Alder Bakeries Ltd (1 July 2026 to 30 September 2026)' })

    const taken = saveVatReturnDraft(draftDeps(second), manager, { clientId, obligationId, boxes: { box1: 987_657 } })
    saveVatReturnDraft(draftDeps(second), manager, { clientId, obligationId, boxes: { box1: 987_658 } })
    expect(taken).toMatchObject({ preparedBy: staff.id, updatedBy: manager.id, updatedByName: manager.name })
    expect(audit()).toHaveLength(2)
    expect(audit()[1]).toMatchObject({ actor_name: manager.name, summary: `Took over the VAT return draft for Alder Bakeries Ltd (1 July 2026 to 30 September 2026) from ${staff.name}` })

    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { box1: 987_659 } })
    expect(audit()).toHaveLength(3)

    const log = JSON.stringify(db.prepare('SELECT * FROM audit_log').all())
    expect(log).not.toContain('9876')
    expect(log).not.toContain(KEY)
    expect(log).not.toContain('101747696')
  })
})

describe('a draft and the return filed for its period', () => {
  it('is gone once HMRC accepts the return, and the filed period takes no new draft', async () => {
    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES })
    const r = await submit()
    expect(r.state).toBe('accepted')
    expect(draftRows()).toHaveLength(0)
    expect(readVatReturnDraft(draftDeps(second), manager, { clientId, obligationId })).toBeNull()
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES }))).toMatchObject({ code: 'conflict', message: 'A return for this period has already been filed from here.' })
    expect(draftRows()).toHaveLength(0)
  })

  it('is kept after HMRC refuses the return, and can be saved again', async () => {
    postMode = 'insolvent'
    const saved = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES })
    const r = await submit()
    expect(r.state).toBe('refused')
    expect(posts).toBe(1)
    expect(readVatReturnDraft(draftDeps(), staff, { clientId, obligationId })).toEqual(saved)
    expect(saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: { ...BOXES, box7: 300_000 } }).boxes.box7).toBe(300_000)
  })

  it('is kept while a return’s outcome is unknown, and the period takes no draft until that settles', async () => {
    postMode = 'timeout'
    const saved = saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES })
    const r = await submit()
    expect(r.state).toBe('unknown')
    expect(readVatReturnDraft(draftDeps(), staff, { clientId, obligationId })).toEqual(saved)
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES }))).toMatchObject({ code: 'conflict', message: BLOCKED_MESSAGE })
    // A row cut off mid-flight blocks it the same way.
    db.prepare("UPDATE vat_returns SET state = 'sending'").run()
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES }))).toMatchObject({ code: 'conflict', message: BLOCKED_MESSAGE })
  })

  it('takes no draft for a period HMRC shows as received', () => {
    db.prepare("UPDATE vat_obligations SET status = 'fulfilled', received_on = '2026-10-20' WHERE id = ?").run(obligationId)
    expect(refused(() => saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES }))).toMatchObject({ code: 'conflict' })
  })

  it('is deleted with its client', () => {
    saveVatReturnDraft(draftDeps(), staff, { clientId, obligationId, boxes: BOXES })
    expect(draftRows()).toHaveLength(1)
    db.prepare('DELETE FROM clients WHERE id = ?').run(clientId)
    expect(draftRows()).toHaveLength(0)
  })
})
