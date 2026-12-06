/**
 * P4.28 (R-14): the renderer's size budget, scripts/release/bundle-budget.mjs.
 *
 * The script is tried on made-up built folders shaped like `npx electron-vite build`'s out/renderer
 * (an index.html loading one module script, and an entry chunk whose routes array names each screen's
 * chunk in a lazy import, as Vite writes it, spaced or minified), and run as a command, so its exit
 * status is tried too: 0 passes, 1 is a chunk over its budget, 2 is a fault, and a fault never passes.
 * The chunks get made-up names, so the script is seen to find them by reading the files.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BUDGETS,
  Fault,
  homeImports,
  measure,
  moduleScripts,
  overBudget,
  parseArgs,
  STEP
  // @ts-expect-error — a plain .mjs script, used here for its reading and its decision
} from '../../scripts/release/bundle-budget.mjs'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'release', 'bundle-budget.mjs')

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const page = (...scripts: string[]): string =>
  [
    '<!doctype html>',
    '<html lang="en-GB">',
    '  <head>',
    '    <title>AETERNA CRM</title>',
    ...scripts.map((s) => `    <script type="module" crossorigin src="${s}"></script>`),
    '    <link rel="modulepreload" crossorigin href="./assets/vendor-Q1w2.js">',
    '    <link rel="stylesheet" crossorigin href="./assets/index-Zz9.css">',
    '  </head>',
    '  <body><div id="root"></div></body>',
    '</html>',
    ''
  ].join('\n')

/** A routes array as Vite writes it unminified: Home's screen behind __vitePreload, between two other routes. */
const spaced = (home: string): string =>
  [
    'const HOME = { id: "home", params: {} };',
    'const ROUTES = [',
    '  { id: "home", title: "Home", group: "work", icon: House, minRole: "staff", screen: screen(() => __vitePreload(() => ' +
      `import("${home}"), true ? __vite__mapDeps([0,1,2]) : void 0, import.meta.url)), keywords: ["dashboard", "today"] },`,
    '  { id: "tasks", title: "Tasks", screen: screen(() => __vitePreload(() => import("./TasksScreen-Ab12.js"), void 0, import.meta.url)) },',
    '];',
    'const load = () => import("./Settings-Cd34.js");',
    ''
  ].join('\n')

/** The same, minified. */
const minified = (home: string): string => `const H={id:"home",params:{}};const R=[{id:"home",title:"Home",screen:s(()=>import("${home}"))},{id:"tasks",screen:s(()=>import("./t-9.js"))}];`

/** `text` padded with a comment to `size` bytes, so a chunk can be made any size above its code's. */
const sized = (text: string, size: number): string => (size > text.length + 5 ? `${text}/*${' '.repeat(size - text.length - 4)}*/` : text)

/** A made-up built renderer folder: each entry is a path in it and its text (or a size, for filler bytes). */
function built(files: Record<string, string | number>): string {
  const dir = mkdtempSync(join(tmpdir(), 'bundle-budget-'))
  made.push(dir)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), typeof content === 'number' ? 'x'.repeat(content) : content)
  }
  return dir
}

/** A whole build with the entry chunk and Home's chunk at the sizes given, under names nothing could guess. */
function build(entryBytes: number, homeBytes: number, routes = spaced('./Dz81-k.js')): string {
  return built({
    'index.html': page('./assets/start-7Hq2.js'),
    'assets/start-7Hq2.js': sized(routes, entryBytes),
    'assets/Dz81-k.js': homeBytes,
    'assets/TasksScreen-Ab12.js': 900_000,
    'assets/vendor-Q1w2.js': 900_000
  })
}

/** Runs the command on `dir`, as `npm run budget` runs it, under the same Node. */
function budget(...args: string[]): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  return { status: r.status, out: `${r.stdout}${r.stderr}` }
}

