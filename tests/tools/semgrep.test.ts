/**
 * P1.16i (OD-124, changed by the owner on 6 Dec 2026 to Semgrep): scripts/semgrep.mjs, the Semgrep CE scan of the
 * app, the scripts, the tools and the root's own files that npm run semgrep and the Full check run (docs/04_TRD.md
 * §12.8).
 *
 * The scan is tried with a stand-in for Semgrep, a function given each call's arguments that answers as Semgrep
 * 1.186.0 does (its JSON report shaped as a real run's of 7 Dec 2026 at a27e714, the paths and lines made up), and a
 * stand-in for git's list of the repository's files, so the test needs neither Semgrep nor the network: the version
 * it asks for first, the command and its targets, a finding's line, a partly parsed file that doesn't fail it, a file
 * it could not parse that does, and the refusals (another version, rules not downloaded, no report), none of which
 * passes. P1.16n: what Semgrep scanned is checked against the files in scope that git lists, so a report with no file
 * scanned, or none in one folder, is refused, and a file in scope it left out fails the scan, named; the committed
 * .semgrepignore holds no pattern, so Semgrep's built-in list of folders it skips is off. P1.16o: a partly parsed file
 * passes only where each line Semgrep skipped, read from the file (a stand-in, or the real file for the eight of the
 * first scan), re-exports types; a skipped line of code is a gap, named, on a line the gate's cut keeps. The script is
 * also run as a command with nothing on its PATH, where it refuses with the line that says how to install the pinned
 * version.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { checksFor } from '../../scripts/gate.mjs'
// @ts-expect-error — a plain .mjs script
import { ARGS, INSTALL, inScope, PACKS, REEXPORT, scan, TARGETS, targetsFor, VERSION } from '../../scripts/semgrep.mjs'

type Run = { status: number | null; stdout?: string; stderr?: string; error?: Error & { code?: string } }
type Result = { code: 0 | 1 | 2; lines: string[] }

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'semgrep.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The files in scope of the made-up repository: two in src, one each in scripts and tools, one at the root. */
const FILES = ['src/main/a.ts', 'src/main/b.ts', 'scripts/c.mjs', 'tools/d.ts', 'vitest.config.ts']
/** What git lists in it: those, with files out of scope (tests, a record, documents, a style sheet), in no order. */
const LISTED = ['tests/main/a.test.ts', ...FILES, 'recovered-from-claude-chat/x.js', 'docs/06_Plan.md', 'src/renderer/a.css', 'e2e/flow.mjs']

/** Semgrep's JSON report: these findings and errors, these files scanned. */
function report(results: unknown[], errors: unknown[] = [], scanned = FILES): string {
  return JSON.stringify({ version: '1.186.0', results, errors, paths: { scanned }, skipped_rules: [] })
}

/** A finding as Semgrep reports it. */
function finding(path: string, line: number, rule: string, message: string): unknown {
  return {
    check_id: rule,
    path,
    start: { line, col: 5, offset: 100 },
    end: { line, col: 40, offset: 135 },
    extra: { message, metadata: { category: 'security', license: 'Semgrep Rules License v1.0.' }, severity: 'ERROR', lines: 'requires login' }
  }
}

/** A stand-in for Semgrep: `version` for --version, `scan` for the scan; it keeps each call's arguments. */
function standIn(scanRun: Run, version: Run = { status: 0, stdout: '1.186.0\n\nA new version of Semgrep is available.\n' }): { runner: (args: string[]) => Run; calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    runner: (args: string[]) => {
      calls.push(args)
      return args[0] === '--version' ? version : scanRun
    }
  }
}

/** The made-up files' lines, for a partly parsed file: src/main/a.ts re-exports types on line 46 and has code on line 47. */
const TEXT: Record<string, string[]> = {
  'src/main/a.ts': Array.from({ length: 50 }, (_, i) => (i === 45 ? "export type * from '../../main/aml/contracts'" : i === 46 ? 'export const using = (db: Db): Watch => new Watch(db)' : `// line ${i + 1}`))
}
const readText = (path: string): string[] | null => TEXT[path] ?? null

