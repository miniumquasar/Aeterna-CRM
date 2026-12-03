/**
 * Import cycles, checked in the lint with no plugin (docs/06_Plan.md P4.14,
 * docs/04_TRD.md §4.6, GAP-TRD-08).
 *
 * The rule `no-import-cycle` reports a file at each import that closes a
 * cycle: one whose module leads back to the file by imports that run. Those
 * are value imports, `import 'x'`, value re-exports (`export … from`,
 * `export * from`), `import x = require('x')`, `require('x')` and
 * `import('x')`. `import type`, an import or re-export whose names are all
 * marked `type`, and `import('x')` written as a type are erased by the
 * compiler and never run, so they are left out, as eslint-plugin-import-x's
 * `no-cycle` leaves them out; a dynamic `import()` counts, as it does there.
 *
 * Module paths are resolved by TypeScript itself, with the compiler options
 * of the tsconfig the options name (its path aliases included), so an alias
 * and a relative path to one module are one module. Only files under `root`
 * are checked, and only modules under it are followed; both options are
 * resolved from ESLint's working folder, and `root` defaults to it.
 *
 * The file being linted is read from the text ESLint holds; every other file
 * from disk, kept between files and read again when its size or modification
 * time has changed (each file is looked at once a check). ESLint's own cache
 * (`--cache`, as `npm run gate` runs it) reuses a file's earlier result until
 * that file changes, so after a cycle is broken by changing one side only,
 * the other side's report can linger there; `npm run lint` runs uncached.
 */
import { readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import ts from 'typescript'

/**
 * @typedef {{ root?: string, tsconfig?: string }} Options
 * @typedef {{ target: string, start: number, end: number }} Edge an import that runs, resolved to a file under the root
 * @typedef {{ stamp: string, targets: string[] }} Entry a file read from disk: its size and time, and where its imports lead
 * @typedef {{ root: string, options: ts.CompilerOptions, files: Map<string, Entry> }} Graph
 */

/** @type {Map<string, Graph>} One graph for each root and tsconfig, kept for the life of the process. */
const graphs = new Map()

/** Whether `file` lies inside the folder `dir`. */
function inside(dir, file) {
  const rel = relative(dir, file)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** The compiler options a tsconfig gives (its `extends` followed), or the bundler's resolution when none is named. */
function compilerOptions(tsconfig) {
  if (!tsconfig) return { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
  const read = ts.readConfigFile(tsconfig, ts.sys.readFile)
  if (read.error) throw new Error(`no-import-cycle: ${tsconfig} can't be read: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`)
  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(tsconfig), undefined, tsconfig).options
}

/** @returns {Graph} */
function graphFor(root, tsconfig) {
  const key = `${root}\0${tsconfig ?? ''}`
  let graph = graphs.get(key)
  if (!graph) {
    graph = { root, options: compilerOptions(tsconfig), files: new Map() }
    graphs.set(key, graph)
  }
  return graph
}

/** Whether an import's clause brings in only types (`import type …`, or `import { type A, type B }`). */
function typeOnlyImport(clause) {
  if (!clause) return false
  if (clause.isTypeOnly) return true
  if (clause.name || !clause.namedBindings || ts.isNamespaceImport(clause.namedBindings)) return false
  const names = clause.namedBindings.elements
  return names.length > 0 && names.every((n) => n.isTypeOnly)
}

/** Whether a re-export passes on only types (`export type …`, or `export { type A }`). */
function typeOnlyExport(node) {
  if (node.isTypeOnly) return true
  const clause = node.exportClause
  return !!clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((n) => n.isTypeOnly)
}

/** The module names in a file's text that run, each with where it is written. */
function runtimeImports(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false)
  /** @type {{ name: string, start: number, end: number }[]} */
  const found = []
  const add = (literal) => found.push({ name: literal.text, start: literal.getStart(source), end: literal.end })
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      if (ts.isStringLiteral(node.moduleSpecifier) && !typeOnlyImport(node.importClause)) add(node.moduleSpecifier)
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !typeOnlyExport(node)) add(node.moduleSpecifier)
    } else if (ts.isImportEqualsDeclaration(node)) {
      const ref = node.moduleReference
      if (!node.isTypeOnly && ts.isExternalModuleReference(ref) && ts.isStringLiteral(ref.expression)) add(ref.expression)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const loads = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')
      const [first] = node.arguments
      if (loads && first && ts.isStringLiteralLike(first)) add(first)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** @returns {Edge[]} The imports in `text` that run and lead to a file under the root. */
function edgesIn(graph, file, text) {
  /** @type {Edge[]} */
  const edges = []
  for (const { name, start, end } of runtimeImports(file, text)) {
    const found = ts.resolveModuleName(name, file, graph.options, ts.sys).resolvedModule
    if (!found || found.isExternalLibraryImport || /\.d\.[cm]?ts$/.test(found.resolvedFileName)) continue
    const target = resolve(found.resolvedFileName)
    if (inside(graph.root, target)) edges.push({ target, start, end })
  }
  return edges
}

/** Where a file on disk leads, read again when its size or time has changed; `seen` holds the files already looked at in this check. */
function targetsOf(graph, file, seen) {
  const kept = graph.files.get(file)
  if (kept && seen.has(file)) return kept.targets
  seen.add(file)
  let stamp = 'gone'
  try {
    const s = statSync(file)
    stamp = `${s.size}:${s.mtimeMs}`
  } catch {
    // A file that has gone leads nowhere.
  }
  if (kept && kept.stamp === stamp) return kept.targets
  const targets = stamp === 'gone' ? [] : [...new Set(edgesIn(graph, file, readFileSync(file, 'utf8')).map((e) => e.target))]
  graph.files.set(file, { stamp, targets })
  return targets
}

/** The shortest chain of imports from `from` back to `to` (both included), or null when there is none. */
function pathBack(graph, from, to, seen) {
  if (from === to) return [to]
  /** @type {Map<string, string>} */
  const cameFrom = new Map([[from, from]])
  const queue = [from]
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i]
    for (const next of targetsOf(graph, file, seen)) {
      if (cameFrom.has(next)) continue
      cameFrom.set(next, file)
      if (next === to) {
        const chain = [to]
        for (let at = file; at !== from; at = cameFrom.get(at)) chain.unshift(at)
        return [from, ...chain]
      }
      queue.push(next)
    }
  }
  return null
}

