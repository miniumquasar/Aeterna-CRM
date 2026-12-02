#!/usr/bin/env node
/**
 * The audit gate (docs/06_Plan.md P1.10b, OD-122 (b); docs/04_TRD.md §2.7). Runs `npm audit --json`
 * and fails on any high or critical advisory that is not on the list of assessed advisories,
 * docs/audit-exceptions.json, for the package npm reports it on. A new advisory, on a listed package
 * or any other, still stops the run; the level is fixed at high, as both audit steps of build.yml have it.
 *
 *   node scripts/audit-gate.mjs                       the whole tree
 *   node scripts/audit-gate.mjs --omit=dev            the shipped dependencies alone
 *   node scripts/audit-gate.mjs --exceptions <file>   another list (with either of the above)
 *
 * Exits 0 when every high or critical advisory is listed, printing the excepted ones; 1 when one is
 * not, printing its package, severity, GHSA id and title; 2 on a fault, saying why: npm audit could
 * not run, printed no JSON, reported an error (no network, no lockfile) or a report of a shape this
 * script doesn't know, or the list could not be read or holds an entry without an id and a package.
 * Moderate and low advisories never fail it. npm audit's own exit status says only that it found
 * something, so the report is read instead. The list holds advisories assessed as outside the
 * shipped dependencies, so the --omit=dev run excepts none: a listed advisory npm reports there fails
 * as any other would, as the shipped-dependency step never had an exception. Each run names its own
 * scope to npm (--include for the dev, optional and peer dependencies it audits), so NODE_ENV=production
 * or an omit setting in npm's config can't shrink the whole-tree run to the shipped dependencies.
 * It runs by any path to it, a symlinked folder or file included. No dependencies; the decision is
 * exported for tests/tools/audit-gate.test.ts.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_EXCEPTIONS = 'docs/audit-exceptions.json'
/** npm's severities, lowest first; high and critical fail the gate. */
export const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical']
const FAILING = new Set(['high', 'critical'])
const GHSA = /^GHSA(-[a-z0-9]{4}){3}$/
const GHSA_IN_URL = /\/advisories\/(GHSA(?:-[a-z0-9]{4}){3})\/?$/

/** A fault: the gate can't decide, so it exits 2 rather than pass. */
export class Fault extends Error {}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The GHSA id in an advisory's url (https://github.com/advisories/GHSA-…), or null. */
export function ghsaId(url) {
  const m = typeof url === 'string' ? GHSA_IN_URL.exec(url) : null
  return m ? m[1] : null
}

/** The list of assessed advisories, from the text of docs/audit-exceptions.json. Throws a Fault. */
export function parseExceptions(text) {
  let json
  try {
    json = JSON.parse(text)
  } catch (e) {
    throw new Fault(`the list is not JSON (${e.message})`)
  }
  const entries = isObject(json) ? json.advisories : undefined
  if (!Array.isArray(entries)) throw new Fault('the list has no "advisories" array')
  entries.forEach((entry, i) => {
    const ok = isObject(entry) && typeof entry.id === 'string' && GHSA.test(entry.id) && typeof entry.package === 'string' && entry.package !== ''
    if (!ok) throw new Fault(`the list's entry ${i + 1} has no GHSA id and package (${JSON.stringify(entry)})`)
  })
  return entries
}

/**
 * Every advisory in an `npm audit --json` report (npm 7 and later, auditReportVersion 2), once per
 * package: the objects in each vulnerability's `via`. A string there names another vulnerable
 * package, whose own advisories are read in turn; it adds none of its own. Throws a Fault on an
 * error report or a shape this script doesn't know.
 */
export function readAdvisories(report) {
  if (!isObject(report)) throw new Fault('npm audit printed no JSON object')
  if ('error' in report) {
    const e = isObject(report.error) ? report.error : {}
    const why = [report.message, e.code, e.summary].filter((s) => typeof s === 'string' && s !== '').join('; ')
    throw new Fault(`npm audit reported an error: ${why || JSON.stringify(report.error)}`)
  }
  if (report.auditReportVersion !== 2 || !isObject(report.vulnerabilities)) {
    throw new Fault('npm audit printed a report this script does not know (expected auditReportVersion 2 and a "vulnerabilities" object)')
  }
  const vulnerabilities = report.vulnerabilities
  const advisories = new Map()
  const read = new Set()
  const queue = Object.keys(vulnerabilities)
  while (queue.length > 0) {
    const name = queue.shift()
    if (read.has(name)) continue
    read.add(name)
    const vulnerability = vulnerabilities[name]
    if (!isObject(vulnerability) || !Array.isArray(vulnerability.via)) throw new Fault(`the report's entry for ${name} has no "via" list`)
    for (const via of vulnerability.via) {
      if (typeof via === 'string') {
        if (!isObject(vulnerabilities[via])) throw new Fault(`the report's entry for ${name} names ${via}, which the report does not list`)
        queue.push(via)
        continue
      }
      if (!isObject(via) || !SEVERITIES.includes(via.severity)) throw new Fault(`the report's entry for ${name} holds an advisory of no known severity (${JSON.stringify(via)})`)
      const pkg = typeof via.name === 'string' && via.name !== '' ? via.name : name
      const id = ghsaId(via.url) ?? `no GHSA id (${via.url ?? via.source ?? 'no url'})`
      const title = typeof via.title === 'string' ? via.title.trim() : ''
      advisories.set(`${pkg}\0${id}`, { package: pkg, id, severity: via.severity, title })
    }
  }
  return [...advisories.values()]
}

