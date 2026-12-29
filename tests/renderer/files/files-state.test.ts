/**
 * P11.52a: the list rules of the files screens, on made-up files: what a
 * search leaves (words in any order, case and accents aside, in the name,
 * the note or a tag; a tag filter in which a tag under a chosen tag counts;
 * kinds), each order both ways with ties by name, and each grouping, with
 * the files that have no tag or no date in a last group.
 */
import { describe, expect, it } from 'vitest'
import {
  FILE_GROUPING_LABELS,
  FILE_GROUPINGS,
  FILE_KIND_LABELS,
  FILE_KINDS,
  FILE_SORT_KEYS,
  NO_DATE,
  NO_TAGS,
  SEALED_IN_APP,
  TOP_OF_FOLDER,
  fileKind,
  filterFiles,
  foldText,
  groupFiles,
  sortFiles,
  type ListedFile,
  type TagTable
} from '@renderer/screens/files/filesState'

/** The practice's tags, in the list's order: Category / Accounts, Category / Tax, Year end pack / Signed / By both, Café receipts. */
const TAGS: TagTable = new Map([
  [1, { name: 'Category', parentId: null }],
  [11, { name: 'Accounts', parentId: 1 }],
  [12, { name: 'Tax', parentId: 1 }],
  [40, { name: 'Year end pack', parentId: null }],
  [41, { name: 'Signed', parentId: 40 }],
  [43, { name: 'By both', parentId: 41 }],
  [42, { name: 'Café receipts', parentId: null }]
])

const file = (id: number, fileName: string, over: Partial<ListedFile> = {}): ListedFile => ({
  id,
  fileName,
  extension: fileName.includes('.') ? (fileName.split('.').pop() as string).toLowerCase() : '',
  folder: 'Accounts',
  state: 'present',
  sizeBytes: 1000,
  modifiedAt: '2026-12-10T10:15:00.000Z',
  addedAt: '2026-12-11T09:00:00.000Z',
  note: null,
  tags: [],
  ...over
})

const names = (files: readonly ListedFile[]): string[] => files.map((f) => f.fileName)

describe('foldText and fileKind', () => {
  it('folds case and accents and leaves the rest', () => {
    expect(foldText('Café RECEIPTS')).toBe('cafe receipts')
    expect(foldText('Ångström & Søn')).toBe('angstrom & søn')
    expect(foldText('2026-27')).toBe('2026-27')
  })

  it('tells the kind from the name’s ending, whatever its case, and calls the rest Other', () => {
    expect(['docx', 'DOC', 'odt', 'rtf', 'txt'].map(fileKind)).toEqual(['document', 'document', 'document', 'document', 'document'])
    expect(['xlsx', 'xls', 'csv', 'XLSM'].map(fileKind)).toEqual(['spreadsheet', 'spreadsheet', 'spreadsheet', 'spreadsheet'])
    expect(fileKind('pdf')).toBe('pdf')
    expect(['png', 'JPG', 'jpeg', 'heic', 'tiff'].map(fileKind)).toEqual(['picture', 'picture', 'picture', 'picture', 'picture'])
    expect(['eml', 'msg'].map(fileKind)).toEqual(['email', 'email'])
    expect(['zip', '', 'exe', 'pdfx'].map(fileKind)).toEqual(['other', 'other', 'other', 'other'])
  })

  it('names each kind and each grouping in words', () => {
    expect(FILE_KINDS.map((kind) => FILE_KIND_LABELS[kind])).toEqual(['Documents', 'Spreadsheets', 'PDFs', 'Pictures', 'Emails', 'Other'])
    expect(FILE_GROUPINGS.map((by) => FILE_GROUPING_LABELS[by])).toEqual(['No groups', 'By folder', 'By tag', 'By type', 'By month'])
    expect(FILE_SORT_KEYS).toEqual(['name', 'folder', 'size', 'modified', 'added'])
  })
})

