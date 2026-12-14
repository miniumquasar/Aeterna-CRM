/**
 * P4.14a (GAP-TRD-08): the process boundary, held for every way of writing an
 * import, a relative path that climbs out of a process's folder included.
 *
 * docs/04_TRD.md §4.6: the renderer never imports the main process or the
 * preload, main and the preload never import the renderer, the preload never
 * imports main, and shared code imports none of them. The lint's patterns
 * name `src/main` and `src/renderer` as written, so `../../../../main/db/migrate`
 * from a screen passes the lint, and a pattern on `main/` would also match a
 * renderer folder of that name: only a resolver can tell where a path lands.
 * The typecheck refuses such an import today (TS6307, the file is outside
 * the project's `include`), but only because `tsconfig.base.json` sets
 * `composite: true`, and a relative path from the preload into main passes
 * it as well, because `tsconfig.node.json` includes both folders.
 *
 * This test reads every `.ts` and `.tsx` file under the four folders, finds
 * each module name it imports (`import`, `import type`, `export … from`,
 * `import()`, `import('…')` as a type, and `require()`), resolves it by the
 * file's folder and the three aliases, and names the file and line of each
 * that lands across the boundary. No import crosses it today.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')

/** Each process's folder, as a repository path. */
const FOLDERS = { renderer: 'src/renderer', main: 'src/main', preload: 'src/preload', shared: 'src/shared' } as const
type Folder = keyof typeof FOLDERS

/** Where each folder's files may not land (docs/04_TRD.md §4.6). */
const FORBIDDEN: Record<Folder, readonly Folder[]> = {
  renderer: ['main', 'preload'],
  main: ['renderer'],
  preload: ['renderer', 'main'],
  shared: ['renderer', 'main', 'preload']
}

/** The three aliases (tsconfig.base.json `paths`, docs/04_TRD.md §3.3), each to its folder. */
const ALIASES: Record<string, string> = { '@main/': 'src/main/', '@renderer/': 'src/renderer/src/', '@shared/': 'src/shared/' }

/** The repository path a module name lands on from `file` (a repository path), or null for a package. */
function landing(file: string, name: string): string | null {
  if (name === '.' || name === '..' || name.startsWith('./') || name.startsWith('../')) return posix.normalize(posix.join(posix.dirname(file), name))
  const alias = Object.keys(ALIASES).find((a) => name.startsWith(a))
  return alias ? `${ALIASES[alias]}${name.slice(alias.length)}` : null
}

/** The folder a repository path lies in, or null when it is in none of the four. */
function folderOf(path: string): Folder | null {
  const found = (Object.entries(FOLDERS) as [Folder, string][]).find(([, dir]) => path === dir || path.startsWith(`${dir}/`))
  return found ? found[0] : null
}

/** Every module name a file's text imports, with its line (1-based). */
function importedNames(file: string, text: string): { name: string; line: number }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false)
  const found: { name: string; line: number }[] = []
  const add = (literal: ts.StringLiteralLike): void => {
    found.push({ name: literal.text, line: source.getLineAndCharacterOfPosition(literal.getStart(source)).line + 1 })
  }
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) add(node.moduleSpecifier)
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression))
      add(node.moduleReference.expression)
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) add(node.argument.literal)
    else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const [first] = node.arguments
      const loads = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')
      if (loads && first && ts.isStringLiteralLike(first)) add(first)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Every .ts and .tsx file under a folder, as repository paths. */
function filesUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort()
}

/** The imports of a folder's files that land where they may not, as "file:line → name (lands in folder)". */
function crossings(from: Folder, files: readonly string[]): string[] {
  const out: string[] = []
  for (const file of files) {
    for (const { name, line } of importedNames(file, readFileSync(join(ROOT, file), 'utf8'))) {
      const target = landing(file, name)
      const lands = target === null ? null : folderOf(target)
      if (lands && FORBIDDEN[from].includes(lands)) out.push(`${file}:${line} → ${name} (lands in ${FOLDERS[lands]})`)
    }
  }
  return out
}