const run = (scanRun: Run, version?: Run, listed: string[] | null = LISTED, read: (path: string) => string[] | null = readText): Result & { calls: string[][] } => {
  const s = standIn(scanRun, version)
  return { ...(scan(s.runner, () => listed, read) as Result), calls: s.calls }
}

/** Semgrep's error for a file it parsed but for these lines. */
function partlyParsed(path: string, ...lines: [number, number?][]): unknown {
  const spans = lines.map(([start, end]) => ({ path, start: { line: start, col: 8, offset: 0 }, end: { line: end ?? start, col: 12, offset: 4 } }))
  return { code: 3, level: 'warn', type: ['PartialParsing', spans], path, spans: spans.map(({ path: file, ...rest }) => ({ file, ...rest })), message: `Syntax error at line ${path}:${lines[0][0]}:\n \`type\` was unexpected` }
}

describe('what it runs', () => {
  it('asks for the version, then runs semgrep scan with the two packs, no metrics, no version check, 30 s a rule, no size limit, --error and --json over src, scripts, tools and the root’s own files', () => {
    expect(VERSION).toBe('1.186.0')
    expect(PACKS).toEqual(['p/javascript', 'p/typescript'])
    expect(TARGETS).toEqual(['src', 'scripts', 'tools'])
    expect(ARGS).toEqual(['scan', '--config', 'p/javascript', '--config', 'p/typescript', '--metrics=off', '--disable-version-check', '--timeout', '30', '--max-target-bytes', '0', '--error', '--json'])
    const { calls, code } = run({ status: 0, stdout: report([]) })
    expect(calls).toEqual([['--version'], [...ARGS, 'src', 'scripts', 'tools', 'vitest.config.ts']])
    expect(code).toBe(0)
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.semgrep).toBe('node scripts/semgrep.mjs')
  })

  it('passes with nothing found, naming the version, the packs and how many files it scanned where', () => {
    const { code, lines } = run({ status: 0, stdout: report([]) })
    expect(code).toBe(0)
    expect(lines).toEqual(['Semgrep CE 1.186.0 (p/javascript, p/typescript): 5 files scanned (src 2, scripts 1, tools 1, root 1).', 'Semgrep: no findings.'])
  })

  it('takes as its scope the JavaScript and TypeScript files git lists under src, scripts and tools and at the root, once each (P1.16n)', () => {
    const listed = ['src\\main\\w.ts', 'src/main/w.ts', 'src/a.tsx', 'src/b.jsx', 'src/c.cjs', 'src/d.mts', 'src/e.cts', 'src/f.d.ts', 'src/g.css', 'scripts/h.js', 'tools/i/j.ts', 'tools/k.py', 'eslint.config.mjs', 'postcss.config.js', 'README.md']
    const out = [...listed, 'tests/x.ts', 'e2e/y.mjs', 'recovered-from-claude-chat/z.js', 'docs/q.ts', 'node_modules/r/s.js']
    const scope = inScope(out)
    expect(scope).toEqual(['src/main/w.ts', 'src/a.tsx', 'src/b.jsx', 'src/c.cjs', 'src/d.mts', 'src/e.cts', 'src/f.d.ts', 'scripts/h.js', 'tools/i/j.ts', 'eslint.config.mjs', 'postcss.config.js'])
    expect(targetsFor(scope)).toEqual(['src', 'scripts', 'tools', 'eslint.config.mjs', 'postcss.config.js'])
  })

  it('turns Semgrep’s built-in list of folders it skips off with a .semgrepignore that holds no pattern (P1.16n)', () => {
    const lines = readFileSync(join(ROOT, '.semgrepignore'), 'utf8').split(/\r?\n/)
    expect(lines.some((l) => l.startsWith('#'))).toBe(true)
    expect(lines.filter((l) => l.trim() !== '' && !l.trim().startsWith('#'))).toEqual([])
  })
})

