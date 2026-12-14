import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearOnboardingEvidence, registerOnboardingEvidence } from '@main/records/compliance'
import { VAT_EVIDENCE_WITHOUT_SERVICE } from '@shared/domain/deadlines'
import { NOW, manager, practice, staff, type Practice } from './helpers'

const keys = (items: Array<{ key: string }>): string[] => items.map((i) => i.key).sort()

describe('onboarding gaps by type of client and service', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })
  afterEach(() => clearOnboardingEvidence())

  it('never asks an individual for company details', async () => {
    const id = await p.client('Ann Alder', {}, [], 'individual')
    const gaps = await p.ok('partner', 'onboarding.forClient', { clientId: id })
    expect(keys(gaps.items)).toEqual(['aml_check', 'email', 'engagement_letter', 'nino', 'phone', 'signed_64_8', 'utr'])
    expect(gaps.items.every((i) => i.status === 'missing')).toBe(true)
  })

  it('asks a company for its company details, assuming its usual work while no services are recorded', async () => {
    const id = await p.client('Alder Bakeries Ltd')
    const gaps = await p.ok('partner', 'onboarding.forClient', { clientId: id })
    expect(keys(gaps.items)).toEqual(
      ['aml_check', 'auth_code', 'company_number', 'contact_name', 'ct_utr', 'director', 'email', 'engagement_letter', 'incorporation_date', 'phone', 'signed_64_8', 'year_end'].sort()
    )
  })

  it('follows the services once there are some', async () => {
    const id = await p.client('Birch Payroll Ltd', {}, ['payroll', 'vat'])
    const gaps = await p.ok('partner', 'onboarding.forClient', { clientId: id })
    const asked = keys(gaps.items)
    expect(asked).toContain('paye_ref')
    expect(asked).toContain('vat_number')
    expect(asked).toContain('vat_stagger')
    expect(asked).toContain('signed_64_8')
    expect(asked).not.toContain('auth_code')
    expect(asked).not.toContain('ct_utr')
    // Partnerships and trusts get their own.
    const birch = await p.client('Birch & Sons', {}, ['partnership_return'], 'partnership')
    expect(keys((await p.ok('partner', 'onboarding.forClient', { clientId: birch })).items)).toEqual(
      ['aml_check', 'contact_name', 'email', 'engagement_letter', 'partners', 'partnership_utr', 'phone', 'signed_64_8'].sort()
    )
    const trust = await p.client('Elm Family Trust', {}, [], 'trust')
    expect(keys((await p.ok('partner', 'onboarding.forClient', { clientId: trust })).items)).toContain('trustees')
  })

  it('asks for the VAT registration date only while the VAT service is on, and counts it once it is on the record', async () => {
    const status = async (clientId: number): Promise<string | undefined> =>
      (await p.ok('partner', 'onboarding.forClient', { clientId })).items.find((i) => i.key === 'vat_registered_on')?.status
    const vat = await p.client('Hazel Wines Ltd', {}, ['vat'])
    const gap = (await p.ok('partner', 'onboarding.forClient', { clientId: vat })).items.find((i) => i.key === 'vat_registered_on')
    expect(gap).toMatchObject({ label: 'VAT registration date', status: 'missing' })
    // The clients contract carries the field from P8.23c; the column is set directly until then.
    p.db.prepare('UPDATE clients SET vat_registered_on = ? WHERE id = ?').run('2019-04-01', vat)
    expect(await status(vat)).toBe('provided')
    // Without the VAT service it isn't asked, whether or not the date is held.
    const noVat = await p.client('Hazel Joinery Ltd', {}, ['accounts'])
    expect(await status(noVat)).toBeUndefined()
    p.db.prepare('UPDATE clients SET vat_registered_on = ? WHERE id = ?').run('2019-04-01', noVat)
    expect(await status(noVat)).toBeUndefined()
  })

  it('names VAT work on file with no VAT service in the deadline note’s words, until the service is added (C6.4a)', async () => {
    const ALDER = { yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' }
    const gap = async (clientId: number): Promise<{ label: string; reason: string; status: string } | undefined> =>
      (await p.ok('partner', 'onboarding.forClient', { clientId })).items.find((i) => i.key === 'vat_service')
    const listed = async (): Promise<Record<string, string[]>> =>
      Object.fromEntries((await p.ok('partner', 'onboarding.gaps', undefined)).rows.map((r) => [r.client.name, r.gaps.map((g) => g.key)]))
    // A VAT number on the record and no VAT service.
    const hazel = await p.client('Hazel Wines Ltd', { ...ALDER, companyNumber: '01234567', vatNumber: 'GB999999973', vatStagger: '1' }, ['accounts'])
    expect(await gap(hazel)).toMatchObject({ label: 'VAT service', reason: VAT_EVIDENCE_WITHOUT_SERVICE, status: 'missing' })
    // A VAT return filed while the service ran, the service since taken off: history, with no number.
    const elm = await p.client('Elm Bakers Ltd', { ...ALDER, companyNumber: '07222222', vatStagger: '1' }, ['vat'])
    expect(await gap(elm)).toBeUndefined()
    const [quarter] = p.deadlines(elm).filter((r) => r.kind === 'vat_return' && r.period_end === '2026-09-30')
    await p.ok('partner', 'deadlines.markFiled', { id: quarter.id, doneOn: '2026-10-20' })
    const { id: elmVat } = p.db.prepare("SELECT id FROM client_services WHERE client_id = ? AND service = 'vat'").get(elm) as { id: number }
    await p.ok('partner', 'clients.removeService', { id: elmVat })
    expect(await gap(elm)).toMatchObject({ reason: VAT_EVIDENCE_WITHOUT_SERVICE, status: 'missing' })
    // A client with the service, and one with neither fact, are not asked.
    const birch = await p.client('Birch Wines Ltd', { ...ALDER, companyNumber: '07654321', vatNumber: 'GB999999973', vatStagger: '1' }, ['accounts', 'vat'])
    const cedar = await p.client('Cedar Joinery Ltd', { ...ALDER, companyNumber: '07111111' }, ['accounts'])
    expect([await gap(birch), await gap(cedar)]).toEqual([undefined, undefined])
    // The worklist lists it among the client's gaps, with its own chip.
    const before = await listed()
    expect(before['Hazel Wines Ltd']).toContain('vat_service')
    expect(before['Elm Bakers Ltd']).toContain('vat_service')
    expect(before['Birch Wines Ltd'] ?? []).not.toContain('vat_service')
    expect(before['Cedar Joinery Ltd'] ?? []).not.toContain('vat_service')
    expect((await p.ok('partner', 'onboarding.gaps', undefined)).requirements.find((r) => r.key === 'vat_service')).toMatchObject({ label: 'VAT service', reason: VAT_EVIDENCE_WITHOUT_SERVICE, clients: 2 })
    // Adding the service closes it; what the VAT service itself needs is asked instead.
    await p.ok('partner', 'clients.saveService', { clientId: hazel, values: { service: 'vat', frequency: 'quarterly' } })
    expect(await gap(hazel)).toBeUndefined()
    expect((await listed())['Hazel Wines Ltd']).not.toContain('vat_service')
    expect(keys((await p.ok('partner', 'onboarding.forClient', { clientId: hazel })).items)).toContain('vat_registered_on')
    // A person may waive it with a reason; a client the practice no longer acts for is not asked.
    const waived = await p.ok('partner', 'onboarding.mark', { clientId: elm, requirement: 'vat_service', status: 'waived', reason: 'Deregistered for VAT in October 2026' })
    expect(waived.items.find((i) => i.key === 'vat_service')).toMatchObject({ status: 'waived', markReason: 'Deregistered for VAT in October 2026' })
    await p.ok('partner', 'clients.setStatus', { ids: [elm], status: 'former_client' })
    expect(await gap(elm)).toBeUndefined()
    expect(Object.keys(await listed())).not.toContain('Elm Bakers Ltd')
  })

  it('counts what is held on contact records and registers', async () => {
    const id = await p.client('Alder Bakeries Ltd', { companyNumber: '01234567', yearEnd: { month: 3, day: 31 }, incorporationDate: '2014-06-02' }, ['accounts'])
    await p.ok('partner', 'clients.saveContact', { clientId: id, values: { name: 'Ann Alder', role: 'director', email: 'ann@alder.example', mobile: '07700 900123' } })
    const gaps = await p.ok('partner', 'onboarding.forClient', { clientId: id })
    const status = Object.fromEntries(gaps.items.map((i) => [i.key, [i.status, i.source]]))
    expect(status.email).toEqual(['provided', 'record'])
    expect(status.phone).toEqual(['provided', 'record'])
    expect(status.director).toEqual(['provided', 'record'])
    expect(status.contact_name).toEqual(['provided', 'record'])
    expect(status.company_number).toEqual(['provided', 'record'])
    expect(status.auth_code).toEqual(['missing', null])
    // Missing ones come first.
    expect(gaps.items[0].status).toBe('missing')
  })

  it('leaves out clients the practice no longer acts for', async () => {
    const id = await p.client('Juniper Joinery Ltd')
    expect((await p.ok('partner', 'onboarding.gaps', undefined)).rows.map((r) => r.client.id)).toEqual([id])
    await p.ok('partner', 'clients.setStatus', { ids: [id], status: 'former_client' })
    const list = await p.ok('partner', 'onboarding.gaps', undefined)
    expect(list.rows).toEqual([])
    expect(list.totals.clientsChecked).toBe(0)
    const one = await p.ok('partner', 'onboarding.forClient', { clientId: id })
    expect(one.noLonger).toBe(true)
    expect(one.items).toEqual([])
    expect((await p.refused('partner', 'onboarding.mark', { clientId: id, requirement: 'email', status: 'provided' })).code).toBe('conflict')
  })

  it('lets another part of the app answer a requirement', async () => {
    const id = await p.client('Ann Alder', {}, [], 'individual')
    registerOnboardingEvidence({ id: 'aml.checks', requirement: 'aml_check', provided: (_db, ids) => new Set(ids.filter((x) => x === id)) })
    const item = (await p.ok('partner', 'onboarding.forClient', { clientId: id })).items.find((i) => i.key === 'aml_check')
    expect(item).toMatchObject({ status: 'provided', source: 'evidence' })
    expect(() => registerOnboardingEvidence({ id: 'x', requirement: 'not_a_thing', provided: () => new Set() })).toThrow()
  })
})

