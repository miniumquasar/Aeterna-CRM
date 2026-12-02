/**
 * The licence helpers both processes share: a key as it is typed (its
 * shape and the sentence for a key box that can't hold a whole key), a key
 * found in a pasted email, the words for days and the licence holder, and
 * file names that carry the licence holder's name.
 */
import { describe, expect, it } from 'vitest'
import {
  KEY_MAX_CHARS,
  KEY_MIN_CHARS,
  OLDER_KEY_CHARS,
  dayCount,
  findKeyInText,
  groupKey,
  keyShape,
  keyShapeProblem,
  licenceLabel,
  licensedFileName,
  normaliseKeyText
} from '@shared/domain/licence-keys'

const KEY = '5W8GR000041YR0ZC00000000000005TDC5J6A82NE0G42RV3DXTPWX31DST7682CEHJ2XJQCPJ9EQHTGJFHH3CEEVD07E77J89KYY95AS89CP3VKZ2Q8QBHYP0EADF4RBF86V0B6MCS6C95Y023S00QKPYJ8QPCW2066YXA20C'

describe('a key as it is typed', () => {
  it('ignores case, spaces, dashes, dots and line breaks, and reads O as 0 and I or L as 1', () => {
    expect(normaliseKeyText(' ab-cd.ef\n gh ')).toBe('ABCDEFGH')
    expect(normaliseKeyText('oil')).toBe('011')
    expect(groupKey('ABCDEFGHJK')).toBe('ABCDEFGH-JK')
    expect(groupKey('')).toBe('')
  })

  it('has a shape the key box can judge before the signature is checked', () => {
    expect(keyShape('')).toEqual({ kind: 'empty' })
    expect(keyShape('   ')).toEqual({ kind: 'empty' })
    expect(keyShape('ABC£12U')).toEqual({ kind: 'foreign_characters', characters: ['£', 'U'] })
    expect(keyShape('A'.repeat(40))).toEqual({ kind: 'too_short', length: 40 })
    expect(keyShape('A'.repeat(OLDER_KEY_CHARS))).toEqual({ kind: 'older_format' })
    expect(keyShape('A'.repeat(KEY_MAX_CHARS + 1))).toEqual({ kind: 'too_long', length: KEY_MAX_CHARS + 1 })
    expect(keyShape(KEY)).toEqual({ kind: 'complete', length: KEY.length })
    expect(KEY.length).toBeGreaterThanOrEqual(KEY_MIN_CHARS)
  })

  it('gets a plain sentence when it can’t be a whole key yet', () => {
    expect(keyShapeProblem(keyShape('ABC£'))).toBe('A licence key has only letters and numbers, and “£” isn’t part of one. Paste the key again from Bitopi’s email.')
    expect(keyShapeProblem(keyShape('A£U'))).toMatch(/“£”, “U” aren’t part of one/)
    expect(keyShapeProblem(keyShape('A'.repeat(40)))).toMatch(/^That’s 40 characters, and a whole key has about 170/)
    expect(keyShapeProblem(keyShape('A'.repeat(400)))).toMatch(/longer than any licence key/)
    expect(keyShapeProblem(keyShape('A'.repeat(OLDER_KEY_CHARS)))).toMatch(/first format/)
    expect(keyShapeProblem(keyShape(KEY))).toBeNull()
    expect(keyShapeProblem(keyShape(''))).toBeNull()
  })
})

describe('a key in pasted text', () => {
  it('is the text itself when it is nothing but a key', () => {
    expect(findKeyInText(`  ${KEY.toLowerCase()}  `)).toBe(groupKey(KEY))
  })

  it('is found in a whole email, as Bitopi’s messages print it', () => {
    const email = `Dear Pat,\n\nYour AETERNA CRM licence key for Alder & Birch LLP covers 2 October 2026 to 1 October 2027.\n\n${groupKey(KEY)}\n--- end ---\n\nBitopi · 07555 221010`
    expect(findKeyInText(email)).toBe(groupKey(KEY))
  })

  it('is found when an email wrapped it over several lines', () => {
    const wrapped = groupKey(KEY).replace(/(.{45})/g, '$1\n')
    expect(findKeyInText(`Your key:\n${wrapped}\nThanks`)).toBe(groupKey(KEY))
  })

  it('is nothing when there is no key there', () => {
    expect(findKeyInText('a shopping list: eggs, milk, bread')).toBeNull()
    expect(findKeyInText('')).toBeNull()
  })
})

describe('words', () => {
  it('count days, and say whose licence it is', () => {
    expect(dayCount(1)).toBe('1 day')
    expect(dayCount(1200)).toBe('1,200 days')
    expect(licenceLabel({ state: 'trial', licensedTo: null })).toBe('Free trial')
    expect(licenceLabel({ state: 'trial_expired', licensedTo: null })).toBe('Trial ended')
    expect(licenceLabel({ state: 'licensed', licensedTo: 'Alder Ltd' })).toBe('Licensed to Alder Ltd')
    expect(licenceLabel({ state: 'expired', licensedTo: null })).toBe('Licence ended')
  })
})

describe('file names that carry the licence holder’s name', () => {
  it('name the report, the holder and the day, in an order that sorts', () => {
    expect(licensedFileName('Practice report', 'Alder & Birch LLP', '2026-10-20', 'pdf')).toBe('Practice report - Alder & Birch LLP - 2026-10-20.pdf')
    expect(licensedFileName('Clients', null, '2026-10-20', '.xlsx')).toBe('Clients - 2026-10-20.xlsx')
  })

  it('are safe on Windows and macOS whatever the names hold', () => {
    expect(licensedFileName('Report: Q3/Q4', 'Smith "Tax" <Ltd>|*?', '2026-10-20', 'pdf')).toBe('Report Q3 Q4 - Smith Tax Ltd - 2026-10-20.pdf')
    expect(licensedFileName('CON', 'Firm.', '2026-10-20', 'csv')).toBe('CON file - Firm - 2026-10-20.csv')
    expect(licensedFileName('  ', 'Firm', '2026-10-20', 'p d f!')).toBe('AETERNA CRM - Firm - 2026-10-20.pdf')
    expect(licensedFileName('Report', 'x'.repeat(200), '2026-10-20', 'pdf').length).toBeLessThan(120)
  })
})
