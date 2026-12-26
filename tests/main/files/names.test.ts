/**
 * P11.11: how client folders and their sub-folders are named
 * (src/main/files/names.ts; 08 §5.1): 'CODE Name', safe on Windows and
 * macOS; the code a folder's name starts with; and the sub-folders a new
 * folder starts with, one for each document category but Identity, and
 * Incoming. P11.17a: every code a folder's name could be, read for any
 * number of names at once. P11.18b: a name within what a disk can hold,
 * which it counts in bytes or UTF-16 units. Made-up codes and names only.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  categoryOfSubFolder,
  clientFolderName,
  codeOfFolder,
  ENQUIRIES_FOLDER,
  folderCodeReader,
  folderNameWithEnd,
  INCOMING_FOLDER,
  MAX_FOLDER_NAME,
  MAX_FOLDER_NAME_BYTES,
  SUB_FOLDERS,
  subFolderFor,
  subFolderOf
} from '@main/files/names'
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

describe('a client folder’s name on a disk, which counts bytes or units and never characters', () => {
  /** Long made-up names in scripts that take more than a byte a character. */
  const LONG = {
    bengali: 'মেসার্স নদীতীর বেকারি অ্যান্ড কনফেকশনারি প্রাইভেট লিমিটেড '.repeat(4),
    arabic: 'شركة المرفأ للمخبوزات والحلويات المحدودة ذات مسؤولية محدودة '.repeat(4),
    chinese: '海港面包烘焙食品贸易有限责任公司'.repeat(12),
    // Letters that carry two marks each: three units apart, one together.
    vietnamese: 'Công ty Trách nhiệm Hữu hạn Bánh mì Bến Cảng Việt Nam '.repeat(5),
    // Each family is one character to a person and seven to a disk.
    emoji: '👨‍👩‍👧‍👦'.repeat(40)
  }
  const units = (name: string): number => name.normalize('NFD').length
  const whole = new Intl.Segmenter('en', { granularity: 'grapheme' })
  const characters = (text: string): string[] => Array.from(whole.segment(text), (part) => part.segment)

  it('is at most 240 bytes and 255 units with its marks apart, as well as 120 characters', () => {
    for (const [script, name] of Object.entries(LONG)) {
      const folder = clientFolderName('CL0042', name)
      expect(Array.from(folder).length, script).toBeLessThanOrEqual(MAX_FOLDER_NAME)
      expect(Buffer.byteLength(folder, 'utf8'), script).toBeLessThanOrEqual(MAX_FOLDER_NAME_BYTES)
      expect(units(folder), script).toBeLessThanOrEqual(255)
      expect(folder.startsWith('CL0042 '), script).toBe(true)
      expectSafe(folder)
    }
    // 120 characters of these would have been well past what a disk takes.
    expect(Buffer.byteLength(Array.from(`CL0042 ${LONG.bengali}`).slice(0, 120).join(''), 'utf8')).toBeGreaterThan(255)
    expect(Buffer.byteLength(Array.from(`CL0042 ${LONG.chinese}`).slice(0, 120).join(''), 'utf8')).toBeGreaterThan(255)
  })

  it('uses the room there is: the next whole character would not have fitted', () => {
    for (const [script, name] of Object.entries(LONG)) {
      const folder = clientFolderName('CL0042', name)
      const all = characters(`CL0042 ${name.normalize('NFC').replace(/\s+/g, ' ').trim()}`)
      const kept = characters(folder).length
      const withNext = all.slice(0, kept + 1).join('')
      // Either a space was dropped from the end, or one more character breaks a limit.
      const fits = Array.from(withNext).length <= MAX_FOLDER_NAME && Buffer.byteLength(withNext, 'utf8') <= MAX_FOLDER_NAME_BYTES && units(withNext) <= 255
      expect(!fits || /[. ]$/.test(withNext), script).toBe(true)
    }
  })

  it('is cut between whole characters as a person reads them: a letter keeps its marks and a family its members', () => {
    for (const [script, name] of Object.entries(LONG)) {
      const folder = clientFolderName('CL0042', name)
      const all = characters(`CL0042 ${name.normalize('NFC').replace(/\s+/g, ' ').trim()}`)
      const kept = characters(folder)
      expect(kept, script).toEqual(all.slice(0, kept.length))
    }
    const families = clientFolderName('CL0042', LONG.emoji)
    expect(characters(families).slice(7).every((one) => one === '👨‍👩‍👧‍👦')).toBe(true)
    expect(characters(families).length).toBeGreaterThan(7)
  })

  it('comes out as before for a name in Latin script', () => {
    const asBefore = (code: string, name: string): string => Array.from(`${code} ${name}`).slice(0, MAX_FOLDER_NAME).join('').replace(/[. ]+$/, '')
    for (const name of [`${'Very Long Name '.repeat(20)}Ltd`, `${'x'.repeat(111)}. . .Ltd`, 'é'.repeat(200), 'Harbour Bakery Ltd', `${'Müller & Søn Bäckerei GmbH '.repeat(8)}`]) {
      expect(clientFolderName('CL0052', name), name.slice(0, 20)).toBe(asBefore('CL0052', name.trim()))
    }
  })

  it('makes a real folder on this disk for every one of them', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'aeterna-names-'))
    try {
      const folders = Object.values(LONG).map((name) => clientFolderName('CL0042', name))
      for (const folder of folders) mkdirSync(join(scratch, folder))
      expect(readdirSync(scratch)).toHaveLength(folders.length)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})

