#!/usr/bin/env node
/**
 * The quiet gate (docs/06_Plan.md P1.16h): runs a task's checks and prints one line for each
 * (name, pass or fail, seconds). Only a failing check prints its output, cut to the failing lines.
 *
 *   npm run gate             typecheck, lint (cached) and the tests related to the changed files
 *   npm run gate -- --full   typecheck, lint, the full test run (held to the coverage floors in
 *                            vitest.config.ts, P4.3a) and the app build (a branch's merge)
 *
 * "Changed" means different from the integration branch: committed on this branch, changed in the
 * working tree, or new and untracked. GATE_BASE names another branch or commit to compare with.
 * The exit code is 1 when any check fails. Type-checking is incremental (tsconfig.*.json keep their
 * build info under node_modules/.cache) and so is the lint cache, so neither is tracked by git.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INTEGRATION = 'claude/aeterna-crm-build'
const MAX_LINES = 150
const FULL = process.argv.slice(2).includes('--full')
const unknown = process.argv.slice(2).filter((a) => a !== '--full')
if (unknown.length > 0) {
  console.error(`Usage: npm run gate [-- --full]   (unknown: ${unknown.join(' ')})`)
  process.exit(2)
}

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

/** The failing lines of each tool's output. @satisfies {Record<string, (lines: string[]) => string[]>} */
const cut = {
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
  }
}

const checks = [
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
]

if (FULL) {
  checks.push({ name: 'tests (full, with the coverage floors)', cut: cut.tests, commands: [[...VITEST, 'run', '--coverage']] })
  checks.push({ name: 'build', cut: cut.build, commands: [[bin('electron-vite/bin/electron-vite.js'), 'build']] })
} else {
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
}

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
  console.log(`${ok ? 'pass' : 'FAIL'}  ${check.name}  ${seconds}s`)
  if (!ok) {
    failed++
    for (const line of output.slice(0, MAX_LINES)) console.log(`    ${line}`)
    if (output.length > MAX_LINES) console.log(`    … ${output.length - MAX_LINES} more lines; run the check itself to see them`)
  }
}

process.exit(failed > 0 ? 1 : 0)
