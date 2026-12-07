/**
 * P1.15b: the offline spelling checker opens the bundled dictionary once and
 * measures and copies it through that one handle, so the file copied is the
 * file measured. It used to check the dictionary with existsSync and statSync
 * and then read it again by its name (CodeQL's file-system race at
 * src/main/release/spellcheck.ts:62). `fs` is passed through unchanged, and
 * each call that names a path is recorded, as connection-set-aside.test.ts
 * mocks it; the copy and the outcomes are checked on real files.
 *
 * P1.15d: the descriptors openSync gives and closeSync is given are recorded too, so that a handle
 * left open on the dictionary is seen, and a path can be made to refuse openSync with EACCES, so
 * that an error other than a missing file is seen to be thrown and reported, not taken as missing.
 *
 * P1.15e: a path can be made to refuse statSync with EACCES too, so that an error measuring the
 * profile's copy, other than a missing file, is seen to be thrown, not taken for a missing copy and
 * written over.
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
  recorded: ['existsSync', 'statSync', 'lstatSync', 'accessSync', 'openSync', 'readFileSync', 'copyFileSync', 'renameSync'] as const,
  /** Each descriptor openSync gave, with the path it was given, and each descriptor closeSync was given (P1.15d). */
  opened: [] as { path: unknown; fd: number }[],
  closed: [] as number[],
  /** A path openSync refuses with EACCES, as for a dictionary the person may not read (P1.15d). */
  failOpen: null as string | null,
  /** A path statSync refuses with EACCES, as for a profile's copy the app may not measure (P1.15e). */
  failStat: null as string | null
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
  const openSync = (...args: unknown[]): number => {
    if (seen.failOpen !== null && args[0] === seen.failOpen) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    const fd = (recorded.openSync as (...a: unknown[]) => number)(...args)
    seen.opened.push({ path: args[0], fd })
    return fd
  }
  const closeSync = (fd: number): void => {
    seen.closed.push(fd)
    real.closeSync(fd)
  }
  const statSync = (...args: unknown[]): unknown => {
    if (seen.failStat !== null && args[0] === seen.failStat) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    return (recorded.statSync as (...a: unknown[]) => unknown)(...args)
  }
  return { ...real, ...recorded, openSync, closeSync, statSync }
})

const { DICTIONARY_FILE, OFFLINE_DOWNLOAD_URL, installDictionary, installOfflineSpellCheck } = await import('@main/release/spellcheck')
type Session = Parameters<typeof installOfflineSpellCheck>[1]

const dirs: string[] = []
beforeEach(() => {
  seen.calls.length = 0
  seen.opened.length = 0
  seen.closed.length = 0
  seen.failOpen = null
  seen.failStat = null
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

/** Checks that the dictionary was opened once and that every descriptor opened, its own among them, was closed. */
function expectEveryHandleClosed(source: string): void {
  const onSource = seen.opened.filter((o) => o.path === source)
  expect(onSource).toHaveLength(1)
  for (const { path, fd } of seen.opened) expect(seen.closed, String(path)).toContain(fd)
}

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
    expectEveryHandleClosed(plan.source)
  })

  it('leaves a copy of the same size alone, still naming the dictionary once', () => {
    const plan = planWith('dictionary bytes')
    expect(installDictionary(plan)).toBe('copied')
    seen.calls.length = 0
    seen.opened.length = 0
    seen.closed.length = 0
    expect(installDictionary(plan)).toBe('present')
    expect(callsNaming(plan.source)).toEqual(['openSync'])
    expect(seen.calls.filter((c) => c.fn === 'renameSync')).toEqual([])
    expectEveryHandleClosed(plan.source)
    expect(seen.opened).toHaveLength(1)
  })

  it('replaces a copy of another size', () => {
    const plan = planWith('the new dictionary')
    mkdirSync(dirname(plan.target), { recursive: true })
    writeFileSync(plan.target, 'an old one')
    expect(installDictionary(plan)).toBe('copied')
    expect(readFileSync(plan.target, 'utf8')).toBe('the new dictionary')
    expect(callsNaming(plan.source)).toEqual(['openSync'])
    expectEveryHandleClosed(plan.source)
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

  it('throws an error opening the dictionary that is not a missing file, and the spelling checker reports it (P1.15d)', () => {
    const plan = planWith('dictionary bytes')
    seen.failOpen = plan.source
    expect(() => installDictionary(plan)).toThrow(expect.objectContaining({ code: 'EACCES' }))
    expect(existsSync(dirname(plan.target))).toBe(false)
    // The same plan, as installOfflineSpellCheck() makes it from an installed copy's folders.
    const root = dirname(dirname(dirname(plan.source)))
    const env = { platform: 'win32' as const, packaged: true, resourcesPath: join(root, 'resources'), appPath: join(root, 'unused'), userData: join(root, 'profile') }
    const calls: string[] = []
    const session: Session = {
      availableSpellCheckerLanguages: ['en-US', 'en-GB'],
      setSpellCheckerDictionaryDownloadURL: (url) => calls.push(`url ${url}`),
      setSpellCheckerLanguages: (languages) => calls.push(`languages ${languages.join(',')}`)
    }
    const warnings: string[] = []
    expect(installOfflineSpellCheck(env, session, (message) => warnings.push(message))).toEqual({ dictionary: 'missing_source', language: null })
    expect(warnings).toHaveLength(1)
    expect(warnings[0].startsWith(`Couldn’t put the spelling dictionary in ${plan.target}: EACCES`)).toBe(true)
    expect(calls).toEqual([`url ${OFFLINE_DOWNLOAD_URL}`, 'languages '])
  })

  it('throws an error measuring the profile’s copy that is not a missing file, and writes nothing over it (P1.15e)', () => {
    const plan = planWith('dictionary bytes')
    mkdirSync(dirname(plan.target), { recursive: true })
    writeFileSync(plan.target, 'a copy the app may not measure')
    seen.failStat = plan.target
    expect(() => installDictionary(plan)).toThrow(expect.objectContaining({ code: 'EACCES' }))
    // Not taken for a missing copy: nothing is renamed over it, and it is as it was.
    expect(seen.calls.filter((c) => c.fn === 'renameSync')).toEqual([])
    expect(readFileSync(plan.target, 'utf8')).toBe('a copy the app may not measure')
    expectEveryHandleClosed(plan.source)
  })
})
