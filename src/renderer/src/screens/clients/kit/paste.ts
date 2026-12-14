/**
 * Reading a list of clients pasted from a spreadsheet.
 *
 * Cells copied from Excel or Google Sheets arrive as text: a row per line,
 * cells separated by tabs. A CSV file's text uses commas instead. A cell
 * holding the separator, a line break or a quote mark comes wrapped in
 * double quotes, with any quote mark inside doubled ("Smith, Jones & Co").
 *
 * A plain list of names, one per line, is read as just that: a name with a
 * comma in it ("Smith, Jones & Co") stays whole. Commas only separate cells
 * when the first line is a row of headings this app knows.
 */
import type { ImportField, ImportRow } from '@shared/contracts/clients'
import { IMPORT_FIELDS, importFieldFor, parseClientType } from '@shared/domain/clients'

export interface PastedTable {
  /** The first row, when it holds headings. */
  headings: string[] | null
  rows: string[][]
  /** How many cells the widest row has. */
  width: number
  separator: 'tab' | 'comma' | 'none'
}

/** Splits text into rows of cells on `sep`, honouring quoted cells. */
function split(text: string, sep: string | null): string[][] {
  const all: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let wasQuoted = false
  const endCell = (): void => {
    row.push(wasQuoted ? cell : cell.trim())
    cell = ''
    wasQuoted = false
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell.trim() === '' && !wasQuoted) {
      quoted = true
      wasQuoted = true
      cell = ''
    } else if (sep !== null && ch === sep) endCell()
    else if (ch === '\n') {
      endCell()
      all.push(row)
      row = []
    } else if (!wasQuoted) cell += ch
    // Anything after a closing quote and before the separator is dropped.
  }
  endCell()
  all.push(row)
  return all.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''))
}

const knownHeading = (cell: string): boolean => importFieldFor(cell) !== null

export function parsePasted(raw: string): PastedTable {
  const text = raw.replace(/\r\n?/g, '\n')
  if (!text.trim()) return { headings: null, rows: [], width: 0, separator: 'none' }
  const firstLine = text.split('\n').find((l) => l.trim() !== '') ?? ''
  let separator: PastedTable['separator'] = 'none'
  if (text.includes('\t')) separator = 'tab'
  else {
    const cells = split(firstLine, ',')[0] ?? []
    const known = cells.map(importFieldFor).filter((f) => f !== null)
    if (cells.length >= 2 && (known.includes('name') || known.length >= 2)) separator = 'comma'
  }
  const all = split(text, separator === 'tab' ? '\t' : separator === 'comma' ? ',' : null)
  const first = all[0] ?? []
  const hasHeadings = first.some(knownHeading) && (first.length > 1 || importFieldFor(first[0] ?? '') === 'name')
  const rows = hasHeadings ? all.slice(1) : all
  const width = Math.max(0, ...all.map((r) => r.length))
  return { headings: hasHeadings ? first : null, rows, width, separator }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const COMPANY_NUMBER = /^([A-Z]{2}\d{6}|\d{7,8})$/i
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/i

/** What each column most likely holds, from its heading or (with no headings) its cells. Each field once. */
export function guessColumns(table: PastedTable): Array<ImportField | null> {
  const out: Array<ImportField | null> = []
  const used = new Set<ImportField>()
  const take = (field: ImportField | null): ImportField | null => {
    if (!field || used.has(field)) return null
    used.add(field)
    return field
  }
  for (let col = 0; col < table.width; col++) {
    if (table.headings) {
      out.push(take(importFieldFor(table.headings[col] ?? '')))
      continue
    }
    if (col === 0) {
      out.push(take('name'))
      continue
    }
    const cells = table.rows.map((r) => r[col] ?? '').filter((c) => c !== '')
    const most = (test: (c: string) => boolean): boolean => cells.length > 0 && cells.filter(test).length / cells.length >= 0.6
    if (most((c) => EMAIL.test(c))) out.push(take('email'))
    else if (most((c) => parseClientType(c) !== null)) out.push(take('type'))
    else if (most((c) => COMPANY_NUMBER.test(c.replace(/\s/g, '')))) out.push(take('companyNumber'))
    else if (most((c) => POSTCODE.test(c))) out.push(take('postcode'))
    else out.push(null)
  }
  // With headings but no name column, the first column is taken as the names.
  if (table.width > 0 && !used.has('name') && out[0] === null) out[0] = 'name'
  return out
}

/** The rows as the import channels take them, using each column's chosen field. */
export function toImportRows(table: PastedTable, columns: ReadonlyArray<ImportField | null>): ImportRow[] {
  const nameAt = columns.indexOf('name')
  return table.rows.map((cells) => {
    const row: ImportRow = { name: nameAt >= 0 ? (cells[nameAt] ?? '') : '' }
    columns.forEach((field, i) => {
      if (field && field !== 'name' && cells[i]) row[field] = cells[i]
    })
    return row
  })
}

export const IMPORT_FIELD_CHOICES: readonly ImportField[] = IMPORT_FIELDS
