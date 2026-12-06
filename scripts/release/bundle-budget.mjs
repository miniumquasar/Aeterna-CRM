#!/usr/bin/env node
/**
 * The renderer's size budget (docs/06_Plan.md P4.28, R-14; docs/04_TRD.md §12.7). Reads the built
 * renderer, as `npx electron-vite build` leaves it in out/renderer, and fails when the entry chunk, the
 * chunk the Home route loads first, or Home's first load (that chunk and every file preloaded with it)
 * is larger than its budget.
 *
 *   node scripts/release/bundle-budget.mjs            the build in out/renderer
 *   node scripts/release/bundle-budget.mjs <folder>   a built renderer folder elsewhere
 *
 * Each is found by reading the built files, never by a file name guessed from the source:
 *  - the entry chunk is the one module script the built index.html loads (<script type="module" src>);
 *  - Home's first chunk is the one the router's lazy import names for the route whose id is "home":
 *    in the entry chunk, the object that has `id: "home"` as its own property, read from its `{` to
 *    its matching `}`, and in it the import("./…js") in the value of its own `screen:` (P4.28b). It
 *    is the chunk the screen's code is in; the chunks it imports in turn are not counted with it;
 *  - Home's first load is that chunk and every file the entry chunk preloads with it (P4.28d): the
 *    indices in `__vite__mapDeps([…])` in the same `screen:`, looked up in the list the entry chunk's
 *    `__vite__mapDeps` keeps (`m.f=[…]`), each file counted once. Vite lists there every chunk Home's
 *    chunk imports at once, so a chart library imported at once is counted here.
 * Sizes are bytes on disk, as built (not gzipped). A budget is the size measured on the integration
 * branch's tip, rounded up to the next 50 KiB, where a KiB is 1,024 bytes (docs/04_TRD.md §12.7; Vite's
 * own build report counts a kB as 1,000 bytes, so it gives the same chunk a larger number).
 *
 * Exits 0 when each is within its budget, printing each with its size and budget; 1 when one is over,
 * naming it, its size, its budget and by how much (for Home's first load, its three largest files too);
 * 2 on a fault, saying why: no built renderer (no index.html), not exactly one module script in
 * index.html, a script that is not a file of the build, a chunk or a preloaded file missing, no lazy
 * import for the route "home" in the entry chunk or more than one, a preload list for it the script
 * can't read, or an argument it does not take. An error it did not expect is a fault too, and a fault
 * never passes. No dependencies; the reading and the decision are exported for
 * tests/tools/bundle-budget.test.ts.
 */
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DEFAULT_DIR = 'out/renderer'
/** The step budgets are rounded up to: 50 KiB, 51,200 bytes (a KiB is 1,024 bytes, not the 1,000 of Vite's kB). */
export const STEP = 50 * 1024
/**
 * The budgets, in bytes on disk: the sizes measured on 5 Dec 2026 on the integration branch's tip
 * (`5ce1041`, after P3.43–P3.47), and Home's first load on 6 Dec 2026 on the same renderer code (P4.28d),
 * rounded up to the next 50 KiB (docs/04_TRD.md §12.7). Raise one only with a new measurement and its
 * reason recorded there.
 */
export const BUDGETS = Object.freeze({ entry: 768_000, home: 51_200, homeLoad: 204_800 })

/** A fault: the budget can't be judged, so the run exits 2 rather than pass. */
export class Fault extends Error {}

/**
 * What the budget holds: what it is, its path from the renderer folder (for Home's first load, Home's
 * chunk and how many files are preloaded with it), its size in bytes, and for a load each of its files.
 * @typedef {{ what: 'entry' | 'home' | 'homeLoad', label: string, file: string, bytes: number, parts?: { file: string, bytes: number }[] }} Chunk
 */

const LABELS = { entry: 'the entry chunk', home: 'Home’s first chunk', homeLoad: 'Home’s first load' }
const bytes = (/** @type {number} */ n) => n.toLocaleString('en-GB')
const kib = (/** @type {number} */ n) => `${bytes(Math.round((n / 1024) * 10) / 10)} KiB`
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

const QUOTES = '"\'`'

/**
 * Where the string that opens at `start` (its quote) closes, or -1. A backslash escapes the next character.
 * @param {string} code
 * @param {number} start
 */
function stringEnd(code, start) {
  for (let i = start + 1; i < code.length; i++) {
    if (code[i] === '\\') i++
    else if (code[i] === code[start]) return i
  }
  return -1
}

/**
 * Where the comment that opens at `start` (`//` or `/*`) ends, at its last character, or -1.
 * @param {string} code
 * @param {number} start
 */
function commentEnd(code, start) {
  if (code[start + 1] === '/') return code.indexOf('\n', start)
  const end = code.indexOf('*/', start + 2)
  return end < 0 ? -1 : end + 1
}

