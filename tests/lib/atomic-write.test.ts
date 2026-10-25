import { mkdtempSync, readdirSync, readFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renameWithRetry, writeFileAtomic } from '../../src/main/lib/atomic-write'

const failing = (code: string, times: number) => {
  let calls = 0
  const fn = ((from: string, to: string) => {
    calls += 1
    if (calls <= times) throw Object.assign(new Error(code), { code })
    renameSync(from, to)
  }) as typeof renameSync
  return { fn, calls: () => calls }
}

describe('atomic writes on Windows', () => {
  it('rides out brief antivirus or indexer locks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aw-'))
    const r = failing('EPERM', 3)
    writeFileAtomic(join(dir, 'f.json'), '{"a":1}', { rename: r.fn })
    expect(r.calls()).toBe(4)
    expect(readFileSync(join(dir, 'f.json'), 'utf8')).toBe('{"a":1}')
    expect(readdirSync(dir)).toEqual(['f.json'])
  })
  it('gives up after a bounded time and leaves no temporary file behind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aw-'))
    const r = failing('EBUSY', 100)
    expect(() => writeFileAtomic(join(dir, 'f.json'), 'x', { rename: r.fn })).toThrow('EBUSY')
    expect(r.calls()).toBe(10)
    expect(readdirSync(dir)).toEqual([])
  })
  it('does not retry errors that are not locks', () => {
    const r = failing('ENOENT', 1)
    expect(() => renameWithRetry('/nope/a', '/nope/b', r.fn)).toThrow('ENOENT')
    expect(r.calls()).toBe(1)
  })
})
