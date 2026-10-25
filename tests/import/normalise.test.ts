import { describe, expect, it } from 'vitest'
import {
  accountsOfficeRef, crn, isoDate, nameKey, nino, payeRef, personalCode, phoneUk, utr, utrChecksumValid, vatChecksumValid, vatNumber
} from '../../src/main/import/core/normalise'

// The checksum algorithms were validated against the practice workbook
// (376/378 UTRs, 276/286 VAT numbers pass). These tests pin the behaviour.
const UTR_W = [6, 7, 8, 9, 10, 5, 4, 3, 2]
const UTR_C = [2, 1, 9, 8, 7, 6, 5, 4, 3, 2, 1]
const makeUtr = (body: string): string => `${UTR_C[UTR_W.reduce((s, w, i) => s + w * Number(body[i]), 0) % 11]}${body}`
const makeVat = (first7: string): string => {
  const t = [8, 7, 6, 5, 4, 3, 2].reduce((s, w, i) => s + w * Number(first7[i]), 0)
  return `${first7}${String((97 - (t % 97)) % 97).padStart(2, '0')}`
}

describe('identifiers', () => {
  it('UTR check digit', () => {
    const good = makeUtr('234567891')
    expect(utrChecksumValid(good)).toBe(true)
    expect(utrChecksumValid(good.slice(0, 9) + ((Number(good[9]) + 1) % 10))).toBe(false)
    expect(utr(`${good.slice(0, 5)} ${good.slice(5)}`).value).toBe(good)
    expect(utr('12345').problem).toMatch(/10 digits/)
  })
  it('VAT mod 97', () => {
    const good = makeVat('1234567')
    expect(vatChecksumValid(good)).toBe(true)
    expect(vatNumber(`GB ${good.slice(0, 3)} ${good.slice(3, 7)} ${good.slice(7)}`).value).toBe(good)
    expect(vatNumber('123456789').problem).toMatch(/checksum/)
  })
  it('company numbers keep leading zeros', () => {
    expect(crn(8877470).value).toBe('08877470')
    expect(crn('sc123456').value).toBe('SC123456')
    expect(crn('ABC').problem).toBeTruthy()
  })
  it('NINO with and without suffix', () => {
    expect(nino('ab 12 34 56 c').value).toBe('AB123456C')
    expect(nino('AB123456').problem).toMatch(/suffix/)
  })
  it('PAYE placeholders are statuses, not errors', () => {
    expect(payeRef('123/ab45678').value).toBe('123/AB45678')
    expect(payeRef('NOT REG').placeholder).toBe('NOT REG')
    expect(payeRef('123ZZ00000').problem).toBeTruthy()
    expect(accountsOfficeRef('123PA0001234X').value).toBe('123PA0001234X')
  })
  it('personal codes vs status text', () => {
    expect(personalCode('q7r k2lm 9xz4').value).toBe('Q7R-K2LM-9XZ4')
    expect(personalCode('ACTIVE PROPOSAL TO STRIKE OFF').statusText).toBe('ACTIVE PROPOSAL TO STRIKE OFF')
    expect(personalCode('DISSOLVED').value).toBeNull()
  })
})

describe('contact details and dates', () => {
  it('restores the leading zero spreadsheets strip', () => {
    const p = phoneUk(7700900123) // Ofcom drama range
    expect(p.value).toBe('07700900123')
    expect(p.repaired).toBe(true)
    expect(phoneUk('020 7946 0000 / 07700 900123').extra).toEqual(['07700900123'])
  })
  it('reads Excel dates in every shape, UK order', () => {
    expect(isoDate(new Date(Date.UTC(2026, 1, 28))).value).toBe('2026-02-28')
    expect(isoDate(46081).value).toBe('2026-02-28') // Excel serial
    expect(isoDate('04/01/2017').value).toBe('2017-01-04') // dd/mm/yyyy
    expect(isoDate('31/02/2026').problem).toMatch(/impossible/)
  })
  it('name keys ignore case, punctuation and LIMITED/LTD', () => {
    expect(nameKey('Acme & Sons Limited')).toBe(nameKey('ACME AND SONS LTD.'))
  })
})
