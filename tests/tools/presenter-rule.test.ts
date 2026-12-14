/**
 * P3.170w (R-06): the presenter rule of eslint.config.mjs, tried on text.
 *
 * docs/03_UI_Spec.md §7.1: a presenter (`*View.tsx`) and a file in
 * `components/ui` reach for no API, store or query library and call no state
 * or effect hook. The rule is an error since P3.170, and until this test it
 * was only ever tried with throwaway files. Each case lints a snippet with
 * the repository's own configuration, under a path the rule covers or one it
 * leaves alone, and reads what the two presenter rules report.
 *
 * The import half names `lib/api`, the stores and the `*State` modules by
 * any path, alias or relative, with or without a file suffix, and the query
 * libraries with their subpaths (OD-121 (a), P3.170v). A dynamic `import()`
 * is not read: `no-restricted-imports` does not check one.
 *
 * The configuration is imported, not left for ESLint to find (P3.170x): the
 * gate runs the tests related to the files a task changed, and only an
 * import relates this test to eslint.config.mjs.
 */
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- the configuration is plain JavaScript with no declaration file; imported so a change to it is related to this test
import repositoryConfig from '../../eslint.config.mjs'

const ROOT = join(__dirname, '..', '..')
const eslint = new ESLint({ cwd: ROOT, cache: false, overrideConfigFile: true, overrideConfig: repositoryConfig })

/** Paths the rule covers: a presenter and a design-system primitive. */
const RULE_FILES = ['src/renderer/src/screens/zz/ZzProbeView.tsx', 'src/renderer/src/components/ui/ZzProbe.tsx'] as const
/** Paths it leaves alone: a screen hook, a design-system hook and a container. */
const OTHER_FILES = ['src/renderer/src/screens/zz/useZzProbe.ts', 'src/renderer/src/lib/design/zzProbe.ts', 'src/renderer/src/screens/zz/ZzProbeScreen.tsx'] as const

const IMPORTS = 'presenter/no-restricted-imports'
const SYNTAX = 'presenter/no-restricted-syntax'

/** The presenter rules' problems for a snippet linted as `file`, as "line: rule". The snippet must parse. */
async function problems(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(`${code}\n`, { filePath: join(ROOT, file) })
  if (!result) throw new Error(`ESLint ignored ${file}`)
  const fatal = result.messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(`The snippet for ${file} doesn’t parse: ${fatal.map((m) => m.message).join('; ')}`)
  return result.messages.filter((m) => m.ruleId === IMPORTS || m.ruleId === SYNTAX).map((m) => `${m.line}: ${m.ruleId}`)
}

/** React's hooks that hold state or run effects, each with the arguments of a call that parses. */
const STATE_AND_EFFECT_HOOKS: Record<string, string> = {
  useState: '0',
  useReducer: '(s: number) => s, 0',
  useSyncExternalStore: '() => () => {}, () => 0',
  useEffect: '() => {}',
  useLayoutEffect: '() => {}',
  useInsertionEffect: '() => {}'
}

/** Hooks a presenter may call: visual ones (03_UI_Spec §7.1) and a primitive's own hook under lib/design. */
const ALLOWED_CALLS = [
  'useId()',
  'useRef(null)',
  'useContext(Ctx)',
  'useImperativeHandle(ref, () => ({}))',
  'useMemo(() => 1, [])',
  'useCallback(() => {}, [])',
  'useTooltip(150)',
  'React.useId()'
]

