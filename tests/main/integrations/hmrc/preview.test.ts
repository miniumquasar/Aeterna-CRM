/**
 * HMRC's suggestions for a client's file, and the identity confirmation
 * (P8.62; 07 §27.3, §27.1; OD-40, OD-49). HMRC's rows are written straight
 * into the tables as the sync would leave them, every VAT number made up;
 * nothing reaches HMRC or the network. The suggestions are checked pure
 * first, then read from the tables, and a preview is shown to write
 * nothing: applying is a person's step, one previewed change at a time.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import type { HmrcObligation } from '@shared/domain/deadlines'
import { nameVatFilingClient, vatFingerprint } from '@main/integrations/hmrc'
import { matchHmrcIdentity, NO_NAME_WARNING, type IdentityMatchInput } from '@main/integrations/hmrc/identity-match'
import { sharedVatNumber } from '@main/integrations/hmrc/sync/facts'
import {
  IDENTITY_CHANGED,
  applyHmrcSuggestion,
  confirmPreviewedIdentity,
  hmrcSuggestions,
  previewHmrcIdentity,
  previewIdentityChange,
  previewHmrcUpdates,
  type ItsaYearStatus,
  type SuggestionFacts
} from '@main/integrations/hmrc/preview'
import { NOW, TODAY, manager, partner, practice, staff, type Practice } from '../../compliance/helpers'

const VRN = '100000001'

const q = (start: string, end: string, extra: Partial<HmrcObligation> = {}): HmrcObligation => ({ start, end, due: end, status: 'fulfilled', received: end, ...extra })

/** Stagger 2: quarters ending July and October. */
const STAGGER_2 = [q('2026-02-01', '2026-04-30'), q('2026-05-01', '2026-07-31')]
const MONTHLY = [q('2026-08-01', '2026-08-31'), q('2026-09-01', '2026-09-30')]
const ANNUAL = [q('2025-04-01', '2026-03-31')]
/** A 4-4-5 calendar: periods that are no stagger's quarters. */
const IRREGULAR = [q('2026-01-04', '2026-04-03'), q('2026-04-04', '2026-07-03')]

type FactsIn = Partial<Omit<SuggestionFacts, 'record'>> & { record?: Partial<SuggestionFacts['record']> }

const facts = (o: FactsIn = {}): SuggestionFacts => ({
  vatService: true,
  mtdIncomeTax: null,
  obligations: [],
  info: null,
  itsa: [],
  ...o,
  record: { vatStagger: null, vatScheme: null, vatRegisteredOn: null, mtdVat: true, ...o.record }
})
const suggest = (o: FactsIn = {}) => hmrcSuggestions(facts(o), TODAY)
const one = (id: string, o: FactsIn = {}) => suggest(o).find((s) => s.id === id)