const FILES = Object.fromEntries((Object.keys(FOLDERS) as Folder[]).map((f) => [f, filesUnder(FOLDERS[f])])) as Record<Folder, string[]>

describe('the process boundary for every import (P4.14a; docs/04_TRD.md §4.6)', () => {
  it('reads the files of all four folders', () => {
    for (const folder of Object.keys(FOLDERS) as Folder[]) expect(FILES[folder].length, folder).toBeGreaterThan(0)
    expect(FILES.renderer.some((f) => f.endsWith('.tsx'))).toBe(true)
    expect(FILES.preload).toContain('src/preload/index.ts')
  })

  it.each(Object.keys(FOLDERS) as Folder[])('finds no %s file importing across the boundary', (folder) => {
    expect(crossings(folder, FILES[folder])).toEqual([])
  })

  it('resolves a relative path by the file’s folder, and an alias by its target', () => {
    expect(landing('src/renderer/src/screens/x/XView.tsx', '../../../../main/db/migrate')).toBe('src/main/db/migrate')
    expect(folderOf(landing('src/renderer/src/screens/x/XView.tsx', '../../../../main/db/migrate') ?? '')).toBe('main')
    expect(landing('src/renderer/src/components/layout/Shell.tsx', '../ui/Toast')).toBe('src/renderer/src/components/ui/Toast')
    expect(folderOf(landing('src/renderer/src/components/layout/Shell.tsx', '../ui/Toast') ?? '')).toBe('renderer')
    // A folder named main inside the renderer is still the renderer.
    expect(folderOf(landing('src/renderer/src/screens/x/XView.tsx', '../main/thing') ?? '')).toBe('renderer')
    expect(landing('src/main/ipc/x.ts', '../../renderer/src/lib/cx')).toBe('src/renderer/src/lib/cx')
    expect(landing('src/preload/index.ts', '../main/app/plain-error')).toBe('src/main/app/plain-error')
    expect(landing('src/shared/ipc/x.ts', '@renderer/lib/cx')).toBe('src/renderer/src/lib/cx')
    expect(landing('src/shared/ipc/x.ts', '@main/db/migrate')).toBe('src/main/db/migrate')
    expect(landing('src/shared/ipc/x.ts', '@shared/domain/dates')).toBe('src/shared/domain/dates')
    expect(landing('src/main/x.ts', 'electron')).toBeNull()
    expect(landing('src/main/x.ts', '@tanstack/react-query')).toBeNull()
  })

  it('names the file and line of each crossing, for every way of writing an import', () => {
    const text = [
      "import { a } from '../../../../main/db/migrate'",
      "import type { B } from '@main/app/plain-error'",
      "export { c } from '../../../../preload/index'",
      "export * from '@main/db/rows'",
      "const d = await import('../../../../main/app/runtime')",
      "type E = import('@main/app/runtime').Runtime",
      "const f = require('../../../../main/app/runtime')",
      "import { g } from '../ui/Toast'",
      "import { h } from 'zustand'"
    ].join('\n')
    expect(importedNames('src/renderer/src/screens/x/XView.tsx', text).map((i) => `${i.line}: ${i.name}`)).toEqual([
      '1: ../../../../main/db/migrate',
      '2: @main/app/plain-error',
      '3: ../../../../preload/index',
      '4: @main/db/rows',
      '5: ../../../../main/app/runtime',
      '6: @main/app/runtime',
      '7: ../../../../main/app/runtime',
      '8: ../ui/Toast',
      '9: zustand'
    ])
  })

  it('keeps composite: true in tsconfig.base.json', () => {
    // TS6307 ("not listed within the file list of project") is what makes the
    // typecheck refuse a relative import across a project's `include`, and it
    // is reported only for a composite project. With the option off, a View
    // importing ../../../../main/app/plain-error passes the typecheck as it
    // passes the lint (tried on 2 Dec 2026); this test would still catch it.
    const read = ts.readConfigFile(join(ROOT, 'tsconfig.base.json'), ts.sys.readFile)
    expect(read.error).toBeUndefined()
    expect((read.config as { compilerOptions?: { composite?: unknown } }).compilerOptions?.composite).toBe(true)
  })
})