describe('finding the chunks in the built files', () => {
  it('takes the entry chunk from the one module script index.html loads, and Home’s from the router’s lazy import', () => {
    const dir = build(5_000, 1_234)
    expect(measure(dir)).toEqual([
      { what: 'entry', label: 'the entry chunk', file: 'assets/start-7Hq2.js', bytes: 5_000 },
      { what: 'home', label: 'Home’s first chunk', file: 'assets/Dz81-k.js', bytes: 1_234 }
    ])
  })

  it('reads the lazy import for the route "home" spaced or minified, past a { id: "home" } that is not a route', () => {
    expect(homeImports(spaced('./HomeScreen-dxvf.js'))).toEqual(['./HomeScreen-dxvf.js'])
    expect(homeImports(minified('./h-3x.js'))).toEqual(['./h-3x.js'])
    expect(homeImports("{id:'home',screen:s(()=>import('./q.js'))}")).toEqual(['./q.js'])
    // A place called "home" that is not a route, with an import after it, is not Home's screen.
    expect(homeImports('const go={id:"home",params:{}};const later=()=>import("./Other.js");const R=[{id:"home",screen:s(()=>import("./h.js"))}]')).toEqual(['./h.js'])
    // Another route's import is never taken for Home's, whichever comes first.
    expect(homeImports('[{id:"tasks",screen:s(()=>import("./t.js"))},{id:"home",title:"Home"},{id:"x",screen:s(()=>import("./x.js"))}]')).toEqual([])
  })

  it('reads Home’s import inside Home’s own route, in any order of its properties, past strings and comments (P4.28b)', () => {
    expect(homeImports('[{screen:s(()=>import("./HomeScreen-a.js")),id:"home"},{screen:s(()=>import("./TasksScreen-b.js")),id:"tasks"}]')).toEqual(['./HomeScreen-a.js'])
    expect(homeImports('[{title:"Home",id:"home"},{screen:s(()=>import("./TasksScreen-b.js")),id:"tasks"}]')).toEqual([])
    const odd = '[{ // Home\'s route, the first\n id: "home", description: "a } b, { c", /* the screen, it\'s lazy */ screen: s(() => import("./h-2.js")) }, { id: "tasks", screen: s(() => import("./t.js")) }]'
    expect(homeImports(odd)).toEqual(['./h-2.js'])
  })

  it('reads index.html’s module scripts in any attribute order and quoting, and leaves out the others', () => {
    const html = '<script src="./a.js" type="module"></script><script type=module src=./b.js></script><script src="./c.js"></script><script type="module">inline()</script>'
    expect(moduleScripts(html)).toEqual(['./a.js', './b.js'])
  })

  it('measures bytes on disk, as built', () => {
    const dir = build(4_096, 2_048)
    writeFileSync(join(dir, 'assets/Dz81-k.js'), 'é'.repeat(1_000))
    expect(measure(dir)[1].bytes).toBe(2_000)
  })
})

describe('the decision', () => {
  it('passes chunks at or under their budgets, and names each one over, with its budget and by how much', () => {
    const chunks = measure(build(1_000, 600))
    expect(overBudget(chunks, { entry: 1_000, home: 600 })).toEqual([])
    const over = overBudget(chunks, { entry: 999, home: 600 })
    expect(over).toEqual([{ what: 'entry', label: 'the entry chunk', file: 'assets/start-7Hq2.js', bytes: 1_000, budget: 999, over: 1 }])
    expect(overBudget(chunks, { entry: 1_000, home: 1 }).map((c: { file: string }) => c.file)).toEqual(['assets/Dz81-k.js'])
  })

  it('holds the budgets 04_TRD.md §12.7 records, each a whole number of 50 KiB steps (a KiB being 1,024 bytes), each in its own row of the table', () => {
    expect(STEP).toBe(51_200)
    expect(BUDGETS).toEqual({ entry: 768_000, home: 51_200 })
    for (const b of Object.values(BUDGETS) as number[]) expect(b % STEP).toBe(0)
    const trd = readFileSync(join(ROOT, 'docs', '04_TRD.md'), 'utf8')
    const section = trd.slice(trd.indexOf('### 12.7 '), trd.indexOf('## 13. '))
    // The row's label and chunk, its size as measured, then its budget in bytes and in KiB (P4.28c).
    const row = (label: string, budget: number): RegExp =>
      new RegExp(`^\\| ${label} \\(\`assets/[^\`|]+\`\\) \\| [\\d,]+ bytes \\([\\d.]+ KiB\\) \\| ${budget.toLocaleString('en-GB')} bytes \\(${budget / 1024} KiB\\) \\|$`, 'm')
    expect(section).toMatch(row('The entry chunk', BUDGETS.entry))
    expect(section).toMatch(row("Home's first chunk", BUDGETS.home))
  })
})