describe('filterFiles', () => {
  const FILES = [
    file(1, 'Accounts 2026 final.pdf', { tags: [11], note: 'Signed by both directors' }),
    file(2, 'Trial balance.xlsx', { tags: [12, 43] }),
    file(3, 'Café receipts March.jpg', { tags: [42] }),
    file(4, 'Engagement letter.docx', { note: 'Résumé of the terms' }),
    file(5, 'Bank statement.pdf')
  ]
  const left = (text: string, tagIds: number[] = [], kinds: Parameters<typeof filterFiles>[3] = []): number[] => filterFiles(FILES, text, tagIds, kinds, TAGS).map((f) => f.id)

  it('leaves every file when nothing is typed and nothing chosen', () => {
    expect(left('')).toEqual([1, 2, 3, 4, 5])
    expect(left('   ')).toEqual([1, 2, 3, 4, 5])
  })

  it('wants every word typed, in any order, and gives back the same records', () => {
    expect(left('final accounts')).toEqual([1])
    expect(left('accounts final')).toEqual([1])
    expect(left('accounts balance')).toEqual([])
    expect(filterFiles(FILES, 'bank', [], [], TAGS)[0]).toBe(FILES[4])
  })

  it('finds a word in the name, in the note or in the name of a tag, whatever its case or accents', () => {
    // 'signed': file 1's note, and file 2's tag is under Signed but is itself called By both, so only a tag's own name is searched.
    expect(left('SIGNED')).toEqual([1])
    expect(left('by both')).toEqual([1, 2])
    // A tag's name: Accounts is file 1's tag and in its name; Tax is file 2's tag.
    expect(left('tax')).toEqual([2])
    // Accents, typed or not.
    expect(left('cafe')).toEqual([3])
    expect(left('CAFÉ')).toEqual([3])
    expect(left('resume')).toEqual([4])
    // Part of a word is enough.
    expect(left('statem')).toEqual([5])
  })

  it('does not join the end of one field to the start of the next', () => {
    // File 1: the name ends "final.pdf" and the note starts "Signed".
    expect(left('pdfsigned')).toEqual([])
  })

  it('wants every tag chosen, and counts a tag under a chosen tag for it', () => {
    expect(left('', [11])).toEqual([1])
    // Category is above Accounts and Tax.
    expect(left('', [1])).toEqual([1, 2])
    // Year end pack is two above By both.
    expect(left('', [40])).toEqual([2])
    expect(left('', [41])).toEqual([2])
    // A tag above is not carried by a file that has only the tag above it: Signed's files don't carry By both.
    expect(filterFiles([file(9, 'x.pdf', { tags: [41] })], '', [43], [], TAGS)).toEqual([])
    // Both chosen: only a file that carries both.
    expect(left('', [12, 40])).toEqual([2])
    expect(left('', [11, 12])).toEqual([])
  })

  it('wants one of the kinds chosen', () => {
    expect(left('', [], ['pdf'])).toEqual([1, 5])
    expect(left('', [], ['pdf', 'picture'])).toEqual([1, 3, 5])
    expect(left('', [], ['email'])).toEqual([])
  })

  it('applies the words, the tags and the kinds together', () => {
    expect(left('accounts', [1], ['pdf'])).toEqual([1])
    expect(left('accounts', [1], ['spreadsheet'])).toEqual([])
  })

  it('reads a tag the table no longer has as no tag', () => {
    const lost = [file(7, 'Old.pdf', { tags: [999] })]
    expect(filterFiles(lost, '', [999], [], TAGS)).toEqual([])
    expect(filterFiles(lost, 'old', [], [], TAGS)).toEqual(lost)
  })

  it('does not go round for ever on a list of tags that points at itself', () => {
    const loop: TagTable = new Map([
      [1, { name: 'A', parentId: 2 }],
      [2, { name: 'B', parentId: 1 }]
    ])
    expect(filterFiles([file(1, 'x.pdf', { tags: [1] })], '', [2], [], loop)).toHaveLength(1)
  })
})

