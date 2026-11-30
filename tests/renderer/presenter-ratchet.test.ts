/**
 * P3.3 (R-06, D-06): hold the rendering files that reach the API at their count.
 *
 * Under the screen layering of docs/03_UI_Spec.md §7.1 (OD-2 strict), queries,
 * mutations, events and invalidation belong in a screen hook (`use<Screen>.ts`),
 * not in a `.tsx` file that renders. Two counts are held over
 * `src/renderer/src/screens/**\/*.tsx` and `src/renderer/src/components/**\/*.tsx`:
 *
 *  - the files that call `useApiQuery(`, `useApiMutation(`, `useApiEvent(`,
 *    `call(` or `invoke(` (the hooks and functions of `lib/api.ts`), and
 *  - the files that call `useQueryClient(` to invalidate by hand (D-06).
 *
 * Containers the spec names as connected components are left out (CONTAINERS).
 * A task that moves calls into a hook lowers the baseline in the same commit
 * (docs/06_Plan.md, rule 8); nothing may raise it.
 */
import { describe, expect, it } from 'vitest'

/** 112 when P3.3 landed (GAP_ANALYSIS R-06 counted 111 earlier); 111 since P3.65a; 110 since P3.60a; 109 since P3.61a; 108 since P3.72a; 107 since P3.73a; 106 since P3.92a; 105 since P3.94z; 104 since P3.109a; 103 since P3.113a; 102 since P3.116a; 101 since P3.123a; 100 since P3.126a; 99 since P3.129a; 98 since P3.141a; 97 since P3.153a; 96 since P3.155a; 95 since P3.63a; 94 since P3.66a; 93 since P3.68a; 92 since P3.70a; 91 since P3.74a; 90 since P3.76a; 89 since P3.78a; 88 since P3.80a; 87 since P3.83a; 86 since P3.85a; 85 since P3.88a; 84 since P3.90a; 83 since P3.93a; 82 since P3.96a; 81 since P3.99b; 80 since P3.101a; 79 since P3.103a; 78 since P3.105a; 77 since P3.107a; 76 since P3.110a; 75 since P3.112a; 74 since P3.115b; 73 since P3.119b; 72 since P3.122b; 71 since P3.127a; 70 since P3.131a; 69 since P3.135a; 68 since P3.139a; 67 since P3.144a; 66 since P3.148a; 65 since P3.152a; 64 since P3.158b; 63 since P3.162a; 62 since P3.166a. Lower it, never raise it. */
const API_BASELINE = 62
/** 14 when P3.3 landed (D-06: 15 files, one of them a `.ts` hook); 13 since P3.60a; 12 since P3.61a; 11 since P3.74a; 10 since P3.105a; 9 since P3.162a. Lower it, never raise it. */
const QUERY_CLIENT_BASELINE = 9

/**
 * Containers by docs/03_UI_Spec.md §7.1: small connected components that read
 * one value everywhere. Paths are relative to src/renderer/src.
 */
const CONTAINERS: readonly string[] = ['components/licence/WriteButton.tsx', 'components/licence/ReadOnlyNote.tsx']

/** A call, not a member call (`x.call(`), an import or a type reference; generic arguments allowed. */
const API_CALL = /(^|[^.\w$])(useApiQuery|useApiMutation|useApiEvent|call|invoke)(<[^()]*>)?\(/m
const QUERY_CLIENT_CALL = /(^|[^.\w$])useQueryClient\(/m

interface Source {
  path: string
  text: string
}

/** The files, among those given, that match the pattern and are not allowed containers. */
function matching(files: readonly Source[], pattern: RegExp, containers: readonly string[]): string[] {
  return files.filter((f) => !containers.includes(f.path) && pattern.test(f.text)).map((f) => f.path).sort()
}

/**
 * The scanned sources, read through Vite's glob import (the renderer's tests
 * have no Node APIs), keyed relative to src/renderer/src.
 */
const RAW = import.meta.glob<string>(['/src/renderer/src/screens/**/*.tsx', '/src/renderer/src/components/**/*.tsx'], { query: '?raw', import: 'default', eager: true })
const PREFIX = '/src/renderer/src/'

function rendererSources(): Source[] {
  return Object.entries(RAW).map(([key, text]) => ({ path: key.startsWith(PREFIX) ? key.slice(PREFIX.length) : key, text }))
}

describe('rendering files that reach the API (P3.3)', () => {
  it('counts calls but not imports, member calls or allowed containers', () => {
    const files: Source[] = [
      { path: 'a.tsx', text: "const q = useApiQuery('clients.list', {})" },
      { path: 'b.tsx', text: "const m = useApiMutation<'x'>('x')" },
      { path: 'c.tsx', text: "import { call, invoke, useApiQuery } from '@renderer/lib/api'" },
      { path: 'd.tsx', text: 'fn.call(this, 1)\nconst invoker = 1' },
      { path: 'e.tsx', text: "await invoke('auth.activity', undefined)" },
      { path: 'f.tsx', text: "useApiEvent('bell.changed', () => {})" },
      { path: 'g.tsx', text: "await call('audit.list', {})" },
    ]
    expect(matching(files, API_CALL, [])).toEqual(['a.tsx', 'b.tsx', 'e.tsx', 'f.tsx', 'g.tsx'])
    expect(matching(files, API_CALL, ['a.tsx', 'g.tsx'])).toEqual(['b.tsx', 'e.tsx', 'f.tsx'])
    expect(matching([{ path: 'h.tsx', text: 'const qc = useQueryClient()' }, { path: 'i.tsx', text: "import { useQueryClient } from '@tanstack/react-query'" }], QUERY_CLIENT_CALL, [])).toEqual(['h.tsx'])
  })

  it('names only containers that exist', () => {
    const paths = new Set(rendererSources().map((f) => f.path))
    for (const c of CONTAINERS) expect(paths.has(c), `${c} is in CONTAINERS but does not exist; take it out`).toBe(true)
  })

  const sources = rendererSources()

  it(`holds files calling the API at or below ${API_BASELINE}`, () => {
    const files = matching(sources, API_CALL, CONTAINERS)
    expect(files.length, `rendering files calling the API rose above ${API_BASELINE}; move the calls into a screen hook (use<Screen>.ts):\n${files.join('\n')}`).toBeLessThanOrEqual(API_BASELINE)
    expect(files.length, `the count fell to ${files.length}; lower API_BASELINE to match in this commit`).toBe(API_BASELINE)
  })

  it(`holds files calling useQueryClient() at or below ${QUERY_CLIENT_BASELINE}`, () => {
    const files = matching(sources, QUERY_CLIENT_CALL, CONTAINERS)
    expect(files.length, `rendering files calling useQueryClient() rose above ${QUERY_CLIENT_BASELINE}; invalidate through the domain's …_QUERIES constant in a screen hook:\n${files.join('\n')}`).toBeLessThanOrEqual(QUERY_CLIENT_BASELINE)
    expect(files.length, `the count fell to ${files.length}; lower QUERY_CLIENT_BASELINE to match in this commit`).toBe(QUERY_CLIENT_BASELINE)
  })
})
