/**
 * P1.15b: the offline spelling checker opens the bundled dictionary once and
 * measures and copies it through that one handle, so the file copied is the
 * file measured. It used to check the dictionary with existsSync and statSync
 * and then read it again by its name (CodeQL's file-system race at
 * src/main/release/spellcheck.ts:62). `fs` is passed through unchanged, and
 * each call that names a path is recorded, as connection-set-aside.test.ts
 * mocks it; the copy and the outcomes are checked on real files.
 */
import type * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Each `fs` call made while a test runs, with the paths it named; `recorded` are the calls that
 * check or use a file by its path, each passed through and recorded (hoisted with the mock).
 */
const seen = vi.hoisted(() => ({
  calls: [] as { fn: string; paths: string[] }[],
  recorded: ['existsSync', 'statSync', 'lstatSync', 'accessSync', 'openSync', 'readFileSync', 'copyFileSync', 'renameSync'] as const
}))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof fs>()
  const recorded = Object.fromEntries(
    seen.recorded.map((name) => {
      const original = real[name] as (...args: unknown[]) => unknown
      const wrapped = (...args: unknown[]): unknown => {
        seen.calls.push({ fn: name, paths: args.filter((a): a is string => typeof a === 'string') })
        return original(...args)
      }
      return [name, wrapped]
    })
  )
  return { ...real, ...recorded }
})

const { DICTIONARY_FILE, installDictionary } = await import('@main/release/spellcheck')

const dirs: string[] = []
beforeEach(() => {
  seen.calls.length = 0
})
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A bundled dictionary holding `bytes`, and where the profile keeps its copy. */
function planWith(bytes: string): { source: string; target: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-spell-'))
  dirs.push(dir)
  const source = join(dir, 'resources', 'dictionaries', DICTIONARY_FILE)
  mkdirSync(dirname(source), { recursive: true })
  writeFileSync(source, bytes)
  return { source, target: join(dir, 'profile', 'Dictionaries', DICTIONARY_FILE) }
}

/** The recorded calls that named `path`, by function. */
const callsNaming = (path: string): string[] => seen.calls.filter((c) => c.paths.includes(path)).map((c) => c.fn)

describe('putting the bundled dictionary in the profile', () => {
  it('opens the dictionary once and never names it again, copying it in full', () => {
    const plan = planWith('dictionary bytes')
    seen.calls.length = 0
    expect(installDictionary(plan)).toBe('copied')
    expect(readFileSync(plan.target, 'utf8')).toBe('dictionary bytes')
    expect(callsNaming(plan.source)).toEqual(['openSync'])
    // Written beside the target and renamed over it: never half a file.
    const renames = seen.calls.filter((c) => c.fn === 'renameSync')
    expect(renames).toHaveLength(1)
    expect(dirname(renames[0].paths[0])).toBe(dirname(plan.target))
    expect(renames[0].paths[1]).toBe(plan.target)
  })

  it('leaves a copy of the same size alone, still naming the dictionary once', () => {
    const plan = planWith('dictionary bytes')
    expect(installDictionary(plan)).toBe('copied')
    seen.calls.length = 0
    expect(installDictionary(plan)).toBe('present')
    expect(callsNaming(plan.source)).toEqual(['openSync'])
    expect(seen.calls.filter((c) => c.fn === 'renameSync')).toEqual([])
  })

  it('replaces a copy of another size', () => {
    const plan = planWith('the new dictionary')
    mkdirSync(dirname(plan.target), { recursive: true })
    writeFileSync(plan.target, 'an old one')
    expect(installDictionary(plan)).toBe('copied')
    expect(readFileSync(plan.target, 'utf8')).toBe('the new dictionary')
    expect(callsNaming(plan.source)).toEqual(['openSync'])
  })

  it('says the dictionary is missing, and makes no folder in the profile, when there is none', () => {
    const plan = planWith('dictionary bytes')
    const missing = { ...plan, source: join(dirname(plan.source), 'nowhere.bdic') }
    expect(installDictionary(missing)).toBe('missing_source')
    expect(callsNaming(missing.source)).toEqual(['openSync'])
    expect(existsSync(dirname(plan.target))).toBe(false)
    // A folder in its path that is a file is missing too (ENOTDIR).
    expect(installDictionary({ ...plan, source: join(plan.source, DICTIONARY_FILE) })).toBe('missing_source')
  })
})