describe('marking gaps by hand', () => {
  let p: Practice
  let id: number
  beforeEach(async () => {
    p = practice()
    id = await p.client('Ann Alder', { assignedToId: staff.id }, ['self_assessment'], 'individual')
  })

  it('keeps Provided and Waived (with its reason) through a recheck', async () => {
    await p.ok('staff', 'onboarding.mark', { clientId: id, requirement: 'engagement_letter', status: 'provided' })
    const waived = await p.ok('staff', 'onboarding.mark', { clientId: id, requirement: 'phone', status: 'waived', reason: 'Prefers email only' })
    expect(waived.items.find((i) => i.key === 'phone')).toMatchObject({ status: 'waived', source: 'mark', markReason: 'Prefers email only', markedBy: staff.name })
    const r = await p.ok('manager', 'onboarding.recheck', undefined)
    expect(r.marksSettled).toBe(0)
    expect(r.checkedAt).toBe(NOW.toISOString())
    const after = await p.ok('staff', 'onboarding.forClient', { clientId: id })
    expect(after.items.find((i) => i.key === 'engagement_letter')?.status).toBe('provided')
    expect(after.items.find((i) => i.key === 'phone')?.status).toBe('waived')
    expect(p.audit('onboarding.mark').map((a) => a.summary)).toEqual(['Marked “Engagement letter” as provided for Ann Alder', 'Waived “Phone number” for Ann Alder: Prefers email only'])
    const list = await p.ok('staff', 'onboarding.gaps', undefined)
    expect(list.checkedAt).toBe(NOW.toISOString())
    expect(list.rows[0].gaps.map((g) => g.key)).not.toContain('phone')
  })

  it('flags a field again when it is cleared, once the record has had it', async () => {
    await p.ok('staff', 'onboarding.mark', { clientId: id, requirement: 'email', status: 'provided' })
    await p.ok('staff', 'clients.update', { id, values: { email: 'ann@alder.example' } })
    const filled = await p.ok('staff', 'onboarding.forClient', { clientId: id })
    expect(filled.items.find((i) => i.key === 'email')).toMatchObject({ status: 'provided', source: 'record' })
    expect(p.audit('onboarding.settle')[0].summary).toBe('Ann Alder’s record now has “Email address”, so the mark made by hand was dropped')
    await p.ok('staff', 'clients.update', { id, values: { email: null } })
    const cleared = await p.ok('staff', 'onboarding.forClient', { clientId: id })
    expect(cleared.items.find((i) => i.key === 'email')?.status).toBe('missing')
  })

  it('refuses marks that make no sense, and takes a mark back', async () => {
    expect((await p.refused('staff', 'onboarding.mark', { clientId: id, requirement: 'phone', status: 'waived' })).field).toBe('reason')
    expect((await p.refused('staff', 'onboarding.mark', { clientId: id, requirement: 'company_number', status: 'provided' })).message).toBe(
      '“Company number” isn’t asked of this client: it doesn’t apply to an individual with these services.'
    )
    expect((await p.refused('staff', 'onboarding.mark', { clientId: id, requirement: 'made_up', status: 'provided' })).field).toBe('requirement')
    await p.ok('staff', 'clients.update', { id, values: { phone: '0113 496 0000' } })
    expect((await p.refused('staff', 'onboarding.mark', { clientId: id, requirement: 'phone', status: 'provided' })).message).toBe('“Phone number” is already on Ann Alder’s record, so there’s nothing to mark.')
    await p.ok('staff', 'onboarding.mark', { clientId: id, requirement: 'nino', status: 'provided' })
    const back = await p.ok('staff', 'onboarding.unmark', { clientId: id, requirement: 'nino' })
    expect(back.items.find((i) => i.key === 'nino')?.status).toBe('missing')
    expect((await p.refused('staff', 'onboarding.unmark', { clientId: id, requirement: 'nino' })).code).toBe('not_found')
  })

  it('gives the worklist chips per requirement with counts, scoped to the person', async () => {
    const other = await p.client('Cedar Consulting Ltd', { assignedToId: manager.id })
    const everyone = await p.ok('manager', 'onboarding.gaps', undefined)
    expect(everyone.rows.map((r) => r.client.name)).toEqual(['Ann Alder', 'Cedar Consulting Ltd'])
    expect(everyone.requirements.find((r) => r.key === 'email')?.clients).toBe(2)
    expect(everyone.requirements.find((r) => r.key === 'director')?.clients).toBe(1)
    expect(everyone.requirements[0].clients).toBeGreaterThanOrEqual(everyone.requirements.at(-1)!.clients)
    expect(everyone.totals.gaps).toBe(everyone.rows.reduce((n, r) => n + r.gaps.length, 0))
    expect(everyone.people.map((x) => x.name)).toEqual(['Morgan Manager', 'Sam Staff'])
    const mine = await p.ok('staff', 'onboarding.gaps', undefined)
    expect(mine.rows.map((r) => r.client.id)).toEqual([id])
    expect((await p.refused('staff', 'onboarding.forClient', { clientId: other })).code).toBe('forbidden')
    const recheck = await p.ok('staff', 'onboarding.recheck', undefined)
    expect(recheck.clientsChecked).toBe(1)
  })
})
