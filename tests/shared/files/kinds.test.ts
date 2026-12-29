/**
 * P11.56a: the kinds of file a person tells apart (src/shared/domain/
 * files.ts), which both processes go by: the client's Files tab groups by
 * them, and the search across clients asks the database for them.
 */
import { describe, expect, it } from 'vitest'
import { FILE_KIND_ENDINGS, FILE_KIND_LABELS, FILE_KINDS, fileKind, type FileKind } from '@shared/domain/files'

const NAMED = Object.keys(FILE_KIND_ENDINGS) as Array<Exclude<FileKind, 'other'>>

describe('the kinds of file', () => {
  it('are six, in the order the screens show them, each with its words', () => {
    expect(FILE_KINDS).toEqual(['document', 'spreadsheet', 'pdf', 'picture', 'email', 'other'])
    expect(FILE_KINDS.map((kind) => FILE_KIND_LABELS[kind])).toEqual(['Documents', 'Spreadsheets', 'PDFs', 'Pictures', 'Emails', 'Other'])
  })

  it('give every kind but Other its endings, in the kinds’ order', () => {
    expect(NAMED).toEqual(FILE_KINDS.filter((kind) => kind !== 'other'))
    for (const kind of NAMED) expect(FILE_KIND_ENDINGS[kind].length, kind).toBeGreaterThan(0)
  })

  it('write each ending in lower case with no dot, and give it to one kind only', () => {
    const all = NAMED.flatMap((kind) => FILE_KIND_ENDINGS[kind])
    for (const ending of all) expect(ending, ending).toMatch(/^[a-z0-9]+$/)
    expect(new Set(all).size).toBe(all.length)
  })

  it('name a file’s kind from its ending, whatever its case', () => {
    for (const kind of NAMED) {
      for (const ending of FILE_KIND_ENDINGS[kind]) {
        expect(fileKind(ending), ending).toBe(kind)
        expect(fileKind(ending.toUpperCase()), ending.toUpperCase()).toBe(kind)
      }
    }
    expect(['docx', 'xlsx', 'pdf', 'jpg', 'msg'].map(fileKind)).toEqual(['document', 'spreadsheet', 'pdf', 'picture', 'email'])
  })

  it('call anything else Other: an ending no kind has, a longer one that starts like one, and none at all', () => {
    expect(['zip', 'exe', 'pdfx', 'xpdf', '', '.pdf', 'pdf '].map(fileKind)).toEqual(['other', 'other', 'other', 'other', 'other', 'other', 'other'])
  })
})
