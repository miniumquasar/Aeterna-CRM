/**
 * P1.29 (GAP-SC-01): hold the hand-written row interfaces at their count.
 *
 * Row types come from the generated `src/main/db/schema.generated.ts` (P1.28).
 * Every `interface XRow` or `interface XDbRow` still written by hand under
 * `src/main` is counted here; the generated file is not. A task that replaces
 * some lowers BASELINE in the same commit (plan rule 8); nothing may raise it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/** 68 when P1.29 landed; 66 after P1.30; 65 after P1.30a; 61 after P1.31. Lower it, never raise it. */
const BASELINE = 61

const ROOT = join(__dirname, '..', '..')
const SRC = join(ROOT, 'src', 'main')
const GENERATED = 'schema.generated.ts'
const PATTERN = /interface \w+(Db)?Row\b/g

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(path))
    else if (/\.(ts|tsx)$/.test(entry.name) && entry.name !== GENERATED) out.push(path)
  }
  return out
}

/** Hand-written row interfaces per file, relative to the repository root. */
function countRowInterfaces(files: readonly { path: string; text: string }[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const { path, text } of files) {
    const n = text.match(PATTERN)?.length ?? 0
    if (n > 0) counts.set(path, n)
  }
  return counts
}

describe('hand-written row interfaces (P1.29)', () => {
  it('counts the pattern and skips files without it', () => {
    const counts = countRowInterfaces([
      { path: 'a.ts', text: 'interface FooRow {}\ninterface BarDbRow {}\ninterface Rowdy {}' },
      { path: 'b.ts', text: 'type X = 1' },
    ])
    expect([...counts]).toEqual([['a.ts', 2]])
  })

  it(`stays at or below ${BASELINE}`, () => {
    const files = sourceFiles(SRC).map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') }))
    const counts = countRowInterfaces(files)
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    const listing = [...counts].sort().map(([f, n]) => `${f}: ${n}`).join('\n')
    expect(total, `hand-written row interfaces rose above ${BASELINE}; derive new row types from schema.generated.ts instead:\n${listing}`).toBeLessThanOrEqual(BASELINE)
    expect(total, `the count fell to ${total}; lower BASELINE to match in this commit`).toBe(BASELINE)
  })
})
