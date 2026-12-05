#!/usr/bin/env node
/**
 * The renderer's size budget (docs/06_Plan.md P4.28, R-14; docs/04_TRD.md §12.7). Reads the built
 * renderer, as `npx electron-vite build` leaves it in out/renderer, and fails when the entry chunk, or
 * the chunk the Home route loads first, is larger than its budget.
 *
 *   node scripts/release/bundle-budget.mjs            the build in out/renderer
 *   node scripts/release/bundle-budget.mjs <folder>   a built renderer folder elsewhere
 *
 * Both chunks are found by reading the built files, never by a file name guessed from the source:
 *  - the entry chunk is the one module script the built index.html loads (<script type="module" src>);
 *  - Home's first chunk is the one the router's lazy import names for the route whose id is "home":
 *    in the entry chunk, the import("./…js") that follows that route's `id: "home"` and its `screen:`,
 *    before any other `id:`. It is the chunk the screen's code is in; the chunks it imports in turn
 *    are not counted with it.
 * Sizes are bytes on disk, as built (not gzipped). A budget is the size measured on the integration
 * branch's tip, rounded up to the next 50 kB, where a kB is 1,024 bytes (docs/04_TRD.md §12.7).
 *
 * Exits 0 when both chunks are within their budgets, printing each with its size and budget; 1 when
 * one is over, naming the chunk, its size, its budget and by how much; 2 on a fault, saying why: no
 * built renderer (no index.html), not exactly one module script in index.html, a script that is not a
 * file of the build, a chunk missing, no lazy import for the route "home" in the entry chunk or more
 * than one, or an argument it does not take. An error it did not expect is a fault too, and a fault
 * never passes. No dependencies; the reading and the decision are exported for
 * tests/tools/bundle-budget.test.ts.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_DIR = 'out/renderer'
/** The step budgets are rounded up to: 50 kB, a kB being 1,024 bytes. */
export const STEP = 50 * 1024
/**
 * The budgets, in bytes on disk: the sizes measured on 5 Dec 2026 on the integration branch's tip
 * (`5ce1041`, after P3.43–P3.47), rounded up to the next 50 kB (docs/04_TRD.md §12.7). Raise one only
 * with a new measurement and its reason recorded there.
 */
export const BUDGETS = Object.freeze({ entry: 768_000, home: 51_200 })

/** A fault: the budget can't be judged, so the run exits 2 rather than pass. */
export class Fault extends Error {}

/**
 * A chunk the budget holds: what it is, its path from the renderer folder, and its size in bytes.
 * @typedef {{ what: 'entry' | 'home', label: string, file: string, bytes: number }} Chunk
 */

const LABELS = { entry: 'the entry chunk', home: 'Home’s first chunk' }
const bytes = (/** @type {number} */ n) => n.toLocaleString('en-GB')
const kb = (/** @type {number} */ n) => `${bytes(Math.round((n / 1024) * 10) / 10)} kB`
const slash = (/** @type {string} */ p) => p.split(sep).join('/')

/**
 * The arguments: at most one, the built renderer folder. Throws a Fault.
 * @param {string[]} argv
 * @returns {{ dir: string }}
 */
export function parseArgs(argv) {
  if (argv.length > 1 || argv.some((a) => a.startsWith('-') || a === '')) {
    throw new Fault(`unknown arguments ${argv.join(' ')} (usage: node scripts/release/bundle-budget.mjs [<built renderer folder>])`)
  }
  return { dir: argv[0] ?? DEFAULT_DIR }
}

/**
 * The size of a file of the build, in bytes on disk. Throws a Fault when it is missing or not a file.
 * @param {string} path
 * @param {string} what
 */
function sizeOf(path, what) {
  let stat
  try {
    stat = statSync(path)
  } catch (e) {
    // statSync throws an Error (ENOENT, EACCES …).
    throw new Fault(`${what} is missing (${/** @type {Error} */ (e).message})`)
  }
  if (!stat.isFile()) throw new Fault(`${what} is not a file`)
  return stat.size
}

/**
 * Reads a file of the build as text. Throws a Fault.
 * @param {string} path
 * @param {string} what
 */
function readText(path, what) {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    throw new Fault(`${what} could not be read (${/** @type {Error} */ (e).message})`)
  }
}

/**
 * A path a built file names (`./assets/x.js`, `/assets/x.js`), resolved against `base`, inside `dir`.
 * Throws a Fault when it is a web address or leads out of the build.
 * @param {string} dir the built renderer folder
 * @param {string} base the folder of the file that names it
 * @param {string} named
 * @param {string} what
 */
