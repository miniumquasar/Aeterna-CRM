#!/usr/bin/env node
/**
 * Static analysis with Semgrep CE (docs/06_Plan.md P1.16i; OD-124, changed by the owner on 6 Dec 2026 to
 * Semgrep in place of CodeQL; docs/04_TRD.md §12.8). Runs Semgrep CE, at the version pinned below, with
 * the registry's JavaScript and TypeScript rule packs over the shipped app (src), the build, release and
 * check scripts (scripts), the vendor's own tools (tools) and the root's own files (the build, test, lint
 * and style configuration), and reads its JSON report.
 *
 *   npm run semgrep    (node scripts/semgrep.mjs; npm run gate -- --full runs it too, P1.16l)
 *
 * The scope is set here alone (P1.16n): every JavaScript and TypeScript file git lists (tracked, or new and
 * not ignored, as Semgrep chooses them) under TARGETS and at the root must be in Semgrep's list of files
 * scanned, or the scan fails, naming each one left out. Semgrep's own skipping is turned off: its 1 MB limit
 * by --max-target-bytes 0, and its built-in list (any folder named test, tests, build, dist, vendor or
 * node_modules, and *.min.js) by the committed .semgrepignore, which holds only comments. Left out: tests/
 * and e2e/ (test code, never shipped, with made-up data and inputs that are wrong on purpose),
 * recovered-from-claude-chat/ (a record, never built), node_modules/ (third-party code, which the audit
 * gate covers), the build's output and build/ (icons and installer settings). The rules are downloaded
 * from semgrep.dev at each run and never copied into this repository: their licence, the Semgrep Rules
 * License v1.0, doesn't allow it.
 *
 * Exits 0 when Semgrep finds nothing, printing its version, the packs and how many files it scanned
 * where; 1 when it finds something, one line for each finding (file and line, the rule, its severity and
 * the first sentence of its message), or when the scan has a gap: a file in its scope it did not scan, a
 * file it could not parse at all, or a rule that did not finish on a file (it timed out); 2 when it can't
 * scan, saying why, with no pass: Semgrep is not on the PATH, is another version, gave no report (the
 * rules could not be downloaded from semgrep.dev has a line of its own) or reported an error of its own,
 * git could not list the files to scan, or Semgrep scanned none of them in a folder (or at the root). A
 * file Semgrep parsed but for some lines is listed with those lines and doesn't fail it where each line,
 * read from the file, re-exports types (`export type * from`, which holds no code to analyse); any other
 * line it skipped is a gap (P1.16o). An error the script did not expect is a fault too. No dependencies;
 * the reading is exported for tests/tools/semgrep.test.ts, which tries it with stand-ins for Semgrep, git
 * and the files.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** The Semgrep CE release the checks run (18 Nov 2026). Change it here only, with the reason in docs/04_TRD.md §12.8. */
export const VERSION = '1.186.0'
/** The registry's rule packs. */
export const PACKS = ['p/javascript', 'p/typescript']
/** The folders Semgrep scans, from the repository's root; the root's own files are added at each run (inScope, targetsFor). */
export const TARGETS = ['src', 'scripts', 'tools']
/**
 * The files the scan must cover, by name: JavaScript and TypeScript. Semgrep 1.186.0 reads neither .mts nor .cts, so
 * such a file would fail the scan as not scanned (there is none).
 */
const CODE = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/
/**
 * Semgrep's arguments before the targets: no metrics sent, no version check, 30 seconds for a rule on a file (not
 * Semgrep's 5: on a busy machine two rules timed out on src/main/db/schema.generated.ts, 7 Dec 2026), no size limit on
 * a file (not Semgrep's 1,000,000 bytes, past which it skips one without a word; P1.16n), findings fail, a JSON report.
 */
export const ARGS = ['scan', ...PACKS.flatMap((p) => ['--config', p]), '--metrics=off', '--disable-version-check', '--timeout', '30', '--max-target-bytes', '0', '--error', '--json']
export const INSTALL = `Install Semgrep CE ${VERSION}: python -m pip install semgrep==${VERSION} (or pipx install semgrep==${VERSION})`

/**
 * One run of Semgrep, as spawnSync gives it.
 * @typedef {{ status: number | null, stdout?: string | null, stderr?: string | null, error?: (Error & { code?: string }) | undefined, signal?: string | null }} Run
 * @typedef {(args: string[]) => Run} Runner
 * @typedef {() => string[] | null} Lister the repository's files, from its root with / between folders; null when git fails
 * @typedef {(path: string) => string[] | null} Reader a file's lines, by its path from the repository's root; null when it can't be read
 */

