/**
 * P3.171 (D-02): hold the logic imported through contracts at its count.
 *
 * P2.32–P2.40b moved the contracts' rules and vocabularies into
 * `src/shared/domain/`, and each contract re-exports them so that existing
 * importers kept working. This test counts every value imported, from a
 * contract, under a name the contract only re-exports from a domain module
 * (for example `invoiceTotals` from `@shared/contracts/work`), across `src/`
 * and `tests/`. Type-only imports are not counted: the contracts keep their
 * shapes. P3.172 moves the importers it prints to `@shared/domain/*`, lowering
 * BASELINE in the same commit (plan rule 8); nothing may raise it. P3.173 then
 * removes the re-exports, and the contracts pass on only their domain
 * modules' types; this test also holds that no contract re-exports logic.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

/** 723 (in 192 files) when P3.171 landed, 719 after the split Issues screen imported its lists from @shared/domain, 718 after its table (P3.141), 715 after the split compliance kit imported its deadline helpers from @shared/domain (P3.155), 713 after the split Communications screen imported its filters from @shared/domain (P3.125, not lowered then), 712 after the temporary password dialog's check moved to its hook, from @shared/domain (P3.157b), 711 after the Receipts tab's method labels moved to its presenter, from @shared/domain (P3.161b), 682 after P3.172 moved the AML audit log and checks and this test stopped counting its own examples; each of P3.172's lettered rows lowers it by the imports it moves, to 0. On another lane 713 after the split Contacts tab imported its labels from @shared/domain (P3.158b) and 711 after the split client Issues tab imported its view lists from @shared/domain (P3.166a); 0 when that lane was merged (chore/merge-lanes). Lower it, never raise it. */
const BASELINE = 0

const ROOT = join(__dirname, '..', '..')
const CONTRACTS = join(ROOT, 'src', 'shared', 'contracts')
const DOMAIN = join(ROOT, 'src', 'shared', 'domain')
const SCANNED = [join(ROOT, 'src'), join(ROOT, 'tests')]

/** One `import { … } from '…'` (or `export { … } from '…'`) statement. */
const NAMED_FROM = /\b(import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g
const STAR_FROM = /^export\s+\*\s+from\s+['"]([^'"]+)['"]/gm

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') out.push(...sourceFiles(path))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(path)
  }
  return out
}

/** The value names in a `{ … }` list, without `type` specifiers; `a as b` gives `a`. */
function valueNames(list: string): string[] {
  return list
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && !/^type\s/.test(s))
    .map((s) => s.split(/\s+as\s+/)[0].trim())
}

/** The value names a domain module exports, read from its source (`export *` followed). */
function domainValueExports(file: string, seen = new Set<string>()): Set<string> {
  const names = new Set<string>()
  if (seen.has(file) || !existsSync(file)) return names
  seen.add(file)
  const text = readFileSync(file, 'utf8')
  for (const m of text.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1])
  for (const m of text.matchAll(NAMED_FROM)) if (m[1] === 'export' && !m[2]) for (const n of valueNames(m[3])) names.add(n)
  for (const m of text.matchAll(/^export\s+\{([^}]*)\}\s*$/gm)) for (const n of valueNames(m[1])) names.add(n)
  for (const m of text.matchAll(STAR_FROM)) for (const n of domainValueExports(moduleFile(dirname(file), m[1]), seen)) names.add(n)
  return names
}

function moduleFile(fromDir: string, spec: string): string {
  const base = spec.startsWith('@shared/') ? join(ROOT, 'src', 'shared', spec.slice('@shared/'.length)) : resolve(fromDir, spec)
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(candidate)) return candidate
  return `${base}.ts`
}

/** The contract a specifier names (`clients` for `@shared/contracts/clients` or `../contracts/clients`), or null. */
function contractOf(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('@shared/contracts/') && !spec.startsWith('.')) return null
  const file = moduleFile(dirname(fromFile), spec)
  if (dirname(file) !== CONTRACTS) return null
  return relative(CONTRACTS, file).replace(/\.tsx?$/, '')
}

/** Each contract's name (`work` for `contracts/work.ts`) and source. */
function contractSources(): { name: string; text: string }[] {
  return readdirSync(CONTRACTS)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ name: f.replace(/\.ts$/, ''), text: readFileSync(join(CONTRACTS, f), 'utf8') }))
}

