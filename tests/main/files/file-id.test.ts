/**
 * P11.20: a file's operating-system ID (src/main/files/file-id.ts; 08 §5.2).
 *
 * The ID stays with a file through a rename and a move within its volume, and
 * a copy gets another: that is how a file a person renamed outside the app
 * keeps its record. Checked here on the build machine's own file system; what
 * NTFS, APFS and a share give is the owner's check on real PCs (A26,
 * RELEASING.md §3c). Made-up file names and content.
 */
import { appendFileSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync, type BigIntStats } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileIdOf } from '@main/files/file-id'

let scratch = ''

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'aeterna-file-id-'))
})

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true })
})

const idOf = (path: string): string | null => fileIdOf(statSync(path, { bigint: true }))

function makeFile(name: string, content = 'made-up accounts'): string {
  const path = join(scratch, name)
  writeFileSync(path, content)
  return path
}

describe('a file’s operating-system ID', () => {
  it('is the device and the file number, in whole digits', () => {
    const path = makeFile('Accounts 2026.pdf')
    const stats = statSync(path, { bigint: true })

    expect(idOf(path)).toBe(`${stats.dev}:${stats.ino}`)
    expect(idOf(path)).toMatch(/^\d+:\d+$/)
  })

  it('stays the same when the file is renamed', () => {
    const before = makeFile('Accounts 2026.pdf')
    const id = idOf(before)
    const after = join(scratch, 'Accounts 2026 (signed).pdf')

    renameSync(before, after)

    expect(id).not.toBeNull()
    expect(idOf(after)).toBe(id)
  })

  it('stays the same when the file is moved to another folder of its volume', () => {
    const before = makeFile('Accounts 2026.pdf')
    const id = idOf(before)
    mkdirSync(join(scratch, 'Another client', 'Accounts'), { recursive: true })
    const after = join(scratch, 'Another client', 'Accounts', 'Accounts 2026.pdf')

    renameSync(before, after)

    expect(idOf(after)).toBe(id)
  })

  it('stays the same when the file is edited in place', () => {
    const path = makeFile('Notes.txt')
    const id = idOf(path)

    appendFileSync(path, '\nmade-up: one more line')

    expect(idOf(path)).toBe(id)
  })

  it('is another for a copy, and for any other file', () => {
    const original = makeFile('Accounts 2026.pdf')
    const copy = join(scratch, 'Accounts 2026 - Copy.pdf')
    copyFileSync(original, copy)
    const other = makeFile('VAT return Q3.pdf')

    const ids = [idOf(original), idOf(copy), idOf(other)]

    expect(ids.every((id) => id !== null)).toBe(true)
    expect(new Set(ids).size).toBe(3)
  })

  it('is another after a save that writes a new file and puts it in the old one’s place, as Word and Excel save', () => {
    const path = makeFile('Budget.xlsx', 'made-up: before')
    const id = idOf(path)
    const written = join(scratch, '~temporary budget.tmp')
    writeFileSync(written, 'made-up: after')

    renameSync(written, path)

    expect(idOf(path)).not.toBe(id)
  })

  it('is shared by two names for one file', () => {
    const first = makeFile('Accounts 2026.pdf')
    const second = join(scratch, 'The same file under another name.pdf')
    try {
      linkSync(first, second)
    } catch {
      // A disk that makes no second name for a file has nothing to show here.
      return
    }

    expect(idOf(second)).toBe(idOf(first))
  })

  it('is null where the system gives no file number, as some shares do', () => {
    expect(fileIdOf({ dev: 43n, ino: 0n })).toBeNull()
    expect(fileIdOf({ dev: 0n, ino: 0n })).toBeNull()
    // No device number is still an ID: the file number is what a rename keeps.
    expect(fileIdOf({ dev: 0n, ino: 1183745n })).toBe('0:1183745')
  })

  it('keeps every digit of a number past what a JavaScript number holds', () => {
    // An NTFS file index carries a sequence number in its top bits, so it is routinely this large.
    const big = { dev: 3_512_907_441n, ino: 2n ** 60n + 1n } as Pick<BigIntStats, 'dev' | 'ino'>
    const next = { dev: 3_512_907_441n, ino: 2n ** 60n + 2n } as Pick<BigIntStats, 'dev' | 'ino'>

    expect(fileIdOf(big)).toBe('3512907441:1152921504606846977')
    expect(fileIdOf(next)).toBe('3512907441:1152921504606846978')
    // Read as numbers, the two would be one.
    expect(Number(big.ino)).toBe(Number(next.ino))
  })
})