describe('the presenter rule (P3.170w; docs/03_UI_Spec.md §7.1)', () => {
  describe.each(RULE_FILES)('in %s', (file) => {
    it.each(Object.entries(STATE_AND_EFFECT_HOOKS))('refuses a call to %s, bare or as a member', async (hook, args) => {
      expect(await problems(file, `export function P() {\n  ${hook}(${args})\n  return null\n}`)).toEqual([`2: ${SYNTAX}`])
      expect(await problems(file, `export function P() {\n  React.${hook}(${args})\n  return null\n}`)).toEqual([`2: ${SYNTAX}`])
      // With type arguments too, as a typed call is written.
      expect(await problems(file, `export function P() {\n  ${hook}<number>(${args})\n  return null\n}`)).toEqual([`2: ${SYNTAX}`])
    })

    it('reports every such call in a file, once each', async () => {
      const body = Object.entries(STATE_AND_EFFECT_HOOKS).map(([hook, args]) => `  ${hook}(${args})`)
      expect(await problems(file, ['export function P() {', ...body, '  return null', '}'].join('\n'))).toEqual(body.map((_, i) => `${i + 2}: ${SYNTAX}`))
    })

    it('allows the visual hooks and a primitive’s own design hook', async () => {
      expect(await problems(file, ['export function P() {', ...ALLOWED_CALLS.map((c) => `  ${c}`), '  return null', '}'].join('\n'))).toEqual([])
    })

    it('says why in the rule’s own words', async () => {
      const [result] = await eslint.lintText('export function P() {\n  useReducer((s: number) => s, 0)\n  return null\n}\n', { filePath: join(ROOT, file) })
      expect(result?.messages.find((m) => m.ruleId === SYNTAX)).toMatchObject({ severity: 2, message: expect.stringContaining('A presenter holds no state or effects') })
    })

    it.each([
      '@renderer/lib/api',
      '@renderer/stores/session',
      'zustand',
      '@tanstack/react-query',
      './listState',
      '../clients/clientListState',
      // By a relative path, with a file suffix or as a subpath too (P3.170v).
      '../../lib/api',
      '../../lib/api.js',
      '@renderer/lib/api.js',
      '../../lib/api/index',
      '../../stores/toast',
      '../../stores/toast.js',
      '@renderer/stores/router',
      'zustand/vanilla',
      '@tanstack/query-core',
      './fooState',
      './fooState.js'
    ])(
      'refuses an import of %s, once',
      async (source) => {
        expect(await problems(file, `import { a } from '${source}'\nexport const b = a`)).toEqual([`1: ${IMPORTS}`])
      }
    )

    it('refuses a type import, a re-export and a star re-export of a store, each once', async () => {
      expect(await problems(file, "import type { A } from '@renderer/stores/session'\nexport type B = A")).toEqual([`1: ${IMPORTS}`])
      expect(await problems(file, "export { a } from '@renderer/stores/toast'")).toEqual([`1: ${IMPORTS}`])
      expect(await problems(file, "export * from '@renderer/stores/confirm'")).toEqual([`1: ${IMPORTS}`])
    })

    it('refuses a type import, a type re-export and a star re-export of a store by a relative path, each once', async () => {
      expect(await problems(file, "import type { A } from '../../stores/session'\nexport type B = A")).toEqual([`1: ${IMPORTS}`])
      expect(await problems(file, "export type { A } from '../../stores/toast'")).toEqual([`1: ${IMPORTS}`])
      expect(await problems(file, "export * from '../../stores/confirm'")).toEqual([`1: ${IMPORTS}`])
    })

    it('passes a dynamic import() of lib/api or a store, which no-restricted-imports does not check', async () => {
      expect(await problems(file, "export const load = () => import('../../lib/api')\nexport const store = () => import('@renderer/stores/toast')")).toEqual([])
    })

    it.each([
      '@renderer/components/ui',
      '@renderer/lib/format',
      '@shared/domain/dates',
      './EmptyState',
      '../ui/EmptyState',
      '@renderer/lib/design/tooltip',
      // Near misses for the widened patterns (P3.170v).
      '../../lib/errors',
      './EmptyState.js',
      '../../lib/apiary',
      '../ui/Toast'
    ])(
      'allows an import of %s',
      async (source) => {
        expect(await problems(file, `import { a } from '${source}'\nexport const b = a`)).toEqual([])
      }
    )
  })

  describe.each(OTHER_FILES)('in %s, which the rule leaves alone', (file) => {
    it('reports nothing for the same hooks and imports', async () => {
      const hooks = Object.entries(STATE_AND_EFFECT_HOOKS).map(([hook, args]) => `  ${hook}(${args})`)
      const code = [
        "import { a } from '@renderer/lib/api'",
        "import { b } from '@renderer/stores/session'",
        "import { c } from 'zustand'",
        "import { d } from '@tanstack/react-query'",
        "import { e } from './listState'",
        'export function useP() {',
        ...hooks,
        '  return [a, b, c, d, e]',
        '}'
      ].join('\n')
      expect(await problems(file, code)).toEqual([])
    })
  })
})