describe('HMRC’s suggestions for the record (P8.62, pure)', () => {
  it('suggests stagger 1, 2 or 3 from two or more quarters sharing an end month, offering to fill a blank one', () => {
    expect(one('vatStagger', { obligations: STAGGER_2 })).toMatchObject({ kind: 'fill', problem: null, from: null, value: '2', action: 'Set VAT periods to stagger 2' })
    expect(one('vatStagger', { obligations: [q('2026-04-01', '2026-06-30'), q('2026-07-01', '2026-09-30')] })?.value).toBe('1')
    expect(one('vatStagger', { obligations: [q('2026-03-01', '2026-05-31'), q('2026-06-01', '2026-08-31')] })?.value).toBe('3')
  })

  it('gives the plan problem vat_stagger_conflict when the record disagrees, and nothing when it agrees', () => {
    expect(one('vatStagger', { obligations: STAGGER_2, record: { vatStagger: '1' } })).toMatchObject({
      kind: 'change',
      problem: 'vat_stagger_conflict',
      value: '2',
      action: 'Set VAT periods to stagger 2',
      message: 'The record has stagger 1, but HMRC’s periods show stagger 2.'
    })
    expect(one('vatStagger', { obligations: STAGGER_2, record: { vatStagger: '2' } })).toBeUndefined()
  })

  it('suggests monthly from calendar months and annual from one year-long period, the year end worked out from it', () => {
    expect(one('vatStagger', { obligations: MONTHLY })).toMatchObject({ value: 'monthly', action: 'Set VAT periods to monthly' })
    const annual = one('vatStagger', { obligations: ANNUAL, record: { vatStagger: '1' } })
    expect(annual).toMatchObject({ value: 'annual', problem: 'vat_stagger_conflict', action: 'Set VAT periods to annual' })
    // The year end is shown, never part of the value written.
    expect(annual?.to).toBe('Annual return, year ending 31 March')
  })

  it('suggests nothing from irregular periods, a single quarter, or none', () => {
    expect(one('vatStagger', { obligations: IRREGULAR })).toBeUndefined()
    expect(one('vatStagger', { obligations: [STAGGER_2[1]!] })).toBeUndefined()
    expect(one('vatStagger')).toBeUndefined()
  })

  it('offers HMRC’s registration date for a blank one and warns of a different one', () => {
    const info = { registeredOn: '2019-04-01', frsCategory: null, frsStartDate: null }
    expect(one('vatRegisteredOn', { info })).toMatchObject({ kind: 'fill', value: '2019-04-01', to: '1 Apr 2019' })
    expect(one('vatRegisteredOn', { info, record: { vatRegisteredOn: '2019-05-01' } })).toMatchObject({ kind: 'warning', from: '1 May 2019', to: '1 Apr 2019', value: '2019-04-01' })
    expect(one('vatRegisteredOn', { info, record: { vatRegisteredOn: '2019-04-01' } })).toBeUndefined()
  })

  it('suggests the Flat Rate Scheme only over a blank or standard scheme, flags any other, and reminds of the first-year discount', () => {
    const info = { registeredOn: '2026-01-15', frsCategory: 'Retailing food', frsStartDate: '2026-01-15' }
    const blank = one('vatScheme', { info })
    expect(blank).toMatchObject({ kind: 'fill', value: 'flat_rate', action: 'Set the VAT scheme to Flat Rate Scheme' })
    expect(blank?.reminder).toContain('1% off its flat rate percentage')
    expect(blank?.reminder).toContain('until 14 Jan 2027')
    expect(one('vatScheme', { info, record: { vatScheme: 'standard' } })).toMatchObject({ kind: 'change', from: 'Standard', value: 'flat_rate' })
    const flagged = one('vatScheme', { info, record: { vatScheme: 'cash_accounting' } })
    expect(flagged).toMatchObject({ kind: 'flag', action: null, value: null })
    expect(flagged?.reminder).toContain('1% off')
    expect(one('vatScheme', { info, record: { vatScheme: 'flat_rate' } })).toBeUndefined()
    expect(one('vatScheme', { info: { ...info, frsCategory: null, frsStartDate: null } })).toBeUndefined()
  })

  it('suggests mtd_vat from obligations returned at all, and Add the VAT service when it is off', () => {
    expect(one('mtdVat', { obligations: STAGGER_2, record: { mtdVat: false } })).toMatchObject({ value: 1 })
    expect(one('mtdVat', { obligations: STAGGER_2 })).toBeUndefined()
    expect(one('mtdVat', { obligations: [q('2026-01-01', '2026-03-31', { marker: 'outside' })], record: { mtdVat: false } })).toBeUndefined()
    expect(one('vatService', { obligations: MONTHLY, vatService: false })).toMatchObject({
      problem: 'vat_service_off',
      message: 'HMRC has VAT returns for this client but the VAT service is off.',
      action: 'Add the VAT service',
      value: 'monthly'
    })
    expect(one('vatService', { obligations: MONTHLY })).toBeUndefined()
  })

  it('offers to end the VAT service at HMRC’s final (9999) return while the service runs past it (P8.65f)', () => {
    const final = [...STAGGER_2, q('2026-08-01', '2026-08-31', { marker: 'final', status: 'open', received: null })]
    expect(one('endVatService', { obligations: final })).toEqual({
      id: 'endVatService',
      label: 'VAT service',
      kind: 'change',
      problem: null,
      from: 'On',
      to: 'Off after 31 Aug 2026',
      message: 'HMRC shows a final VAT return for the period ending 31 Aug 2026.',
      action: 'End the VAT service on 31 Aug 2026',
      value: '2026-08-31',
      reminder: null
    })
    // The service set to end after the final return is still offered; on or before it, nothing.
    expect(one('endVatService', { obligations: final, vatServiceEndsOn: '2027-03-31' })).toMatchObject({ from: 'On until 31 Mar 2027', value: '2026-08-31' })
    expect(one('endVatService', { obligations: final, vatServiceEndsOn: '2026-08-31' })).toBeUndefined()
    expect(one('endVatService', { obligations: final, vatServiceEndsOn: '2026-07-31' })).toBeUndefined()
    // No final return, or the service off: nothing; and once the final period is over, no Add the VAT service either.
    expect(one('endVatService', { obligations: STAGGER_2 })).toBeUndefined()
    expect(suggest({ obligations: final, vatService: false }).map((s) => s.id)).not.toContain('endVatService')
    expect(one('vatService', { obligations: final, vatService: false })).toBeUndefined()
    // A final return not yet over still lets a missing VAT service be added.
    expect(one('vatService', { obligations: [q('2026-10-01', '2026-12-31', { marker: 'final', status: 'open', received: null })], vatService: false })).toMatchObject({ action: 'Add the VAT service' })
    // An outside-period (0000) obligation is no final return.
    expect(one('endVatService', { obligations: [q('2026-08-01', '2026-09-30', { marker: 'outside' })] })).toBeUndefined()
  })

  it('offers to end the VAT service at HMRC’s last period end when HMRC has no VAT record for the number (P8.65o)', () => {
    const gone: FactsIn = { obligations: STAGGER_2, vatNotFound: true, lastVatPeriodEnd: '2026-07-31' }
    expect(one('endVatService', gone)).toEqual({
      id: 'endVatService',
      label: 'VAT service',
      kind: 'change',
      problem: null,
      from: 'On',
      to: 'Off after 31 Jul 2026',
      message: 'HMRC has no VAT record for this VAT number. Its last VAT period ended on 31 Jul 2026.',
      action: 'End the VAT service on 31 Jul 2026',
      value: '2026-07-31',
      reminder: null
    })
    // The stored obligations may all be gone: the last period end is what counts.
    expect(one('endVatService', { ...gone, obligations: [] })).toMatchObject({ value: '2026-07-31' })
    // A service set to end after it is still offered; on or before it, nothing.
    expect(one('endVatService', { ...gone, vatServiceEndsOn: '2027-03-31' })).toMatchObject({ from: 'On until 31 Mar 2027', value: '2026-07-31' })
    expect(one('endVatService', { ...gone, vatServiceEndsOn: '2026-07-31' })).toBeUndefined()
    expect(one('endVatService', { ...gone, vatServiceEndsOn: '2026-04-30' })).toBeUndefined()
    // No stored obligation: no date is guessed; HMRC knowing the number, or the service off: nothing.
    expect(one('endVatService', { ...gone, obligations: [], lastVatPeriodEnd: null })).toBeUndefined()
    expect(one('endVatService', { obligations: [], vatNotFound: true })).toBeUndefined()
    expect(one('endVatService', { ...gone, vatNotFound: false })).toBeUndefined()
    expect(suggest({ ...gone, vatService: false }).map((s) => s.id)).not.toContain('endVatService')
    // A final return and a 404 together: one suggestion, the final return's.
    const final = [...STAGGER_2, q('2026-08-01', '2026-08-31', { marker: 'final', status: 'open', received: null })]
    const both = suggest({ obligations: final, vatNotFound: true, lastVatPeriodEnd: '2026-08-31' }).filter((s) => s.id === 'endVatService')
    expect(both).toEqual([expect.objectContaining({ value: '2026-08-31', message: 'HMRC shows a final VAT return for the period ending 31 Aug 2026.' })])
  })

  it('suggests the MTD for Income Tax service on from 6 April for MTD years, and off for years without quarterly updates', () => {
    const itsa = (status: ItsaYearStatus['status'], taxYear = '2026-27'): ItsaYearStatus[] => [{ taxYear, status }]
    expect(one('mtdIncomeTax', { itsa: itsa('mtd_mandated') })).toMatchObject({ from: 'Off', value: '2026-04-06' })
    expect(one('mtdIncomeTax', { itsa: [{ taxYear: '2026-27', status: 'annual' }, { taxYear: '2027-28', status: 'mtd_voluntary' }] })?.value).toBe('2027-04-06')
    expect(one('mtdIncomeTax', { itsa: itsa('mtd_mandated'), mtdIncomeTax: { id: 1, startsOn: '2026-04-06' } })).toBeUndefined()
    // Next year exempt: the service ends the day before it.
    expect(one('mtdIncomeTax', { itsa: [{ taxYear: '2026-27', status: 'mtd_mandated' }, { taxYear: '2027-28', status: 'mtd_exempt' }], mtdIncomeTax: { id: 1, startsOn: '2026-04-06' } })).toMatchObject({
      from: 'On',
      value: '2027-04-05'
    })
    // This year without quarterly updates, and the service began in it: off.
    for (const status of ['annual', 'mtd_exempt', 'digitally_exempt', 'dormant', 'no_status'] as const) {
      expect(one('mtdIncomeTax', { itsa: itsa(status), mtdIncomeTax: { id: 1, startsOn: '2026-04-06' } })).toMatchObject({ value: null, to: 'Off' })
    }
    // Past years say nothing.
    expect(one('mtdIncomeTax', { itsa: itsa('mtd_mandated', '2025-26') })).toBeUndefined()
  })
})

