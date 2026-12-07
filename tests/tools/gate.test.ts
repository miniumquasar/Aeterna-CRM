/**
 * P4.28g (R-14): the gate, scripts/gate.mjs. The Full check at a branch's merge (npm run gate -- --full) runs the
 * renderer's size budget as a check of its own straight after the app build, which it reads, so a merge whose bundle
 * is over budget fails its Full check as CI's checks job does; the plain gate runs neither. A failing budget fails the
 * gate and prints the script's own lines naming the chunk over its budget: tried here with the real script on a
 * made-up built renderer (an index.html loading one entry chunk that names Home's chunk in a lazy import), the way
 * tests/tools/bundle-budget.test.ts makes them, with the entry chunk over its budget. Run as a command through a
 * symlinked folder (a junction on Windows), it still runs and still refuses an unknown argument (P4.28i). P1.16l: the
 * Full check runs Semgrep's scan (scripts/semgrep.mjs) as its last check, and a failing scan prints the script's lines
 * for each finding, without the files it parsed in part; the plain gate doesn't run it. P1.16m: the Full check first
 * runs the two audits and the secret scan over every tracked file, with the commands build.yml's checks job runs (read
 * from the workflow), in its order, each a check of its own; the plain gate runs none. Each is tried with the real
 * script: the audit gate against a stand-in npm (as tests/tools/audit-gate.test.ts does), the scan in a made-up git
 * repository with refused files staged. A failing one prints the script's lines for what failed and what to do, and
 * an audit that can't reach the registry fails, with the script's reason. P1.16p: a failing scan shows each refused
 * file, one whose name starts with a space or holds a line break too. P1.16r: through its last advice line, so a name
 * holding a line break and those words cuts nothing short; a scan that prints no advice line shows its heading and
 * every file, and one that prints no heading its last lines.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { AUDIT_SHIPPED, AUDIT_WHOLE_TREE, BUDGET, checksFor, runChecks, SECRET_SCAN_ALL, SEMGREP } from '../../scripts/gate.mjs'
// @ts-expect-error — a plain .mjs script
import { BUDGETS } from '../../scripts/release/bundle-budget.mjs'

type Check = { name: string; cut: (lines: string[]) => string[]; commands: string[][] }

const ROOT = resolve(__dirname, '..', '..')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A made-up built renderer whose entry chunk is `entryBytes` long and names Home's chunk in its routes. */
function built(entryBytes: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'gate-budget-'))
  made.push(dir)
  const routes = 'const R=[{id:"home",title:"Home",screen:s(()=>import("./Hm-7Qx.js"))},{id:"tasks",screen:s(()=>import("./Tk-2Lp.js"))}];'
  const files: Record<string, string> = {
    'index.html': '<!doctype html>\n<html lang="en-GB"><head><script type="module" crossorigin src="./assets/start-W4k9.js"></script></head><body></body></html>\n',
    'assets/start-W4k9.js': `${routes}/*${' '.repeat(Math.max(0, entryBytes - routes.length - 4))}*/`,
    'assets/Hm-7Qx.js': 'export default 1',
    'assets/Tk-2Lp.js': 'export default 2'
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

const names = (checks: Check[]): string[] => checks.map((c) => c.name)
const AUDITS_AND_SCAN = ['audit (shipped dependencies)', 'audit (whole tree)', 'secret scan (every tracked file)']
const check = (name: string): Check => (checksFor(true) as Check[]).find((c) => c.name === name) as Check

/** Each step's command in build.yml's checks job, in order: `- run: …`, or `run: …` under a step's name or condition. */
function checksJobRuns(): string[] {
  const wf = readFileSync(join(ROOT, '.github', 'workflows', 'build.yml'), 'utf8')
  const job = /^ {2}checks:\n((?: {4}.*\n|\n)+)/m.exec(wf)?.[1] ?? ''
  return [...job.matchAll(/^ {6}(?:- | {2})run: (.+)$/gm)].map((m) => m[1])
}

describe('the checks the gate runs', () => {
  it('runs the two audits and the secret scan first in the Full check, each a check of its own, with build.yml’s commands in its order (P1.16m)', () => {
    const full = checksFor(true) as Check[]
    expect(names(full).slice(0, 3)).toEqual(AUDITS_AND_SCAN)
    expect(full.slice(0, 3).map((c) => c.commands)).toEqual([[AUDIT_SHIPPED], [AUDIT_WHOLE_TREE], [SECRET_SCAN_ALL]])
    // The checks job's steps that run a script with node are these three, in this order, before its typecheck.
    const runs = checksJobRuns()
    const node = runs.filter((r) => r.startsWith('node '))
    expect(node).toEqual(full.slice(0, 3).map((c) => `node ${c.commands[0].join(' ')}`))
    expect(node).toEqual(['node scripts/audit-gate.mjs --omit=dev', 'node scripts/audit-gate.mjs', 'node scripts/secret-scan.mjs --all'])
    expect(runs.indexOf(node[2])).toBeLessThan(runs.indexOf('npm run typecheck'))
    expect(runs.indexOf('npm run typecheck')).toBeGreaterThan(0)
  })

  it('runs the bundle budget in the Full check as a check of its own, straight after the build it reads, with what npm run budget runs', () => {
    const full = checksFor(true) as Check[]
    expect(names(full)).toEqual([...AUDITS_AND_SCAN, 'typecheck', 'lint', 'tests (full, with the coverage floors)', 'build', 'bundle budget', 'semgrep'])
    const budget = full[names(full).indexOf('bundle budget')]
    expect(budget.commands).toEqual([BUDGET])
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(`node ${(BUDGET as string[]).join(' ')}`).toBe(pkg.scripts.budget)
  })

  it('runs Semgrep in the Full check as its last check, with what npm run semgrep runs (P1.16l)', () => {
    const full = checksFor(true) as Check[]
    expect(full.at(-1)?.name).toBe('semgrep')
    expect(full.at(-1)?.commands).toEqual([SEMGREP])
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(`node ${(SEMGREP as string[]).join(' ')}`).toBe(pkg.scripts.semgrep)
  })

  it('runs no audit, no secret scan, no build, no budget and no Semgrep without --full, as before', () => {
    const plainChecks = checksFor(false) as Check[]
    const plain = names(plainChecks)
    expect(plain.slice(0, 2)).toEqual(['typecheck', 'lint'])
    expect(plain).toHaveLength(3)
    expect(plain[2]).toMatch(/^tests \((?:related|full; no integration branch)/)
    expect(plain).not.toContain('semgrep')
    const scripts = plainChecks.flatMap((c) => c.commands.map((command) => command[0]))
    for (const script of [AUDIT_SHIPPED[0], SECRET_SCAN_ALL[0]]) expect(scripts).not.toContain(script)
  })
})

describe('an audit that fails', () => {
  const made: string[] = []
  afterEach(() => {
    vi.unstubAllEnvs()
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  const folder = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    made.push(dir)
    return dir
  }

  /** Puts first on the PATH a stand-in npm that prints `report` for npm audit and exits 1, as npm audit does when it finds anything. */
  function npmPrinting(report: unknown): void {
    const dir = folder('gate-npm-')
    writeFileSync(join(dir, 'report.json'), JSON.stringify(report))
    writeFileSync(join(dir, 'npm'), '#!/bin/sh\ncat "$(dirname "$0")/report.json"\nexit 1\n')
    chmodSync(join(dir, 'npm'), 0o755)
    writeFileSync(join(dir, 'npm.cmd'), '@echo off\r\ntype "%~dp0report.json"\r\nexit /b 1\r\n')
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
    vi.stubEnv(key, `${dir}${delimiter}${process.env[key] ?? ''}`)
  }

  /** The list of assessed advisories, in a file of its own. */
  function list(...advisories: { id: string; package: string; severity: string }[]): string {
    const file = join(folder('gate-list-'), 'list.json')
    writeFileSync(file, JSON.stringify({ advisories: advisories.map((a) => ({ ...a, title: 'made up', why: 'a reason' })) }))
    return file
  }

  const advisory = (pkg: string, id: string, severity: string): Record<string, unknown> => ({
    source: 1,
    name: pkg,
    dependency: pkg,
    title: `${pkg}: a made-up flaw`,
    url: `https://github.com/advisories/${id}`,
    severity,
    range: '<9.0.0'
  })
  const report = (...entries: [string, string, Record<string, unknown>[]][]): Record<string, unknown> => ({
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(entries.map(([pkg, severity, via]) => [pkg, { name: pkg, severity, via, effects: [], range: '<9.0.0', nodes: [] }])),
    metadata: {}
  })

  /** Runs `name`'s own command, with `args` after it, through the gate: the lines it prints. */
  const gateLines = (name: string, args: string[]): { failed: number; lines: string[] } => {
    const c = check(name)
    const lines: string[] = []
    const failed = runChecks([{ ...c, commands: [[...c.commands[0], ...args]] }], (l: string) => lines.push(l)) as number
    return { failed, lines }
  }

  it('prints the advisories that fail the whole-tree audit and what to do, not the ones it excepts, still reports or ignores', () => {
    npmPrinting(
      report(
        ['unpacker', 'critical', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), advisory('unpacker', 'GHSA-dd44-ee55-ff66', 'critical')]],
        ['spawner', 'high', [advisory('spawner', 'GHSA-gg77-hh88-jj99', 'high')]],
        ['ider', 'moderate', [advisory('ider', 'GHSA-pp44-qq55-rr66', 'moderate')]]
      )
    )
    const assessed = list(
      { id: 'GHSA-aa11-bb22-cc33', package: 'unpacker', severity: 'high' },
      { id: 'GHSA-dd44-ee55-ff66', package: 'unpacker', severity: 'high' },
      { id: 'GHSA-zz99-yy88-xx77', package: 'gone', severity: 'high' }
    )
    const { failed, lines } = gateLines('audit (whole tree)', ['--exceptions', assessed])
    expect(failed).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}audit \(whole tree\) {2}\d+\.\ds$/)
    expect(lines.slice(1)).toEqual(
      [
        'Audit gate: 1 high or critical advisory is not on the list:',
        '  spawner  high  GHSA-gg77-hh88-jj99  spawner: a made-up flaw',
        'Upgrade past each one, or assess it in docs/04_TRD.md §2.7 and add it to the list; never lower the audit level.',
        'Audit gate: 1 listed advisory is rated higher by npm than on the list, so excepted no longer:',
        '  unpacker  critical  GHSA-dd44-ee55-ff66  unpacker: a made-up flaw  (listed as high)',
        'Upgrade past each one, or assess it again in docs/04_TRD.md §2.7 and give the list its new severity.'
      ].map((l) => `    ${l}`)
    )
  }, 30_000)

  it('prints a listed advisory the shipped-dependency audit reports, and what to do', () => {
    npmPrinting(report(['unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high')]]))
    const { failed, lines } = gateLines('audit (shipped dependencies)', ['--exceptions', list({ id: 'GHSA-aa11-bb22-cc33', package: 'unpacker', severity: 'high' })])
    expect(failed).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}audit \(shipped dependencies\) {2}\d+\.\ds$/)
    expect(lines.slice(1)).toEqual(
      [
        'Audit gate: 1 listed advisory is in the shipped dependencies, where the list excepts none:',
        '  unpacker  high  GHSA-aa11-bb22-cc33  unpacker: a made-up flaw',
        'Each was assessed as not shipped (docs/04_TRD.md §2.7); upgrade past it, or assess it again for the shipped app.'
      ].map((l) => `    ${l}`)
    )
  }, 30_000)

  it('fails when npm audit can’t reach the registry, printing the script’s reason', () => {
    const why = 'request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED 127.0.0.1:9'
    npmPrinting({ message: why, error: { code: 'ECONNREFUSED', summary: '', detail: '' } })
    for (const name of ['audit (shipped dependencies)', 'audit (whole tree)']) {
      const { failed, lines } = gateLines(name, [])
      expect(failed).toBe(1)
      expect(lines.slice(1)).toEqual([`    Audit gate: can't decide, so it fails: npm audit reported an error: ${why}; ECONNREFUSED`])
    }
  }, 30_000)
})

