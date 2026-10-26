/**
 * The clients domain's shared rules: who counts as a current client, how a
 * client is named, how spreadsheets' words are read, tax years, year ends,
 * codes and the small field checks. Made-up data only.
 */
import { describe, expect, it } from 'vitest'
import {
  annualPence,
  codeProblem,
  emailProblem,
  formatYearEnd,
  importFieldFor,
  linkSentence,
  linkStatement,
  memberKindsFor,
  nextYearEnd,
  normaliseTaxYear,
  parseClientType,
  phoneProblem,
  serviceLabel,
  taxYearOn,
  tidyPostcode,
  typeFromName
} from '@shared/contracts/clients'
import {
  clientDisplayName,
  clientViewSql,
  companyStatusLabel,
  companyStatusNeedsLook,
  currentClientSql,
  inClientView,
  isCurrentClient,
  isNoLongerClient,
  liveClientsSql,
  noLongerLabel,
  parseClientStatus
} from '@shared/domain/client-status'

describe('who counts as a current client', () => {
  it.each([
    [{ status: 'active' }, false, null],
    [{ status: 'dormant' }, false, null],
    [{ status: 'prospect' }, false, null],
    [{ status: 'former_client' }, true, 'Former client'],
    [{ status: 'ceased' }, true, 'Ceased'],
    [{ status: 'dissolved' }, true, 'Dissolved'],
    [{ status: 'active', companyStatus: 'Dissolved' }, true, 'Dissolved'],
    [{ status: 'active', companyStatus: 'liquidation' }, false, null]
  ] as const)('%j', (standing, noLonger, label) => {
    expect(isNoLongerClient(standing)).toBe(noLonger)
    expect(isCurrentClient(standing)).toBe(!noLonger)
    expect(noLongerLabel(standing)).toBe(label)
    expect(inClientView(standing, 'all')).toBe(true)
    expect(inClientView(standing, 'current')).toBe(!noLonger)
    expect(inClientView(standing, 'no_longer')).toBe(noLonger)
  })

  it('says the same thing as SQL, for every domain’s queries', () => {
    expect(liveClientsSql('c')).toBe(currentClientSql('c'))
    expect(clientViewSql('all')).toBe('1 = 1')
    expect(clientViewSql('no_longer', 'x')).toContain('NOT (x.status')
    expect(() => currentClientSql('c; DROP TABLE clients')).toThrow(/Unsafe/)
  })

  it('names a client the same way everywhere', () => {
    expect(clientDisplayName({ name: 'Alder Ltd', code: 'CL0042' })).toBe('Alder Ltd (CL0042)')
    expect(clientDisplayName({ name: 'Alder Ltd', code: 'CL0042', status: 'ceased' }, { standing: true })).toBe('Alder Ltd (CL0042, ceased)')
    expect(clientDisplayName({ name: ' ', code: '' })).toBe('Unnamed client')
  })

  it('reads Companies House’s words', () => {
    expect(companyStatusLabel('liquidation')).toBe('In liquidation')
    expect(companyStatusLabel('voluntary-arrangement')).toBe('Voluntary arrangement')
    expect(companyStatusLabel('')).toBeNull()
    expect(companyStatusNeedsLook('active')).toBe(false)
    expect(companyStatusNeedsLook('administration')).toBe(true)
  })
})

describe('reading what a spreadsheet says', () => {
  it.each([
    ['Ltd', 'company'],
    ['Limited company', 'company'],
    ['LLP', 'llp'],
    ['Limited liability partnership', 'llp'],
    ['Partnership', 'partnership'],
    ['Sole trader', 'sole_trader'],
    ['self-employed', 'sole_trader'],
    ['Individual', 'individual'],
    ['Landlord', 'individual'],
    ['Trust', 'trust'],
    ['Charity', 'charity'],
    ['Widget', null],
    ['', null]
  ] as const)('the type %j is %s', (text, type) => expect(parseClientType(text)).toBe(type))

  it.each([
    ['Alder Bakeries Ltd', 'company'],
    ['ALDER BAKERIES LIMITED', 'company'],
    ['Birch & Co', 'partnership'],
    ['Cedar Accountants LLP', 'llp'],
    ['The Dunmore Family Trust', 'trust'],
    ['Elm Hall CIO', 'charity'],
    ['Jo Bloggs', null]
  ] as const)('the name %j says %s', (name, type) => expect(typeFromName(name)).toBe(type))

  it.each([
    ['Former client', 'former_client'],
    ['former', 'former_client'],
    ['Review required', 'review_required'],
    ['review_required', 'review_required'],
    ['Live', 'active'],
    ['Inactive', 'dormant'],
    ['Struck off', 'dissolved'],
    ['Maybe', null]
  ] as const)('the status %j is %s', (text, status) => expect(parseClientStatus(text)).toBe(status))

  it.each([
    ['Client name', 'name'],
    ['Company No.', 'companyNumber'],
    ['VAT reg', 'vatNumber'],
    ['E-mail', 'email'],
    ['Trading as', 'tradingName'],
    ['Favourite colour', null]
  ] as const)('the heading %j is %s', (heading, field) => expect(importFieldFor(heading)).toBe(field))
})