describe('what fails it', () => {
  it('fails on a finding, exit 1, one line for it: file and line, the rule, its severity and the first sentence of its message', () => {
    const rule = 'javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length'
    const message = 'The call is missing a tag length. If it is not checked, a shorter tag passes (GCM).\nMore detail.'
    const { code, lines } = run({ status: 1, stdout: report([finding('src/main/a.ts', 101, rule, message)]) })
    expect(code).toBe(1)
    expect(lines).toContain('Semgrep: 1 finding:')
    expect(lines).toContain(`  src/main/a.ts:101  ${rule}  ERROR  The call is missing a tag length.`)
    expect(lines.join('\n')).not.toMatch(/If it is not|More detail|no findings/)
  })

  it('fails on a file Semgrep could not parse at all, which it did not scan', () => {
    const error = { code: 3, level: 'warn', type: 'Syntax error', path: 'src/main/b.ts', message: 'Syntax error at line src/main/b.ts:1:\n `/**`' }
    const { code, lines } = run({ status: 0, stdout: report([], [error]) })
    expect(code).toBe(1)
    expect(lines).toContain('Semgrep: 1 gap in the scan, a file in its scope it did not scan or could not parse, or a rule that did not finish on one:')
    expect(lines).toContain('  src/main/b.ts: not scanned, Semgrep could not parse it (Syntax error)')
  })

  it('fails on a rule that timed out on a file, which that rule then did not scan', () => {
    const rule = 'javascript.express.security.audit.express-ssrf.express-ssrf'
    const error = { code: 3, level: 'warn', type: 'Timeout', rule_id: rule, path: 'src/main/c.ts', message: `Timeout when running ${rule} on src/main/c.ts:\n ` }
    const { code, lines } = run({ status: 0, stdout: report([], [error]) })
    expect(code).toBe(1)
    expect(lines).toContain(`  src/main/c.ts: not scanned in full (Timeout: Timeout when running ${rule} on src/main/c.ts)`)
  })

  it('lists a file parsed but for some lines, with those lines, and does not fail on it where each re-exports types', () => {
    const { code, lines } = run({ status: 0, stdout: report([], [partlyParsed('src/main/a.ts', [46])]) })
    expect(code).toBe(0)
    expect(lines).toContain('Semgrep: 1 file parsed in part (not failing):')
    expect(lines).toContain('  src/main/a.ts: scanned but for line 46, which Semgrep could not parse')
    expect(lines.at(-1)).toBe('Semgrep: no findings.')
  })
})

describe('a file Semgrep parsed in part (P1.16o)', () => {
  it('fails where a line it skipped is code, naming the file and the line, on a line the gate’s cut keeps', () => {
    const { code, lines } = run({ status: 0, stdout: report([], [partlyParsed('src/main/a.ts', [46, 47])]) })
    expect(code).toBe(1)
    const gap = '  src/main/a.ts:47: not scanned, Semgrep could not parse the line, which is not an `export type * from` re-export'
    expect(lines).toContain('Semgrep: 1 gap in the scan, a file in its scope it did not scan or could not parse, or a rule that did not finish on one:')
    expect(lines).toContain(gap)
    expect(lines.join('\n')).not.toMatch(/parsed in part|no findings/)
    const semgrep = (checksFor(true) as { name: string; cut: (l: string[]) => string[] }[]).find((c) => c.name === 'semgrep')
    expect(semgrep?.cut(lines)).toContain(gap)
  })

  it('fails where the file can’t be read to check the line, or Semgrep names no line', () => {
    const unread = run({ status: 0, stdout: report([], [partlyParsed('src/main/b.ts', [12])]) })
    expect(unread.code).toBe(1)
    expect(unread.lines).toContain('  src/main/b.ts:12: not scanned, Semgrep could not parse the line, and the file could not be read to check it')
    const none = { ...(partlyParsed('src/main/a.ts', [46]) as object), type: ['PartialParsing', []], spans: [] }
    const unsaid = run({ status: 0, stdout: report([], [none]) })
    expect(unsaid.code).toBe(1)
    expect(unsaid.lines).toContain('  src/main/a.ts: not scanned in full, Semgrep could not parse part of it and did not say which lines')
  })

  it('passes the eight files of the first scan, each skipped line, read from the file itself, an export type * re-export', () => {
    const eight: [string, number][] = [
      ['src/shared/contracts/aml.ts', 46],
      ['src/shared/contracts/auth.ts', 17],
      ['src/shared/contracts/backup.ts', 22],
      ['src/shared/contracts/clients.ts', 44],
      ['src/shared/contracts/comms.ts', 42],
      ['src/shared/contracts/integrations.ts', 32],
      ['src/shared/contracts/licence.ts', 60],
      ['src/shared/contracts/work.ts', 34]
    ]
    for (const [file, line] of eight) expect(readFileSync(join(ROOT, file), 'utf8').split(/\r?\n/)[line - 1]).toMatch(REEXPORT as RegExp)
    const files = [...FILES, ...eight.map(([file]) => file)]
    const errors = eight.map(([file, line]) => partlyParsed(file, [line]))
    // No reader passed: the script reads each file from the repository, as it does in a real scan.
    const { code, lines } = scan(standIn({ status: 0, stdout: report([], errors, files) }).runner, () => files) as Result
    expect(code).toBe(0)
    expect(lines).toContain('Semgrep: 8 files parsed in part (not failing):')
    expect(lines).toContain('  src/shared/contracts/aml.ts: scanned but for line 46, which Semgrep could not parse')
  })
})

