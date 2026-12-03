/**
 * P4.14 (GAP-TRD-08): the boundary rules eslint.config.mjs gained, tried on
 * text, and the import-cycle rule of tools/lint/import-cycles.mjs, tried on a
 * small tree of its own.
 *
 * docs/04_TRD.md §4.6: the renderer and shared code take no Node built-in,
 * by a bare name (`fs`, `path/posix`) or a `node:` one; the preload takes
 * nothing from the main process; and no import in src/main leads back to its
 * own file by imports that run. The cycle rule is our own rather than a
 * plugin's: TypeScript resolves the modules, with the aliases of
 * tsconfig.node.json, and type-only imports, which the compiler erases, are
 * left out.
 *
 * The configuration is imported, not left for ESLint to find (as in
 * presenter-rule.test.ts): only an import relates this test to
 * eslint.config.mjs, and through it to the rule's module, for the gate's
 * related tests.
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { afterAll, describe, expect, it } from 'vitest'
// @ts-expect-error -- the configuration is plain JavaScript with no declaration file; imported so a change to it is related to this test
import repositoryConfig from '../../eslint.config.mjs'

const ROOT = join(__dirname, '..', '..')
const eslint = new ESLint({ cwd: ROOT, cache: false, overrideConfigFile: true, overrideConfig: repositoryConfig })
const CYCLE = 'aeterna/no-import-cycle'
const IMPORTS = 'no-restricted-imports'

/** One rule's problems for a snippet linted as `file` with the given ESLint, as "line:column". The snippet must parse. */
async function problems(engine: ESLint, root: string, file: string, code: string, ruleId: string): Promise<string[]> {
  const [result] = await engine.lintText(`${code}\n`, { filePath: join(root, file) })
  if (!result) throw new Error(`ESLint ignored ${file}`)
  const fatal = result.messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(`The snippet for ${file} doesn’t parse: ${fatal.map((m) => m.message).join('; ')}`)
  return result.messages.filter((m) => m.ruleId === ruleId).map((m) => `${m.line}:${m.column}`)
}

/** The messages the cycle rule gives for a snippet linted as `file`. */
async function cycleMessages(engine: ESLint, root: string, file: string, code: string): Promise<string[]> {
  const [result] = await engine.lintText(`${code}\n`, { filePath: join(root, file) })
  return (result?.messages ?? []).filter((m) => m.ruleId === CYCLE).map((m) => m.message)
}

describe('the boundary rules on text (P4.14; docs/04_TRD.md §4.6)', () => {
  const BROWSER_FILES = ['src/renderer/src/screens/zz/zzProbe.ts', 'src/shared/zz/probe.ts'] as const

  describe.each(BROWSER_FILES)('in %s', (file) => {
    it.each(['fs', 'path', 'fs/promises', 'path/posix', 'crypto', 'os', 'child_process', 'events', 'node:fs', 'node:path', 'node:test'])(
      'refuses an import of %s, once',
      async (source) => {
        expect(await problems(eslint, ROOT, file, `import { a } from '${source}'\nexport const b = a`, IMPORTS)).toEqual(['1:1'])
      }
    )

    it('refuses a type import and a re-export of a built-in, each once', async () => {
      expect(await problems(eslint, ROOT, file, "import type { Stats } from 'fs'\nexport type S = Stats", IMPORTS)).toEqual(['1:1'])
      expect(await problems(eslint, ROOT, file, "export { join } from 'path'", IMPORTS)).toEqual(['1:1'])
    })

    it.each(['./path', '../fs/read', '@shared/domain/dates', 'zz-path'])('allows an import of %s, whose name only looks like a built-in', async (source) => {
      expect(await problems(eslint, ROOT, file, `import { a } from '${source}'\nexport const b = a`, IMPORTS)).toEqual([])
    })
  })

  it('leaves the main process its built-ins', async () => {
    const code = "import { readFileSync } from 'fs'\nimport { join } from 'node:path'\nexport const r = [readFileSync, join]"
    expect(await problems(eslint, ROOT, 'src/main/zz/probe.ts', code, IMPORTS)).toEqual([])
  })

  it('refuses the main process and the renderer from the preload, and allows electron and @shared', async () => {
    const preload = 'src/preload/zzProbe.ts'
    expect(await problems(eslint, ROOT, preload, "import { a } from '@main/app/plain-error'\nexport const b = a", IMPORTS)).toEqual(['1:1'])
    expect(await problems(eslint, ROOT, preload, "import type { A } from '@main/app/plain-error'\nexport type B = A", IMPORTS)).toEqual(['1:1'])
    expect(await problems(eslint, ROOT, preload, "import { a } from '../../src/main/app/plain-error'\nexport const b = a", IMPORTS)).toEqual(['1:1'])
    expect(await problems(eslint, ROOT, preload, "import { a } from '@renderer/lib/cx'\nexport const b = a", IMPORTS)).toEqual(['1:1'])
    const allowed = "import { contextBridge } from 'electron'\nimport { fail } from '@shared/ipc/result'\nexport const b = [contextBridge, fail]"
    expect(await problems(eslint, ROOT, preload, allowed, IMPORTS)).toEqual([])
  })
})