function inBuild(dir, base, named, what) {
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(named)) throw new Fault(`${what} is ${named}, not a file of the build`)
  const clean = named.replace(/[?#].*$/, '')
  const path = clean.startsWith('/') ? join(dir, clean) : resolve(base, clean)
  const rel = relative(dir, path)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Fault(`${what} is ${named}, outside the build`)
  return path
}

/**
 * The module scripts an HTML page loads: the src of each <script> whose type is module.
 * @param {string} html
 * @returns {string[]}
 */
export function moduleScripts(html) {
  /** @type {string[]} */
  const found = []
  for (const tag of html.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = tag[1]
    if (!/(?:^|\s)type\s*=\s*(["']?)module\1(?=\s|\/|$)/i.test(attrs)) continue
    const src = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)
    const value = src ? (src[1] ?? src[2] ?? src[3] ?? '') : ''
    if (value !== '') found.push(value)
  }
  return found
}

/**
 * The chunk the route "home" loads lazily, as the entry chunk's code names it: each `id: "home"` (any
 * quote, spaced or not) followed by `screen:` and then `import("…js")`, with no other `id:` between.
 * Returns every distinct chunk so named, in the order found.
 * @param {string} code
 * @returns {string[]}
 */
export function homeImports(code) {
  const route = /\bid\s*:\s*(["'`])home\1(?:(?!\bid\s*:)[\s\S])*?\bscreen\s*:(?:(?!\bid\s*:)[\s\S])*?\bimport\s*\(\s*(["'`])([^"'`\s]+?\.m?js)\2\s*\)/g
  return [...new Set([...code.matchAll(route)].map((m) => m[3]))]
}

/**
 * Finds and measures the entry chunk and Home's first chunk of the built renderer in `dir`. Throws a Fault.
 * @param {string} dir
 * @returns {Chunk[]}
 */
export function measure(dir) {
  const root = resolve(dir)
  const page = join(root, 'index.html')
  let html
  try {
    html = readFileSync(page, 'utf8')
  } catch (e) {
    throw new Fault(`no built renderer at ${dir}: index.html could not be read (${/** @type {Error} */ (e).message}); run npx electron-vite build first`)
  }
  const scripts = moduleScripts(html)
  if (scripts.length === 0) throw new Fault(`${dir}/index.html loads no module script, so there is no entry chunk to measure`)
  if (scripts.length > 1) throw new Fault(`${dir}/index.html loads ${scripts.length} module scripts (${scripts.join(', ')}), so which is the entry chunk is not clear`)
  const entryPath = inBuild(root, root, scripts[0], 'the entry chunk index.html names')
  const entryFile = slash(relative(root, entryPath))
  const entryBytes = sizeOf(entryPath, `the entry chunk ${entryFile}, which index.html names,`)
  const named = homeImports(readText(entryPath, `the entry chunk ${entryFile}`))
  if (named.length === 0) {
    throw new Fault(`the entry chunk ${entryFile} holds no lazy import for the route "home" (an id: "home", then screen:, then import("…js"), before another id:)`)
  }
  if (named.length > 1) throw new Fault(`the entry chunk ${entryFile} names more than one chunk for the route "home" (${named.join(', ')}), so which Home loads first is not clear`)
  const homePath = inBuild(root, dirname(entryPath), named[0], `the chunk the route "home" imports`)
  const homeFile = slash(relative(root, homePath))
  const homeBytes = sizeOf(homePath, `Home’s first chunk ${homeFile}, which the entry chunk imports,`)
  return [
    { what: 'entry', label: LABELS.entry, file: entryFile, bytes: entryBytes },
    { what: 'home', label: LABELS.home, file: homeFile, bytes: homeBytes }
  ]
}

/**
 * The chunks over their budgets, each with its budget and how far over it is.
 * @param {Chunk[]} chunks
 * @param {{ entry: number, home: number }} budgets
 * @returns {(Chunk & { budget: number, over: number })[]}
 */
export function overBudget(chunks, budgets) {
  return chunks.map((c) => ({ ...c, budget: budgets[c.what], over: c.bytes - budgets[c.what] })).filter((c) => c.over > 0)
}

function main() {
  try {
    const args = process.argv.slice(2)
    const { dir } = parseArgs(args)
    // The default is the repository's own build, wherever the script is run from; a folder given is taken from where it is run.
    const chunks = measure(args.length ? resolve(process.cwd(), dir) : join(ROOT, DEFAULT_DIR))
    const over = overBudget(chunks, BUDGETS)
    console.log(`Bundle budget, ${dir} (bytes on disk, as built; 1 kB = 1,024 bytes):`)
    for (const c of chunks) {
      const budget = BUDGETS[c.what]
      const verdict = c.bytes > budget ? 'over' : 'within'
      console.log(`  ${c.label}, ${c.file}: ${bytes(c.bytes)} bytes, budget ${bytes(budget)} bytes (${kb(budget)}), ${verdict}`)
    }
    if (over.length) {
      for (const c of over) {
        console.error(`Bundle budget: ${c.label}, ${c.file}, is ${bytes(c.bytes)} bytes, over its budget of ${bytes(c.budget)} bytes (${kb(c.budget)}) by ${bytes(c.over)} byte${c.over === 1 ? '' : 's'}.`)
      }
      console.error('Make it smaller (load more of it lazily), or, if the growth is meant, measure again and raise the budget in scripts/release/bundle-budget.mjs and docs/04_TRD.md §12.7 with the reason.')
      process.exit(1)
    }
    console.log('Bundle budget: both chunks are within their budgets.')
  } catch (e) {
    // Any error is a fault: one the script did not expect must not read as a pass or as a chunk over budget.
    const why = e instanceof Fault ? e.message : `an error it did not expect (${e instanceof Error ? (e.stack ?? e.message) : String(e)})`
    console.error(`Bundle budget: can't judge it, so it fails: ${why}`)
    process.exit(2)
  }
}

/**
 * Whether Node runs this file itself, by any path to it: both real paths are compared, so a run
 * through a symlinked folder or file is told apart from an import (as scripts/audit-gate.mjs does).
 */
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) main()
