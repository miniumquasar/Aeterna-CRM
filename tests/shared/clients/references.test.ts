/**
 * The reference checks both processes share: each passes, notes an unusual
 * shape, or fails its published format or check digit — and never refuses.
 * Made-up numbers only.
 */
import { describe, expect, it } from 'vitest'
import {
  REFERENCE_KINDS,
  checkAccountsOfficeReference,
  checkAuthenticationCode,
  checkCharityNumber,
  checkCompanyNumber,
  checkLetterCode,
  checkNino,
  checkPayeReference,
  checkPersonalCode,
  checkReference,
  checkUtr,
  checkVatNumber,
  formatAccountsOfficeReference,
  formatNino,
  formatUtr,
  formatVatNumber,
  passesCheck,
  referenceKind,
  referenceKindsFor,
  referenceTooLong,
  selfAssessmentPaymentReference,
  utrChecksumOk,
  vatChecksumOk
} from '@shared/domain/references'

describe('check digits', () => {
  it.each(['1234567802', '2234567890', '8234573051', '7234578212'])('passes the UTR %s', (utr) => expect(utrChecksumOk(utr)).toBe(true))
  it.each(['2234567802', '1234567890', '123456780', 'abcdefghij'])('fails the UTR %s', (utr) => expect(utrChecksumOk(utr)).toBe(false))
  it.each(['999999973', '100000034', '100007950'])('passes the VAT number %s', (v) => expect(vatChecksumOk(v)).toBe(true))
  it.each(['999999974', '100000035', '12345678'])('fails the VAT number %s', (v) => expect(vatChecksumOk(v)).toBe(false))
})

