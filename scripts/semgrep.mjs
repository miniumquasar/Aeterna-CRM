#!/usr/bin/env node
/**
 * Static analysis with Semgrep CE (docs/06_Plan.md P1.16i; OD-124, changed by the owner on 6 Dec 2026 to
 * Semgrep in place of CodeQL; docs/04_TRD.md §12.8). Runs Semgrep CE, at the version pinned below, with
 * the registry's JavaScript and TypeScript rule packs over the shipped app (src), the build, release and
 * check scripts (scripts) and the vendor's own tools (tools), and reads its JSON report.
 *
 *   npm run semgrep    (node scripts/semgrep.mjs; npm run gate -- --full runs it too, P1.16l)
 *
 * Left out: tests/ and e2e/ (test code, never shipped, with made-up data and inputs that are wrong on
 * purpose), recovered-from-claude-chat/ (a record, never built), node_modules/ (third-party code, which
 * the audit gate covers), the build's output and build/ (icons and installer settings). Semgrep skips
 * what git ignores. The rules are downloaded from semgrep.dev at each run and never copied
 * into this repository: their licence, the Semgrep Rules License v1.0, doesn't allow it.
 *
 * Exits 0 when Semgrep finds nothing, printing its version, the packs and how many files it scanned
 * where; 1 when it finds something, one line for each finding (file and line, the rule, its severity and
 * the first sentence of its message), or when the scan has a gap: a file it could not parse at all, which
 * it then did not scan, or a rule that did not finish on a file (it timed out); 2 when it can't scan,
 * saying why, with no pass: Semgrep is not on the PATH, is another version, gave no report (the rules
 * could not be downloaded from semgrep.dev has a line of its own) or reported an error of its own. A file Semgrep parsed but for some lines is listed with those lines and doesn't
 * fail it. An error the script did not expect is a fault too. No dependencies; the reading is
 * exported for tests/tools/semgrep.test.ts, which tries it with a stand-in for Semgrep.
 */
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** The Semgrep CE release the checks run (18 Nov 2026). Change it here only, with the reason in docs/04_TRD.md §12.8. */
export const VERSION = '1.186.0'
/** The registry's rule packs. */
export const PACKS = ['p/javascript', 'p/typescript']
/** What Semgrep scans, from the repository's root. */
export const TARGETS = ['src', 'scripts', 'tools']
/**
 * Semgrep's arguments before the targets: no metrics sent, no version check, 30 seconds for a rule on a file (not
 * Semgrep's 5: on a busy machine two rules timed out on src/main/db/schema.generated.ts, 7 Dec 2026), findings fail,
 * a JSON report.
 */
export const ARGS = ['scan', ...PACKS.flatMap((p) => ['--config', p]), '--metrics=off', '--disable-version-check', '--timeout', '30', '--error', '--json']
export const INSTALL = `Install Semgrep CE ${VERSION}: python -m pip install semgrep==${VERSION} (or pipx install semgrep==${VERSION})`

/**
 * One run of Semgrep, as spawnSync gives it.
 * @typedef {{ status: number | null, stdout?: string | null, stderr?: string | null, error?: (Error & { code?: string }) | undefined, signal?: string | null }} Run
 * @typedef {(args: string[]) => Run} Runner
 */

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

/** How many files were scanned under each target, in TARGETS' order, e.g. "src 966, scripts 19, tools 7". @param {string[]} scanned */
export function where(scanned) {
  /** @type {Map<string, number>} */
  const counts = new Map(TARGETS.map((t) => [t, 0]))
  for (const file of scanned) {
    const top = file.replace(/\\/g, '/').split('/')[0]
    counts.set(top, (counts.get(top) ?? 0) + 1)
  }
  return [...counts].map(([top, n]) => `${top} ${n}`).join(', ')
}

/**
 * Reads Semgrep's report and decides: 0 nothing found, 1 a finding or a file not scanned, 2 it can't say.
 * @param {Run} r the scan's run
 * @returns {{ code: 0 | 1 | 2, lines: string[] }}
 */
export function judge(r) {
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
  const partly = errors.filter(partial).map((e) => {
    const spans = Array.isArray(e.type) && Array.isArray(e.type[1]) ? e.type[1] : (e.spans ?? [])
    const lines = [...new Set(spans.map((/** @type {{ start?: { line?: number } }} */ s) => s.start?.line))]
    return `  ${e.path}: scanned but for line${lines.length === 1 ? '' : 's'} ${lines.join(', ')}, which Semgrep could not parse`
  })
  const scanned = report.paths?.scanned ?? []
  const lines = [`Semgrep CE ${report.version ?? VERSION} (${PACKS.join(', ')}): ${scanned.length} files scanned (${where(scanned)}).`]
  if (partly.length > 0) lines.push(`Semgrep: ${partly.length} file${partly.length === 1 ? '' : 's'} parsed in part (not failing):`, ...partly)
  if (findings.length > 0) lines.push(`Semgrep: ${findings.length} finding${findings.length === 1 ? '' : 's'}:`, ...findings)
  if (unparsed.length > 0) lines.push(`Semgrep: ${unparsed.length} gap${unparsed.length === 1 ? '' : 's'} in the scan, a file it could not parse or a rule that did not finish on one:`, ...unparsed)
  if (findings.length > 0 || unparsed.length > 0) {
    lines.push('Semgrep: fix each, or, where a finding is reviewed and wrong for this code, put the reason and `// nosemgrep: <rule>` on the line before it.')
    return { code: 1, lines }
  }
  lines.push('Semgrep: no findings.')
  return { code: 0, lines }
}

/**
 * Checks Semgrep's version, then scans and judges. Nothing is scanned unless Semgrep is the pinned version.
 * @param {Runner} [runner]
 * @returns {{ code: 0 | 1 | 2, lines: string[] }}
 */
export function scan(runner = runSemgrep) {
  const v = runner(['--version'])
  if (v.error?.code === 'ENOENT') return { code: 2, lines: ['Semgrep: semgrep is not on the PATH, so nothing was scanned; this is not a pass.', INSTALL] }
  if (v.error) return { code: 2, lines: [`Semgrep: semgrep could not run (${v.error.message}), so nothing was scanned; this is not a pass.`, INSTALL] }
  const found = /(\d+\.\d+\.\d+)/.exec(`${v.stdout ?? ''}`)?.[1]
  if (v.status !== 0 || found !== VERSION) {
    const what = found ? `Semgrep ${found} is on the PATH` : `semgrep --version gave no version (exit ${v.status})`
    return { code: 2, lines: [`Semgrep: ${what}; the checks run ${VERSION}, so nothing was scanned; this is not a pass.`, INSTALL] }
  }
  return judge(runner([...ARGS, ...TARGETS]))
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