describe('sortFiles', () => {
  const FILES = [
    file(1, 'file 10.pdf', { folder: 'Tax', sizeBytes: 300, modifiedAt: '2026-12-03T00:00:00.000Z', addedAt: '2026-12-20T00:00:00.000Z' }),
    file(2, 'File 2.pdf', { folder: 'Accounts', sizeBytes: 100, modifiedAt: null, addedAt: '2026-12-21T00:00:00.000Z' }),
    file(3, 'alpha.pdf', { folder: '', sizeBytes: 300, modifiedAt: '2026-12-01T00:00:00.000Z', addedAt: '2026-12-20T00:00:00.000Z' }),
    file(4, 'Beta.pdf', { folder: 'Accounts', sizeBytes: 200, modifiedAt: '2026-12-03T00:00:00.000Z', addedAt: '2026-12-19T00:00:00.000Z' })
  ]

  it('puts files in name order when nothing is chosen: case aside, numbers in their own order', () => {
    expect(names(sortFiles(FILES))).toEqual(['alpha.pdf', 'Beta.pdf', 'File 2.pdf', 'file 10.pdf'])
    expect(names(sortFiles(FILES, null))).toEqual(['alpha.pdf', 'Beta.pdf', 'File 2.pdf', 'file 10.pdf'])
  })

  it('leaves the list it was given as it was', () => {
    const before = names(FILES)
    sortFiles(FILES, { by: 'size', direction: 'desc' })
    expect(names(FILES)).toEqual(before)
  })

  it('breaks a tie on the name by the record, so two files of one name keep one order', () => {
    const twins = [file(8, 'Same.pdf'), file(3, 'same.pdf'), file(5, 'SAME.pdf')]
    expect(sortFiles(twins).map((f) => f.id)).toEqual([3, 5, 8])
  })

  it('sorts by name both ways', () => {
    expect(names(sortFiles(FILES, { by: 'name', direction: 'asc' }))).toEqual(['alpha.pdf', 'Beta.pdf', 'File 2.pdf', 'file 10.pdf'])
    expect(names(sortFiles(FILES, { by: 'name', direction: 'desc' }))).toEqual(['file 10.pdf', 'File 2.pdf', 'Beta.pdf', 'alpha.pdf'])
  })

  it('sorts by folder, files in one folder by name, the top of the folder (no name) after the rest; and the other way round from its end', () => {
    expect(names(sortFiles(FILES, { by: 'folder', direction: 'asc' }))).toEqual(['Beta.pdf', 'File 2.pdf', 'file 10.pdf', 'alpha.pdf'])
    expect(names(sortFiles(FILES, { by: 'folder', direction: 'desc' }))).toEqual(['alpha.pdf', 'file 10.pdf', 'File 2.pdf', 'Beta.pdf'])
  })

  it('sorts by size as numbers, files of one size by name', () => {
    expect(names(sortFiles(FILES, { by: 'size', direction: 'asc' }))).toEqual(['File 2.pdf', 'Beta.pdf', 'alpha.pdf', 'file 10.pdf'])
    expect(names(sortFiles(FILES, { by: 'size', direction: 'desc' }))).toEqual(['file 10.pdf', 'alpha.pdf', 'Beta.pdf', 'File 2.pdf'])
    // As numbers, not as text: 1,000 comes after 200.
    expect(names(sortFiles([file(1, 'big.pdf', { sizeBytes: 1000 }), file(2, 'small.pdf', { sizeBytes: 200 })], { by: 'size', direction: 'asc' }))).toEqual(['small.pdf', 'big.pdf'])
  })

  it('sorts by the modified date, files of one date by name, a file with no date after the rest', () => {
    expect(names(sortFiles(FILES, { by: 'modified', direction: 'asc' }))).toEqual(['alpha.pdf', 'Beta.pdf', 'file 10.pdf', 'File 2.pdf'])
    expect(names(sortFiles(FILES, { by: 'modified', direction: 'desc' }))).toEqual(['File 2.pdf', 'file 10.pdf', 'Beta.pdf', 'alpha.pdf'])
  })

  it('sorts by when the file was added, files added together by name', () => {
    expect(names(sortFiles(FILES, { by: 'added', direction: 'asc' }))).toEqual(['Beta.pdf', 'alpha.pdf', 'file 10.pdf', 'File 2.pdf'])
    expect(names(sortFiles(FILES, { by: 'added', direction: 'desc' }))).toEqual(['File 2.pdf', 'file 10.pdf', 'alpha.pdf', 'Beta.pdf'])
  })
})

