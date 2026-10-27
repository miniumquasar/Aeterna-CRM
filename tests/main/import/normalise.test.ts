import { describe, expect, it } from 'vitest'
import { accountsOfficeRef, authCode, companyNumber, email, int, isoDate, letterCode, nino, payeRef, personalCode, phoneUk, taxYear, text, utr, vatNumber, yesNo } from '@main/import/core/normalise'
import { makeUtr, makeVat } from '../../fixtures/workbook'

describe('references, through the shared checks', () => {
  it('keeps a UTR that passes and flags one that fails, never refusing it', () => {
    const good = makeUtr('234567891')
    expect(utr(`${good.slice(0, 5)} ${good.slice(5)}`)).toMatchObject({ value: good, verdict: 'valid' })
    expect(utr('12345')).toMatchObject({ value: '12345', verdict: 'invalid' })
    expect(utr(null)).toBeNull()
    expect(utr('   ')).toBeNull()
  })
  it('VAT numbers lose their spaces and keep the GB prefix', () => {
    const good = makeVat('1234567')
    expect(vatNumber(`GB ${good.slice(0, 3)} ${good.slice(3, 7)} ${good.slice(7)}`)).toMatchObject({ value: `GB${good}`, verdict: 'valid' })
    expect(vatNumber('123456789')?.verdict).toBe('invalid')
  })
  it('company numbers keep their leading zeros, including from a numeric cell', () => {
    expect(companyNumber(8877470)?.value).toBe('08877470')
    expect(companyNumber('sc123456')?.value).toBe('SC123456')
    expect(companyNumber('ABC')?.verdict).toBe('invalid')
  })
  it('NI numbers, PAYE references, Accounts Office references and letter codes', () => {
    expect(nino('ab 12 34 56 c')?.value).toBe('AB123456C')
    expect(nino('AB123456')?.verdict).toBe('invalid')
    expect(payeRef('123/ab45678')).toMatchObject({ ref: { value: '123/AB45678', verdict: 'valid' }, placeholder: null })
    expect(payeRef('NOT REG')).toEqual({ ref: null, placeholder: 'NOT REG' })
    expect(payeRef('123ZZ00000')?.ref?.verdict).toBe('valid')
    expect(accountsOfficeRef('123PA00123456')?.value).toBe('123PA00123456')
    expect(accountsOfficeRef('123PA0012345')?.verdict).toBe('invalid')
    expect(letterCode('12345 67890')?.value).toBe('1234567890')
  })
  it('personal codes against status text, and authentication codes', () => {
    expect(personalCode('q7r k2lm 9xz4')).toEqual({ code: 'Q7RK2LM9XZ4', statusText: null })
    expect(personalCode('ACTIVE PROPOSAL TO STRIKE OFF')).toEqual({ code: null, statusText: 'ACTIVE PROPOSAL TO STRIKE OFF' })
    expect(authCode(' a1b2c3 ')).toEqual({ value: 'A1B2C3', problem: null })
    expect(authCode('ZZ').problem).toMatch(/6 characters/)
    expect(authCode('ZZ').problem).not.toContain('ZZ')
  })
})

describe('cells', () => {
  it('reads dates in every shape a spreadsheet holds, in UK order', () => {
    expect(isoDate(new Date(Date.UTC(2026, 1, 28))).value).toBe('2026-02-28')
    expect(isoDate(46081).value).toBe('2026-02-28')
    expect(isoDate('04/01/2017').value).toBe('2017-01-04')
    expect(isoDate('2026-03-31').value).toBe('2026-03-31')
    expect(isoDate('30 Sep 2026').value).toBe('2026-09-30')
    expect(isoDate('31/02/2026').problem).toMatch(/impossible/)
    expect(isoDate('soon').problem).toMatch(/not a date/)
    expect(isoDate(null)).toEqual({ value: null, problem: null })
  })
  it('restores the leading zero a spreadsheet strips from a phone number, and keeps a second number', () => {
    const p = phoneUk(7700900123)
    expect(p.value).toBe('07700900123')
    expect(p.repaired).toBe(true)
    expect(phoneUk('020 7946 0000 / 07700 900123').extra).toEqual(['07700900123'])
    expect(phoneUk('+44 7700 900123').value).toBe('07700900123')
    expect(phoneUk('not a number').problem).toBeTruthy()
  })
  it('emails, yes/no, numbers, tax years and text', () => {
    expect(email('MAILTO:Tom@Example.com').value).toBe('tom@example.com')
    expect(email('nope').problem).toBeTruthy()
    expect(yesNo('Y')).toBe(true)
    expect(yesNo('no')).toBe(false)
    expect(yesNo('maybe')).toBeNull()
    expect(yesNo(true)).toBe(true)
    expect(int('1,250')).toBe(1250)
    expect(int('x')).toBeNull()
    expect(taxYear('2026/27').value).toBe('2026-27')
    expect(taxYear('24-25').value).toBe('2024-25')
    expect(taxYear('20XX').problem).toBeTruthy()
    expect(text('  two   words ')).toBe('two words')
    expect(text(new Date())).toBeNull()
  })
})