describe('Previewing and applying HMRC’s suggestions, and the identity confirmation (P8.62)', () => {
  let p: Practice
  let alder: number
  const at = NOW.toISOString()
  const environment = 'production' as const

  const relationship = (clientId: number): void => {
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at)
         VALUES (?, ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?, ?)`
      )
      .run(environment, clientId, vatFingerprint(VRN), at, at, at)
  }
  const obligations = (clientId: number, list: Array<[string, string, string]>): void => {
    const insert = p.db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, 'open', NULL, ?, ?, ?)`
    )
    for (const [key, start, end] of list) insert.run(environment, clientId, start, end, end, key, at, at)
  }
  const info = (clientId: number, o: { registered?: string | null; frs?: string | null; name?: string | null } = {}): void => {
    p.db
      .prepare(
        `INSERT INTO vat_customer_info (environment, client_id, effective_registration_date, frs_category, frs_start_date, business_name, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
      )
      .run(environment, clientId, o.registered ?? null, o.frs ?? null, o.name === undefined ? 'ALDER BAKERIES LIMITED' : o.name, at, at)
  }
  const client = (id: number) => p.db.prepare('SELECT name, vat_stagger, vat_scheme, vat_registered_on, mtd_vat FROM clients WHERE id = ?').get(id)
  const services = (id: number) => p.db.prepare('SELECT service, frequency, starts_on, ends_on, active FROM client_services WHERE client_id = ? ORDER BY id').all(id)
  const auditCount = (): number => (p.db.prepare('SELECT count(*) AS n FROM audit_log').get() as { n: number }).n
  const preview = (actor = staff, itsa: ItsaYearStatus[] = []) => previewHmrcUpdates(p.db, actor, { environment, clientId: alder, now: NOW, itsa })
  const confirm = (actor = manager, businessName = 'ALDER BAKERIES LIMITED') => confirmPreviewedIdentity(p.db, actor, { environment, clientId: alder, businessName, now: NOW })

  beforeEach(async () => {
    p = practice()
    alder = await p.client('Alder Bakeries Ltd', { vatNumber: `GB ${VRN}`, vatStagger: '1', assignedToId: staff.id }, ['vat'])
    relationship(alder)
    obligations(alder, [
      ['26B1', '2026-02-01', '2026-04-30'],
      ['26B2', '2026-05-01', '2026-07-31']
    ])
    info(alder, { registered: '2019-04-01', frs: 'Retailing food' })
  })

  it('previews without writing anything, for a member of staff on their own client', () => {
    const before = { audit: auditCount(), client: client(alder), services: services(alder) }
    const r = preview()
    expect(r.identityConfirmed).toBe(false)
    expect(r.suggestions.map((s) => s.id)).toEqual(['vatStagger', 'vatRegisteredOn', 'vatScheme', 'mtdVat'])
    expect(r.suggestions[0]).toMatchObject({ problem: 'vat_stagger_conflict', value: '2' })
    previewHmrcIdentity(p.db, staff, { environment, clientId: alder })
    expect({ audit: auditCount(), client: client(alder), services: services(alder) }).toEqual(before)
  })

  it('shows the business name HMRC returns, and lets only a manager or partner confirm it', () => {
    const shown = previewHmrcIdentity(p.db, staff, { environment, clientId: alder })
    expect(shown).toMatchObject({ clientName: expect.stringContaining('Alder Bakeries Ltd'), hmrcBusinessName: 'ALDER BAKERIES LIMITED', namesMatch: true, confirmed: false, canConfirm: false })
    expect(shown.reason).toBe('Only a manager or partner can confirm the business HMRC returns.')
    expect(() => confirm(staff)).toThrow(/manager or partner/)
    expect(previewHmrcIdentity(p.db, manager, { environment, clientId: alder })).toMatchObject({ canConfirm: true, reason: null })
  })

  it('confirms the identity only for the name shown, audited, and never writes the name to the record', () => {
    expect(() => confirm(manager, 'SOMEONE ELSE LTD')).toThrow(/different business name/)
    expect(p.audit('hmrc.confirmIdentity')).toHaveLength(0)
    const r = confirm(manager)
    expect(r).toMatchObject({ confirmed: true, canConfirm: false })
    expect(p.audit('hmrc.confirmIdentity')).toHaveLength(1)
    expect((client(alder) as { name: string }).name).toBe('Alder Bakeries Ltd')
    // Confirming again changes nothing.
    confirm(manager)
    expect(p.audit('hmrc.confirmIdentity')).toHaveLength(1)
  })

  it('says why an identity can’t be confirmed yet', () => {
    p.db.prepare('DELETE FROM vat_customer_info').run()
    expect(previewHmrcIdentity(p.db, partner, { environment, clientId: alder }).reason).toMatch(/refresh from HMRC/)
    p.db.prepare('DELETE FROM hmrc_relationships').run()
    expect(previewHmrcIdentity(p.db, partner, { environment, clientId: alder }).reason).toMatch(/authorisation/)
  })

  it('applies nothing before the identity is confirmed', () => {
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatStagger', value: '2' })).toThrow(/Confirm that the business/)
    expect(client(alder)).toMatchObject({ vat_stagger: '1' })
  })

  it('applies one previewed change as the person’s own, audited, and nothing else', () => {
    confirm()
    const before = client(alder) as Record<string, unknown>
    const r = applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatStagger', value: '2' })
    expect(client(alder)).toEqual({ ...before, vat_stagger: '2' })
    expect(r.suggestions.map((s) => s.id)).toEqual(['vatRegisteredOn', 'vatScheme', 'mtdVat'])
    expect(p.audit('hmrc.applySuggestion')).toEqual([expect.objectContaining({ summary: 'Applied HMRC’s suggestion: Set VAT periods to stagger 2', client_id: alder })])
    expect(p.audit('clients.update').at(-1)?.summary).toBeTruthy()
  })

  it('refuses a value other than the one previewed, and a flag', () => {
    confirm()
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatStagger', value: '3' })).toThrow(/look at the suggestions again/)
    p.db.prepare(`UPDATE clients SET vat_scheme = 'cash_accounting' WHERE id = ?`).run(alder)
    expect(preview().suggestions.find((s) => s.id === 'vatScheme')).toMatchObject({ kind: 'flag', action: null })
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatScheme', value: null })).toThrow(/look at the suggestions again/)
    expect(client(alder)).toMatchObject({ vat_stagger: '1', vat_scheme: 'cash_accounting' })
    expect(p.audit('hmrc.applySuggestion')).toHaveLength(0)
  })

  it('applies the registration date, the scheme and mtd_vat, each on its own', () => {
    confirm()
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatRegisteredOn', value: '2019-04-01' })
    expect(client(alder)).toMatchObject({ vat_registered_on: '2019-04-01', vat_scheme: null, mtd_vat: 0 })
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatScheme', value: 'flat_rate' })
    expect(client(alder)).toMatchObject({ vat_scheme: 'flat_rate', mtd_vat: 0 })
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'mtdVat', value: 1 })
    expect(client(alder)).toMatchObject({ mtd_vat: 1, vat_stagger: '1' })
    expect(p.audit('hmrc.applySuggestion')).toHaveLength(3)
  })

  it('adds the VAT service when HMRC has returns and it is off, never by itself', () => {
    p.db.prepare(`UPDATE client_services SET active = 0 WHERE client_id = ?`).run(alder)
    confirm()
    expect(preview().suggestions.find((s) => s.id === 'vatService')).toMatchObject({ problem: 'vat_service_off', value: 'quarterly' })
    expect(services(alder)).toEqual([expect.objectContaining({ service: 'vat', active: 0 })])
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatService', value: 'quarterly' })
    expect(services(alder)).toEqual([expect.objectContaining({ service: 'vat', active: 0 }), expect.objectContaining({ service: 'vat', frequency: 'quarterly', active: 1 })])
    expect(preview().suggestions.find((s) => s.id === 'vatService')).toBeUndefined()
  })

  it('ends the VAT service on HMRC’s final return’s end only when applied, for the date shown (P8.65f)', () => {
    obligations(alder, [['9999', '2026-08-01', '2026-08-31']])
    confirm()
    const before = { audit: auditCount(), client: client(alder), services: services(alder) }
    expect(preview().suggestions.find((s) => s.id === 'endVatService')).toMatchObject({ value: '2026-08-31', action: 'End the VAT service on 31 Aug 2026' })
    // Previewing writes nothing.
    expect({ audit: auditCount(), client: client(alder), services: services(alder) }).toEqual(before)
    // A date other than the one shown is refused.
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'endVatService', value: '2026-10-31' })).toThrow(/look at the suggestions again/)
    expect(services(alder)).toEqual(before.services)
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'endVatService', value: '2026-08-31' })
    expect(services(alder)).toEqual([expect.objectContaining({ service: 'vat', ends_on: '2026-08-31', active: 1 })])
    expect(p.audit('hmrc.applySuggestion')).toEqual([expect.objectContaining({ summary: 'Applied HMRC’s suggestion: End the VAT service on 31 Aug 2026', client_id: alder })])
    // Gone, and the ended service is not offered back.
    const ids = preview().suggestions.map((s) => s.id)
    expect(ids).not.toContain('endVatService')
    expect(ids).not.toContain('vatService')
  })

  it('offers nothing for a final return when the VAT service already ends there, and applies nothing unconfirmed (P8.65f)', () => {
    obligations(alder, [['9999', '2026-11-01', '2026-12-31']])
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'endVatService', value: '2026-12-31' })).toThrow(/Confirm that the business/)
    expect(services(alder)).toEqual([expect.objectContaining({ service: 'vat', ends_on: null })])
    p.db.prepare(`UPDATE client_services SET ends_on = '2026-12-31' WHERE client_id = ? AND service = 'vat'`).run(alder)
    expect(preview().suggestions.map((s) => s.id)).not.toContain('endVatService')
  })

  it('ends the VAT service at HMRC’s last period end when HMRC has no VAT record for the number, only when applied (P8.65o)', () => {
    // The identity was confirmed while the authorisation was ok (P8.62k); HMRC then lost the VAT record.
    confirm()
    p.db.prepare(`UPDATE hmrc_relationships SET state = 'not_found' WHERE client_id = ?`).run(alder)
    // Every stored obligation gone: the last period end still counts.
    p.db.prepare(`UPDATE vat_obligations SET gone_since = ? WHERE client_id = ?`).run(at, alder)
    const before = { audit: auditCount(), client: client(alder), services: services(alder) }
    expect(preview().suggestions.filter((s) => s.id === 'endVatService')).toEqual([
      expect.objectContaining({
        value: '2026-07-31',
        message: 'HMRC has no VAT record for this VAT number. Its last VAT period ended on 31 Jul 2026.',
        action: 'End the VAT service on 31 Jul 2026'
      })
    ])
    // Previewing writes nothing; a date other than the one shown is refused.
    expect({ audit: auditCount(), client: client(alder), services: services(alder) }).toEqual(before)
    expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'endVatService', value: '2026-04-30' })).toThrow(/look at the suggestions again/)
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'endVatService', value: '2026-07-31' })
    expect(services(alder)).toEqual([expect.objectContaining({ service: 'vat', ends_on: '2026-07-31' })])
    expect(p.audit('hmrc.applySuggestion')).toEqual([expect.objectContaining({ summary: 'Applied HMRC’s suggestion: End the VAT service on 31 Jul 2026', client_id: alder })])
    const ids = preview().suggestions.map((s) => s.id)
    expect(ids).not.toContain('endVatService')
    expect(ids).not.toContain('vatService')
  })

  it('offers nothing when HMRC has no VAT record but no obligation is stored, or the service already ends by then (P8.65o)', () => {
    p.db.prepare(`UPDATE hmrc_relationships SET state = 'not_found' WHERE client_id = ?`).run(alder)
    p.db.prepare(`UPDATE client_services SET ends_on = '2026-07-31' WHERE client_id = ? AND service = 'vat'`).run(alder)
    expect(preview().suggestions.map((s) => s.id)).not.toContain('endVatService')
    p.db.prepare(`UPDATE client_services SET ends_on = NULL WHERE client_id = ? AND service = 'vat'`).run(alder)
    expect(preview().suggestions.map((s) => s.id)).toContain('endVatService')
    p.db.prepare('DELETE FROM vat_obligations WHERE client_id = ?').run(alder)
    expect(preview().suggestions.map((s) => s.id)).not.toContain('endVatService')
  })

  it('switches the MTD for Income Tax service on and off as HMRC’s status per year suggests', () => {
    confirm()
    const mandated: ItsaYearStatus[] = [{ taxYear: '2026-27', status: 'mtd_mandated' }]
    expect(preview(staff, mandated).suggestions.find((s) => s.id === 'mtdIncomeTax')?.value).toBe('2026-04-06')
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'mtdIncomeTax', value: '2026-04-06', itsa: mandated })
    expect(services(alder).at(-1)).toMatchObject({ service: 'mtd_income_tax', frequency: 'quarterly', starts_on: '2026-04-06', active: 1 })
    const exemptNext: ItsaYearStatus[] = [...mandated, { taxYear: '2027-28', status: 'mtd_exempt' }]
    applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'mtdIncomeTax', value: '2027-04-05', itsa: exemptNext })
    expect(services(alder).at(-1)).toMatchObject({ service: 'mtd_income_tax', ends_on: '2027-04-05', active: 1 })
    expect(p.audit('hmrc.applySuggestion')).toHaveLength(2)
  })

  it('gives no shared VAT number for a client alone on it', () => {
    expect(sharedVatNumber(p.db, alder)).toBeNull()
    expect(previewHmrcIdentity(p.db, staff, { environment, clientId: alder }).shared).toBeNull()
  })

  it('names the live clients sharing the VAT number, then the one named to file, and drops a client that has left', async () => {
    const group = await p.client('Alder Group Holdings Ltd', { vatNumber: VRN }, [])
    const third = await p.client('Alder Three Ltd', { vatNumber: `GB${VRN}` }, [])
    const name = (id: number): string => (p.db.prepare('SELECT name FROM clients WHERE id = ?').get(id) as { name: string }).name
    const all = [alder, group, third].map((id) => ({ id, name: expect.stringContaining(name(id)) }))
    expect(sharedVatNumber(p.db, alder)).toEqual({ clients: all, filer: null })
    expect(previewHmrcIdentity(p.db, staff, { environment, clientId: alder }).shared).toEqual({ clients: all, filer: null })

    nameVatFilingClient(p.db, partner, { clientId: group, now: NOW })
    for (const id of [alder, group, third]) expect(sharedVatNumber(p.db, id)).toEqual({ clients: all, filer: all[1] })

    p.db.prepare(`UPDATE clients SET status = 'former_client' WHERE id = ?`).run(third)
    expect(sharedVatNumber(p.db, alder)?.clients.map((c) => c.id)).toEqual([alder, group])
    expect(sharedVatNumber(p.db, third)).toBeNull()

    // The VRN, in any spelling, never appears in what is returned.
    const shown = JSON.stringify(previewHmrcIdentity(p.db, staff, { environment, clientId: alder }))
    expect(shown).not.toContain(VRN)
    expect(shown).not.toContain(vatFingerprint(VRN))

    p.db.prepare(`UPDATE clients SET status = 'former_client' WHERE id = ?`).run(group)
    expect(sharedVatNumber(p.db, alder)).toBeNull()
  })

  describe('the identity on what HMRC returns (P8.62k, OD-78 (c))', () => {
    const identity = (actor = staff) => previewHmrcIdentity(p.db, actor, { environment, clientId: alder })
    const nameless = (registered: string | null = '2019-04-01'): void => {
      p.db.prepare('UPDATE vat_customer_info SET business_name = NULL, effective_registration_date = ? WHERE client_id = ?').run(registered, alder)
    }
    const registeredOn = (id: number, on: string | null): void => {
      p.db.prepare('UPDATE clients SET vat_registered_on = ? WHERE id = ?').run(on, id)
    }
    const fact = (id: string, actor = staff) => identity(actor).match.facts.find((f) => f.id === id)

    it('offers the confirmation with no name when the registration date matches, with the warning that HMRC gives no name', () => {
      nameless()
      registeredOn(alder, '2019-04-01')
      const shown = identity(manager)
      expect(shown).toMatchObject({ hmrcBusinessName: null, hmrcRegisteredOn: '2019-04-01', canConfirm: true, reason: null })
      expect(shown.match).toMatchObject({ basis: 'facts', possibleMatches: [], recommended: { action: 'confirm' } })
      expect(shown.match.warning).toBe(NO_NAME_WARNING)
      expect(fact('registrationDate')).toMatchObject({ agreement: 'match', record: '1 Apr 2019', hmrc: '1 Apr 2019' })
      expect(fact('name')).toMatchObject({ agreement: 'unknown', hmrc: null })
      expect(fact('authorisation')).toMatchObject({ agreement: 'match', hmrc: 'Authorised' })

      const before = { client: client(alder), services: services(alder) }
      expect(() => confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: 'ALDER BAKERIES LIMITED', registeredOn: '2019-04-01', now: NOW })).toThrow(/different business name/)
      expect(() => confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: null, registeredOn: '2020-01-01', now: NOW })).toThrow(/different registration date/)
      expect(p.audit('hmrc.confirmIdentity')).toHaveLength(0)
      expect(confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: null, registeredOn: '2019-04-01', now: NOW })).toMatchObject({ confirmed: true })
      expect(p.audit('hmrc.confirmIdentity')).toHaveLength(1)
      expect({ client: client(alder), services: services(alder) }).toEqual(before)
    })

    it('still offers it with no name and no date on the record, recommending a check with HMRC', () => {
      nameless()
      const shown = identity(partner)
      expect(shown.canConfirm).toBe(true)
      expect(shown.match).toMatchObject({ basis: 'facts', recommended: { action: 'checkWithHmrc' } })
      expect(shown.match.warning).toContain(NO_NAME_WARNING)
      expect(shown.match.warning).toContain('no VAT registration date')
      expect(fact('registrationDate')).toMatchObject({ agreement: 'unknown', record: null })
    })

    it('recommends confirming when the Check name agrees, and updating the date when only the date differs', () => {
      registeredOn(alder, '2019-04-01')
      expect(identity(manager).match).toMatchObject({ basis: 'name', warning: null, recommended: { action: 'confirm' } })
      registeredOn(alder, '2018-01-01')
      const shown = identity(manager)
      expect(shown.canConfirm).toBe(true)
      expect(shown.match.recommended).toMatchObject({ action: 'updateRegistrationDate' })
      expect(shown.match.warning).toMatch(/registration date, 1 Apr 2019, differs/)
      expect((client(alder) as { vat_registered_on: string }).vat_registered_on).toBe('2018-01-01')
    })

    it('never blocks the confirmation when the Check name differs: it warns and recommends correcting the VAT number', () => {
      p.db.prepare(`UPDATE vat_customer_info SET business_name = 'BIRCH JOINERY LIMITED' WHERE client_id = ?`).run(alder)
      const shown = identity(manager)
      expect(shown).toMatchObject({ canConfirm: true, namesMatch: false })
      expect(shown.match).toMatchObject({ basis: 'name', recommended: { action: 'correctVatNumber' } })
      expect(fact('name')).toMatchObject({ agreement: 'differs', hmrc: 'BIRCH JOINERY LIMITED' })
      expect(shown.match.warning).toMatch(/differs from the client’s record/)
      expect(confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: 'BIRCH JOINERY LIMITED', registeredOn: '2019-04-01', now: NOW }).confirmed).toBe(true)
    })

    it('names another live client with the same name key as the name HMRC gave, or as this client', async () => {
      const birch = await p.client('Birch Joinery Ltd', { vatNumber: 'GB 200000002' }, [])
      const twin = await p.client('The Alder Bakeries Limited', {}, [])
      const gone = await p.client('Birch Joinery Limited', {}, [])
      p.db.prepare(`UPDATE clients SET status = 'former_client' WHERE id = ?`).run(gone)
      p.db.prepare(`UPDATE vat_customer_info SET business_name = 'BIRCH JOINERY LIMITED' WHERE client_id = ?`).run(alder)
      const shown = identity(manager)
      expect(shown.match.possibleMatches).toEqual([
        { clientId: birch, displayName: expect.stringContaining('Birch Joinery Ltd'), shares: ['hmrcName'] },
        { clientId: twin, displayName: expect.stringContaining('The Alder Bakeries Limited'), shares: ['name'] }
      ])
      expect(shown.match.recommended.action).toBe('correctVatNumber')
      expect(shown.match.recommended.sentence).toContain('Birch Joinery Ltd')
      expect(shown.match.warning).toContain('has the same name as this client')
      expect(JSON.stringify(shown)).not.toContain('200000002')
    })

    it('recommends choosing the client that files for a shared number, until one is named', async () => {
      nameless()
      registeredOn(alder, '2019-04-01')
      const group = await p.client('Alder Group Holdings Ltd', { vatNumber: VRN }, [])
      registeredOn(group, '2019-04-01')
      const shown = identity(manager)
      expect(shown.canConfirm).toBe(true)
      expect(shown.match.possibleMatches).toEqual([{ clientId: group, displayName: expect.stringContaining('Alder Group Holdings Ltd'), shares: ['vatNumber', 'registrationDate'] }])
      expect(shown.match.recommended.action).toBe('chooseFiler')
      expect(shown.match.warning).toContain('The same VAT number is on')
      nameVatFilingClient(p.db, partner, { clientId: alder, now: NOW })
      expect(identity(manager).match.recommended.action).toBe('confirm')
      const all = JSON.stringify(identity(manager))
      expect(all).not.toContain(VRN)
      expect(all).not.toContain(vatFingerprint(VRN))
    })

    it('lets staff read the match but not confirm, and waits for an authorisation that is ok and for HMRC’s answer', () => {
      nameless()
      const before = auditCount()
      const shown = identity(staff)
      expect(shown).toMatchObject({ canConfirm: false, reason: 'Only a manager or partner can confirm the business HMRC returns.' })
      expect(shown.match.recommended.action).toBe('checkWithHmrc')
      expect(() => confirmPreviewedIdentity(p.db, staff, { environment, clientId: alder, businessName: null, registeredOn: '2019-04-01', now: NOW })).toThrow(/manager or partner/)
      expect(auditCount()).toBe(before)

      p.db.prepare(`UPDATE hmrc_relationships SET state = 'not_authorised'`).run()
      expect(identity(manager)).toMatchObject({ canConfirm: false, reason: expect.stringMatching(/authorisation/) })
      expect(fact('authorisation', manager)).toMatchObject({ agreement: 'differs', hmrc: 'Not authorised' })
      expect(() => confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: null, now: NOW })).toThrow(/authorisation/)
    })

    it('matches purely: a date that fits another client, a postcode, and nothing listed for a client sharing nothing', () => {
      const input = (o: Partial<IdentityMatchInput> = {}): IdentityMatchInput => ({
        record: { names: ['Alder Bakeries Ltd', 'Alder’s'], vatRegisteredOn: '2018-01-01', postcode: 'ab1 2cd', companiesHouseName: 'ALDER BAKERIES LIMITED', companiesHousePostcode: null },
        hmrc: { registeredOn: '2019-04-01', checkName: null, checkPostcode: null, authorisation: 'ok' },
        others: [
          { id: 7, displayName: 'Alder’s (ALD007)', names: ['Alder’s'], vatRegisteredOn: '2019-04-01', sameVatNumber: false },
          { id: 8, displayName: 'Cedar Ltd (CED008)', names: ['Cedar Ltd'], vatRegisteredOn: '2019-04-01', sameVatNumber: false }
        ],
        filerNamed: false,
        ...o
      })
      const byDate = matchHmrcIdentity(input())
      expect(byDate.possibleMatches).toEqual([{ clientId: 7, displayName: 'Alder’s (ALD007)', shares: ['name', 'registrationDate'] }])
      expect(byDate.recommended).toEqual({ action: 'correctVatNumber', sentence: expect.stringContaining('Alder’s (ALD007)') })
      const checked = matchHmrcIdentity(input({ hmrc: { registeredOn: '2018-01-01', checkName: 'Alder Bakeries Limited', checkPostcode: 'AB1 2CD', authorisation: 'ok' }, others: [] }))
      expect(checked).toMatchObject({ basis: 'name', warning: null, possibleMatches: [], recommended: { action: 'confirm' } })
      expect(checked.facts.map((f) => f.agreement)).toEqual(['match', 'match', 'match', 'match'])
      const postcode = matchHmrcIdentity(input({ hmrc: { registeredOn: '2018-01-01', checkName: 'Alder Bakeries Limited', checkPostcode: 'ZZ9 9ZZ', authorisation: 'ok' }, others: [] }))
      expect(postcode.facts.find((f) => f.id === 'postcode')?.agreement).toBe('differs')
      expect(postcode.recommended.action).toBe('confirm')
      expect(postcode.warning).toMatch(/postcode/)
    })
  })

  describe('checking an identity again before it is saved (P8.62n, the owner’s addition to OD-78)', () => {
    const edit = (o: Partial<{ vatNumber: string | null; name: string; tradingName: string | null; vatRegisteredOn: string | null }> = {}, actor = staff) =>
      previewIdentityChange(p.db, actor, { environment, clientId: alder, vatNumber: `GB ${VRN}`, name: 'Alder Bakeries Ltd', tradingName: null, vatRegisteredOn: '2019-04-01', ...o })
    const snapshot = () => ({ audit: auditCount(), clients: p.db.prepare('SELECT * FROM clients ORDER BY id').all(), relationships: p.db.prepare('SELECT * FROM hmrc_relationships').all() })

    it('names the other client an edited VAT number belongs to, says the feed stops and the confirmation is asked again, and writes nothing', async () => {
      const birch = await p.client('Birch Joinery Ltd', { vatNumber: 'GB 200000002' }, [])
      const before = snapshot()
      const r = edit({ vatNumber: '200000002' })
      expect(r).toMatchObject({ vatNumberChanged: true, hmrcRecord: 'otherNumber' })
      expect(r.match.possibleMatches).toEqual([{ clientId: birch, displayName: expect.stringContaining('Birch Joinery Ltd'), shares: ['vatNumber'] }])
      expect(r.match.recommended.action).toBe('chooseFiler')
      expect(r.notice).toMatch(/feed for this client stops.*confirm the business again/)
      expect(r.warning).toContain(r.notice)
      expect(r.warning).toContain('The same VAT number is on')
      // The stored number's name and date are not compared with another number, and its authorisation is not the new one's.
      expect(r.match.facts.find((f) => f.id === 'name')).toMatchObject({ hmrc: null, agreement: 'unknown' })
      expect(r.match.facts.find((f) => f.id === 'authorisation')).toMatchObject({ hmrc: null, agreement: 'unknown' })
      const all = JSON.stringify(r)
      expect(all).not.toContain('200000002')
      expect(all).not.toContain(vatFingerprint('200000002'))
      expect(snapshot()).toEqual(before)
    })

    it('says an edit that fits HMRC’s stored record fits, with the number the same however it is typed', () => {
      const r = edit({ vatNumber: VRN })
      expect(r).toMatchObject({ vatNumberChanged: false, hmrcRecord: 'fits', notice: null, warning: null })
      expect(r.match).toMatchObject({ basis: 'name', possibleMatches: [], recommended: { action: 'confirm' } })
      // The stored record has no date yet, so the match shown on the tab is another one.
      expect(r.matchKey).not.toBe(previewHmrcIdentity(p.db, staff, { environment, clientId: alder }).matchKey)
    })

    it('says when an edited name or date no longer fits HMRC’s record, and names a client with the new name', async () => {
      const cedar = await p.client('Cedar Mills Ltd', {}, [])
      const renamed = edit({ name: 'Cedar Mills Limited' })
      expect(renamed).toMatchObject({ vatNumberChanged: false, hmrcRecord: 'differs' })
      expect(renamed.match.possibleMatches).toEqual([{ clientId: cedar, displayName: expect.stringContaining('Cedar Mills Ltd'), shares: ['name'] }])
      expect(renamed.match.recommended.action).toBe('correctVatNumber')
      expect(edit({ vatRegisteredOn: '2018-01-01' })).toMatchObject({ hmrcRecord: 'differs', match: { recommended: { action: 'updateRegistrationDate' } } })
      p.db.prepare('DELETE FROM vat_customer_info').run()
      expect(edit().hmrcRecord).toBe('none')
    })

    it('keeps a member of staff to their own clients, and gives a first VAT number its own notice', async () => {
      const other = await p.client('Elm Ltd', {}, [])
      expect(() => previewIdentityChange(p.db, staff, { environment, clientId: other, vatNumber: null, name: 'Elm Ltd', tradingName: null, vatRegisteredOn: null })).toThrow()
      const first = previewIdentityChange(p.db, partner, { environment, clientId: other, vatNumber: '300000003', name: 'Elm Ltd', tradingName: null, vatRegisteredOn: null })
      expect(first).toMatchObject({ vatNumberChanged: true, hmrcRecord: 'otherNumber' })
      expect(first.notice).toMatch(/new to the client/)
    })

    it('refuses a confirmation after another person changed the record, and takes it for the match as it now stands', async () => {
      const shown = previewHmrcIdentity(p.db, manager, { environment, clientId: alder })
      expect(shown.matchKey).toMatch(/^[0-9a-f]{64}$/)
      // Another person adds a client with the same name meanwhile.
      await p.client('Alder Bakeries Limited', {}, [])
      const send = (matchKey: string) => confirmPreviewedIdentity(p.db, manager, { environment, clientId: alder, businessName: 'ALDER BAKERIES LIMITED', registeredOn: '2019-04-01', matchKey, now: NOW })
      expect(() => send(shown.matchKey)).toThrow(IDENTITY_CHANGED)
      expect(p.audit('hmrc.confirmIdentity')).toHaveLength(0)
      const again = previewHmrcIdentity(p.db, manager, { environment, clientId: alder })
      expect(again.match.possibleMatches).toHaveLength(1)
      expect(send(again.matchKey).confirmed).toBe(true)
    })

    it('refuses a suggestion when the identity shown with it is no longer the one the data gives', () => {
      confirm()
      const shown = previewHmrcIdentity(p.db, staff, { environment, clientId: alder }).matchKey
      p.db.prepare(`UPDATE clients SET name = 'Alder Bakehouse Ltd' WHERE id = ?`).run(alder)
      expect(() => applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatStagger', value: '2', identityKey: shown })).toThrow(IDENTITY_CHANGED)
      expect(client(alder)).toMatchObject({ vat_stagger: '1' })
      expect(p.audit('hmrc.applySuggestion')).toHaveLength(0)
      const now = previewHmrcIdentity(p.db, staff, { environment, clientId: alder }).matchKey
      applyHmrcSuggestion(p.db, staff, { environment, clientId: alder, now: NOW, id: 'vatStagger', value: '2', identityKey: now })
      expect(client(alder)).toMatchObject({ vat_stagger: '2' })
    })
  })

  it('keeps a member of staff to their own clients', async () => {
    const other = await p.client('Birch Joinery Ltd', { vatNumber: 'GB 200000002' }, [])
    expect(() => previewHmrcUpdates(p.db, staff, { environment, clientId: other, now: NOW })).toThrow()
    expect(() => previewHmrcIdentity(p.db, staff, { environment, clientId: other })).toThrow()
    expect(previewHmrcUpdates(p.db, partner, { environment, clientId: other, now: NOW }).suggestions).toEqual([])
  })
})