/**
 * The own property of an object literal: its key (null for a spread, a method or a shorthand), where
 * the property starts, and the text of its value.
 * @typedef {{ key: string | null, at: number, value: string }} Property
 */

/**
 * The object literal whose `{` is at `open`, read forwards with strings and comments skipped: where it
 * closes and its own properties, those at its own depth. Null when it is not closed by a `}`.
 * @param {string} code
 * @param {number} open
 * @returns {{ close: number, props: Property[] } | null}
 */
function objectAt(code, open) {
  /** @type {Property[]} */
  const props = []
  let start = open + 1
  const property = (/** @type {number} */ end) => {
    const text = code.slice(start, end)
    const lead = /^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/.exec(text)?.[0] ?? ''
    const body = text.slice(lead.length)
    if (body.trim() === '') return
    const key = /^(?:([A-Za-z_$][\w$]*)|(["'])([^"'\\]*)\2)\s*:/.exec(body)
    props.push({ key: key ? (key[1] ?? key[3]) : null, at: start + lead.length, value: key ? body.slice(key[0].length) : body })
  }
  let depth = 0
  for (let i = open + 1; i < code.length; i++) {
    const c = code[i]
    if (QUOTES.includes(c)) i = stringEnd(code, i)
    else if (c === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) i = commentEnd(code, i)
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c) && depth > 0) depth--
    else if (')]}'.includes(c) || (c === ',' && depth === 0)) {
      if (c !== ',' && c !== '}') return null
      property(i)
      if (c === '}') return { close: i, props }
      start = i + 1
    }
    if (i < 0) return null
  }
  return null
}

/**
 * The object literal that has the property starting at `at` as one of its own: the nearest `{` before
 * it whose object, read forwards, holds a property starting there. Null when there is none.
 * @param {string} code
 * @param {number} at
 */
function ownerOf(code, at) {
  for (let open = code.lastIndexOf('{', at), tries = 0; open >= 0 && tries < 64; open = open > 0 ? code.lastIndexOf('{', open - 1) : -1, tries++) {
    const object = objectAt(code, open)
    if (object && object.close > at && object.props.some((p) => p.at === at)) return object
  }
  return null
}

/**
 * The chunk the route "home" loads lazily, as the entry chunk's code names it. For each `id: "home"`
 * (any quote, spaced or not), the object that has it as its own property is read from its `{` to its
 * matching `}`, and the chunk is the `import("…js")` in the value of that object's own `screen:`,
 * whatever order the properties come in. An object with an id "home" and no screen of its own is a
 * place to go, not a route, and is passed over. Returns every distinct chunk so named, in the order found.
 * @param {string} code
 * @returns {string[]}
 */
export function homeImports(code) {
  return [...new Set(homeScreens(code).flatMap((screen) => [...screen.matchAll(/\bimport\s*\(\s*(["'`])([^"'`\s]+?\.m?js)\1\s*\)/g)].map((m) => m[2])))]
}

/**
 * The value of the own `screen:` of each object that has `id: "home"` as its own property, in the
 * order found (see homeImports).
 * @param {string} code
 * @returns {string[]}
 */
function homeScreens(code) {
  /** @type {string[]} */
  const screens = []
  for (const id of code.matchAll(/\bid\s*:\s*(["'`])home\1/g)) {
    const object = ownerOf(code, id.index)
    if (!object?.props.some((p) => p.key === 'id' && p.at === id.index)) continue
    for (const p of object.props) if (p.key === 'screen') screens.push(p.value)
  }
  return screens
}

const MAP_DEPS = /\b__vite__mapDeps\s*\(\s*\[([^\]]*)\]\s*\)/g

/**
 * The files the entry chunk preloads with Home's chunk, as Vite's build names them (P4.28d): the
 * indices in `__vite__mapDeps([…])` in the Home route's own `screen:`, looked up in the list the entry
 * chunk's `__vite__mapDeps` keeps (`m.f=["./a.js", …]`), each once, in the order listed. An import with
 * no list (`void 0`, `[]`, or no preload at all) preloads nothing. Throws a Fault when the screen holds
 * a list in another form, when an item is not an index, or when the list kept has no such index.
 * @param {string} code the entry chunk's code
 * @returns {string[]}
 */
export function homePreloads(code) {
  /** @type {number[]} */
  const indices = []
  for (const screen of homeScreens(code)) {
    for (const m of screen.matchAll(MAP_DEPS)) {
      for (const item of m[1].trim() === '' ? [] : m[1].split(',').map((t) => t.trim())) {
        if (!/^\d+$/.test(item)) throw new Fault(`the preload list of Home’s import, __vite__mapDeps([${m[1]}]), holds ${item === '' ? 'an empty item' : item}, not an index`)
        indices.push(Number(item))
      }
    }
    const other = /\[\s*[^\s\]][^\]]*\]?/.exec(screen.replace(MAP_DEPS, ''))
    if (other) throw new Fault(`Home’s import has a preload list the script does not read (${other[0].slice(0, 80)}): only __vite__mapDeps([…]), void 0 or [] are read`)
  }
  if (indices.length === 0) return []
  const list = mapDepsList(code)
  return [
    ...new Set(
      indices.map((i) => {
        if (i >= list.length) throw new Fault(`the preload list of Home’s import names index ${i}, and the list __vite__mapDeps keeps has ${list.length} files`)
        return list[i]
      })
    )
  ]
}

/**
 * The list of files the entry chunk's `__vite__mapDeps` keeps, as Vite writes it
 * (`const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./a.js", …])))=>i.map(i=>d[i]);`).
 * Throws a Fault when there is none, or it is not a list of quoted file names.
 * @param {string} code
 * @returns {string[]}
 */
function mapDepsList(code) {
  const def = /\b__vite__mapDeps\s*=\s*\([\s\S]{0,200}?\.f\s*=\s*\[/.exec(code)
  if (!def) throw new Fault('Home’s import is preloaded with __vite__mapDeps([…]), and the entry chunk keeps no list for it (__vite__mapDeps = (…m.f=[…]))')
  const item = /\s*(?:"([^"\\]*)"|'([^'\\]*)')\s*(,|\])/y
  item.lastIndex = def.index + def[0].length
  /** @type {string[]} */
  const names = []
  for (;;) {
    const m = item.exec(code)
    if (!m) throw new Fault('the list __vite__mapDeps keeps is not a list of quoted file names')
    names.push(m[1] ?? m[2] ?? '')
    if (m[3] === ']') return names
  }
}

/**
 * Finds and measures the entry chunk, Home's first chunk and Home's first load of the built renderer in
 * `dir`. Throws a Fault.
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
  const code = readText(entryPath, `the entry chunk ${entryFile}`)
  const named = homeImports(code)
  if (named.length === 0) {
    throw new Fault(`the entry chunk ${entryFile} holds no lazy import for the route "home" (an object with its own id: "home" and a screen: whose value is an import("…js"))`)
  }
  if (named.length > 1) throw new Fault(`the entry chunk ${entryFile} names more than one chunk for the route "home" (${named.join(', ')}), so which Home loads first is not clear`)
  const homePath = inBuild(root, dirname(entryPath), named[0], `the chunk the route "home" imports`)
  const homeFile = slash(relative(root, homePath))
  const homeBytes = sizeOf(homePath, `Home’s first chunk ${homeFile}, which the entry chunk imports,`)
  const loaded = new Set([homePath, ...homePreloads(code).map((n) => inBuild(root, dirname(entryPath), n, 'a file preloaded with Home’s chunk'))])
  const parts = [...loaded].map((path) => {
    const file = slash(relative(root, path))
    return { file, bytes: path === homePath ? homeBytes : sizeOf(path, `${file}, which the entry chunk preloads with Home’s chunk,`) }
  })
  const others = parts.length - 1
  return [
    { what: 'entry', label: LABELS.entry, file: entryFile, bytes: entryBytes },
    { what: 'home', label: LABELS.home, file: homeFile, bytes: homeBytes },
    {
      what: 'homeLoad',
      label: LABELS.homeLoad,
      file: `${homeFile} and the ${others} file${others === 1 ? '' : 's'} preloaded with it`,
      bytes: parts.reduce((sum, p) => sum + p.bytes, 0),
      parts
    }
  ]
}

/**
 * The chunks over their budgets, each with its budget and how far over it is.
 * @param {Chunk[]} chunks
 * @param {{ entry: number, home: number, homeLoad: number }} budgets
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
    console.log(`Bundle budget, ${dir} (bytes on disk, as built; 1 KiB = 1,024 bytes):`)
    for (const c of chunks) {
      const budget = BUDGETS[c.what]
      const verdict = c.bytes > budget ? 'over' : 'within'
      console.log(`  ${c.label}, ${c.file}: ${bytes(c.bytes)} bytes, budget ${bytes(budget)} bytes (${kib(budget)}), ${verdict}`)
    }
    if (over.length) {
      for (const c of over) {
        const largest = [...(c.parts ?? [])].sort((a, b) => b.bytes - a.bytes).slice(0, 3)
        const named = largest.length ? `; its largest files: ${largest.map((p) => `${p.file} (${bytes(p.bytes)} bytes)`).join(', ')}` : ''
        console.error(`Bundle budget: ${c.label}, ${c.file}, is ${bytes(c.bytes)} bytes, over its budget of ${bytes(c.budget)} bytes (${kib(c.budget)}) by ${bytes(c.over)} byte${c.over === 1 ? '' : 's'}${named}.`)
      }
      console.error('Make it smaller (load more of it lazily), or, if the growth is meant, measure again and raise the budget in scripts/release/bundle-budget.mjs and docs/04_TRD.md §12.7 with the reason.')
      process.exit(1)
    }
    console.log('Bundle budget: each is within its budget.')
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