describe('a secret scan that fails', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) {
      // Git writes its objects read-only, and Windows deletes no read-only file (EPERM), so each is made writable first.
      for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) if (entry.isFile()) chmodSync(join(entry.parentPath, entry.name), 0o666)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('prints each refused file with its reason and what to do, whatever its name, in a git repository with a staged file it lets through', () => {
    const top = mkdtempSync(join(tmpdir(), 'gate-scan-'))
    made.push(top)
    const dir = join(top, 'repo')
    mkdirSync(join(dir, 'notes'), { recursive: true })
    mkdirSync(join(top, 'home'))
    // Git's own variables dropped: under the pre-commit hook they name the real repository and its index (as in
    // tests/repo/secret-scan.test.ts), and HOME points away from the user's own git settings.
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), HOME: join(top, 'home'), USERPROFILE: join(top, 'home') }
    // P1.16p: a name that starts with a space, and one with a line break in it (not on Windows, whose file names can't
    // hold one): neither is printed as a two-space item line, and git lists both before the other refused files.
    // P1.16r: one whose second half starts with the advice line's words, before the other: the cut runs to the last
    // advice line, so neither hides what follows.
    const breakInName = process.platform === 'win32' ? [] : ['a\nRemove them from git.pem', 'a\nb.pem']
    const files = [' key.pem', ...breakInName, 'database-key.json', 'notes/.env', 'README.md']
    const texts: Record<string, string> = { 'database-key.json': '{}\n', 'notes/.env': 'NOT_A_KEY=1\n', 'README.md': '# Notes\n' }
    for (const path of files) writeFileSync(join(dir, path), texts[path] ?? 'not a key\n')
    expect(spawnSync('git', ['init', '--quiet'], { cwd: dir, env }).status).toBe(0)
    expect(spawnSync('git', ['add', '--force', '--', ...files], { cwd: dir, env }).status).toBe(0)
    // The real script, run from that repository with git's variables dropped: the gate runs every command from its own,
    // so Node moves there first.
    const scan = check('secret scan (every tracked file)')
    const [script, ...args] = scan.commands[0]
    const url = pathToFileURL(join(ROOT, script)).href
    const code = `for (const k of Object.keys(process.env)) if (k.startsWith('GIT_')) delete process.env[k]; process.chdir(${JSON.stringify(dir)}); await import(${JSON.stringify(url)})`
    const lines: string[] = []
    expect(runChecks([{ ...scan, commands: [['--input-type=module', '-e', code, '--', ...args]] }], (l: string) => lines.push(l))).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}secret scan \(every tracked file\) {2}\d+\.\ds$/)
    // In git's order, by byte: the space first, then each line break's first half under the two spaces and its second
    // half on a line of its own (R before b), then the ordinary names.
    expect(lines.slice(1)).toEqual(
      [
        `Secret scan: ${files.length - 1} file(s) must not be committed (CLAUDE.md, "Secrets and client data"):`,
        '   key.pem: a key or certificate file',
        ...(breakInName.length > 0 ? ['  a', 'Remove them from git.pem: a key or certificate file', '  a', 'b.pem: a key or certificate file'] : []),
        '  database-key.json: the database key file',
        '  notes/.env: an environment file (.env files hold keys and passwords)',
        'Remove them from git (git rm --cached <file>).'
      ].map((l) => `    ${l}`)
    )
  })

  it('prints a scan with no advice line from its heading to its last file, and one with no heading by its last lines (P1.16r)', () => {
    const scan = check('secret scan (every tracked file)')
    // Stand-ins for the script: Node prints a line of its own first, then the given lines and a line break, and exits 1.
    const standIn = (lines: string[]): string[] => ['-e', `console.log('(node) a warning'); console.error(${JSON.stringify(lines.join('\n'))}); process.exit(1)`]
    const listing = [
      'Secret scan: 2 file(s) must not be committed (CLAUDE.md, "Secrets and client data"):',
      '  database-key.json: the database key file',
      '  notes/.env: an environment file (.env files hold keys and passwords)'
    ]
    const noAdvice: string[] = []
    expect(runChecks([{ ...scan, commands: [standIn(listing)] }], (l: string) => noAdvice.push(l))).toBe(1)
    expect(noAdvice[0]).toMatch(/^FAIL {2}secret scan \(every tracked file\) {2}\d+\.\ds$/)
    // The heading and every file, not the heading alone, and not the blank line after the last.
    expect(noAdvice.slice(1)).toEqual(listing.map((l) => `    ${l}`))
    // A crash before the heading: the last lines that are not blank, as for any check whose cut keeps nothing.
    const crash = ['Error: git ls-files failed', '    at main (scripts/secret-scan.mjs:1:1)']
    const noHeading: string[] = []
    expect(runChecks([{ ...scan, commands: [standIn(crash)] }], (l: string) => noHeading.push(l))).toBe(1)
    expect(noHeading.slice(1)).toEqual(['(node) a warning', ...crash].map((l) => `    ${l}`))
  })
})

