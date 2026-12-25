/**
 * The pin on exceljs's nested unzipper (docs/06_Plan.md P11.2; OD-134 as the
 * owner changed it on 25 Dec 2026). exceljs 4.4.0 asks for unzipper ^0.10.11,
 * inside the range of the Zip Slip advisory GHSA-2756-j7rr-9464 (<=0.12.4),
 * and package.json's overrides pin it to 0.12.5. The app reads workbooks with
 * Workbook.xlsx.load(), which unzips with jszip, so exceljs's stream reader
 * is its one path that uses unzipper at all. It is read here so that the pin
 * is shown to work with exceljs, not only to install.
 * No real client data: the workbook is written here from made-up rows.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { tempDir } from './helpers'

const ROOT = resolve(__dirname, '../../..')
/** The first unzipper release outside the advisory's range. */
const PINNED = '0.12.5'

/** Whether a dotted version comes before another, number by number. */
function olderThan(version: string, than: string): boolean {
  const a = version.split('.').map(Number)
  const b = than.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x !== y) return x < y
  }
  return false
}

describe("exceljs's nested unzipper", () => {
  it('is pinned by package.json, and the lock file holds no copy below the pin', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { overrides?: Record<string, Record<string, string>> }
    expect(pkg.overrides?.exceljs?.unzipper).toBe(PINNED)

    const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string }> }
    const copies = Object.entries(lock.packages).filter(([path]) => path === 'node_modules/unzipper' || path.endsWith('/node_modules/unzipper'))
    expect(copies.length).toBeGreaterThan(0)
    for (const [path, entry] of copies) expect(olderThan(entry.version ?? '0', PINNED), `${path} is ${entry.version}`).toBe(false)
  })

  it('compares versions number by number', () => {
    expect(olderThan('0.10.14', PINNED)).toBe(true)
    expect(olderThan('0.12.4', PINNED)).toBe(true)
    expect(olderThan('0.12.5', PINNED)).toBe(false)
    expect(olderThan('0.13.0', PINNED)).toBe(false)
    expect(olderThan('1.0.0', PINNED)).toBe(false)
  })

  it("reads a workbook back through exceljs's stream reader, the one path that uses unzipper", async () => {
    const file = join(tempDir(), 'made-up.xlsx')
    const written = new ExcelJS.Workbook()
    const sheet = written.addWorksheet('Made up')
    sheet.addRow(['Code', 'Name'])
    sheet.addRow(['T0001', 'Alder Example Ltd'])
    sheet.addRow(['T0002', 'Birch Example LLP'])
    await written.xlsx.writeFile(file)

    const rows: unknown[][] = []
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', worksheets: 'emit' })
    for await (const worksheet of reader) {
      for await (const row of worksheet) rows.push((row.values as unknown[]).slice(1))
    }
    expect(rows).toEqual([
      ['Code', 'Name'],
      ['T0001', 'Alder Example Ltd'],
      ['T0002', 'Birch Example LLP']
    ])
  })
})
