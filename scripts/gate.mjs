#!/usr/bin/env node
/**
 * The quiet gate (docs/06_Plan.md P1.16h): runs a task's checks and prints one line for each
 * (name, pass or fail, seconds). Only a failing check prints its output, cut to the failing lines.
 *
 *   npm run gate             typecheck, lint (cached) and the tests related to the changed files
 *   npm run gate -- --full   the two dependency audits and the secret scan over every tracked file,
 *                            as build.yml's checks job runs them (P1.16m; docs/04_TRD.md §2.7,
 *                            §9.15), then typecheck, lint, the full test run (held to the coverage
 *                            floors in vitest.config.ts, P4.3a), the app build and, straight after
 *                            it, the renderer's size budget (npm run budget, P4.28g), then
 *                            Semgrep's scan of the app, the scripts and the tools (npm run semgrep,
 *                            P1.16l; docs/04_TRD.md §12.8): a branch's merge
 *
 * "Changed" means different from the integration branch: committed on this branch, changed in the
 * working tree, or new and untracked. GATE_BASE names another branch or commit to compare with.
 * The exit code is 1 when any check fails. Type-checking is incremental (tsconfig.*.json keep their
 * build info under node_modules/.cache) and so is the lint cache, so neither is tracked by git.
 * tests/tools/gate.test.ts holds which checks run, in what order, the audits' and the secret scan's commands equal
 * to build.yml's, and what a failing audit, secret scan, budget or Semgrep scan prints.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** @typedef {{ name: string, cut: (lines: string[]) => string[], commands: string[][] }} Check */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INTEGRATION = 'claude/aeterna-crm-build'
const MAX_LINES = 150
/** What `npm run budget` runs, as Node's arguments (package.json's `budget` script is `node` and these). */
export const BUDGET = ['scripts/release/bundle-budget.mjs']
/** What `npm run semgrep` runs, as Node's arguments (package.json's `semgrep` script is `node` and these). */
export const SEMGREP = ['scripts/semgrep.mjs']
/**
 * What build.yml's checks job runs, each step `node` and these (P1.16m): the audit gate over the shipped dependencies
 * and over the whole tree (P1.10b, P1.10c, P1.12), and the secret scan over every tracked file (P1.4).
 */
export const AUDIT_SHIPPED = ['scripts/audit-gate.mjs', '--omit=dev']
export const AUDIT_WHOLE_TREE = ['scripts/audit-gate.mjs']
export const SECRET_SCAN_ALL = ['scripts/secret-scan.mjs', '--all']

/** A tool's path inside node_modules. @param {string} path */
const bin = (path) => resolve(ROOT, 'node_modules', path)
const TSC = bin('typescript/bin/tsc')
const ESLINT = bin('eslint/bin/eslint.js')
const VITEST = ['scripts/electron-node.mjs', 'node_modules/vitest/vitest.mjs']

/**
 * Runs one command and returns its exit status and its output, colours removed.
 * @param {string[]} args
 * @returns {{ ok: boolean, lines: string[] }}
 */
function run(args) {
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: '1' }
  })
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`
  // eslint-disable-next-line no-control-regex
  return { ok: r.status === 0, lines: text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').split(/\r?\n/) }
}

/** Runs git in the repository: its output, trimmed, or null when it fails. @param {...string} args */
function git(...args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  return r.status === 0 ? r.stdout.trim() : null
}

/** Source files that differ from the integration branch and still exist. */
function changedFiles() {
  const candidates = [process.env.GATE_BASE, `origin/${INTEGRATION}`, INTEGRATION].filter(Boolean)
  const base = candidates.find((ref) => git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`) !== null)
  if (!base) return { base: null, files: [] }
  const from = git('merge-base', base, 'HEAD') ?? base
  const listed = [git('diff', '--name-only', from), git('ls-files', '--others', '--exclude-standard')]
  const files = [...new Set(listed.flatMap((out) => (out ? out.split('\n') : [])))]
    .filter((f) => /\.(ts|tsx|mts|mjs|js|jsx)$/.test(f) && existsSync(resolve(ROOT, f)))
  return { base, files }
}