describe('a Semgrep scan that fails', () => {
  it('fails the gate, printing the script’s lines for each finding and gap, without the files it parsed in part', () => {
    const semgrep = (checksFor(true) as Check[]).find((c) => c.name === 'semgrep') as Check
    const out = [
      'Semgrep CE 1.186.0 (p/javascript, p/typescript): 4 files scanned (src 2, scripts 1, tools 1).',
      'Semgrep: 1 file parsed in part (not failing):',
      '  src/b.ts: scanned but for line 46, which Semgrep could not parse',
      'Semgrep: 1 finding:',
      '  src/a.ts:101  javascript.node-crypto.security.gcm-no-tag-length.gcm-no-tag-length  ERROR  The call is missing a tag length.',
      'Semgrep: fix each, or, where a finding is reviewed and wrong for this code, put the reason and `// nosemgrep: <rule>` on the line before it.'
    ]
    // A stand-in for the script: Node prints its lines and some noise of its own, and exits 1 as the script does on a finding.
    const standIn = ['-e', `console.log(${JSON.stringify(['(node) a warning', ...out].join('\n'))}); process.exit(1)`]
    const lines: string[] = []
    expect(runChecks([{ ...semgrep, commands: [standIn] }], (l: string) => lines.push(l))).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}semgrep {2}\d+\.\ds$/)
    expect(lines.slice(1)).toEqual([out[0], out[3], out[4], out[5]].map((l) => `    ${l}`))
  })
})

