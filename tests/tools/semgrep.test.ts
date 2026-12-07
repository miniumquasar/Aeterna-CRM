/**
 * P1.16i (OD-124, changed by the owner on 6 Dec 2026 to Semgrep): scripts/semgrep.mjs, the Semgrep CE scan of the
 * app, the scripts and the tools that npm run semgrep and the Full check run (docs/04_TRD.md §12.8).
 *
 * The scan is tried with a stand-in for Semgrep, a function given each call's arguments that answers as Semgrep
 * 1.186.0 does (its JSON report shaped as a real run's of 7 Dec 2026 at a27e714, the paths and lines made up), so
 * the test needs neither Semgrep nor the network: the version it asks for first, the command and its targets, a
 * finding's line, a partly parsed file that doesn't fail it, a file it could not parse that does, and the refusals
 * (another version, rules not downloaded, no report), none of which passes. The script is also run as a command
 * with nothing on its PATH, where it refuses with the line that says how to install the pinned version.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { ARGS, INSTALL, PACKS, scan, TARGETS, VERSION } from '../../scripts/semgrep.mjs'

type Run = { status: number | null; stdout?: string; stderr?: string; error?: Error & { code?: string } }
type Result = { code: 0 | 1 | 2; lines: string[] }

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'semgrep.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Semgrep's JSON report: these findings and errors, these files scanned. */
function report(results: unknown[], errors: unknown[] = [], scanned = ['src/main/a.ts', 'src/main/b.ts', 'scripts/c.mjs', 'tools/d.ts']): string {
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

const run = (scanRun: Run, version?: Run): Result & { calls: string[][] } => {
  const s = standIn(scanRun, version)
  return { ...(scan(s.runner) as Result), calls: s.calls }
}

describe('what it runs', () => {
  it('asks for the version, then runs semgrep scan with the two packs, no metrics, no version check, 30 s a rule, --error and --json over src, scripts and tools', () => {
    expect(VERSION).toBe('1.186.0')
    expect(PACKS).toEqual(['p/javascript', 'p/typescript'])
    expect(TARGETS).toEqual(['src', 'scripts', 'tools'])
    expect(ARGS).toEqual(['scan', '--config', 'p/javascript', '--config', 'p/typescript', '--metrics=off', '--disable-version-check', '--timeout', '30', '--error', '--json'])
    const { calls, code } = run({ status: 0, stdout: report([]) })
    expect(calls).toEqual([['--version'], [...ARGS, ...TARGETS]])
    expect(code).toBe(0)
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.semgrep).toBe('node scripts/semgrep.mjs')
  })

  it('passes with nothing found, naming the version, the packs and how many files it scanned where', () => {
    const { code, lines } = run({ status: 0, stdout: report([]) })
    expect(code).toBe(0)
    expect(lines).toEqual(['Semgrep CE 1.186.0 (p/javascript, p/typescript): 4 files scanned (src 2, scripts 1, tools 1).', 'Semgrep: no findings.'])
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
    expect(lines).toContain('Semgrep: 1 gap in the scan, a file it could not parse or a rule that did not finish on one:')
    expect(lines).toContain('  src/main/b.ts: not scanned, Semgrep could not parse it (Syntax error)')
  })

  it('fails on a rule that timed out on a file, which that rule then did not scan', () => {
    const rule = 'javascript.express.security.audit.express-ssrf.express-ssrf'
    const error = { code: 3, level: 'warn', type: 'Timeout', rule_id: rule, path: 'src/main/c.ts', message: `Timeout when running ${rule} on src/main/c.ts:\n ` }
    const { code, lines } = run({ status: 0, stdout: report([], [error]) })
    expect(code).toBe(1)
    expect(lines).toContain(`  src/main/c.ts: not scanned in full (Timeout: Timeout when running ${rule} on src/main/c.ts)`)
  })

  it('lists a file parsed but for some lines, with those lines, and does not fail on it', () => {
    const span = { path: 'src/main/a.ts', start: { line: 46, col: 8, offset: 0 }, end: { line: 46, col: 12, offset: 4 } }
    const error = { code: 3, level: 'warn', type: ['PartialParsing', [span]], path: 'src/main/a.ts', spans: [span], message: 'Syntax error at line src/main/a.ts:46:\n `type` was unexpected' }
    const { code, lines } = run({ status: 0, stdout: report([], [error]) })
    expect(code).toBe(0)
    expect(lines).toContain('Semgrep: 1 file parsed in part (not failing):')
    expect(lines).toContain('  src/main/a.ts: scanned but for line 46, which Semgrep could not parse')
    expect(lines.at(-1)).toBe('Semgrep: no findings.')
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
