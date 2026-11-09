/**
 * Checking a client's VAT number at onboarding (P8.48; 07 §25.1, §27.1;
 * C9.18). A fake Check a UK VAT number client plays HMRC's answers (every
 * name, number and postcode made up) on a migrated test database with
 * made-up clients and a made-up Companies House state. Nothing reaches HMRC.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../../../../src/main/db/connection'
import { LOOKUP_PATH, NOT_REGISTERED_SENTENCE, VERIFIED_LOOKUP_PATH } from '../../../../src/main/integrations/hmrc/apis/vat-check'
import type { HmrcCall, HmrcResult } from '../../../../src/main/integrations/hmrc/http/client'
import {
  PERIODIC_REFUSED_MESSAGE,
  PERIODIC_VAT_CHECKS_ALLOWED,
  checkClientVatNumber,
  compareVatCheck,
  registeredOfficePostcode,
  vatCheckIssueKey,
  type VatCheckRunDeps
} from '../../../../src/main/integrations/hmrc/vat-check-run'
import { actorFor, addClient, createTestDb } from '../../../helpers/db'

const NOW = new Date('2026-11-09T10:00:00Z')
const partner = actorFor('partner')
const staff = actorFor('staff')

const result = (body: unknown, nothingHeld = false): HmrcResult => ({ status: nothingHeld ? 404 : 200, body, nothingHeld, correlationId: null, deprecation: null, sunset: null, link: null, location: null })
const found = (name: string, postcode: string, extra: Record<string, unknown> = {}): HmrcResult =>
  result({ target: { name, vatNumber: '553557881', address: { line1: '1 Made Up Lane', postcode, countryCode: 'GB' } }, processingDate: '2026-11-09T10:00:00+00:00', ...extra })
const notFound = (): HmrcResult => result({ code: 'NOT_FOUND', reason: 'targetVrn does not match a registered VAT number' }, true)

let db: Db
let replies: HmrcResult[]
let calls: HmrcCall[]
let clientId: number

function deps(): VatCheckRunDeps {
  return {
    db,
    now: () => NOW,
    hmrc: {
      async call(c) {
        calls.push(c)
        const r = replies.shift()
        if (!r) throw new Error(`No fake reply for ${c.method} ${c.path}`)
        return r as never
      }
    }
  }
}

const issues = () => db.prepare('SELECT dedupe_key, kind, status, client_id, source, title, detail, field FROM data_issues ORDER BY id').all() as Array<Record<string, unknown>>
const audits = () => db.prepare("SELECT action, summary, after_json FROM audit_log WHERE action = 'hmrcVatCheck.run' ORDER BY id").all() as Array<{ action: string; summary: string; after_json: string }>

beforeEach(() => {
  db = createTestDb().db
  replies = []
  calls = []
  clientId = addClient(db, { name: 'Alder Widgets Limited' })
  db.prepare("UPDATE clients SET vat_number = 'GB 553 5578 81', postcode = 'ab1 2cd', company_number = '1234567' WHERE id = ?").run(clientId)
  db.prepare(
    `INSERT INTO ch_company_state (company_number, company_name, registered_office, profile_json, checked_at)
     VALUES ('01234567', 'ALDER WIDGETS LTD', '9 Register Row, Exampletown, EF3 4GH', ?, ?)`
  ).run(JSON.stringify({ registered_office_address: { address_line_1: '9 Register Row', postal_code: 'EF3 4GH' } }), NOW.toISOString())
})

describe('a check that matches', () => {
  it('compares HMRC’s name and postcode with the record and Companies House, and raises nothing', async () => {
    replies.push(found('Alder Widgets Ltd', 'AB1 2CD'))
    const r = await checkClientVatNumber(deps(), partner, { clientId })
    expect(r.outcome).toBe('match')
    if (r.outcome === 'not_registered') throw new Error('expected a registration')
    expect(r.comparison).toMatchObject({ recordName: 'match', companiesHouseName: 'match', recordPostcode: 'match', companiesHousePostcode: 'differs', nameMismatch: false, postcodeMismatch: false })
    expect(r.issueId).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ api: 'check-vat-number', method: 'GET', path: LOOKUP_PATH, params: { targetVrn: '553557881' }, kind: 'interactive', userId: partner.id, clientId })
    expect(issues()).toEqual([])
    expect(audits()).toHaveLength(1)
    expect(audits()[0].summary).toBe('Checked the VAT number with HMRC: the details match')
  })

  it('resolves the issue an earlier mismatch raised', async () => {
    replies.push(found('Someone Else Trading Ltd', 'ZZ9 9ZZ'), found('Alder Widgets Ltd', 'EF3 4GH'))
    await checkClientVatNumber(deps(), partner, { clientId })
    expect(issues()[0].status).toBe('open')
    const r = await checkClientVatNumber(deps(), partner, { clientId })
    expect(r.outcome).toBe('match')
    expect(issues()).toHaveLength(1)
    expect(issues()[0].status).toBe('resolved')
  })

  it('asks for HMRC’s proof with the practice’s own VAT number as requester, and audits the consultation number', async () => {
    db.prepare("UPDATE firm SET vat_number = 'GB146295999727' WHERE id = 1").run()
    replies.push(found('Alder Widgets Ltd', 'AB1 2CD', { consultationNumber: 'ABC-DEF-GHI', requester: '146295999727' }))
    const r = await checkClientVatNumber(deps(), partner, { clientId, withProof: true })
    if (r.outcome === 'not_registered') throw new Error('expected a registration')
    expect(r.check.consultationNumber).toBe('ABC-DEF-GHI')
    expect(calls[0]).toMatchObject({ path: VERIFIED_LOOKUP_PATH, params: { targetVrn: '553557881', requesterVrn: '146295999727' } })
    expect(JSON.parse(audits()[0].after_json)).toMatchObject({ outcome: 'match', consultationNumber: 'ABC-DEF-GHI' })
  })
})

describe('a mismatch', () => {
  it('raises a data issue on the client when the name matches neither the record nor Companies House', async () => {
    replies.push(found('Birch Holdings Ltd', 'AB1 2CD'))
    const r = await checkClientVatNumber(deps(), partner, { clientId })
    expect(r.outcome).toBe('mismatch')
    if (r.outcome === 'not_registered') throw new Error('expected a registration')
    expect(r.comparison).toMatchObject({ recordName: 'differs', companiesHouseName: 'differs', nameMismatch: true, postcodeMismatch: false })
    const [issue] = issues()
    expect(issue).toMatchObject({ dedupe_key: vatCheckIssueKey(clientId), kind: 'vat_number_mismatch', status: 'open', client_id: clientId, source: 'onboarding', field: 'vat_number' })
    expect(r.issueId).not.toBeNull()
    expect(issue.title).toBe('The name HMRC holds for the VAT number differs from the record')
    expect(issue.detail).toContain('Birch Holdings Ltd')
    expect(audits()[0].summary).toBe('Checked the VAT number with HMRC: the details differ')
  })

  it('raises one when the postcode matches neither the record nor the registered office', async () => {
    replies.push(found('Alder Widgets Ltd', 'ZZ9 9ZZ'))
    const r = await checkClientVatNumber(deps(), partner, { clientId })
    expect(r.outcome).toBe('mismatch')
    expect(issues()[0]).toMatchObject({ kind: 'vat_number_mismatch', title: 'The postcode HMRC holds for the VAT number differs from the record' })
  })

  it('writes nothing HMRC returned into the client record', async () => {
    replies.push(found('Birch Holdings Ltd', 'ZZ9 9ZZ'))
    await checkClientVatNumber(deps(), partner, { clientId })
    expect(db.prepare('SELECT name, postcode FROM clients WHERE id = ?').get(clientId)).toEqual({ name: 'Alder Widgets Limited', postcode: 'ab1 2cd' })
  })
})

describe('a number HMRC has no registration for', () => {
  it('says so without stating a cause, and raises a data issue', async () => {
    replies.push(notFound())
    const r = await checkClientVatNumber(deps(), partner, { clientId })
    expect(r).toMatchObject({ outcome: 'not_registered', message: NOT_REGISTERED_SENTENCE })
    expect(r.message).not.toMatch(/deregister|never registered|mistyp|cancel/i)
    const [issue] = issues()
    expect(issue).toMatchObject({ dedupe_key: vatCheckIssueKey(clientId), kind: 'vat_number_not_registered', status: 'open', client_id: clientId })
    expect(String(issue.detail)).toContain(NOT_REGISTERED_SENTENCE)
    expect(String(issue.detail)).not.toMatch(/deregister|never registered|mistyp|cancel/i)
    expect(audits()[0].summary).toBe('Checked the VAT number with HMRC: no registration')
  })
})

describe('only on a person’s action', () => {
  it('refuses a periodic check before anything is sent, while SDST has not allowed one (A4 g)', async () => {
    expect(PERIODIC_VAT_CHECKS_ALLOWED).toBe(false)
    await expect(checkClientVatNumber(deps(), partner, { clientId, trigger: 'periodic' })).rejects.toThrow(PERIODIC_REFUSED_MESSAGE)
    expect(calls).toHaveLength(0)
    expect(issues()).toEqual([])
  })

  it('keeps staff to their own clients, and needs a VAT number on the record', async () => {
    await expect(checkClientVatNumber(deps(), staff, { clientId })).rejects.toThrow()
    const bare = addClient(db, { name: 'No Number Ltd' })
    await expect(checkClientVatNumber(deps(), partner, { clientId: bare })).rejects.toThrow('Add the client’s VAT number')
    expect(calls).toHaveLength(0)
  })

  it('needs the practice’s own VAT number for HMRC’s proof', async () => {
    await expect(checkClientVatNumber(deps(), partner, { clientId, withProof: true })).rejects.toThrow('practice’s own VAT number')
    expect(calls).toHaveLength(0)
  })
})

describe('the comparison', () => {
  it('takes the registered office’s postcode from the profile, else from the address line', () => {
    expect(registeredOfficePostcode(JSON.stringify({ registered_office_address: { postal_code: 'ef3 4gh' } }), null)).toBe('EF34GH')
    expect(registeredOfficePostcode(null, '9 Register Row, Exampletown, EF3 4GH, England')).toBe('EF34GH')
    expect(registeredOfficePostcode('not json', null)).toBeNull()
  })

  it('matches the trading name, and reads a source holding nothing as unknown', () => {
    const c = compareVatCheck({ name: 'Alder Shop', postcode: 'AB1 2CD' }, { names: ['Alder Widgets Limited', 'The Alder Shop'], postcode: null, companiesHouseName: null, companiesHousePostcode: null })
    expect(c).toEqual({ recordName: 'match', companiesHouseName: 'unknown', recordPostcode: 'unknown', companiesHousePostcode: 'unknown', nameMismatch: false, postcodeMismatch: false })
  })
})