/**
 * A script's own lines for what failed and what to do: each line `heading` matches with the two-space item lines straight
 * under it, and each line `advice` matches. Other lists it prints (what it excepted or passed) are left out.
 * @param {RegExp} heading
 * @param {RegExp} advice
 * @returns {(lines: string[]) => string[]}
 */
const listedUnder = (heading, advice) => (lines) => {
  let under = false
  return lines.filter((l) => {
    if (/^ {2}\S/.test(l)) return under
    under = heading.test(l)
    return under || advice.test(l)
  })
}

/**
 * A script's lines from the first that `start` matches through the last that `end` matches (to its last line that is
 * not blank when none does), for a script that prints nothing else when it fails. An item line is kept whatever it
 * starts with: a path that starts with a space, or holds a line break, ends no list (P1.16p).
 * @param {RegExp} start
 * @param {RegExp} end
 * @returns {(lines: string[]) => string[]}
 */
const between = (start, end) => (lines) => {
  const first = lines.findIndex((l) => start.test(l))
  if (first === -1) return []
  const last = lines.findLastIndex((l) => end.test(l))
  return lines.slice(first, (last < first ? lines.findLastIndex((l) => l.trim() !== '') : last) + 1)
}

/** The failing lines of each tool's output. @satisfies {Record<string, (lines: string[]) => string[]>} */
const cut = {
  // Each advisory that fails the gate under its heading, or why it can't decide, and what to do; not the ones it excepts.
  audit: listedUnder(/^Audit gate: /, /^(Upgrade past each one|Each was assessed as not shipped)/),
  // Each file it refuses, with the reason, and what to do: all it prints when it fails, whatever the files are named.
  secretScan: between(/^Secret scan: /, /^Remove them from git/),
  typecheck: (lines) => lines.filter((l) => /error TS\d+|^error /.test(l)),
  lint: (lines) => lines.filter((l) => l.trim() !== ''),
  tests: (lines) => {
    const start = lines.findIndex((l) => /Failed (Tests|Suites) \d+|Unhandled (Errors?|Rejection)/.test(l))
    const summary = lines.filter((l) => /^\s*(Test Files|Tests)\s/.test(l))
    if (start === -1) return [...lines.filter((l) => l.trim() !== '').slice(-40)]
    const failures = lines.slice(start).filter((l) => l.trim() !== '' && !/^\s*(Start at|Duration)\s/.test(l))
    return [...failures.filter((l) => !summary.includes(l)), ...summary]
  },
  build: (lines) => {
    const first = lines.findIndex((l) => /error/i.test(l))
    return lines.slice(first === -1 ? -40 : first).filter((l) => l.trim() !== '')
  },
  // The script's own lines for what is over its budget (or why it can't judge), and what to do about it.
  budget: (lines) => lines.filter((l) => /^Bundle budget: |^Make it smaller/.test(l)),
  // The script's own lines (each finding or gap, or why it couldn't scan, and the install line), without the files
  // it parsed in part, which never fail it.
  semgrep: (lines) => lines.filter((l) => /^Semgrep|^Install Semgrep|^ {2}\S/.test(l) && !/parsed in part|: scanned but for line/.test(l))
}

/**
 * The checks the gate runs, in order. With `full`, first the two dependency audits and the secret scan over every
 * tracked file, in build.yml's order (P1.16m): they take seconds and read no build, and a failure among them shows
 * at once, though every check runs whatever fails; the audits need the npm registry, and fail without it. Then, as
 * without `full`, typecheck and lint; then with `full` the whole test run, the app build, the renderer's size budget,
 * which reads the build in out/renderer, so straight after it (docs/04_TRD.md §12.7, P4.28g), and Semgrep's scan,
 * which needs Semgrep CE installed and the network (§12.8, P1.16l); without, the tests related to the changed files.
 * @param {boolean} full
 * @returns {Check[]}
 */
