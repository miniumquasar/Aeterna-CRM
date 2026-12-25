/**
 * P11.11: how client folders and their sub-folders are named
 * (src/main/files/names.ts; 08 §5.1): 'CODE Name', safe on Windows and
 * macOS; the code a folder's name starts with; and the sub-folders a new
 * folder starts with, one for each document category but Identity, and
 * Incoming. Made-up codes and names only.
 */
import { describe, expect, it } from 'vitest'
import { categoryOfSubFolder, clientFolderName, codeOfFolder, INCOMING_FOLDER, MAX_FOLDER_NAME, SUB_FOLDERS, subFolderFor, subFolderOf } from '@main/files/names'
import { safeFileName } from '@main/records/comms/documents'
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS } from '@shared/domain/comms'

/** What Windows and macOS both take as one folder's name. */
function expectSafe(name: string): void {
  expect(name.length).toBeGreaterThan(0)
  expect(Array.from(name).length).toBeLessThanOrEqual(MAX_FOLDER_NAME)
  expect(Array.from(name).filter((ch) => ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch))).toEqual([])
  expect(name).not.toMatch(/[. ]$/)
  expect(name).not.toMatch(/^[. ]/)
  expect(name).not.toMatch(/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i)
  // No half of a character outside the basic plane.
  expect(name).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
  expect(name).toBe(name.normalize('NFC'))
}

describe('a client folder’s name', () => {
  it('is the code, a space and the name', () => {
    expect(clientFolderName('CL0042', 'Harbour Bakery Ltd')).toBe('CL0042 Harbour Bakery Ltd')
    expect(clientFolderName('cl0042', 'Harbour Bakery Ltd')).toBe('cl0042 Harbour Bakery Ltd')
    expect(clientFolderName(' CL0042 ', '  Harbour   Bakery\tLtd \n')).toBe('CL0042 Harbour Bakery Ltd')
    expect(clientFolderName('CL0043', 'বার্চ বেকারি')).toBe('CL0043 বার্চ বেকারি')
  })

  it('is what a stored document’s name would be made, for a name that needs nothing changed', () => {
    for (const [code, name] of [
      ['CL0042', 'Harbour Bakery Ltd'],
      ['SA-17', "O'Neill & Daughters (Joinery)"],
      ['P009', 'Smith, J. and Smith, K.']
    ] as const) {
      expect(clientFolderName(code, name)).toBe(safeFileName(`${code} ${name}`, ''))
    }
  })

  it.each([
    ['CL0044', 'A/B Consulting', 'CL0044 A_B Consulting'],
    ['CL0045', 'Up\\Down Lifts', 'CL0045 Up_Down Lifts'],
    ['CL0046', 'What? Why: "Because" <Ltd> | Co*', 'CL0046 What_ Why_ _Because_ _Ltd_ _ Co_'],
    ['CL0047', '../../etc/passwd', 'CL0047 __.._etc_passwd'],
    ['CL0048', 'Trailing dots Ltd...', 'CL0048 Trailing dots Ltd'],
    ['CL0049', 'Bell\u0007 & Tab', 'CL0049 Bell_ & Tab'],
    ['../CL0050', 'Climber Ltd', '__CL0050 Climber Ltd'],
    ['.CL0051', 'Hidden Ltd', '_CL0051 Hidden Ltd']
  ])('makes %s %s safe', (code, name, expected) => {
    const made = clientFolderName(code, name)
    expect(made).toBe(expected)
    expectSafe(made)
  })

  it('is never a device name Windows keeps for itself', () => {
    for (const code of ['CON', 'nul', 'COM1', 'LPT9', 'Aux', 'PRN']) {
      const alone = clientFolderName(code, '')
      expect(alone).toBe(`${code} client`)
      expectSafe(alone)
      expect(clientFolderName(code, 'Smith')).toBe(`${code} Smith`)
      // Still found by its code.
      expect(codeOfFolder(alone, [code])).toBe(code)
    }
  })

  it('is at most 120 characters, cut without leaving a space, a dot or half a character at the end', () => {
    const long = clientFolderName('CL0052', `${'Very Long Name '.repeat(20)}Ltd`)
    expect(Array.from(long).length).toBeLessThanOrEqual(MAX_FOLDER_NAME)
    expect(long.startsWith('CL0052 Very Long Name ')).toBe(true)
    expectSafe(long)
    // Characters outside the basic plane count once each, and are never split.
    const astral = clientFolderName('CL0053', '𝔸'.repeat(200))
    expect(astral.startsWith('CL0053 𝔸𝔸𝔸')).toBe(true)
    expect(Array.from(astral).slice(7).every((ch) => ch === '𝔸')).toBe(true)
    expectSafe(astral)
    expect(Array.from(clientFolderName('CL0053', 'é'.repeat(200))).length).toBe(MAX_FOLDER_NAME)
    const dotted = clientFolderName('CL0054', `${'x'.repeat(111)}. . .Ltd`)
    expectSafe(dotted)
  })

  it('is never empty', () => {
    for (const [code, name] of [['', ''], ['   ', '\t'], ['...', '...'], ['', 'Name only Ltd'], ['CL0055', '']] as const) {
      expectSafe(clientFolderName(code, name))
    }
    expect(clientFolderName('', '')).toBe('client')
    expect(clientFolderName('CL0055', '')).toBe('CL0055')
    expect(clientFolderName('', 'Name only Ltd')).toBe('Name only Ltd')
  })

  it('composes its letters, so a name typed on a Mac and on Windows gives one folder', () => {
    const composed = 'Caf\u00e9 Am\u00e9lie Ltd'
    const decomposed = 'Cafe\u0301 Ame\u0301lie Ltd'
    expect(clientFolderName('CL0056', decomposed)).toBe(clientFolderName('CL0056', composed))
    expect(clientFolderName('CL0056', decomposed)).toBe(`CL0056 ${composed}`)
  })
})

