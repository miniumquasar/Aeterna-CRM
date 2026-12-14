import { beforeEach, describe, expect, it } from 'vitest'
import { renewalNotices } from '@main/references/practice'
import { practice, type Practice } from './helpers'

describe('the practice’s own identifiers', () => {
  let p: Practice
  beforeEach(() => {
    p = practice()
  })

  it('shows the firm record’s references beside the identifiers, and only managers and partners change them', async () => {
    await p.ok('partner', 'firm.update', { name: 'Test Practice LLP', vatNumber: 'GB 999 9999 73', payeRef: '123/AB45678' } as never)
    const o = await p.ok('staff', 'practice.overview', undefined)
    expect(o.firm.details?.name).toBe('Test Practice LLP')
    expect(o.fromFirm.map((f) => [f.kind, f.value, f.display])).toEqual([
      ['firm_company_number', null, null],
      ['firm_vat_number', 'GB999999973', 'GB 999 9999 73'],
      ['firm_ct_utr', null, null],
      ['firm_paye_reference', '123/AB45678', '123/AB45678']
    ])
    expect(o.counts).toEqual({ held: 2, dueSoon: 0, overdue: 0 })
    expect(o.canEdit).toBe(false)
    expect(o.logins).toEqual([])
    expect(o.vault.setUp).toBe(false)
    expect((await p.refused('staff', 'practice.saveIdentifier', { values: { kind: 'agent_reference_number', value: 'XARN1234567' } })).code).toBe('forbidden')
    const r = await p.ok('manager', 'practice.saveIdentifier', { values: { kind: 'agent_reference_number', value: 'xarn 1234567' } })
    expect(r.identifier).toMatchObject({ kind: 'agent_reference_number', kindLabel: 'Agent reference number (ARN)', value: 'XARN1234567', categoryLabel: 'HMRC agent identity', note: null, renewal: { state: 'none' } })
    expect(r.note).toBeNull()
    expect(p.audit('practice.addIdentifier')[0]).toMatchObject({ actor_name: 'Morgan Manager', summary: 'Added the practice’s agent reference number (ARN)', after: { value: 'XARN1234567' } })
    // One agent reference number only.
    expect((await p.refused('manager', 'practice.saveIdentifier', { values: { kind: 'agent_reference_number', value: 'XARN7654321' } })).message).toBe('The practice already has a agent reference number (ARN). Edit that one instead.')
    // The firm record's own references are changed in Settings → Firm details.
    expect((await p.refused('manager', 'practice.saveIdentifier', { values: { kind: 'firm_vat_number', value: 'GB999999973' } })).message).toContain('Settings → Firm details')
    expect((await p.refused('manager', 'practice.saveIdentifier', { values: { kind: 'eori_gb', value: 'GB123456782000' } })).field).toBe('kind')
  })

  it('keeps a value that fails its check, with a note and a data issue that resolves itself when corrected', async () => {
    const r = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'ico_registration', value: 'A1234567', renewalDue: '2027-03-01' } })
    expect(r.identifier.note).toEqual({ verdict: 'invalid', note: 'An ICO registration number is 8 characters starting with Z (for example Z1234567 or ZA123456).' })
    expect(r.note).toBe('The ICO registration number doesn’t pass its check, so it was saved as entered and flagged under Issues.')
    expect(p.issues()).toEqual([{ dedupe_key: `reference:practice_identifier:${r.identifier.id}:value`, status: 'open', title: 'The practice’s ICO registration number doesn’t pass its check' }])
    const fixed = await p.ok('partner', 'practice.saveIdentifier', { id: r.identifier.id, values: { value: 'ZA123456' } })
    expect(fixed.identifier.note).toBeNull()
    expect(fixed.identifier.renewalDue).toBe('2027-03-01')
    expect(p.issues()[0].status).toBe('resolved')
    // An advisory kind is kept with an "unusual" note and no issue.
    const aml = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'aml_supervision_number', value: 'XAML123', issuer: 'HMRC' } })
    expect(aml.identifier.note?.verdict).toBe('invalid')
    const code = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'sa_agent_code', value: 'TOO-LONG-CODE' } })
    expect(code.identifier.note?.verdict).toBe('unusual')
    expect(p.issues()).toHaveLength(2)
  })

  it('works out each renewal’s countdown and tells managers when one falls due', async () => {
    const ico = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'ico_registration', value: 'ZA123456', renewalDue: '2026-11-20' } })
    const pii = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'pii_policy', value: 'PI-2026-0042', issuer: 'Hiscox', renewalDue: '2026-10-01' } })
    const aml = await p.ok('partner', 'practice.saveIdentifier', { values: { kind: 'aml_supervision_number', value: 'XAML00000123456', issuer: 'HMRC', renewalDue: '2027-09-30' } })
    expect(ico.identifier.renewal).toEqual({ state: 'due_soon', days: 24, words: 'Due in 24 days' })
    expect(pii.identifier.renewal).toEqual({ state: 'overdue', days: -26, words: 'Overdue by 26 days' })
    expect(aml.identifier.renewal).toMatchObject({ state: 'in_date', words: 'Due in 11 months' })
    const o = await p.ok('manager', 'practice.overview', undefined)
    expect(o.counts).toEqual({ held: 3, dueSoon: 1, overdue: 1 })
    expect(o.identifiers.map((i) => i.kind)).toEqual(['aml_supervision_number', 'ico_registration', 'pii_policy'])

    expect(renewalNotices(p.db, p.now())).toBe(2)
    expect(p.notifications().map((n) => [n.kind, n.title, n.audience, n.done_at])).toEqual([
      ['references.renewalDue', 'ICO registration number: renewal due 20 Nov 2026', 'managers', null],
      ['references.renewalOverdue', 'Professional indemnity insurance policy: renewal overdue', 'managers', null]
    ])
    // Renewed: the date moves on and the notices are marked done; running again changes nothing.
    await p.ok('partner', 'practice.saveIdentifier', { id: pii.identifier.id, values: { renewalDue: '2027-10-01' } })
    expect(renewalNotices(p.db, p.now())).toBe(1)
    expect(p.notifications().map((n) => [n.kind, n.done_at === null])).toEqual([
      ['references.renewalDue', true],
      ['references.renewalOverdue', false]
    ])
    expect(renewalNotices(p.db, p.now())).toBe(1)
    expect(p.notifications()).toHaveLength(2)
    // Removing one marks its notice done too.
    await p.ok('partner', 'practice.removeIdentifier', { id: ico.identifier.id })
    expect(p.notifications()[0].done_at).not.toBeNull()
    expect((await p.ok('manager', 'practice.overview', undefined)).identifiers).toHaveLength(2)
    expect(p.audit('practice.removeIdentifier')[0].summary).toBe('Removed the practice’s ICO registration number')
  })

  it('refuses a renewal before the issue date and a reference that is too long', async () => {
    expect((await p.refused('partner', 'practice.saveIdentifier', { values: { kind: 'practising_certificate', value: 'PC-1', issuedOn: '2026-10-01', renewalDue: '2026-09-01' } })).field).toBe('renewalDue')
    expect((await p.refused('partner', 'practice.saveIdentifier', { values: { kind: 'ico_registration', value: 'Z'.repeat(60) } })).field).toBe('value')
    expect((await p.refused('partner', 'practice.saveIdentifier', { values: { kind: 'ico_registration', value: '' } })).field).toBe('value')
    expect((await p.refused('partner', 'practice.removeIdentifier', { id: 99 })).code).toBe('not_found')
  })
})
