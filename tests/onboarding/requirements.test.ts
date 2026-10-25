import { describe, expect, it } from 'vitest'
import { evaluate, scanClient, type ClientFacts } from '../../src/main/onboarding/requirements'
import { freshDb } from '../import/helpers'

const facts = (o: Partial<ClientFacts> & { client?: Record<string, unknown> }): ClientFacts => ({
  category: null, services: new Set(), servicesUnknown: true, contactEmail: false, contactPhone: false, contactName: false,
  directors: 0, amlComplete: false, partners: 0, trustees: 0, payrollSchemes: 0, ...o, client: { status: 'Active', ...o.client }
})
const fields = (f: ClientFacts): string[] => evaluate(f).map((i) => i.field).sort()

describe('what each kind of client must have on file', () => {
  it('an individual is never asked for company data', () => {
    expect(fields(facts({ category: 'individual' }))).toEqual(
      ['aml_check', 'email', 'engagement_letter', 'nino', 'phone', 'signed_64_8', 'utr'])
  })
  it('a company with unrecorded services gets the full company list', () => {
    expect(fields(facts({ category: 'company' }))).toEqual(
      ['aml_check', 'auth_code', 'contact_name', 'ct_ref', 'director', 'email', 'engagement_letter', 'phone', 'reg_no', 'signed_64_8', 'year_end_month'])
  })
  it('recorded services decide the filing details', () => {
    const vatOnly = facts({ category: 'company', services: new Set(['vat_returns']), servicesUnknown: false })
    expect(fields(vatOnly)).toEqual(['aml_check', 'contact_name', 'director', 'email', 'engagement_letter', 'phone', 'reg_no', 'signed_64_8', 'vat_no', 'year_end_month'])
    const bookkeeping = facts({ category: 'individual', services: new Set(['bookkeeping']), servicesUnknown: false })
    expect(fields(bookkeeping)).toEqual(['aml_check', 'email', 'engagement_letter', 'phone'])
  })
  it('partnerships and trusts get their own returns and members', () => {
    expect(fields(facts({ category: 'partnership' }))).toEqual(
      ['aml_check', 'contact_name', 'email', 'engagement_letter', 'partners', 'partnership_utr', 'phone', 'signed_64_8'])
    expect(fields(facts({ category: 'trust' }))).toEqual(
      ['aml_check', 'contact_name', 'email', 'engagement_letter', 'phone', 'signed_64_8', 'trust_utr', 'trustees'])
  })
  it('former clients and dissolved companies need nothing', () => {
    expect(evaluate(facts({ category: 'company', client: { status: 'Former client' } }))).toEqual([])
    expect(evaluate(facts({ category: 'company', client: { company_status: 'dissolved' } }))).toEqual([])
  })
  it('contact records count for email, phone, contact name and director', () => {
    const f = facts({ category: 'company', contactEmail: true, contactPhone: true, contactName: true, directors: 1 })
    const status = Object.fromEntries(evaluate(f).map((i) => [i.field, i.status]))
    expect(status).toMatchObject({ email: 'provided', phone: 'provided', contact_name: 'provided', director: 'provided', reg_no: 'missing' })
  })
})

describe('scanning keeps the gap records in step', () => {
  it('keeps manual marks, removes gaps that stop applying, and resets the complete flag', () => {
    const db = freshDb()
    db.exec(`INSERT INTO clients (ref, client_name, client_category, status) VALUES ('K1', 'Example Trading Ltd', 'company', 'Active')`)
    expect(scanClient(db, 'K1')).toMatchObject({ success: true, removed: 0 })
    const obs = (): Record<string, string> => Object.fromEntries(
      (db.prepare("SELECT field_name, status FROM onboarding_observations WHERE client_ref = 'K1'").all() as Array<{ field_name: string; status: string }>)
        .map((r) => [r.field_name, r.status]))
    expect(obs()).toMatchObject({ reg_no: 'missing', engagement_letter: 'missing' })
    // as onboarding:update-observation does it: a hand-made mark carries resolved_at
    db.exec("UPDATE onboarding_observations SET status = 'waived', resolved_at = datetime('now') WHERE client_ref = 'K1' AND field_name = 'engagement_letter'")
    db.exec("UPDATE clients SET client_category = 'individual' WHERE ref = 'K1'")
    const r = scanClient(db, 'K1')
    expect(r.removed).toBeGreaterThan(0)
    expect(obs()).not.toHaveProperty('reg_no')
    expect(obs()).toMatchObject({ engagement_letter: 'waived', utr: 'missing', nino: 'missing' })
    db.exec(`UPDATE clients SET email = 'a@example.com', phone = '01632 960000', utr = '1234567890', nino = 'QQ123456C',
      signed_64_8 = 1 WHERE ref = 'K1'`)
    db.exec("INSERT INTO aml_records (client_ref, cdd_completed) VALUES ('K1', 1)")
    expect(scanClient(db, 'K1').missing).toBe(0)
    expect(db.prepare("SELECT onboarding_complete AS c FROM clients WHERE ref = 'K1'").get()).toEqual({ c: 1 })
    db.exec("UPDATE clients SET email = NULL WHERE ref = 'K1'")
    expect(scanClient(db, 'K1').missing).toBe(1)
    expect(db.prepare("SELECT onboarding_complete AS c FROM clients WHERE ref = 'K1'").get()).toEqual({ c: 0 })
  })
})
