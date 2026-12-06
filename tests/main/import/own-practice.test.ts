/**
 * "Own agent" from the firm's own name (P7.10b, P7.10c; C6.10). The
 * vocabulary names no practice: an agent field is the practice itself when
 * it is one of the words any practice uses for itself, or the name of the
 * firm that imports (Settings → Firm details), compared by name key with or
 * without its legal form. Every firm here is made up.
 */
import { describe, expect, it } from 'vitest'
import { OWN_PRACTICE_WORDS, filingRoute, filingRouteFor } from '@main/import/adapters/master-workbook.vocab'

const FIRM = 'Hollin & Marsh Accountants Limited'

describe('own agent from the firm’s name', () => {
  const route = filingRouteFor(FIRM)

  it('reads the firm’s name in its usual spellings as own agent', () => {
    for (const spelling of [
      'Hollin & Marsh Accountants Limited',
      'Hollin and Marsh Accountants Ltd',
      'HOLLIN & MARSH ACCOUNTANTS LTD.',
      'hollin and marsh accountants',
      'Hollin & Marsh Accountants',
      'Hollin & Marsh Accountants LLP',
      'The Hollin and Marsh Accountants L.L.P.',
      '  Hollin &  Marsh   Accountants  '
    ]) {
      expect(route(spelling), spelling).toBe('own_agent')
    }
  })

  it('matches "Co" and "Company" alike, with or without the legal form', () => {
    const smith = filingRouteFor('Smith and Company Limited')
    for (const spelling of ['Smith & Co', 'Smith & Co Ltd', 'SMITH AND COMPANY', 'smith and co llp']) expect(smith(spelling), spelling).toBe('own_agent')
    expect(filingRouteFor('Smith & Co LLP')('Smith and Company Limited')).toBe('own_agent')
  })

  it('reads another practice’s name as other agent, one that shares words with the firm’s among them', () => {
    for (const other of ['Jones & Co Ltd', 'Hollin Accountants Ltd', 'Marsh & Hollin Accountants', 'Hollin & Marsh Tax Advisers Ltd', 'Hollin & Marsh Accountants North Ltd']) {
      expect(route(other), other).toBe('other_agent')
    }
  })

  it('still reads the generic words, the client’s own account and software filing', () => {
    for (const word of OWN_PRACTICE_WORDS) expect(route(word), word).toBe('own_agent')
    expect(route('Own Agent')).toBe('own_agent')
    expect(route('Client own gateway')).toBe('client_account')
    expect(route('Software filing')).toBe('software')
    expect(route('')).toBe('unknown')
  })
})

describe('own agent with no usable firm name', () => {
  it('reads only the generic words as own agent, and a firm’s name as other agent', () => {
    for (const firm of [null, undefined, '', '   ']) {
      const route = filingRouteFor(firm)
      expect(route('Own agent'), String(firm)).toBe('own_agent')
      expect(route('The practice'), String(firm)).toBe('own_agent')
      expect(route(FIRM), String(firm)).toBe('other_agent')
    }
    expect(filingRoute('Our agent')).toBe('own_agent')
    expect(filingRoute(FIRM)).toBe('other_agent')
  })

  it('names no practice of its own: every word is one any practice could use', () => {
    expect(OWN_PRACTICE_WORDS).toEqual(['own agent', 'our agent', 'us', 'the practice', 'practice'])
  })

  it('makes nothing own agent from a firm name that is only a legal form', () => {
    for (const firm of ['Ltd', 'Limited', 'LLP', 'plc']) {
      const route = filingRouteFor(firm)
      for (const field of ['Ltd', 'Limited', 'LLP', 'PLC', 'Jones Ltd']) expect(route(field), `${firm}: ${field}`).toBe('other_agent')
      expect(route('Own agent'), firm).toBe('own_agent')
    }
  })
})
