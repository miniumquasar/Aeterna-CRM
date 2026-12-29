/**
 * The pin on exceljs's nested unzipper (docs/06_Plan.md P11.2; OD-134 as the
 * owner changed it on 25 Dec 2026). exceljs 4.4.0 asks for unzipper ^0.10.11,
 * inside the range of the Zip Slip advisory GHSA-2756-j7rr-9464 (<=0.12.4),
 * and package.json's overrides pin it to 0.12.5. The app reads workbooks with
 * Workbook.xlsx.load(), which unzips with jszip, so exceljs's stream reader
 * is its one path that uses unzipper at all. It is read here so that the pin
 * is shown to work with exceljs, not only to install.
 *
 * That reader is not to be relied on with the pin (P11.2c). exceljs 4.4.0
 * was written for unzipper 0.10, and on 0.12.5 its stream reader can lose
 * the archive's last entry, xl/workbook.xml, and then throws "Cannot read
 * properties of undefined (reading 'sheets')". On the owner's Mac it does so
 * most of the time (368 and 357 of 400 reads in a loop on 28 Dec 2026), so
 * the case is not run there. On Linux it is rare: once in a full run of the
 * tests on 29 Dec 2026, and in none of 1,850 reads in loops that day, with
 * the processors and the disk kept busy. So here a read that loses the entry
 * is tried again, three reads at most; anything else that goes wrong fails
 * the case at once. What keeps the app clear of all this is that it never
 * uses the stream reader, and the last case holds that: no source file names
 * it.
 * No real client data: the workbook is written here from made-up rows.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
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

/** Every source file under a folder of the repository, as paths from its root. */
function sourceFiles(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name) && !name.split(/[\\/]/).includes('node_modules'))
    .map((name) => relative(ROOT, join(ROOT, folder, name)).split('\\').join('/'))
}

/** How a source file would name exceljs's stream reader: the class, or the namespace it hangs from. */
const STREAM_READER = /\bWorkbookReader\b|\bstream\s*\.\s*xlsx\b/

/** How many reads the stream reader is given (the header). */
const READS_AT_MOST = 3

/** True for the one failure a read is tried again after: the reader lost xl/workbook.xml, so it has no workbook to find the sheet in. */
const lostTheWorkbook = (err: unknown): boolean => err instanceof TypeError && err.message.includes("reading 'sheets'")

/** Reads with `read`, and again after a read that lost the workbook, `READS_AT_MOST` reads at most. Any other failure is thrown at once. */
async function readBack<T>(read: () => Promise<T>): Promise<T> {
  for (let reads = 1; ; reads++) {
    try {
      return await read()
    } catch (err) {
      if (!lostTheWorkbook(err) || reads === READS_AT_MOST) throw err
    }
  }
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

  // Not on a Mac: the stream reader loses xl/workbook.xml there most of the time with unzipper 0.12.5 (the header; P11.2c).
  it.skipIf(process.platform === 'darwin')("reads a workbook back through exceljs's stream reader, the one path that uses unzipper", async () => {
    const file = join(tempDir(), 'made-up.xlsx')
    const written = new ExcelJS.Workbook()
    const sheet = written.addWorksheet('Made up')
    sheet.addRow(['Code', 'Name'])
    sheet.addRow(['T0001', 'Alder Example Ltd'])
    sheet.addRow(['T0002', 'Birch Example LLP'])
    await written.xlsx.writeFile(file)

    // A read that lost the workbook's last entry is tried again; any other failure, and any rows but these, fail the case at once.
    const rows = await readBack(async () => {
      const read: unknown[][] = []
      const reader = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', worksheets: 'emit' })
      for await (const worksheet of reader) {
        for await (const row of worksheet) read.push((row.values as unknown[]).slice(1))
      }
      return read
    })
    expect(rows).toEqual([
      ['Code', 'Name'],
      ['T0001', 'Alder Example Ltd'],
      ['T0002', 'Birch Example LLP']
    ])
  })

  it('tries a read again only when the reader lost the workbook, three reads at most', async () => {
    const lost = (): TypeError => new TypeError("Cannot read properties of undefined (reading 'sheets')")
    /** A stand-in reader: each read ends as the next of these says, an answer or a failure. */
    const reading = (...ends: Array<Error | string>): { read: () => Promise<string>; reads: () => number } => {
      let reads = 0
      return {
        read: () => {
          const end = ends[reads++]
          return typeof end === 'string' ? Promise.resolve(end) : Promise.reject(end)
        },
        reads: () => reads
      }
    }
    const atOnce = reading('the rows')
    expect(await readBack(atOnce.read)).toBe('the rows')
    expect(atOnce.reads()).toBe(1)
    const atTheThird = reading(lost(), lost(), 'the rows')
    expect(await readBack(atTheThird.read)).toBe('the rows')
    expect(atTheThird.reads()).toBe(3)
    // Lost three times running: the case fails with the reader's own error, and no fourth read is made.
    const never = reading(lost(), lost(), lost(), 'the rows')
    await expect(readBack(never.read)).rejects.toThrow("reading 'sheets'")
    expect(never.reads()).toBe(3)
    // Anything else fails at once: another error, the same words in another kind of error, another property.
    for (const other of [new Error('The disk is full'), new Error("Cannot read properties of undefined (reading 'sheets')"), new TypeError("Cannot read properties of undefined (reading 'rows')")]) {
      const once = reading(other, 'the rows')
      await expect(readBack(once.read)).rejects.toBe(other)
      expect(once.reads()).toBe(1)
    }
    expect(lostTheWorkbook('reading sheets')).toBe(false)
  })

  it('is never reached by the app: no source file names exceljs’s stream reader', () => {
    const files = ['src', 'scripts', 'tools'].flatMap(sourceFiles)
    expect(files.length).toBeGreaterThan(900)
    expect(files).toContain('src/main/import/core/xlsx.ts')
    expect(files.filter((file) => STREAM_READER.test(readFileSync(join(ROOT, file), 'utf8')))).toEqual([])
    // The pattern finds the reader however it is written, and not the reader the app does use.
    const NAMED = ['new ExcelJS.stream.xlsx.WorkbookReader(file)', "import WorkbookReader from 'exceljs/lib/stream/xlsx/workbook-reader'", 'const reader = ExcelJS.stream\n  .xlsx', 'ExcelJS.stream.xlsx[kind]']
    for (const line of NAMED) expect(STREAM_READER.test(line), line).toBe(true)
    expect(STREAM_READER.test('await wb.xlsx.load(bytes)')).toBe(false)
  })
})
