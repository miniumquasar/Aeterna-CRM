/**
 * P4.28g (R-14): the gate, scripts/gate.mjs. The Full check at a branch's merge (npm run gate -- --full) runs the
 * renderer's size budget as a check of its own straight after the app build, which it reads, so a merge whose bundle
 * is over budget fails its Full check as CI's checks job does; the plain gate runs neither. A failing budget fails the
 * gate and prints the script's own lines naming the chunk over its budget: tried here with the real script on a
 * made-up built renderer (an index.html loading one entry chunk that names Home's chunk in a lazy import), the way
 * tests/tools/bundle-budget.test.ts makes them, with the entry chunk over its budget.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { BUDGET, checksFor, runChecks } from '../../scripts/gate.mjs'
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
    expect(names(full)).toEqual(['typecheck', 'lint', 'tests (full, with the coverage floors)', 'build', 'bundle budget'])
    const budget = full[names(full).indexOf('bundle budget')]
    expect(budget.commands).toEqual([BUDGET])
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(`node ${(BUDGET as string[]).join(' ')}`).toBe(pkg.scripts.budget)
  })

  it('runs no build and no budget without --full, as before', () => {
    const plain = names(checksFor(false) as Check[])
    expect(plain.slice(0, 2)).toEqual(['typecheck', 'lint'])
    expect(plain).toHaveLength(3)
    expect(plain[2]).toMatch(/^tests \((?:related|full; no integration branch)/)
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