describe('groupFiles', () => {
  const FILES = [
    file(1, 'Accounts.pdf', { folder: 'Accounts', tags: [11, 41], modifiedAt: '2026-12-10T10:00:00.000Z' }),
    file(2, 'Passport.jpg', { folder: '', state: 'sealed', modifiedAt: null }),
    file(3, 'Loose.docx', { folder: '', modifiedAt: '2026-11-30T23:59:59.000Z' }),
    file(4, 'Return.xlsx', { folder: 'Tax returns', tags: [12], modifiedAt: '2027-01-02T08:00:00.000Z' }),
    file(5, 'Notes.txt', { folder: 'Accounts/2026', tags: [999], modifiedAt: '2026-12-01T00:00:00.000Z' }),
    file(6, 'Mail.eml', { folder: 'Accounts', tags: [42], modifiedAt: 'not a date' })
  ]
  const shape = (by: Parameters<typeof groupFiles>[1], files: readonly ListedFile[] = FILES): Array<[string, number[]]> => groupFiles(files, by, TAGS).map((group) => [group.title, group.files.map((f) => f.id)])

  it('gives one group with no title when there is no grouping, and none for no files', () => {
    const groups = groupFiles(FILES, 'none', TAGS)
    expect(groups).toHaveLength(1)
    expect(groups[0].title).toBe('')
    expect(groups[0].files).toEqual(FILES)
    expect(groupFiles([], 'none', TAGS)).toEqual([])
    for (const by of FILE_GROUPINGS) expect(groupFiles([], by, TAGS)).toEqual([])
  })

  it('by folder: the top of the client’s folder first, the folders by name, and the files sealed in the app last', () => {
    expect(shape('folder')).toEqual([
      [TOP_OF_FOLDER, [3]],
      ['Accounts', [1, 6]],
      ['Accounts/2026', [5]],
      ['Tax returns', [4]],
      [SEALED_IN_APP, [2]]
    ])
    // With nothing at the top and nothing sealed, those two are left out.
    expect(shape('folder', [FILES[0], FILES[3]])).toEqual([
      ['Accounts', [1]],
      ['Tax returns', [4]]
    ])
  })

  it('by tag: each tag in the list’s order, by its place in the list; a file under every tag it carries; no tag last', () => {
    expect(shape('tag')).toEqual([
      ['Category / Accounts', [1]],
      ['Category / Tax', [4]],
      ['Year end pack / Signed', [1]],
      ['Café receipts', [6]],
      // No tag, or only a tag the list no longer has.
      [NO_TAGS, [2, 3, 5]]
    ])
  })

  it('by type: Documents, Spreadsheets, PDFs, Pictures, Emails, Other, leaving out a kind with no file', () => {
    expect(shape('type')).toEqual([
      ['Documents', [3, 5]],
      ['Spreadsheets', [4]],
      ['PDFs', [1]],
      ['Pictures', [2]],
      ['Emails', [6]]
    ])
    expect(shape('type', [file(1, 'a.zip'), file(2, 'b.pdf')])).toEqual([
      ['PDFs', [2]],
      ['Other', [1]]
    ])
  })

  it('by month: the month of the modified date in words, the newest first, and the files with no date last', () => {
    expect(shape('month')).toEqual([
      ['January 2027', [4]],
      ['December 2026', [1, 5]],
      ['November 2026', [3]],
      [NO_DATE, [2, 6]]
    ])
  })

  it('keeps each group’s files in the order they came in, and each group its own key', () => {
    const backwards = [...FILES].reverse()
    expect(groupFiles(backwards, 'folder', TAGS).find((group) => group.title === 'Accounts')?.files.map((f) => f.id)).toEqual([6, 1])
    for (const by of FILE_GROUPINGS) {
      const keys = groupFiles(FILES, by, TAGS).map((group) => group.key)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })
})