describe('the client code a folder’s name starts with', () => {
  const CODES = ['CL0041', 'CL0042', 'CL004', 'AB', 'AB-1', 'SA 17', 'x/9']

  it('is found whatever follows it, and whatever its case', () => {
    expect(codeOfFolder('CL0042 Harbour Bakery Ltd', CODES)).toBe('CL0042')
    expect(codeOfFolder('CL0042', CODES)).toBe('CL0042')
    expect(codeOfFolder('cl0042 harbour (old name)', CODES)).toBe('CL0042')
    expect(codeOfFolder('CL0042-Harbour', CODES)).toBe('CL0042')
    expect(codeOfFolder('CL0042_Harbour', CODES)).toBe('CL0042')
    expect(codeOfFolder('CL0042. Harbour', CODES)).toBe('CL0042')
    expect(codeOfFolder('sa 17 Smith', CODES)).toBe('SA 17')
  })

  it('is found for the name the app itself gives the folder', () => {
    for (const code of CODES) expect(codeOfFolder(clientFolderName(code, 'Made-up Client Ltd'), CODES), code).toBe(code)
    // A code with a character a folder can't hold is found by the form it takes there.
    expect(clientFolderName('x/9', 'Slash Ltd')).toBe('x_9 Slash Ltd')
    expect(codeOfFolder('X_9 Slash Ltd', CODES)).toBe('x/9')
  })

  it('is never a code that is only the start of a longer code or word', () => {
    expect(codeOfFolder('CL00420 Another Ltd', CODES)).toBeNull()
    expect(codeOfFolder('CL0042x', CODES)).toBeNull()
    expect(codeOfFolder('CL0041 Alder', ['CL004'])).toBeNull()
    expect(codeOfFolder('ABC Ltd', CODES)).toBeNull()
    expect(codeOfFolder('ABé Ltd', CODES)).toBeNull()
  })

  it('is the longer code where two fit', () => {
    expect(codeOfFolder('AB-1 Smith', CODES)).toBe('AB-1')
    expect(codeOfFolder('AB-1 Smith', [...CODES].reverse())).toBe('AB-1')
    expect(codeOfFolder('AB Smith', CODES)).toBe('AB')
    expect(codeOfFolder('AB-2 Smith', CODES)).toBe('AB')
  })

  it('is null for a folder that is no client’s, and for no codes', () => {
    expect(codeOfFolder('Enquiries', CODES)).toBeNull()
    expect(codeOfFolder('Old files CL0042', CODES)).toBeNull()
    expect(codeOfFolder('', CODES)).toBeNull()
    expect(codeOfFolder('CL0042 Harbour', [])).toBeNull()
    expect(codeOfFolder('Anything', ['', '  '])).toBeNull()
  })
})