/** A path from the repository's root with / between folders, as git lists it. @param {string} path */
const slashed = (path) => path.replace(/\\/g, '/').replace(/^\.\//, '')
/** Where a file is, for the counts: its top folder, or "root" for a file at the root. @param {string} path */
const place = (path) => (slashed(path).includes('/') ? slashed(path).split('/')[0] : 'root')

/**
 * The files the scan must cover, from git's list: the JavaScript and TypeScript files under TARGETS and at the root.
 * @param {string[]} listed
 */
export function inScope(listed) {
  return [...new Set(listed.map(slashed))].filter((f) => CODE.test(f) && (place(f) === 'root' || TARGETS.includes(place(f))))
}

/** What Semgrep is given to scan: the folders, then the root's own files in scope. @param {string[]} files */
export function targetsFor(files) {
  return [...TARGETS, ...files.filter((f) => place(f) === 'root')]
}

/**
 * The files git lists in the repository, tracked or new and not ignored, that exist: those Semgrep chooses from (its
 * default, --use-git-ignore, scans tracked files ignored or not and skips new ones git ignores). @type {Lister}
 */
function gitFiles() {
  const r = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error || r.status !== 0) return null
  return r.stdout.split('\0').filter((f) => f !== '' && existsSync(resolve(ROOT, f)))
}

/** Runs the semgrep on the PATH from the repository's root, its output kept whole. @type {Runner} */
function runSemgrep(args) {
  return spawnSync('semgrep', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', SEMGREP_SEND_METRICS: 'off', SEMGREP_ENABLE_VERSION_CHECK: '0' }
  })
}

/** The last few non-empty lines of a run's error output, each cut to 200 characters. @param {Run} r */
function tail(r, n = 3) {
  const lines = `${r.stderr ?? ''}`.split(/\r?\n/).filter((l) => l.trim() !== '')
  return lines.slice(-n).map((l) => `  ${l.trim().slice(0, 200)}`)
}

/** Whether Semgrep's output says the rules could not be fetched from the registry. @param {string} text */
const downloadFailed = (text) => /_download_config|download(ing)? (the )?config|host='semgrep\.dev'|semgrep\.dev\/c\//i.test(text)

/**
 * @typedef {{ path?: string, start?: { line?: number }, check_id?: string, extra?: { severity?: string, message?: string } }} Finding
 * @typedef {{ path?: string, type?: unknown, level?: string, message?: string, spans?: { start?: { line?: number } }[] }} SemgrepError
 * @typedef {{ version?: string, results?: Finding[], errors?: SemgrepError[], paths?: { scanned?: string[] } }} Report
 */

/** How many files were scanned in each place, the folders in TARGETS' order, then the root, e.g. "src 966, scripts 19, tools 7, root 5". @param {string[]} scanned */
export function where(scanned) {
  /** @type {Map<string, number>} */
  const counts = new Map([...TARGETS, 'root'].map((t) => [t, 0]))
  for (const file of scanned) counts.set(place(file), (counts.get(place(file)) ?? 0) + 1)
  return [...counts].map(([top, n]) => `${top} ${n}`).join(', ')
}

/** How many of the files in scope Semgrep's report leaves out to list by name before "and N more". */
const LISTED = 20

/**
 * A line Semgrep may skip without a gap in the scan (P1.16o): one that re-exports a module's types, `export type * from
 * '…'` (TypeScript 5.0), which Semgrep 1.186.0's parser can't read and which holds no code to analyse.
 */
export const REEXPORT = /^\s*export type \* from /

/** A file's lines, read from the repository's root. @type {Reader} */
function readLines(path) {
  try {
    return readFileSync(resolve(ROOT, path), 'utf8').split(/\r?\n/)
  } catch {
    return null
  }
}

/**
 * Reads Semgrep's report and decides: 0 nothing found, 1 a finding or a file not scanned, 2 it can't say.
 * @param {Run} r the scan's run
 * @param {string[]} expected the files in scope (inScope), each of which Semgrep must have scanned
 * @param {Reader} [read] how a partly parsed file's skipped lines are read, to tell a type re-export from code
 * @returns {{ code: 0 | 1 | 2, lines: string[] }}
 */