describe('a bundle over its budget', () => {
  it('fails the gate, printing the script’s lines naming the chunk over its budget and nothing it found within', () => {
    const budget = (checksFor(true) as Check[]).find((c) => c.name === 'bundle budget') as Check
    const lines: string[] = []
    const failed = runChecks([{ ...budget, commands: [[...budget.commands[0], built(BUDGETS.entry + 1)]] }], (l: string) => lines.push(l))
    expect(failed).toBe(1)
    expect(lines[0]).toMatch(/^FAIL {2}bundle budget {2}\d+\.\ds$/)
    expect(lines.slice(1).join('\n')).toBe(
      [
        `    Bundle budget: the entry chunk, assets/start-W4k9.js, is ${(BUDGETS.entry + 1).toLocaleString('en-GB')} bytes, over its budget of ${BUDGETS.entry.toLocaleString('en-GB')} bytes (750 KiB) by 1 byte.`,
        '    Make it smaller (load more of it lazily), or, if the growth is meant, measure again and raise the budget in scripts/release/bundle-budget.mjs and docs/04_TRD.md §12.7 with the reason.'
      ].join('\n')
    )
  })

  it('passes the gate, with one line, when each is within its budget', () => {
    const budget = (checksFor(true) as Check[]).find((c) => c.name === 'bundle budget') as Check
    const lines: string[] = []
    expect(runChecks([{ ...budget, commands: [[...budget.commands[0], built(BUDGETS.entry)]] }], (l: string) => lines.push(l))).toBe(0)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^pass {2}bundle budget {2}\d+\.\ds$/)
  })
})

describe('the gate run as a command', () => {
  /** Links into the repository, each taken away by itself first: on Windows a recursive removal goes through a junction and empties what it names. */
  const links: string[] = []
  const dirs: string[] = []
  afterEach(() => {
    for (const link of links.splice(0)) unlinkSync(link)
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  /** Runs scripts/gate.mjs at `script` with `args`, under the same Node, from the repository. */
  const gate = (script: string, args: string[]): { status: number | null; out: string } => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  }

  it('refuses an unknown argument, exit 2 with its usage line, by its own path and through a symlinked folder (a junction on Windows), never exiting 0 without a word', () => {
    const usage = 'Usage: npm run gate [-- --full]   (unknown: --bogus)\n'
    expect(gate(join(ROOT, 'scripts', 'gate.mjs'), ['--bogus'])).toEqual({ status: 2, out: usage })
    const dir = mkdtempSync(join(tmpdir(), 'gate-link-'))
    dirs.push(dir)
    const link = join(dir, 'scripts')
    symlinkSync(join(ROOT, 'scripts'), link, 'junction')
    links.push(link)
    expect(gate(join(link, 'gate.mjs'), ['--bogus'])).toEqual({ status: 2, out: usage })
  })
})