describe('the sub-folders a new client folder starts with', () => {
  it('are the ten the plan names and Incoming, in order', () => {
    expect(SUB_FOLDERS.map((folder) => folder.name)).toEqual([
      'Accounts',
      'Tax returns',
      'VAT',
      'Payroll',
      'Companies House',
      'Engagement and letters',
      'Correspondence',
      'Bank and finance',
      'General',
      'Other',
      'Incoming'
    ])
    expect(Object.isFrozen(SUB_FOLDERS)).toBe(true)
    expect(INCOMING_FOLDER).toBe('Incoming')
  })

  it('stand for every document category but Identity, once each, by the category’s own label', () => {
    const categories = SUB_FOLDERS.map((folder) => folder.category).filter((category) => category !== null)
    expect([...categories].sort()).toEqual(DOCUMENT_CATEGORIES.filter((category) => category !== 'identity').sort())
    for (const folder of SUB_FOLDERS) if (folder.category) expect(folder.name).toBe(DOCUMENT_CATEGORY_LABELS[folder.category])
    expect(SUB_FOLDERS.find((folder) => folder.name === INCOMING_FOLDER)?.category).toBeNull()
  })

  it('have names a folder can hold, each different whatever the case', () => {
    for (const folder of SUB_FOLDERS) {
      expectSafe(folder.name)
      expect(safeFileName(folder.name, '')).toBe(folder.name)
    }
    expect(new Set(SUB_FOLDERS.map((folder) => folder.name.toLowerCase())).size).toBe(SUB_FOLDERS.length)
  })

  it('give each category its folder, and none to an identity document', () => {
    expect(subFolderFor('accounts')).toBe('Accounts')
    expect(subFolderFor('tax')).toBe('Tax returns')
    expect(subFolderFor('companies_house')).toBe('Companies House')
    expect(subFolderFor('identity')).toBeNull()
    for (const category of DOCUMENT_CATEGORIES) if (category !== 'identity') expect(categoryOfSubFolder(subFolderFor(category) ?? '')).toBe(category)
  })

  it('give a folder its category whatever its case, and none to Incoming or a folder a person made', () => {
    expect(categoryOfSubFolder('accounts')).toBe('accounts')
    expect(categoryOfSubFolder(' TAX RETURNS ')).toBe('tax')
    expect(categoryOfSubFolder('Incoming')).toBeNull()
    expect(categoryOfSubFolder('Identity')).toBeNull()
    expect(categoryOfSubFolder('Identity (AML)')).toBeNull()
    expect(categoryOfSubFolder('2025-26 working papers')).toBeNull()
  })
})

describe('the top sub-folder a file lies in', () => {
  it('is the first part of its path, and none for a file at the top of the client’s folder', () => {
    expect(subFolderOf('Accounts/Accounts 2026.pdf')).toBe('Accounts')
    expect(subFolderOf('Tax returns/2025-26/SA100.pdf')).toBe('Tax returns')
    expect(subFolderOf('my own folder/notes.txt')).toBe('my own folder')
    expect(subFolderOf('Letter.docx')).toBeNull()
    expect(subFolderOf('')).toBeNull()
  })
})