export function judge(r, expected, read = readLines) {
  const out = `${r.stdout ?? ''}`.trim()
  /** @type {Report | null} */
  let report = null
  try {
    report = out === '' ? null : JSON.parse(out)
  } catch {
    report = null
  }
  if (r.signal) return { code: 2, lines: [`Semgrep: stopped by ${r.signal} before it finished, so nothing is judged; this is not a pass.`, ...tail(r)] }
  if (!report || !Array.isArray(report.results)) {
    if (downloadFailed(`${r.stderr ?? ''}\n${out}`)) {
      return {
        code: 2,
        lines: [`Semgrep: the rules (${PACKS.join(', ')}) could not be downloaded from semgrep.dev, so nothing was scanned; this is not a pass. The scan needs the network.`, ...tail(r)]
      }
    }
    return { code: 2, lines: [`Semgrep: no report (exit ${r.status}), so nothing was scanned; this is not a pass.`, ...tail(r)] }
  }
  const errors = Array.isArray(report.errors) ? report.errors : []
  /** A partly parsed file: its type is ['PartialParsing', [spans]]. @param {SemgrepError} e */
  const partial = (e) => Array.isArray(e.type) && e.type[0] === 'PartialParsing'
  const fatal = errors.filter((e) => !e.path && e.level === 'error')
  if (fatal.length > 0 || (r.status !== 0 && r.status !== 1)) {
    const text = fatal.map((e) => `  ${`${e.message ?? e.type}`.split('\n')[0].slice(0, 200)}`)
    const download = downloadFailed(fatal.map((e) => `${e.message ?? ''}`).join('\n'))
    const first = download
      ? `Semgrep: the rules (${PACKS.join(', ')}) could not be downloaded from semgrep.dev, so nothing was scanned; this is not a pass. The scan needs the network.`
      : `Semgrep: it reported an error of its own (exit ${r.status}), so the scan is not judged; this is not a pass.`
    return { code: 2, lines: [first, ...text, ...(text.length ? [] : tail(r))] }
  }
  const findings = report.results.map((f) => {
    // The first sentence of the message's first line: the registry's messages run on for a paragraph.
    const message = `${f.extra?.message ?? ''}`.split('\n')[0].trim().split(/(?<=\.)\s/)[0]
    return `  ${f.path}:${f.start?.line}  ${f.check_id}  ${f.extra?.severity ?? '?'}  ${message}`
  })
  // A file Semgrep could not parse at all (it scanned none of it), or one a rule timed out on or another error stopped
  // (that rule did not scan it): either is a gap in the scan, so it fails.
  const unparsed = errors
    .filter((e) => e.path && !partial(e))
    .map((e) => {
      const type = `${Array.isArray(e.type) ? e.type[0] : e.type}`
      const why = `${e.message ?? ''}`.split('\n')[0].trim().replace(/:$/, '').slice(0, 160)
      return /syntax|lexical|parse/i.test(type) ? `  ${e.path}: not scanned, Semgrep could not parse it (${type})` : `  ${e.path}: not scanned in full (${type}: ${why})`
    })
  // A file parsed but for some lines (P1.16o): listed, and not failing, only where each line Semgrep skipped, read from
  // the file, re-exports types; any other line it skipped went unscanned, so it is a gap, named with its line.
  /** @type {string[]} */
  const partly = []
  /** @type {string[]} */
  const skipped = []
  for (const e of errors.filter(partial)) {
    const path = slashed(`${e.path}`)
    /** @type {{ start?: { line?: number }, end?: { line?: number } }[]} */
    const spans = Array.isArray(e.type) && Array.isArray(e.type[1]) ? e.type[1] : (e.spans ?? [])
    /** @type {Set<number>} */
    const numbers = new Set()
    for (const span of spans) {
      const first = Number(span.start?.line)
      const last = Math.min(Number(span.end?.line ?? first), first + 1000)
      for (let n = first; Number.isInteger(n) && n > 0 && n <= last; n += 1) numbers.add(n)
    }
    const lines = [...numbers].sort((a, b) => a - b)
    const text = read(path)
    if (lines.length === 0) {
      skipped.push(`  ${path}: not scanned in full, Semgrep could not parse part of it and did not say which lines`)
    } else if (!text) {
      skipped.push(`  ${path}:${lines.join(', ')}: not scanned, Semgrep could not parse the line${lines.length === 1 ? '' : 's'}, and the file could not be read to check ${lines.length === 1 ? 'it' : 'them'}`)
    } else {
      const code = lines.filter((n) => !REEXPORT.test(text[n - 1] ?? ''))
      if (code.length === 0) partly.push(`  ${path}: scanned but for line${lines.length === 1 ? '' : 's'} ${lines.join(', ')}, which Semgrep could not parse`)
      for (const n of code) skipped.push(`  ${path}:${n}: not scanned, Semgrep could not parse the line, which is not an \`export type * from\` re-export`)
    }
  }
  const scanned = Array.isArray(report.paths?.scanned) ? report.paths.scanned : []
  const lines = [`Semgrep CE ${report.version ?? VERSION} (${PACKS.join(', ')}): ${scanned.length} files scanned (${where(scanned)}).`]
  // The scope (P1.16n): a place with files in scope and none scanned means the scan was not set up as meant (an
  // ignore file, an --exclude, the wrong folder), so nothing is judged; a file in scope not scanned is a gap.
  if (!Array.isArray(expected) || expected.length === 0) {
    return { code: 2, lines: [...lines, `Semgrep: no list of the files in its scope to check the report against, so the scan is not judged; this is not a pass.`] }
  }
  const done = new Set(scanned.map(slashed))
  const empty = [...TARGETS, 'root'].filter((t) => expected.some((f) => place(f) === t) && ![...done].some((f) => place(f) === t))
  if (empty.length > 0) {
    const names = empty.map((t) => (t === 'root' ? 'the root' : `${t}/`))
    const named = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
    return {
      code: 2,
      lines: [...lines, `Semgrep: it scanned no file in ${named}, where git lists files in its scope, so the scan is not judged; this is not a pass. Look for a .semgrepignore pattern or an --exclude.`]
    }
  }
  // A file Semgrep could not parse is listed once, with that reason, whether or not its report counts it as scanned.
  const reported = new Set(errors.filter((e) => e.path && !partial(e)).map((e) => slashed(`${e.path}`)))
  const left = expected.filter((f) => !done.has(f) && !reported.has(f))
  const missed = [
    ...left.slice(0, LISTED).map((f) => `  ${f}: not scanned, though it is in the scan's scope (an ignore pattern, its size or its extension)`),
    ...(left.length > LISTED ? [`  and ${left.length - LISTED} more`] : [])
  ]
  if (partly.length > 0) lines.push(`Semgrep: ${partly.length} file${partly.length === 1 ? '' : 's'} parsed in part (not failing):`, ...partly)
  if (findings.length > 0) lines.push(`Semgrep: ${findings.length} finding${findings.length === 1 ? '' : 's'}:`, ...findings)
  const gaps = left.length + unparsed.length + skipped.length
  if (gaps > 0) lines.push(`Semgrep: ${gaps} gap${gaps === 1 ? '' : 's'} in the scan, a file in its scope it did not scan or could not parse, or a rule that did not finish on one:`, ...missed, ...unparsed, ...skipped)
  if (findings.length > 0 || gaps > 0) {
    lines.push('Semgrep: fix each, or, where a finding is reviewed and wrong for this code, put the reason and `// nosemgrep: <rule>` on the line before it.')
    return { code: 1, lines }
  }
  lines.push('Semgrep: no findings.')
  return { code: 0, lines }
}