/** @type {import('eslint').Rule.RuleModule} */
const noImportCycle = {
  meta: {
    type: 'problem',
    docs: { description: 'Refuse an import that leads back to the file by imports that run (docs/04_TRD.md §4.6)' },
    schema: [
      {
        type: 'object',
        properties: { root: { type: 'string' }, tsconfig: { type: 'string' } },
        additionalProperties: false
      }
    ],
    messages: {
      cycle: 'Import cycle: {{chain}}. Move what both sides need to a module both may import (docs/04_TRD.md §4.6).'
    }
  },
  create(context) {
    /** @type {Options} */
    const options = context.options[0] ?? {}
    const root = resolve(context.cwd, options.root ?? '.')
    const tsconfig = options.tsconfig ? resolve(context.cwd, options.tsconfig) : undefined
    const file = resolve(context.filename)
    if (!inside(root, file)) return {}
    const shown = (f) => relative(context.cwd, f).split(sep).join('/')
    return {
      'Program:exit'() {
        const graph = graphFor(root, tsconfig)
        const seen = new Set([file])
        for (const edge of edgesIn(graph, file, context.sourceCode.text)) {
          const chain = pathBack(graph, edge.target, file, seen)
          if (!chain) continue
          context.report({
            loc: { start: context.sourceCode.getLocFromIndex(edge.start), end: context.sourceCode.getLocFromIndex(edge.end) },
            messageId: 'cycle',
            data: { chain: [file, ...chain].map(shown).join(' → ') }
          })
        }
      }
    }
  }
}

/** The plugin eslint.config.mjs registers as `aeterna`. */
export default { meta: { name: 'aeterna-import-cycles' }, rules: { 'no-import-cycle': noImportCycle } }