export function checksFor(full) {
  /** @type {Check[]} */
  const checks = []
  if (full) {
    checks.push({ name: 'audit (shipped dependencies)', cut: cut.audit, commands: [AUDIT_SHIPPED] })
    checks.push({ name: 'audit (whole tree)', cut: cut.audit, commands: [AUDIT_WHOLE_TREE] })
    checks.push({ name: 'secret scan (every tracked file)', cut: cut.secretScan, commands: [SECRET_SCAN_ALL] })
  }
  checks.push(
    {
      name: 'typecheck',
      cut: cut.typecheck,
      // The main process and the tests, the renderer, and the JavaScript scripts and e2e driver (P4.16e).
      commands: [[TSC, '--noEmit', '-p', 'tsconfig.node.json'], [TSC, '--noEmit', '-p', 'tsconfig.web.json'], [TSC, '--noEmit', '-p', 'tsconfig.scripts.json']]
    },
    {
      name: 'lint',
      cut: cut.lint,
      commands: [[ESLINT, '.', '--cache', '--cache-location', 'node_modules/.cache/eslint/']]
    }
  )
  if (full) {
    checks.push({ name: 'tests (full, with the coverage floors)', cut: cut.tests, commands: [[...VITEST, 'run', '--coverage']] })
    checks.push({ name: 'build', cut: cut.build, commands: [[bin('electron-vite/bin/electron-vite.js'), 'build']] })
    checks.push({ name: 'bundle budget', cut: cut.budget, commands: [BUDGET] })
    checks.push({ name: 'semgrep', cut: cut.semgrep, commands: [SEMGREP] })
    return checks
  }
  const { base, files } = changedFiles()
  if (!base) {
    checks.push({ name: 'tests (full; no integration branch to compare with)', cut: cut.tests, commands: [[...VITEST, 'run']] })
  } else if (files.length === 0) {
    checks.push({ name: `tests (related; no source file differs from ${base})`, cut: cut.tests, commands: [] })
  } else {
    checks.push({
      name: `tests (related to ${files.length} changed file${files.length === 1 ? '' : 's'})`,
      cut: cut.tests,
      commands: [[...VITEST, 'related', '--run', '--passWithNoTests', ...files]]
    })
  }
  return checks
}

/**
 * Runs each check in turn: one line for each (name, pass or FAIL, seconds), and a failing check's lines under it.
 * @param {Check[]} checks
 * @param {(line: string) => void} [print]
 * @returns {number} how many failed
 */
export function runChecks(checks, print = console.log) {
  let failed = 0
  for (const check of checks) {
    const started = performance.now()
    let ok = true
    /** @type {string[]} */
    let output = []
    for (const command of check.commands) {
      const r = run(command)
      if (!r.ok) {
        ok = false
        const kept = check.cut(r.lines)
        output = output.concat(kept.length > 0 ? kept : r.lines.filter((l) => l.trim() !== '').slice(-40))
      }
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    print(`${ok ? 'pass' : 'FAIL'}  ${check.name}  ${seconds}s`)
    if (!ok) {
      failed++
      for (const line of output.slice(0, MAX_LINES)) print(`    ${line}`)
      if (output.length > MAX_LINES) print(`    … ${output.length - MAX_LINES} more lines; run the check itself to see them`)
    }
  }
  return failed
}

function main() {
  const args = process.argv.slice(2)
  const unknown = args.filter((a) => a !== '--full')
  if (unknown.length > 0) {
    console.error(`Usage: npm run gate [-- --full]   (unknown: ${unknown.join(' ')})`)
    process.exit(2)
  }
  process.exit(runChecks(checksFor(args.includes('--full'))) > 0 ? 1 : 0)
}

/**
 * Whether Node runs this file itself, by any path to it (P4.28i). Node gives import.meta.url as the file's real
 * path, so a run through a symlinked folder or file (macOS's /tmp, a linked workspace, a Windows junction or subst
 * drive) is told apart from an import by both real paths, never by the path as typed, as audit-gate.mjs does.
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