describe('a folder’s name with an end after it', () => {
  it('is the name, a space and the end when there is room', () => {
    expect(folderNameWithEnd('AB_1 Smith & Co', '(AB_1)')).toBe('AB_1 Smith & Co (AB_1)')
    expect(folderNameWithEnd('AB_1 Smith & Co', '(2)')).toBe('AB_1 Smith & Co (2)')
  })

  it('keeps the end whole and shortens the name, within every limit', () => {
    const names = [
      `CL0042 ${'Northern Lights Property Holdings '.repeat(8)}Ltd`,
      `CL0042 ${'মেসার্স নদীতীর বেকারি অ্যান্ড কনফেকশনারি প্রাইভেট লিমিটেড '.repeat(4)}`,
      `CL0042 ${'海港面包烘焙食品贸易有限责任公司'.repeat(12)}`,
      `CL0042 ${'Công ty Trách nhiệm Hữu hạn Bánh mì Bến Cảng Việt Nam '.repeat(5)}`,
      `CL0042 ${'👨‍👩‍👧‍👦'.repeat(40)}`
    ]
    for (const long of names) {
      const plain = clientFolderName('', long)
      for (const end of ['(CL0042)', '(CL0042 17)', '(2)']) {
        const named = folderNameWithEnd(plain, end)
        expect(named.endsWith(` ${end}`), long.slice(0, 12)).toBe(true)
        expect(named.startsWith('CL0042 '), long.slice(0, 12)).toBe(true)
        expect(Array.from(named).length).toBeLessThanOrEqual(MAX_FOLDER_NAME)
        expect(Buffer.byteLength(named, 'utf8')).toBeLessThanOrEqual(MAX_FOLDER_NAME_BYTES)
        expect(named.normalize('NFD').length).toBeLessThanOrEqual(255)
        expect(named).not.toMatch(/[. ] \(/)
        expectSafe(named)
      }
    }
  })

  it('never leaves a dot or a space where the name was cut', () => {
    const plain = `DT_1 ${'x'.repeat(104)}Co. & Sons Limited`.slice(0, MAX_FOLDER_NAME)

    expect(folderNameWithEnd(plain, '(DT_1)')).toBe(`DT_1 ${'x'.repeat(104)}Co (DT_1)`)
  })

  it('is the end alone when the end leaves no room for a name', () => {
    const end = `(${'9'.repeat(MAX_FOLDER_NAME - 2)})`

    expect(folderNameWithEnd('AB_1 Smith & Co', end)).toBe(end)
  })

  it('makes a real folder on this disk beside the one it stays apart from', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'aeterna-names-'))
    try {
      const plain = clientFolderName('AB_1', 'মেসার্স নদীতীর বেকারি অ্যান্ড কনফেকশনারি প্রাইভেট লিমিটেড '.repeat(4))
      const second = folderNameWithEnd(plain, '(AB_1)')
      const third = folderNameWithEnd(plain, '(AB_1 2)')
      for (const folder of [plain, second, third]) mkdirSync(join(scratch, folder))
      expect(readdirSync(scratch)).toHaveLength(3)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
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

describe('every code a folder’s name could be', () => {
  const CODES = ['CL0041', 'CL0042', 'CL004', 'AB', 'AB-1', 'SA 17', 'x/9']

  it('is one code for an ordinary folder, and none for a folder that is no client’s', () => {
    const read = folderCodeReader(CODES)

    expect(read('CL0042 Harbour Bakery Ltd')).toEqual(['CL0042'])
    expect(read('cl0042 harbour (old name)')).toEqual(['CL0042'])
    expect(read('X_9 Slash Ltd')).toEqual(['x/9'])
    expect(read('sa 17 Smith')).toEqual(['SA 17'])
    expect(read('Old files CL0042')).toEqual([])
    expect(read('CL00420 Another Ltd')).toEqual([])
    expect(read('')).toEqual([])
  })

  it('is every client whose code stands the same in a name, so none is taken for another', () => {
    const read = folderCodeReader(['AB/1', 'CL0042', 'AB_1', 'AB:1', 'ab_1x'])

    expect(read('AB_1 Smith & Co')).toEqual(['AB/1', 'AB_1', 'AB:1'])
    expect(read('ab_1 anything at all')).toEqual(['AB/1', 'AB_1', 'AB:1'])
    expect(read('AB_1')).toEqual(['AB/1', 'AB_1', 'AB:1'])
    // A longer code that fits is the folder's alone.
    expect(read('AB_1X Jones')).toEqual(['ab_1x'])
    expect(read('CL0042 Harbour Bakery Ltd')).toEqual(['CL0042'])
  })

  it('takes codes that differ only by an accented letter’s case, or by how its marks are stored, as standing the same', () => {
    const read = folderCodeReader(['ÉA1', 'éA1', 'ZOE\u0308', 'ZOË'])

    expect(read('éa1 Émile Durand')).toEqual(['ÉA1', 'éA1'])
    expect(read('ZOË Café'.normalize('NFD'))).toEqual(['ZOE\u0308', 'ZOË'])
  })

  it('is the longer code where two of different lengths fit, in whatever order they were given', () => {
    for (const codes of [CODES, [...CODES].reverse()]) {
      const read = folderCodeReader(codes)
      expect(read('AB-1 Smith')).toEqual(['AB-1'])
      expect(read('AB Smith')).toEqual(['AB'])
      expect(read('AB-2 Smith')).toEqual(['AB'])
      expect(read('CL0041 Alder')).toEqual(['CL0041'])
    }
  })

  it('goes on to a shorter code when a longer one only starts a word', () => {
    const read = folderCodeReader(['AB', 'AB-1'])

    // 'AB-1' is followed by a digit, so it isn't this folder's code; 'AB' ends at the hyphen, so it is.
    expect(read('AB-12 Smith')).toEqual(['AB'])
  })

  it('passes over a code that is blank once made safe, and reads nothing with no codes', () => {
    expect(folderCodeReader(['', '   ', '\t'])('Anything')).toEqual([])
    expect(folderCodeReader([])('CL0042 Harbour')).toEqual([])
  })

  it('gives a list of its own each time, so a caller can’t change what the next name reads', () => {
    const read = folderCodeReader(['AB/1', 'AB_1'])

    read('AB_1 Smith').push('CL0042')

    expect(read('AB_1 Smith')).toEqual(['AB/1', 'AB_1'])
  })

  it('agrees with codeOfFolder(), which gives the first', () => {
    const names = ['CL0042 Harbour Bakery Ltd', 'AB-1 Smith', 'AB Smith', 'X_9 Slash Ltd', 'Enquiries', 'CL0042x', '', 'sa 17']
    const read = folderCodeReader(CODES)

    for (const name of names) expect(read(name)[0] ?? null, name).toBe(codeOfFolder(name, CODES))
    expect(codeOfFolder('AB_1 Smith', ['AB/1', 'AB_1'])).toBe('AB/1')
    expect(codeOfFolder('AB_1 Smith', ['AB_1', 'AB/1'])).toBe('AB_1')
  })

  it('reads a practice’s worth of names against a practice’s worth of codes without a pass over the codes for each', () => {
    const codes = Array.from({ length: 5_000 }, (_, i) => `BK${String(i + 1).padStart(5, '0')}`)
    const names = codes.map((code, i) => `${code} Made-up Client ${i} Ltd (their own name for it)`)
    const read = folderCodeReader(codes)

    const started = performance.now()
    const found = names.map((name) => read(name))
    const took = performance.now() - started

    expect(found.every((list, i) => list.length === 1 && list[0] === codes[i])).toBe(true)
    // A pass over 5,000 codes for each of 5,000 names is 25 million comparisons and takes seconds; this takes milliseconds.
    expect(took).toBeLessThan(1_000)
  })
})

describe('the folder kept for enquiries', () => {
  it('is no client’s by its name: a code never fits the whole of it unless the code is the word itself', () => {
    expect(ENQUIRIES_FOLDER).toBe('Enquiries')
    expect(folderCodeReader(['CL0042', 'EN', 'ENQ'])(ENQUIRIES_FOLDER)).toEqual([])
    // A practice may give a client that very code, which is why the folders step sets the folder aside by its name first.
    expect(folderCodeReader(['ENQUIRIES'])(ENQUIRIES_FOLDER)).toEqual(['ENQUIRIES'])
    expect(SUB_FOLDERS.map((f) => f.name.toLowerCase())).not.toContain(ENQUIRIES_FOLDER.toLowerCase())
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