describe('the import-cycle rule in this repository (P4.14)', () => {
  it('runs on main-process files, with src/main as its root and tsconfig.node.json for the aliases', async () => {
    const config = (await eslint.calculateConfigForFile(join(ROOT, 'src/main/index.ts'))) as Linter.Config
    const [severity, options] = config.rules?.[CYCLE] as [Linter.Severity, { root: string; tsconfig: string }]
    // A warning while a cycle stands in src/main; an error once P4.14b breaks it.
    expect([1, 2, 'warn', 'error']).toContain(severity)
    expect(options).toEqual({ root: join(ROOT, 'src', 'main'), tsconfig: join(ROOT, 'tsconfig.node.json') })
  })

  it.each(['src/renderer/src/main.tsx', 'src/shared/ipc/result.ts', 'src/preload/index.ts', 'tests/main/zz.test.ts'])('leaves %s alone', async (file) => {
    const config = (await eslint.calculateConfigForFile(join(ROOT, file))) as Linter.Config
    expect(config.rules?.[CYCLE]).toBeUndefined()
  })

  it('reports a main-process file that imports itself by alias or by path, and not by a type import', async () => {
    const code = "import '@main/index'\nimport { x } from './index'\nimport type * as self from './index'\nexport const y: typeof self | typeof x = x"
    expect(await problems(eslint, ROOT, 'src/main/index.ts', code, CYCLE)).toEqual(['1:8', '2:19'])
    expect(await cycleMessages(eslint, ROOT, 'src/main/index.ts', "import '@main/index'")).toEqual([
      'Import cycle: src/main/index.ts → src/main/index.ts. Move what both sides need to a module both may import (docs/04_TRD.md §4.6).'
    ])
  })
})