/** For each contract, the value names it re-exports from `src/shared/domain`. */
function reexportedLogic(contracts: readonly { name: string; text: string }[] = contractSources()): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const { name, text } of contracts) {
    const names = new Set<string>()
    const fromDomain = (spec: string): string | null => {
      const target = moduleFile(CONTRACTS, spec)
      return target.startsWith(DOMAIN + sep) ? target : null
    }
    for (const m of text.matchAll(STAR_FROM)) {
      const target = fromDomain(m[1])
      if (target) for (const n of domainValueExports(target)) names.add(n)
    }
    for (const m of text.matchAll(NAMED_FROM)) {
      if (m[1] !== 'export' || m[2] || !fromDomain(m[4])) continue
      for (const n of valueNames(m[3])) names.add(n)
    }
    if (names.size > 0) out.set(name, names)
  }
  return out
}

/** Per importing file, the logic names it takes through a contract. */
function logicImports(
  files: readonly { path: string; text: string }[],
  logic: ReadonlyMap<string, ReadonlySet<string>>,
  contractFor: (file: string, spec: string) => string | null,
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const { path, text } of files) {
    const hits: string[] = []
    for (const m of text.matchAll(NAMED_FROM)) {
      if (m[2]) continue
      const contract = contractFor(path, m[4])
      const names = contract === null ? undefined : logic.get(contract)
      if (!names) continue
      for (const n of valueNames(m[3])) if (names.has(n)) hits.push(`${contract}.${n}`)
    }
    if (hits.length > 0) out.set(path, hits)
  }
  return out
}

describe('logic imported through contracts (P3.171)', () => {
  it('counts value imports of re-exported names and skips types and other modules', () => {
    const logic = new Map([['work', new Set(['invoiceTotals', 'parseMinutes'])]])
    const contractFor = (_file: string, spec: string): string | null =>
      spec === '@shared/contracts/work' ? 'work' : null
    const counts = logicImports(
      [
        { path: 'a.tsx', text: "import { invoiceTotals, type Invoice, parseMinutes as pm, WORK_CHANNELS } from '@shared/contracts/work'" },
        { path: 'b.ts', text: "import type { invoiceTotals } from '@shared/contracts/work'\nimport { invoiceTotals } from '@shared/domain/money'" },
      ],
      logic,
      contractFor,
    )
    expect([...counts]).toEqual([['a.tsx', ['work.invoiceTotals', 'work.parseMinutes']]])
  })

  it('finds the re-exported logic of a contract and skips type re-exports', () => {
    const logic = reexportedLogic([
      {
        name: 'work',
        text: [
          "export type * from '../domain/clients'",
          "export * from '../domain/work'",
          "export { invoiceTotals, type AgedBucket } from '../domain/money'",
          "export type { AgedBuckets } from '../domain/money'"
        ].join('\n')
      }
    ])
    expect(logic.get('work')?.has('invoiceTotals')).toBe(true)
    expect(logic.get('work')?.has('parseMinutes')).toBe(true)
    expect(logic.get('work')?.has('annualPence')).toBe(false)
    expect(logic.get('work')?.has('AgedBucket')).toBe(false)
    expect(logic.get('work')?.has('AgedBuckets')).toBe(false)
  })

  it('finds no logic re-exported by the contracts (P3.173)', () => {
    expect([...reexportedLogic().keys()]).toEqual([])
  })

  it(`stays at or below ${BASELINE}`, () => {
    const logic = reexportedLogic()
    // This file's own examples are strings that read like contract imports, so it is not scanned.
    const self = join(ROOT, 'tests', 'shared', 'contract-reexports.test.ts')
    const files = SCANNED.flatMap(sourceFiles)
      .filter((p) => p !== self)
      .map((p) => ({ path: relative(ROOT, p), text: readFileSync(p, 'utf8') }))
    const counts = logicImports(files, logic, (file, spec) => contractOf(join(ROOT, file), spec))
    const total = [...counts.values()].reduce((a, b) => a + b.length, 0)
    const listing = [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([f, names]) => `${f}: ${names.length} (${names.join(', ')})`)
      .join('\n')
    expect(total, `logic imported through contracts rose above ${BASELINE}; import it from @shared/domain instead:\n${listing}`).toBeLessThanOrEqual(BASELINE)
    expect(total, `the count fell to ${total}; lower BASELINE to match in this commit`).toBe(BASELINE)
  })
})