describe('the client record’s references', () => {
  it.each([
    [checkUtr, '12345 67802', { value: '1234567802', verdict: 'valid' }],
    [checkUtr, '1234567802K', { value: '1234567802', verdict: 'valid' }],
    [checkUtr, '22345  67802', { value: '22345 67802', verdict: 'invalid' }],
    [checkUtr, '12345', { value: '12345', verdict: 'invalid' }],
    [checkCompanyNumber, '1234567', { value: '01234567', verdict: 'valid' }],
    [checkCompanyNumber, 'sc 123456', { value: 'SC123456', verdict: 'valid' }],
    [checkCompanyNumber, 'oc12345', { value: 'OC012345', verdict: 'valid' }],
    [checkCompanyNumber, 'QQ123456', { value: 'QQ123456', verdict: 'unusual' }],
    [checkCompanyNumber, 'ABC', { value: 'ABC', verdict: 'invalid' }],
    [checkVatNumber, 'GB 999 9999 73', { value: 'GB999999973', verdict: 'valid' }],
    [checkVatNumber, '999999973', { value: 'GB999999973', verdict: 'valid' }],
    [checkVatNumber, 'XI 999 9999 73', { value: 'XI999999973', verdict: 'valid' }],
    [checkVatNumber, 'GB999999973001', { value: 'GB999999973001', verdict: 'valid' }],
    [checkVatNumber, 'GBGD123', { value: 'GBGD123', verdict: 'valid' }],
    [checkVatNumber, 'GB999999974', { value: 'GB999999974', verdict: 'invalid' }],
    [checkNino, 'ab 12 34 56 c', { value: 'AB123456C', verdict: 'valid' }],
    [checkNino, 'QQ123456A', { value: 'QQ123456A', verdict: 'invalid' }],
    [checkNino, 'BG123456A', { value: 'BG123456A', verdict: 'invalid' }],
    [checkNino, 'AB123456E', { value: 'AB123456E', verdict: 'invalid' }],
    [checkPayeReference, '123 / ab45678', { value: '123/AB45678', verdict: 'valid' }],
    [checkPayeReference, '123AB45678', { value: '123/AB45678', verdict: 'valid' }],
    [checkPayeReference, 'AB45678', { value: 'AB45678', verdict: 'invalid' }],
    [checkAccountsOfficeReference, '123pa 0012 3456', { value: '123PA00123456', verdict: 'valid' }],
    [checkAccountsOfficeReference, '123PA0012345X', { value: '123PA0012345X', verdict: 'valid' }],
    [checkAccountsOfficeReference, '123PA001234', { value: '123PA001234', verdict: 'invalid' }],
    [checkAuthenticationCode, 'ab12cd', { value: 'AB12CD', verdict: 'valid' }],
    [checkAuthenticationCode, 'ab12', { value: 'ab12', verdict: 'invalid' }],
    [checkPersonalCode, 'abcd 1234 567', { value: 'ABCD1234567', verdict: 'valid' }],
    [checkPersonalCode, 'ABC', { value: 'ABC', verdict: 'unusual' }],
    [checkCharityNumber, '1234567', { value: '1234567', verdict: 'valid' }],
    [checkCharityNumber, '1234567-1', { value: '1234567-1', verdict: 'valid' }],
    [checkCharityNumber, 'sc012345', { value: 'SC012345', verdict: 'valid' }],
    [checkCharityNumber, 'NIC100002', { value: 'NIC100002', verdict: 'valid' }],
    [checkCharityNumber, 'CH 12', { value: 'CH 12', verdict: 'unusual' }],
    [checkLetterCode, '12345 67890', { value: '1234567890', verdict: 'valid' }],
    [checkLetterCode, '12345', { value: '12345', verdict: 'invalid' }]
  ] as const)('%o %s', (check, raw, expected) => {
    const r = check(raw)
    expect(r).toMatchObject(expected)
    // A note says why whenever it doesn't simply pass, and never otherwise.
    expect(r.note === null).toBe(r.verdict === 'valid')
  })

  it('keeps the value as entered (trimmed, single spaces) when it fails, and the tidy form when it passes', () => {
    expect(checkUtr('  12345   67890 ').value).toBe('12345 67890')
    expect(passesCheck(checkUtr('12345 67802'))).toBe(true)
    expect(passesCheck(checkCompanyNumber('QQ123456'))).toBe(true)
    expect(passesCheck(checkUtr('12345 67890'))).toBe(false)
  })

  it('turns away only a reference far too long to be one', () => {
    expect(referenceTooLong('1'.repeat(40))).toBeNull()
    expect(referenceTooLong('1'.repeat(41), 'The UTR')).toBe('The UTR can be at most 40 characters.')
  })

  it('reads them back as HMRC prints them', () => {
    expect(formatUtr('1234567802')).toBe('12345 67802')
    expect(formatUtr('123')).toBe('123')
    expect(formatNino('AB123456C')).toBe('AB 12 34 56 C')
    expect(formatVatNumber('GB999999973')).toBe('GB 999 9999 73')
    expect(formatVatNumber('GB999999973001')).toBe('GB 999 9999 73 001')
    expect(formatAccountsOfficeReference('123PA00123456')).toBe('123PA 0012 3456')
    expect(selfAssessmentPaymentReference('12345 67802')).toBe('1234567802K')
    expect(selfAssessmentPaymentReference('2234567802')).toBeNull()
  })
})

describe('the catalogue', () => {
  it('has one entry per key, each with a scope, a format and made-up examples that pass their own check', () => {
    const keys = REFERENCE_KINDS.map((k) => k.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const kind of REFERENCE_KINDS) {
      expect(kind.format.length).toBeGreaterThan(3)
      if (kind.example && kind.check !== 'none') expect(checkReference(kind.key, kind.example).verdict, kind.key).toBe('valid')
    }
    expect(referenceKindsFor('practice').every((k) => k.scope === 'practice')).toBe(true)
    expect(referenceKind('eori_gb')?.label).toBe('EORI number (GB)')
  })

  it.each([
    ['eori_gb', 'gb 1234 5678 2000', 'valid', 'GB123456782000'],
    ['eori_gb', 'GB12', 'invalid', 'GB12'],
    ['cis_verification_number', 'v0001234567', 'valid', 'V0001234567'],
    ['cis_verification_number', 'V12', 'invalid', 'V12'],
    ['ico_registration', 'za123456', 'valid', 'ZA123456'],
    ['trs_reference', 'X', 'unusual', 'X'],
    ['ct_payment_reference', '2234567802A00108A', 'invalid', '2234567802A00108A'],
    ['other_reference', '  anything at all ', 'valid', 'anything at all'],
    ['not_a_kind', 'kept', 'valid', 'kept']
  ] as const)('%s %j is %s', (kind, raw, verdict, value) => {
    expect(checkReference(kind, raw)).toMatchObject({ verdict, value })
  })
})
