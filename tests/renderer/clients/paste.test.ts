/**
 * Reading a pasted list of clients: tabs from a spreadsheet, commas from a
 * CSV with headings, or a plain list of names in which a comma stays part of
 * the name. Made-up data only.
 */
import { describe, expect, it } from 'vitest'
import { guessColumns, parsePasted, toImportRows } from '@renderer/screens/clients/kit/paste'

describe('pasting a list of clients', () => {
  it('keeps a name with a comma whole in a plain list of names', () => {
    const t = parsePasted('Smith, Jones & Co\r\nAlder Bakeries Ltd\n\n  Birch LLP  \n')
    expect(t).toMatchObject({ separator: 'none', headings: null, width: 1 })
    expect(t.rows).toEqual([['Smith, Jones & Co'], ['Alder Bakeries Ltd'], ['Birch LLP']])
    expect(toImportRows(t, guessColumns(t))).toEqual([{ name: 'Smith, Jones & Co' }, { name: 'Alder Bakeries Ltd' }, { name: 'Birch LLP' }])
  })

  it('reads cells copied from a spreadsheet, with headings, quoted cells and empty cells', () => {
    const t = parsePasted('Client name\tCompany No.\tE-mail\n"Smith, Jones & Co"\t01234567\toffice@sj.example\nAlder Ltd\t\t\n')
    expect(t).toMatchObject({ separator: 'tab', headings: ['Client name', 'Company No.', 'E-mail'], width: 3 })
    expect(guessColumns(t)).toEqual(['name', 'companyNumber', 'email'])
    expect(toImportRows(t, guessColumns(t))).toEqual([{ name: 'Smith, Jones & Co', companyNumber: '01234567', email: 'office@sj.example' }, { name: 'Alder Ltd' }])
  })

  it('reads a CSV with headings, and a quote mark inside a quoted cell', () => {
    const t = parsePasted('Name,Type,Notes\n"Smith, Jones & Co",Partnership,"Says ""hello"""\nJo Bloggs,Individual,')
    expect(t.separator).toBe('comma')
    expect(t.rows).toEqual([
      ['Smith, Jones & Co', 'Partnership', 'Says "hello"'],
      ['Jo Bloggs', 'Individual', '']
    ])
    expect(guessColumns(t)).toEqual(['name', 'type', 'notes'])
  })

  it('guesses what each column holds when there are no headings', () => {
    const t = parsePasted('Alder Ltd\tLtd\toffice@alder.example\t01234567\tLS1 4AP\tblue\nBirch LLP\tLLP\tbirch@birch.example\tOC123456\tLS2 7EW\tgreen')
    expect(t.headings).toBeNull()
    expect(guessColumns(t)).toEqual(['name', 'type', 'email', 'companyNumber', 'postcode', null])
  })

  it('uses each heading once, and the first column for names when no heading says so', () => {
    const t = parsePasted('Organisation\tEmail\tEmail\nAlder Ltd\ta@alder.example\tb@alder.example')
    expect(guessColumns(t)).toEqual(['name', 'email', null])
  })

  it('has nothing to say about nothing', () => {
    expect(parsePasted('  \n \n')).toEqual({ headings: null, rows: [], width: 0, separator: 'none' })
  })
})
