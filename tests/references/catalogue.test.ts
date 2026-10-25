import { describe, expect, it } from 'vitest'
import {
  authorisationOverdue,
  AUTHORISATION_SERVICES,
  isGovernmentSignIn,
  REFERENCE_KINDS,
  selfAssessmentPaymentReference,
  utrChecksumOk,
  validateReference,
  vatChecksumOk
} from '../../src/shared/references'
import { classifyChannel } from '../../src/main/licence/gate'
import { loginFlags } from '../../src/shared/references'
import { PRELOAD_INVOKE_CHANNELS } from '../../src/shared/ipc-channels'

const ok = (kind: string, raw: string): string => {
  const r = validateReference(kind, raw)
  if (!r.ok) throw new Error(`${kind} ${raw}: ${r.error}`)
  return r.value
}
const refused = (kind: string, raw: string): boolean => !validateReference(kind, raw).ok
const warns = (kind: string, raw: string): boolean => {
  const r = validateReference(kind, raw)
  return r.ok && typeof r.warning === 'string'
}

describe('reference catalogue', () => {
  it('has unique keys, and every example passes its own check cleanly', () => {
    const keys = REFERENCE_KINDS.map((k) => k.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const k of REFERENCE_KINDS.filter((x) => x.example)) {
      const r = validateReference(k.key, k.example!)
      expect(r.ok, `${k.key} example`).toBe(true)
      expect(r.ok && r.warning, `${k.key} example warning`).toBeFalsy()
    }
  })

  it('applies the published checksums', () => {
    expect(utrChecksumOk('1234567802')).toBe(true)
    expect(utrChecksumOk('9987654321')).toBe(true)
    expect(utrChecksumOk('2234567802')).toBe(false)
    expect(vatChecksumOk('123456782')).toBe(true)
    expect(vatChecksumOk('123456783')).toBe(false)
    expect(ok('firm_ct_utr', '12345 67802')).toBe('1234567802')
    expect(ok('firm_ct_utr', '1234567802K')).toBe('1234567802')
    expect(refused('firm_ct_utr', '2234567802')).toBe(true)
    expect(ok('firm_vat_number', 'GB 123 4567 82')).toBe('123456782')
    expect(refused('firm_vat_number', 'GB 123 4567 83')).toBe(true)
  })

  it('tidies and checks company numbers, PAYE and Accounts Office references', () => {
    expect(ok('firm_company_number', '1234567')).toBe('01234567')
    expect(ok('firm_company_number', 'sc 123456')).toBe('SC123456')
    expect(ok('firm_company_number', 'OC123456')).toBe('OC123456')
    expect(warns('firm_company_number', 'QQ123456')).toBe(true)
    expect(refused('firm_company_number', 'ABC12345')).toBe(true)
    expect(ok('firm_paye_reference', '123 ab45678')).toBe('123/AB45678')
    expect(refused('firm_paye_reference', '12/AB45678')).toBe(true)
    expect(ok('firm_accounts_office_reference', '123PA0012345X')).toBe('123PA0012345X')
    expect(refused('firm_accounts_office_reference', '123PA001234')).toBe(true)
  })

  it('checks agent, regulatory and trade references', () => {
    expect(ok('agent_reference_number', 'XARN-1234-567')).toBe('XARN1234567')
    expect(refused('agent_reference_number', 'XAR1234567')).toBe(true)
    expect(ok('ico_registration', 'Z1234567')).toBe('Z1234567')
    expect(ok('ico_registration', 'za123456')).toBe('ZA123456')
    expect(refused('ico_registration', 'Y1234567')).toBe(true)
    expect(ok('aml_supervision_number', 'XAML00000123456')).toBe('XAML00000123456')
    expect(refused('aml_supervision_number', 'XAML123')).toBe(true)
    expect(ok('aml_supervision_number', 'ACCA 1234567')).toBe('ACCA 1234567') // body-specific: kept as typed
    expect(ok('agent_sign_in_id', '1122 3344 5566')).toBe('112233445566')
    expect(ok('agent_sign_in_id', 'Office@Example.co.uk')).toBe('office@example.co.uk')
    expect(warns('agent_sign_in_id', 'abc')).toBe(true)
    expect(warns('sa_agent_code', '12345')).toBe(true)
    expect(ok('eori_gb', 'GB123456782000')).toBe('GB123456782000')
    expect(ok('eori_gb', 'GB123456782000123')).toBe('GB123456782000123')
    expect(refused('eori_gb', 'XI123456782000')).toBe(true)
    expect(ok('cis_verification_number', 'V1234567890/AB')).toBe('V1234567890AB')
    expect(refused('cis_verification_number', 'V123')).toBe(true)
    expect(ok('pension_scheme_tax_reference', '00123456ra')).toBe('00123456RA')
    expect(ok('charity_number_scotland', 'SC012345')).toBe('SC012345')
    expect(refused('charity_number_scotland', 'SC112345')).toBe(true)
    expect(ok('penalty_payment_reference', 'x1234567890123')).toBe('X1234567890123')
    expect(refused('penalty_payment_reference', 'X12345')).toBe(true)
    expect(warns('insolvency_case_reference', 'ABC1')).toBe(true)
  })

  it('checks the UTR inside a Corporation Tax payment reference', () => {
    expect(ok('ct_payment_reference', '1234567802A00108A')).toBe('1234567802A00108A')
    expect(refused('ct_payment_reference', '2234567802A00108A')).toBe(true)
    expect(warns('ct_payment_reference', '1234567802')).toBe(true)
  })

  it('refuses empty, overlong and unknown input', () => {
    expect(refused('sdlt_utrn', '   ')).toBe(true)
    expect(refused('other_reference', 'x'.repeat(201))).toBe(true)
    expect(refused('no_such_kind', 'abc')).toBe(true)
  })

  it('works out the Self Assessment payment reference instead of storing it', () => {
    expect(selfAssessmentPaymentReference('12345 67802')).toBe('1234567802K')
    expect(selfAssessmentPaymentReference('2234567802')).toBeNull()
    expect(selfAssessmentPaymentReference(null)).toBeNull()
  })

  it('recognises HMRC and GOV.UK sign-in by platform name, and nothing else', () => {
    for (const p of ['HMRC', 'hmrc online', 'Government Gateway', 'GOV.UK One Login', 'gov uk', 'Personal Tax Account', 'Agent Services Account', 'HMRC online services for agents', 'One Login']) {
      expect(isGovernmentSignIn(p), p).toBe(true)
    }
    // HMRC's own services as practices name them, without saying HMRC
    for (const p of ['VAT online', 'VAT online (legacy)', 'PAYE online (legacy)', 'HMRC Self Assessment online', 'Companies House / HMRC Gateway', 'CIS online', 'Corporation Tax online', 'Gov Gateway', 'GG login']) {
      expect(isGovernmentSignIn(p), p).toBe(true)
    }
    for (const p of ['NEST', 'The People’s Pension', 'Xero', 'QuickBooks', 'QuickBooks Online', 'Sage Payroll online', 'Online banking', 'Visa online', 'Companies House presenter account', 'Barclays business']) {
      expect(isGovernmentSignIn(p), p).toBe(false)
    }
  })

  it('flags requests and posted codes past expiry only', () => {
    expect(authorisationOverdue('code_posted', '2026-10-01', '2026-10-05')).toBe(true)
    expect(authorisationOverdue('requested', '2026-10-05', '2026-10-05')).toBe(false)
    expect(authorisationOverdue('active', '2026-01-01', '2026-10-05')).toBe(false)
    expect(authorisationOverdue('requested', null, '2026-10-05')).toBe(false)
    expect(AUTHORISATION_SERVICES.every((s) => s.methods.length > 0)).toBe(true)
  })

  it('classifies every new channel so the licence gate blocks the writes only', () => {
    const mine = PRELOAD_INVOKE_CHANNELS.filter((c) => c.startsWith('references:') || c.startsWith('vault:'))
    expect(mine).toHaveLength(27)
    const writes = mine.filter((c) => classifyChannel(c) === 'write').sort()
    expect(writes).toEqual([
      'references:delete-client-identifier',
      'references:delete-practice',
      'references:save-authorisation',
      'references:save-client-identifier',
      'references:save-practice',
      'vault:import-workbook-passwords',
      'vault:record-consent',
      'vault:record-consents',
      'vault:remove',
      'vault:remove-secret',
      'vault:save',
      'vault:set-authorisation-code',
      'vault:set-government-sign-in',
      'vault:set-up'
    ])
    // deliberate: a client's withdrawal (which deletes their stored sign-ins) must work in read-only mode
    expect(classifyChannel('vault:withdraw-consent')).toBe('read')
    // deliberate: a partner can change the vault passphrase when the licence has run out (the handler still refuses when nothing would be saved)
    expect(classifyChannel('vault:change-passphrase')).toBe('read')
  })

  it('flags a login with no user ID or no password, and nothing else', () => {
    const pw = { id: 1, field: 'password' as const, label: '', revealCount: 0, lastRevealedAt: null, lastRevealedBy: null, updatedAt: '' }
    expect(loginFlags({ loginId: '112233445566', secrets: [pw] })).toEqual([])
    expect(loginFlags({ loginId: null, secrets: [pw] })).toEqual(['no_user_id'])
    expect(loginFlags({ loginId: '112233445566', secrets: [{ ...pw, field: 'recovery_word' }] })).toEqual(['no_password'])
    expect(loginFlags({ loginId: '', secrets: [] })).toEqual(['no_user_id', 'no_password'])
  })
})