/**
 * The gate's decision on a parsed report and list. `failing`: high or critical advisories not listed
 * for their package. `excepted`: reported advisories that are listed. `unreported`: list entries npm
 * did not report. `ignored`: moderate, low and info advisories not listed. With `omitDev` (a report of
 * the shipped dependencies alone) nothing is excepted, since the list holds advisories assessed as not
 * shipped: a listed one npm reports there is failing, marked `listed: true`, if high or critical, and
 * ignored if not. Throws a Fault.
 */
export function decide(report, exceptions, { omitDev = false } = {}) {
  const listed = new Set(exceptions.map((e) => `${e.package}\0${e.id}`))
  const failing = []
  const excepted = []
  const ignored = []
  const seen = new Set()
  for (const advisory of readAdvisories(report)) {
    const key = `${advisory.package}\0${advisory.id}`
    seen.add(key)
    if (listed.has(key) && !omitDev) excepted.push(advisory)
    else if (FAILING.has(advisory.severity)) failing.push(listed.has(key) ? { ...advisory, listed: true } : advisory)
    else ignored.push(advisory)
  }
  const unreported = exceptions.filter((e) => !seen.has(`${e.package}\0${e.id}`))
  return { failing, excepted, unreported, ignored }
}

/** Reads the command line: --omit=dev and --exceptions <file>. Throws a Fault on anything else. */
export function parseArgs(argv) {
  const options = { omitDev: false, exceptions: DEFAULT_EXCEPTIONS }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--omit=dev') options.omitDev = true
    else if (arg === '--exceptions' && argv[i + 1]) options.exceptions = argv[(i += 1)]
    else if (arg.startsWith('--exceptions=') && arg.length > '--exceptions='.length) options.exceptions = arg.slice('--exceptions='.length)
    else throw new Fault(`unknown argument ${arg} (usage: node scripts/audit-gate.mjs [--omit=dev] [--exceptions <file>])`)
  }
  return options
}

const line = (a) => `  ${a.package}  ${a.severity}  ${a.id}  ${a.title}`

/**
 * npm's arguments for each run. Each names its scope, since npm leaves out the dev dependencies by
 * itself under NODE_ENV=production or an omit setting in its config (an --include beats an --omit).
 */
export function auditArgs(omitDev) {
  return ['audit', '--json', ...(omitDev ? ['--omit=dev'] : ['--include=dev']), '--include=optional', '--include=peer']
}

function runAudit(omitDev) {
  const args = auditArgs(omitDev)
  // npm is npm.cmd on Windows, which only a shell can start; the arguments are fixed.
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === 'win32'
  })
  if (r.error) throw new Fault(`npm audit could not run (${r.error.message})`)
  const out = (r.stdout ?? '').trim()
  if (out === '') throw new Fault(`npm audit printed no report (exit ${r.status}${r.stderr ? `: ${r.stderr.trim().split('\n').pop()}` : ''})`)
  try {
    return JSON.parse(out)
  } catch {
    throw new Fault(`npm audit printed something that is not JSON (exit ${r.status}): ${out.slice(0, 200)}`)
  }
}

function main() {
  const scope = process.argv.includes('--omit=dev') ? 'the shipped dependencies (npm audit --omit=dev)' : 'the whole tree (npm audit)'
  try {
    const options = parseArgs(process.argv.slice(2))
    let text
    try {
      text = readFileSync(resolve(ROOT, options.exceptions), 'utf8')
    } catch (e) {
      throw new Fault(`the list ${options.exceptions} could not be read (${e.message})`)
    }
    const exceptions = parseExceptions(text)
    const { failing, excepted, unreported, ignored } = decide(runAudit(options.omitDev), exceptions, { omitDev: options.omitDev })
    console.log(`Audit gate, ${scope}; list ${options.exceptions} (${exceptions.length} assessed).`)
    if (excepted.length) console.log(`Excepted, assessed in docs/04_TRD.md §2.7 (${excepted.length}):\n${excepted.map(line).join('\n')}`)
    if (unreported.length && options.omitDev) {
      console.log(`${unreported.length} listed advisor${unreported.length === 1 ? 'y is' : 'ies are'} not in this report; the whole-tree run says which the list can lose.`)
    } else if (unreported.length) {
      console.log(`Listed, and npm no longer reports them; the list can lose them (${unreported.length}):\n${unreported.map(line).join('\n')}`)
    }
    if (ignored.length) console.log(`Moderate or low and not excepted, so never failing the gate: ${ignored.length}.`)
    const unlisted = failing.filter((a) => !a.listed)
    const shipped = failing.filter((a) => a.listed)
    if (unlisted.length) {
      console.error(`Audit gate: ${unlisted.length} high or critical advisor${unlisted.length === 1 ? 'y is' : 'ies are'} not on the list:\n${unlisted.map(line).join('\n')}`)
      console.error('Upgrade past each one, or assess it in docs/04_TRD.md §2.7 and add it to the list; never lower the audit level.')
    }
    if (shipped.length) {
      const n = shipped.length === 1 ? 'y is' : 'ies are'
      console.error(`Audit gate: ${shipped.length} listed advisor${n} in the shipped dependencies, where the list excepts none:\n${shipped.map(line).join('\n')}`)
      console.error('Each was assessed as not shipped (docs/04_TRD.md §2.7); upgrade past it, or assess it again for the shipped app.')
    }
    if (failing.length) process.exit(1)
    console.log('Audit gate: no high or critical advisory outside the list.')
  } catch (e) {
    if (!(e instanceof Fault)) throw e
    console.error(`Audit gate: can't decide, so it fails: ${e.message}`)
    process.exit(2)
  }
}

/**
 * Whether Node runs this file itself, by any path to it. Node gives import.meta.url as the file's real
 * path, so a run through a symlinked folder or file (macOS's /tmp, a linked workspace, a Windows
 * junction) is told apart from an import by both real paths, never by the path as typed.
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
