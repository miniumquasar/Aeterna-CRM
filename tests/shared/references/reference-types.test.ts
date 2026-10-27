import { describe, expect, it } from 'vitest'
import {
  ALL_REFERENCE_TYPES,
  AUTHORISATION_SERVICES,
  authorisationOverdue,
  authorisationServicesFor,
  checkReferenceType,
  codeStatusFor,
  isGovernmentSignIn,
  passphraseProblem,
  referenceTypesFor,
  renewalFor
} from '@shared/domain/reference-types'
import { REFERENCE_KINDS } from '@shared/domain/references'

describe('the reference types', () => {
  it('adds to the clients domain’s catalogue without repeating a key, and keeps the firm record’s kinds off the practice list', () => {
    const keys = ALL_REFERENCE_TYPES.map((k) => k.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(ALL_REFERENCE_TYPES.length).toBeGreaterThan(REFERENCE_KINDS.length)
    expect(REFERENCE_KINDS.filter((k) => k.scope === 'practice')).toHaveLength(21)
    const practice = referenceTypesFor('practice').map((k) => k.key)
    expect(practice).not.toContain('firm_vat_number')
    expect(practice).toContain('agent_reference_number')
    expect(practice).toContain('hmrc_agent_dedicated_line_pin')
    expect(referenceTypesFor('client').map((k) => k.key)).toEqual(expect.arrayContaining(['cis_contractor_reference', 'eori_gb', 'trs_reference', 'cgt_property_account', 'sdlt_utrn', 'nrl_reference', 'ated_reference', 'plastic_packaging_tax']))
  })

  it('checks each type by its own rule, this domain’s extras advisory', () => {
    expect(checkReferenceType('eori_gb', 'gb 123 456 782 000')).toEqual({ value: 'GB123456782000', verdict: 'valid', note: null })
    expect(checkReferenceType('eori_gb', 'GB123')).toMatchObject({ value: 'GB123', verdict: 'invalid' })
    expect(checkReferenceType('plastic_packaging_tax', 'xmppt 0001234567')).toEqual({ value: 'XMPPT0001234567', verdict: 'valid', note: null })
    expect(checkReferenceType('plastic_packaging_tax', 'PPT 12')).toMatchObject({ value: 'PPT 12', verdict: 'unusual' })
    expect(checkReferenceType('economic_crime_levy', 'XMECL0001234567').verdict).toBe('valid')
    expect(checkReferenceType('soft_drinks_levy', 'XZSDIL0001234567').verdict).toBe('valid')
    expect(checkReferenceType('hmrc_agent_dedicated_line_pin', 'anything at all ')).toEqual({ value: 'anything at all', verdict: 'valid', note: null })
    expect(checkReferenceType('not_a_kind', 'kept as  typed').value).toBe('kept as typed')
  })

  it('works out renewal countdowns', () => {
    expect(renewalFor(null, '2026-10-27')).toEqual({ state: 'none', days: null, words: null })
    expect(renewalFor('2026-10-27', '2026-10-27')).toEqual({ state: 'due_soon', days: 0, words: 'Due today' })
    expect(renewalFor('2026-10-28', '2026-10-27')).toEqual({ state: 'due_soon', days: 1, words: 'Due tomorrow' })
    expect(renewalFor('2026-12-20', '2026-10-27')).toEqual({ state: 'due_soon', days: 54, words: 'Due in 54 days' })
    expect(renewalFor('2027-01-20', '2026-10-27')).toEqual({ state: 'in_date', days: 85, words: 'Due in 85 days' })
    expect(renewalFor('2027-09-30', '2026-10-27')).toEqual({ state: 'in_date', days: 338, words: 'Due in 11 months' })
    expect(renewalFor('2026-10-26', '2026-10-27')).toEqual({ state: 'overdue', days: -1, words: 'Overdue by 1 day' })
    expect(renewalFor('2026-01-01', '2026-10-27')).toEqual({ state: 'overdue', days: -299, words: 'Overdue by 299 days' })
  })

  it('knows which services suit a client, and where a posted code stands', () => {
    expect(authorisationServicesFor('company').slice(0, 4).map((s) => s.key)).toEqual(['corporation_tax', 'vat', 'paye', 'cis'])
    expect(authorisationServicesFor('individual')[0].key).toBe('self_assessment')
    expect(AUTHORISATION_SERVICES.find((s) => s.key === 'vat')?.methods).toEqual(['asa_request'])
    expect(authorisationOverdue('code_posted', '2026-10-26', '2026-10-27')).toBe(true)
    expect(authorisationOverdue('active', '2026-10-26', '2026-10-27')).toBe(false)
    expect(authorisationOverdue('requested', null, '2026-10-27')).toBe(false)
    expect(codeStatusFor({ status: 'requested', codePostedOn: null, codeReceivedOn: null, expiresOn: null }, '2026-10-27')).toBe('none')
    expect(codeStatusFor({ status: 'code_posted', codePostedOn: '2026-10-20', codeReceivedOn: null, expiresOn: '2026-11-19' }, '2026-10-27')).toBe('waiting')
    expect(codeStatusFor({ status: 'code_posted', codePostedOn: '2026-09-20', codeReceivedOn: null, expiresOn: '2026-10-20' }, '2026-10-27')).toBe('overdue')
    expect(codeStatusFor({ status: 'code_posted', codePostedOn: '2026-10-20', codeReceivedOn: '2026-10-25', expiresOn: '2026-11-19' }, '2026-10-27')).toBe('received')
    expect(codeStatusFor({ status: 'active', codePostedOn: '2026-10-20', codeReceivedOn: null, expiresOn: null }, '2026-10-27')).toBe('received')
  })

  it('tells government sign-ins from other logins, and checks a passphrase', () => {
    for (const name of ['HMRC online services', 'Government Gateway', 'GOV.UK One Login', 'gov.uk', 'Agent services account', 'Business tax account', 'https://www.tax.service.gov.uk/']) expect(isGovernmentSignIn(name)).toBe(true)
    for (const name of ['Xero', 'NEST', 'Companies House WebFiling', 'Barclays business banking', null, '']) expect(isGovernmentSignIn(name)).toBe(false)
    expect(passphraseProblem('')).toBe('Enter a passphrase.')
    expect(passphraseProblem('short one')).toContain('at least 12 characters')
    expect(passphraseProblem('x'.repeat(201))).toContain('at most 200')
    expect(passphraseProblem('the same passphrase', { current: 'the same passphrase' })).toBe('Choose a passphrase different from the current one.')
    expect(passphraseProblem('a perfectly fine passphrase')).toBeNull()
  })
})