describe('tax years and year ends', () => {
  it.each([
    ['2025/26', '2025-26'],
    ['2025-2026', '2025-26'],
    ['25-26', '2025-26'],
    ['1999/00', '1999-00'],
    ['2025-27', null],
    ['2025', null],
    ['', null]
  ] as const)('%j is %s', (text, year) => expect(normaliseTaxYear(text)).toBe(year))

  it('starts each tax year on 6 April', () => {
    expect(taxYearOn('2026-04-05')).toBe('2025-26')
    expect(taxYearOn('2026-04-06')).toBe('2026-27')
    expect(taxYearOn('2026-10-20')).toBe('2026-27')
  })

  it('finds the next year end, keeping 29 February to the 28th in other years', () => {
    expect(nextYearEnd({ month: 3, day: 31 }, '2026-10-20')).toBe('2027-03-31')
    expect(nextYearEnd({ month: 12, day: 31 }, '2026-10-20')).toBe('2026-12-31')
    expect(nextYearEnd({ month: 10, day: 20 }, '2026-10-20')).toBe('2026-10-20')
    expect(nextYearEnd({ month: 2, day: 29 }, '2026-10-20')).toBe('2027-02-28')
    expect(nextYearEnd({ month: 2, day: 29 }, '2027-10-20')).toBe('2028-02-29')
    expect(formatYearEnd({ month: 3, day: 31 })).toBe('31 Mar')
    expect(formatYearEnd({ month: 3, day: 31 }, true)).toBe('31 March')
    expect(formatYearEnd(null)).toBe('—')
  })
})

describe('the client’s own fields', () => {
  it('checks codes: letters and digits, never empty', () => {
    expect(codeProblem('CL0042')).toBeNull()
    expect(codeProblem('ALD/001')).toBeNull()
    expect(codeProblem('')).toMatch(/can be changed, but not removed/)
    expect(codeProblem('-A')).toMatch(/letters and digits/)
    expect(codeProblem('A'.repeat(21))).toMatch(/at most 20/)
  })

  it('checks emails and phone numbers, and tidies UK postcodes', () => {
    expect(emailProblem('ann@alder.example')).toBeNull()
    expect(emailProblem('ann@alder')).toMatch(/email address/)
    expect(phoneProblem('+44 (0)113 496 0000')).toBeNull()
    expect(phoneProblem('call me')).toMatch(/digits/)
    expect(tidyPostcode('ls14ap')).toEqual({ value: 'LS1 4AP', looksRight: true })
    expect(tidyPostcode('sw1a 1aa')).toEqual({ value: 'SW1A 1AA', looksRight: true })
    expect(tidyPostcode('D02 X285')).toEqual({ value: 'D02 X285', looksRight: false })
    expect(tidyPostcode('')).toEqual({ value: null, looksRight: true })
  })

  it('works out a fee over a year, and names services in words', () => {
    expect(annualPence(12_000, 'monthly')).toBe(144_000)
    expect(annualPence(50_000, 'quarterly')).toBe(200_000)
    expect(annualPence(90_000, 'one_off')).toBe(90_000)
    expect(annualPence(null, 'annual')).toBeNull()
    expect(serviceLabel('ct600')).toBe('Corporation Tax return')
    expect(serviceLabel('old_import_key')).toBe('Old import key')
  })

  it('reads links from either side', () => {
    expect(linkSentence('director_of', 'outgoing', 'Alder Ltd')).toBe('Director of Alder Ltd')
    expect(linkSentence('director_of', 'incoming', 'Jo Bloggs')).toBe('Jo Bloggs is a director of this client')
    expect(linkSentence('spouse_or_partner', 'incoming', 'Sam Bloggs')).toBe('Spouse or civil partner of Sam Bloggs')
    expect(linkStatement('parent_company_of', 'Alder Holdings Ltd', 'Alder Ltd')).toBe('Alder Holdings Ltd is the parent company of Alder Ltd')
    expect(memberKindsFor('llp')).toEqual(['designated_member', 'member'])
    expect(memberKindsFor('company')).toEqual([])
  })
})
