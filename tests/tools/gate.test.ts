/**
 * P4.28g (R-14): the gate, scripts/gate.mjs. The Full check at a branch's merge (npm run gate -- --full) runs the
 * renderer's size budget as a check of its own straight after the app build, which it reads, so a merge whose bundle
 * is over budget fails its Full check as CI's checks job does; the plain gate runs neither. A failing budget fails the
 * gate and prints the script's own lines naming the chunk over its budget: tried here with the real script on a
 * made-up built renderer (an index.html loading one entry chunk that names Home's chunk in a lazy import), the way
 * tests/tools/bundle-budget.test.ts makes them, with the entry chunk over its budget. Run as a command through a
 * symlinked folder (a junction on Windows), it still runs and still refuses an unknown argument (P4.28i). P1.16l: the
 * Full check runs Semgrep's scan (scripts/semgrep.mjs) as its last check, and a failing scan prints the script's lines
 * for each finding, without the files it parsed in part; the plain gate doesn't run it.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { BUDGET, checksFor, runChecks, SEMGREP } from '../../scripts/gate.mjs'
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

describe('the checks the gate runs', () => {
  it('runs the bundle budget in the Full check as a check of its own, straight after the build it reads, with what npm run budget runs', () => {
    const full = checksFor(true) as Check[]
    expect(names(full)).toEqual(['typecheck', 'lint', 'tests (full, with the coverage floors)', 'build', 'bundle budget', 'semgrep'])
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

  it('runs no build, no budget and no Semgrep without --full, as before', () => {
    const plain = names(checksFor(false) as Check[])
    expect(plain.slice(0, 2)).toEqual(['typecheck', 'lint'])
    expect(plain).toHaveLength(3)
    expect(plain[2]).toMatch(/^tests \((?:related|full; no integration branch)/)
    expect(plain).not.toContain('semgrep')
  })
})

describe('a scan that fails', () => {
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
