/**
 * A small, safe spreadsheet reader on ExcelJS. Formula cells yield their
 * cached result and nothing is evaluated. The header row is the first row
 * (within the first ten) that holds the key column, which copes with banner
 * rows such as the warning above the Credentials table.
 */
import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import ExcelJS from 'exceljs'
import { UserFacingError } from '../../ipc/errors'
import type { SourceFile } from './canonical'
import type { CellValue } from './normalise'

export interface SheetRecord {
  /** 1-based worksheet row number, for provenance. */
  row: number
  values: Record<string, CellValue>
}

export interface SheetData {
  name: string
  headers: string[]
  records: SheetRecord[]
}

/** The message a commit, a preview or a check gives when the file on disk is no longer the one described. */
export const WORKBOOK_CHANGED = 'The workbook has changed since it was previewed. Preview it again.'

/** The file's bytes no longer give the hash it was described by: it was saved again in between. */
export class WorkbookChangedError extends UserFacingError {
  constructor() {
    super('conflict', WORKBOOK_CHANGED)
  }
}

/**
 * The workbook described by `file`, read once and hashed and parsed from that
 * one buffer, so the parse is always of the bytes whose SHA-256 it is held
 * under. Throws WorkbookChangedError when those bytes don't give `file.sha256`.
 */
export async function readWorkbook(file: SourceFile): Promise<ExcelJS.Workbook> {
  const bytes = await readFile(file.path)
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new WorkbookChangedError()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(bytes as unknown as ArrayBuffer)
  return wb
}

/** The file's name, size and SHA-256, read from disk now. */
export async function describeFile(path: string): Promise<SourceFile> {
  const size = statSync(path).size
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve())
      .on('error', reject)
  })
  return { path, name: basename(path), size, sha256: hash.digest('hex') }
}

function flatten(v: ExcelJS.CellValue | undefined): CellValue {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return v
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (typeof v === 'object') {
    if ('result' in v) return flatten(v.result as ExcelJS.CellValue)
    if ('richText' in v) return v.richText.map((t) => t.text).join('')
    if ('hyperlink' in v && 'text' in v) return flatten(v.text as ExcelJS.CellValue)
    if ('error' in v) return null
  }
  return null
}

/** Reads a worksheet as records keyed by header text, or null when the sheet or its key column is missing. */
export function readSheet(wb: ExcelJS.Workbook, sheetName: string, keyColumn: string): SheetData | null {
  const ws = wb.getWorksheet(sheetName)
  if (!ws) return null

  let headerRow = 0
  let headers: string[] = []
  for (let r = 1; r <= Math.min(10, ws.rowCount); r += 1) {
    const vals = (ws.getRow(r).values as ExcelJS.CellValue[]).map((v) => String(flatten(v) ?? '').trim())
    if (vals.includes(keyColumn)) {
      headerRow = r
      headers = vals
      break
    }
  }
  if (!headerRow) return null

  const records: SheetRecord[] = []
  for (let r = headerRow + 1; r <= ws.rowCount; r += 1) {
    const raw = ws.getRow(r).values as ExcelJS.CellValue[]
    const values: Record<string, CellValue> = {}
    let any = false
    headers.forEach((h, idx) => {
      if (!h) return
      const v = flatten(raw[idx])
      values[h] = v
      if (v !== null && v !== '') any = true
    })
    if (any) records.push({ row: r, values })
  }
  return { name: sheetName, headers: headers.filter(Boolean), records }
}