describe('a fault never passes', () => {
  const fault = (dir: string): string => {
    try {
      measure(dir)
    } catch (e) {
      expect(e).toBeInstanceOf(Fault)
      return (e as Error).message
    }
    throw new Error('measure() did not throw')
  }

  it('is a missing build', () => {
    expect(fault(join(tmpdir(), 'bundle-budget-none', 'out', 'renderer'))).toMatch(/no built renderer at .*index\.html could not be read.*run npx electron-vite build first/)
  })

  it('is an index.html with no module script, or with two', () => {
    expect(fault(built({ 'index.html': page() }))).toMatch(/loads no module script/)
    expect(fault(built({ 'index.html': page('./assets/a.js', './assets/b.js'), 'assets/a.js': 'x', 'assets/b.js': 'y' }))).toMatch(/loads 2 module scripts \(\.\/assets\/a\.js, \.\/assets\/b\.js\)/)
  })

  it('is a module script that is not a file of the build', () => {
    expect(fault(built({ 'index.html': page('https://example.org/app.js') }))).toMatch(/not a file of the build/)
    expect(fault(built({ 'index.html': page('../elsewhere.js') }))).toMatch(/outside the build/)
  })

  it('is an entry chunk that is missing', () => {
    expect(fault(built({ 'index.html': page('./assets/start-7Hq2.js') }))).toMatch(/the entry chunk assets\/start-7Hq2\.js, which index\.html names, is missing/)
  })

  it('is an entry chunk with no lazy import for the route "home", or two', () => {
    expect(fault(built({ 'index.html': page('./assets/e.js'), 'assets/e.js': 'const ROUTES = [{ id: "tasks", screen: s(() => import("./t.js")) }]' }))).toMatch(
      /holds no lazy import for the route "home"/
    )
    const twice = `${minified('./h1.js')}${minified('./h2.js')}`
    expect(fault(built({ 'index.html': page('./assets/e.js'), 'assets/e.js': twice, 'assets/h1.js': 'a', 'assets/h2.js': 'b' }))).toMatch(
      /names more than one chunk for the route "home" \(\.\/h1\.js, \.\/h2\.js\)/
    )
  })

  it('is a Home route with no screen of its own, though the next route’s comes before that route’s id (P4.28b)', () => {
    const routes = 'const R=[{title:"Home",id:"home"},{screen:s(()=>import("./t-9.js")),id:"tasks"}];'
    expect(fault(built({ 'index.html': page('./assets/e.js'), 'assets/e.js': routes, 'assets/t-9.js': 'x' }))).toMatch(/holds no lazy import for the route "home"/)
  })

  it('is Home’s chunk missing', () => {
    expect(fault(built({ 'index.html': page('./assets/e.js'), 'assets/e.js': minified('./h-3x.js') }))).toMatch(/Home’s first chunk assets\/h-3x\.js, which the entry chunk imports, is missing/)
  })

  it('is an argument the script does not take', () => {
    expect(() => parseArgs(['--fix'])).toThrow(Fault)
    expect(() => parseArgs(['a', 'b'])).toThrow(Fault)
    expect(parseArgs([])).toEqual({ dir: 'out/renderer' })
  })
})

describe('the command', () => {
  it('is what npm run budget runs, with nothing after it, so CI’s step fails when the script does (P4.28c)', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.budget).toBe('node scripts/release/bundle-budget.mjs')
  })

  it('exits 0 with both chunks within their budgets, printing each with its size and budget', () => {
    const { status, out } = budget(build(BUDGETS.entry, BUDGETS.home))
    expect(out).toContain('(bytes on disk, as built; 1 KiB = 1,024 bytes)')
    expect(out).toContain('the entry chunk, assets/start-7Hq2.js: 768,000 bytes, budget 768,000 bytes (750 KiB), within')
    expect(out).toContain('Home’s first chunk, assets/Dz81-k.js: 51,200 bytes, budget 51,200 bytes (50 KiB), within')
    expect(status).toBe(0)
  })

  it('exits 1 when the entry chunk is over its budget, naming the chunk, its size and its budget', () => {
    const { status, out } = budget(build(BUDGETS.entry + 1, 100))
    expect(out).toContain('Bundle budget: the entry chunk, assets/start-7Hq2.js, is 768,001 bytes, over its budget of 768,000 bytes (750 KiB) by 1 byte.')
    expect(out).not.toMatch(/Home’s first chunk, .* over its budget/)
    expect(status).toBe(1)
  })

  it('exits 1 when Home’s first chunk is over its budget, naming the chunk, its size and its budget', () => {
    const { status, out } = budget(build(100, 60_000))
    expect(out).toContain('Bundle budget: Home’s first chunk, assets/Dz81-k.js, is 60,000 bytes, over its budget of 51,200 bytes (50 KiB) by 8,800 bytes.')
    expect(status).toBe(1)
  })

  it('exits 2 with the reason on a missing build or a missing chunk, never passing', () => {
    const none = budget(join(tmpdir(), 'bundle-budget-none'))
    expect(none.out).toMatch(/Bundle budget: can't judge it, so it fails: no built renderer at /)
    expect(none.status).toBe(2)
    const dir = build(100, 100)
    rmSync(join(dir, 'assets', 'Dz81-k.js'))
    const missing = budget(dir)
    expect(missing.out).toMatch(/can't judge it, so it fails: Home’s first chunk assets\/Dz81-k\.js, which the entry chunk imports, is missing/)
    expect(missing.status).toBe(2)
    expect(budget('--all').status).toBe(2)
  })
})