/**
 * Checks Semgrep's version, lists the files in scope with git, then scans and judges. Nothing is scanned unless Semgrep
 * is the pinned version and git lists the files.
 * @param {Runner} [runner]
 * @param {Lister} [list]
 * @param {Reader} [read]
 * @returns {{ code: 0 | 1 | 2, lines: string[] }}
 */
export function scan(runner = runSemgrep, list = gitFiles, read = readLines) {
  const v = runner(['--version'])
  if (v.error?.code === 'ENOENT') return { code: 2, lines: ['Semgrep: semgrep is not on the PATH, so nothing was scanned; this is not a pass.', INSTALL] }
  if (v.error) return { code: 2, lines: [`Semgrep: semgrep could not run (${v.error.message}), so nothing was scanned; this is not a pass.`, INSTALL] }
  const found = /(\d+\.\d+\.\d+)/.exec(`${v.stdout ?? ''}`)?.[1]
  if (v.status !== 0 || found !== VERSION) {
    const what = found ? `Semgrep ${found} is on the PATH` : `semgrep --version gave no version (exit ${v.status})`
    return { code: 2, lines: [`Semgrep: ${what}; the checks run ${VERSION}, so nothing was scanned; this is not a pass.`, INSTALL] }
  }
  const listed = list()
  if (!listed) return { code: 2, lines: ['Semgrep: git could not list the files in its scope, so nothing was scanned; this is not a pass.'] }
  const expected = inScope(listed)
  if (expected.length === 0) {
    return { code: 2, lines: [`Semgrep: git lists no JavaScript or TypeScript file under ${TARGETS.join(', ')} or at the root, so nothing was scanned; this is not a pass.`] }
  }
  return judge(runner([...ARGS, ...targetsFor(expected)]), expected, read)
}

function main() {
  if (process.argv.length > 2) {
    console.error(`Usage: npm run semgrep   (it takes no arguments: ${process.argv.slice(2).join(' ')})`)
    process.exit(2)
  }
  try {
    const { code, lines } = scan()
    for (const line of lines) console.log(line)
    process.exit(code)
  } catch (e) {
    // An error the script did not expect must not read as a pass, nor as a finding.
    console.log(`Semgrep: can't judge, so it fails: an error it did not expect (${e instanceof Error ? (e.stack ?? e.message) : String(e)})`)
    process.exit(2)
  }
}

/** Whether Node runs this file itself, by any path to it (as gate.mjs and audit-gate.mjs tell). */
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) main()