describe('the scope it must cover (P1.16n)', () => {
  it('fails on a file in scope that Semgrep did not scan, naming it as a gap in the scan', () => {
    const { code, lines } = run({ status: 0, stdout: report([], [], FILES.filter((f) => f !== 'src/main/b.ts')) })
    expect(code).toBe(1)
    expect(lines[0]).toBe('Semgrep CE 1.186.0 (p/javascript, p/typescript): 4 files scanned (src 1, scripts 1, tools 1, root 1).')
    expect(lines).toContain('Semgrep: 1 gap in the scan, a file in its scope it did not scan or could not parse, or a rule that did not finish on one:')
    expect(lines).toContain("  src/main/b.ts: not scanned, though it is in the scan's scope (an ignore pattern, its size or its extension)")
    expect(lines.join('\n')).not.toMatch(/no findings/)
  })

  it('names the first 20 files it left out, then how many more', () => {
    const many = Array.from({ length: 25 }, (_, i) => `src/main/m${String(i).padStart(2, '0')}.ts`)
    const { code, lines } = run({ status: 0, stdout: report([]) }, undefined, [...FILES, ...many])
    expect(code).toBe(1)
    expect(lines).toContain('Semgrep: 25 gaps in the scan, a file in its scope it did not scan or could not parse, or a rule that did not finish on one:')
    expect(lines.filter((l) => /^ {2}src\/main\/m\d\d\.ts: not scanned/.test(l))).toHaveLength(20)
    expect(lines).toContain('  and 5 more')
  })

  it('lists a file it could not parse once, with that reason, though the report leaves it out of the files scanned', () => {
    const error = { code: 3, level: 'warn', type: 'Syntax error', path: 'src/main/b.ts', message: 'Syntax error at line src/main/b.ts:1:\n `/**`' }
    const { code, lines } = run({ status: 0, stdout: report([], [error], FILES.filter((f) => f !== 'src/main/b.ts')) })
    expect(code).toBe(1)
    expect(lines.filter((l) => l.includes('src/main/b.ts'))).toEqual(['  src/main/b.ts: not scanned, Semgrep could not parse it (Syntax error)'])
  })

  it('refuses a report with no file scanned, which passed until P1.16n', () => {
    const { code, lines } = run({ status: 0, stdout: report([], [], []) })
    expect(code).toBe(2)
    expect(lines).toEqual([
      'Semgrep CE 1.186.0 (p/javascript, p/typescript): 0 files scanned (src 0, scripts 0, tools 0, root 0).',
      'Semgrep: it scanned no file in src/, scripts/, tools/ and the root, where git lists files in its scope, so the scan is not judged; this is not a pass. Look for a .semgrepignore pattern or an --exclude.'
    ])
  })

  it('refuses a report with no file scanned in a folder, as a .semgrepignore holding src/ gives', () => {
    const { code, lines } = run({ status: 0, stdout: report([], [], FILES.filter((f) => !f.startsWith('src/'))) })
    expect(code).toBe(2)
    expect(lines.at(-1)).toBe('Semgrep: it scanned no file in src/, where git lists files in its scope, so the scan is not judged; this is not a pass. Look for a .semgrepignore pattern or an --exclude.')
  })

  it('refuses, scanning nothing, when git can’t list the files or lists none in scope', () => {
    const failed = run({ status: 0, stdout: report([]) }, undefined, null)
    expect(failed.code).toBe(2)
    expect(failed.lines).toEqual(['Semgrep: git could not list the files in its scope, so nothing was scanned; this is not a pass.'])
    expect(failed.calls).toEqual([['--version']])
    const none = run({ status: 0, stdout: report([]) }, undefined, ['tests/a.test.ts', 'docs/06_Plan.md'])
    expect(none.code).toBe(2)
    expect(none.lines).toEqual(['Semgrep: git lists no JavaScript or TypeScript file under src, scripts, tools or at the root, so nothing was scanned; this is not a pass.'])
    expect(none.calls).toEqual([['--version']])
  })
})