describe('the import-cycle rule on a tree of its own (tools/lint/import-cycles.mjs)', () => {
  const TREE = mkdtempSync(join(tmpdir(), 'aeterna-cycles-'))
  afterAll(() => rmSync(TREE, { recursive: true, force: true }))

  /** Writes `files` (path → text) under the tree. */
  function write(files: Record<string, string>): void {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(TREE, file)), { recursive: true })
      writeFileSync(join(TREE, file), `${text}\n`)
    }
  }

  write({ 'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', paths: { '@x/*': ['./main/*'] } } }) })
  const plugin = (repositoryConfig as Linter.Config[]).find((c) => c.plugins?.aeterna)?.plugins?.aeterna
  const tree = new ESLint({
    cwd: TREE,
    cache: false,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        plugins: { aeterna: plugin as NonNullable<typeof plugin> },
        rules: { [CYCLE]: ['error', { root: 'main', tsconfig: 'tsconfig.json' }] }
      }
    ]
  })
  /** The rule's problems for the file as it is on disk. */
  const onDisk = async (file: string, text: string): Promise<string[]> => problems(tree, TREE, file, text, CYCLE)

  it('reports both sides of a two-file cycle, at the import, naming the chain', async () => {
    const a = "import { b } from './b'\nexport const a = 1 + b"
    const b = "export const b = 2\nimport { a } from './a'\nexport const c = (): number => a"
    write({ 'main/a.ts': a, 'main/b.ts': b })
    expect(await onDisk('main/a.ts', a)).toEqual(['1:19'])
    expect(await onDisk('main/b.ts', b)).toEqual(['2:19'])
    expect(await cycleMessages(tree, TREE, 'main/a.ts', a)).toEqual([
      'Import cycle: main/a.ts → main/b.ts → main/a.ts. Move what both sides need to a module both may import (docs/04_TRD.md §4.6).'
    ])
  })

  it('follows a star re-export, a bare import and a dynamic import by alias, and names the whole chain', async () => {
    const k = "export * from './l'"
    write({ 'main/k.ts': k, 'main/l.ts': "import './m'", 'main/m.ts': "export const load = (): Promise<unknown> => import('@x/k')" })
    expect(await onDisk('main/k.ts', k)).toEqual(['1:15'])
    expect(await cycleMessages(tree, TREE, 'main/k.ts', k)).toEqual([expect.stringContaining('main/k.ts → main/l.ts → main/m.ts → main/k.ts.')])
    expect(await onDisk('main/m.ts', "export const load = (): Promise<unknown> => import('@x/k')")).toEqual(['1:52'])
  })

  it('follows require() and import = require()', async () => {
    const r1 = "import r2 = require('./r2')\nexport const r1 = r2"
    write({ 'main/r1.ts': r1, 'main/r2.ts': "export const r2 = (): unknown => require('./r1')" })
    expect(await onDisk('main/r1.ts', r1)).toEqual(['1:21'])
  })

  it('leaves out imports the compiler erases: import type, names all marked type, export type and import() as a type', async () => {
    // t1 takes a value from each of five files, and each of them reaches back to t1 in one erased form only.
    const back: Record<string, string> = {
      ta: "import type { T } from './t1'\nexport const ta: T = 1",
      tb: "import { type T } from './t1'\nexport const tb: T = 1",
      tc: "export type { T } from './t1'\nexport const tc = 1",
      td: "export { type T as T3 } from './t1'\nexport const td = 1",
      te: "export type L = typeof import('./t1')\nexport const te = 1"
    }
    const names = Object.keys(back)
    const t1 = [...names.map((n) => `import { ${n} } from './${n}'`), 'export type T = number', `export const t1 = [${names.join(', ')}]`].join('\n')
    write({ 'main/t1.ts': t1, ...Object.fromEntries(names.map((n) => [`main/${n}.ts`, back[n] as string])) })
    expect(await onDisk('main/t1.ts', t1)).toEqual([])
    for (const n of names) expect(await onDisk(`main/${n}.ts`, back[n] as string)).toEqual([])
  })

  it('counts an import that brings in a value beside a type', async () => {
    const v1 = "import { type V2, v2 } from './v2'\nexport const v1: V2 = v2"
    write({ 'main/v1.ts': v1, 'main/v2.ts': "import { v1 } from './v1'\nexport type V2 = number\nexport const v2 = 1\nexport const w = (): number => v1" })
    expect(await onDisk('main/v1.ts', v1)).toEqual(['1:29'])
  })

  it('follows only modules under its root, and checks only files under it', async () => {
    const p = "import { s } from '../shared/s'\nexport const p = 1\nexport const q = (): number => s"
    const s = "import { p } from '../main/p'\nexport const s = p"
    write({ 'main/p.ts': p, 'shared/s.ts': s })
    expect(await onDisk('main/p.ts', p)).toEqual([])
    expect(await onDisk('shared/s.ts', s)).toEqual([])
  })

  it('reads the file being linted from its text, and the others again when they change on disk', async () => {
    write({ 'main/c1.ts': "import { c2 } from './c2'\nexport const c1 = c2", 'main/c2.ts': "import { c1 } from './c1'\nexport const c2 = 2\nexport const d = (): number => c1" })
    expect(await onDisk('main/c1.ts', "import { c2 } from './c2'\nexport const c1 = c2")).toEqual(['1:20'])
    // The text, not the disk, says what the linted file imports.
    expect(await onDisk('main/c1.ts', 'export const c1 = 1')).toEqual([])
    // c2 no longer imports c1: the rule reads it again (its time is set later, so it differs whatever the clock's grain).
    write({ 'main/c2.ts': 'export const c2 = 2' })
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(TREE, 'main/c2.ts'), later, later)
    expect(await onDisk('main/c1.ts', "import { c2 } from './c2'\nexport const c1 = c2")).toEqual([])
  })
})