describe('what it refuses, exit 2, with nothing passed', () => {
  it('refuses another version of Semgrep, naming both, with the install line, and scans nothing', () => {
    const { code, lines, calls } = run({ status: 0, stdout: report([]) }, { status: 0, stdout: '1.150.0\n' })
    expect(code).toBe(2)
    expect(lines).toEqual([`Semgrep: Semgrep 1.150.0 is on the PATH; the checks run 1.186.0, so nothing was scanned; this is not a pass.`, INSTALL])
    expect(calls).toEqual([['--version']])
  })

  it('refuses when the rules could not be downloaded from semgrep.dev, with a line of its own', () => {
    const stderr = [
      'Traceback (most recent call last):',
      '  File "semgrep/config_resolver.py", line 207, in _download_config',
      "requests.exceptions.ConnectionError: HTTPSConnectionPool(host='semgrep.dev', port=443): Max retries exceeded with url: /c/p/javascript"
    ].join('\n')
    const { code, lines } = run({ status: 2, stdout: '', stderr })
    expect(code).toBe(2)
    expect(lines[0]).toBe('Semgrep: the rules (p/javascript, p/typescript) could not be downloaded from semgrep.dev, so nothing was scanned; this is not a pass. The scan needs the network.')
    expect(lines.join('\n')).toContain("host='semgrep.dev'")
  })

  it('refuses a scan that gave no report, or ended with a status Semgrep gives for no finished scan', () => {
    const none = run({ status: 2, stdout: '', stderr: 'Fatal: out of memory' })
    expect(none.code).toBe(2)
    expect(none.lines).toEqual(['Semgrep: no report (exit 2), so nothing was scanned; this is not a pass.', '  Fatal: out of memory'])
    const odd = run({ status: 7, stdout: report([]) })
    expect(odd.code).toBe(2)
    expect(odd.lines[0]).toBe('Semgrep: it reported an error of its own (exit 7), so the scan is not judged; this is not a pass.')
  })

  it('run as a command with nothing on its PATH, refuses with the line that says how to install Semgrep CE 1.186.0', () => {
    const empty = mkdtempSync(join(tmpdir(), 'semgrep-path-'))
    made.push(empty)
    const env: Record<string, string> = { ELECTRON_RUN_AS_NODE: '1' }
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k.toUpperCase() !== 'PATH') env[k] = v
    env.PATH = empty
    const r = spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8', env })
    expect(r.status).toBe(2)
    expect(`${r.stdout}${r.stderr}`.trim().split(/\r?\n/)).toEqual([
      'Semgrep: semgrep is not on the PATH, so nothing was scanned; this is not a pass.',
      'Install Semgrep CE 1.186.0: python -m pip install semgrep==1.186.0 (or pipx install semgrep==1.186.0)'
    ])
  }, 30_000)
})
