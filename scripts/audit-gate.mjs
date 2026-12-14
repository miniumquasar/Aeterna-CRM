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
 * not run, was stopped by a signal or exited with a status it never gives for a finished audit,
 * printed no JSON, reported an error (no network, no lockfile) or a report of a shape this script
 * doesn't know (a high or critical vulnerability that reaches no advisory of its severity among
 * them), or the list could not be read or holds an entry without an id, a package and a severity;
 * an error the script did not expect is a fault too. Moderate and low advisories never fail it.
 * A listed advisory npm now rates above the list's severity is no longer excepted, and fails if it
 * is high or critical; an advisory npm prints twice counts at the higher severity it gives.
 * The list holds advisories assessed as outside the shipped dependencies, so the --omit=dev run
 * excepts none: a listed advisory npm reports there fails as any other would, as the
 * shipped-dependency step never had an exception. Each run names its own scope to npm (--include
 * for the dev, optional and peer dependencies it audits), so NODE_ENV=production or an omit setting
 * in npm's config can't shrink the whole-tree run to the shipped dependencies, and gives npm
 * --offline=false, so npm's own offline setting (npm_config_offline, or offline=true in an npmrc)
 * can't make it answer, with no vulnerability, without asking the registry (P1.16q): a registry it
 * can't reach stays a fault. It runs by any path to it, a symlinked folder or file included. No
 * dependencies; the decision is exported for tests/tools/audit-gate.test.ts.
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
const rank = (/** @type {string} */ severity) => SEVERITIES.indexOf(severity)
/** Whether `s` is one of npm's severities. @type {(s: unknown) => s is string} */
const isSeverity = (s) => SEVERITIES.includes(/** @type {string} */ (s))
const GHSA = /^GHSA(-[a-z0-9]{4}){3}$/
const GHSA_IN_URL = /\/advisories\/(GHSA(?:-[a-z0-9]{4}){3})\/?$/

/** A fault: the gate can't decide, so it exits 2 rather than pass. */
export class Fault extends Error {}

/**
 * An advisory as the gate reads it from a report, once per package and id.
 * @typedef {{ package: string, id: string, severity: string, title: string }} Advisory
 */
/**
 * An entry of the list: the fields the gate reads (the others are for the people who assess it).
 * @typedef {{ id: string, package: string, severity: string, title?: string }} Exception
 */
/**
 * A failing advisory: `listed` when the list holds it but the run is of the shipped dependencies,
 * `listedAs` with the list's severity when npm now rates it higher.
 * @typedef {Advisory & { listed?: true, listedAs?: string }} Failing
 */
/**
 * For each vulnerable package: the highest rank of its own advisories, and the packages its strings name.
 * @typedef {{ rank: number, names: string[] }} Reach
 */

/** Whether `v` is a plain object, whose fields JSON gave and are read with care. @type {(v: unknown) => v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The GHSA id in an advisory's url (https://github.com/advisories/GHSA-…), or null.
 * @param {unknown} url
 * @returns {string | null}
 */
export function ghsaId(url) {
  const m = typeof url === 'string' ? GHSA_IN_URL.exec(url) : null
  return m ? m[1] : null
}

/**
 * The list of assessed advisories, from the text of docs/audit-exceptions.json. Throws a Fault.
 * @param {string} text
 * @returns {Exception[]}
 */
export function parseExceptions(text) {
  let json
  try {
    json = JSON.parse(text)
  } catch (e) {
    // JSON.parse throws a SyntaxError.
    throw new Fault(`the list is not JSON (${/** @type {Error} */ (e).message})`)
  }
  const entries = isObject(json) ? json.advisories : undefined
  if (!Array.isArray(entries)) throw new Fault('the list has no "advisories" array')
  entries.forEach((entry, i) => {
    const ok = isObject(entry) && typeof entry.id === 'string' && GHSA.test(entry.id) && typeof entry.package === 'string' && entry.package !== ''
    if (!ok) throw new Fault(`the list's entry ${i + 1} has no GHSA id and package (${JSON.stringify(entry)})`)
    // The severity it was assessed at: npm re-rating it higher takes it off the list until it is assessed again.
    if (!isSeverity(entry.severity)) throw new Fault(`the list's entry ${i + 1} (${entry.id}) has no known severity (${JSON.stringify(entry.severity)})`)
  })
  return entries
}

/**
 * Every advisory in an `npm audit --json` report (npm 7 and later, auditReportVersion 2), once per
 * package and id, at the highest severity npm gives it: the objects in each vulnerability's `via`.
 * A string there names another vulnerable package, whose own advisories are read from its own entry;
 * it adds none of its own. npm rates a vulnerability at the highest severity of its advisories and of
 * the packages its strings name, so a high or critical one must reach, through its strings in turn,
 * an advisory at least as severe; one that doesn't (an empty `via`, or strings that only lead to each
 * other) is a report this script can't trust. Throws a Fault on an error report or a shape this
 * script doesn't know.
 * @param {unknown} report
 * @returns {Advisory[]}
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
  /** @type {Map<string, Advisory>} */
  const advisories = new Map()
  /** @type {Map<string, Reach>} */
  const own = new Map()
  for (const name of Object.keys(vulnerabilities)) {
    const vulnerability = vulnerabilities[name]
    if (!isObject(vulnerability) || !Array.isArray(vulnerability.via)) throw new Fault(`the report's entry for ${name} has no "via" list`)
    if (!isSeverity(vulnerability.severity)) throw new Fault(`the report's entry for ${name} has no known severity (${JSON.stringify(vulnerability.severity)})`)
    /** @type {Reach} */
    const entry = { rank: -1, names: [] }
    own.set(name, entry)
    for (const via of vulnerability.via) {
      if (typeof via === 'string') {
        if (!Object.hasOwn(vulnerabilities, via) || !isObject(vulnerabilities[via])) throw new Fault(`the report's entry for ${name} names ${via}, which the report does not list`)
        entry.names.push(via)
        continue
      }
      if (!isObject(via) || !isSeverity(via.severity)) throw new Fault(`the report's entry for ${name} holds an advisory of no known severity (${JSON.stringify(via)})`)
      const pkg = typeof via.name === 'string' && via.name !== '' ? via.name : name
      const id = ghsaId(via.url) ?? `no GHSA id (${via.url ?? via.source ?? 'no url'})`
      const title = typeof via.title === 'string' ? via.title.trim() : ''
      const key = `${pkg}\0${id}`
      const known = advisories.get(key)
      if (!known || rank(via.severity) > rank(known.severity)) advisories.set(key, { package: pkg, id, severity: via.severity, title })
      entry.rank = Math.max(entry.rank, rank(via.severity))
    }
  }
  // The loop above has checked that every entry is an object with a known severity.
  for (const [name, vulnerability] of Object.entries(/** @type {Record<string, { severity: string }>} */ (vulnerabilities))) {
    if (!FAILING.has(vulnerability.severity)) continue
    let reached = -1
    const seen = new Set([name])
    const next = [name]
    while (next.length > 0) {
      // Every name pushed is a key of the report, and own holds every key.
      const { rank: r, names } = /** @type {Reach} */ (own.get(/** @type {string} */ (next.pop())))
      reached = Math.max(reached, r)
      for (const n of names.filter((n) => !seen.has(n))) {
        seen.add(n)
        next.push(n)
      }
    }
    if (reached < rank(vulnerability.severity)) {
      const found = reached < 0 ? 'no advisory' : `only ${SEVERITIES[reached]} ones`
      throw new Fault(`the report's entry for ${name} is ${vulnerability.severity}, but its "via" reaches ${found}, so the report can't be trusted`)
    }
  }
  return [...advisories.values()]
}

/**
 * The gate's decision on a parsed report and list. `failing`: high or critical advisories not listed
 * for their package. `excepted`: reported advisories that are listed. `unreported`: list entries npm
 * did not report. `ignored`: moderate, low and info advisories not excepted. A listed advisory npm
 * now rates above the severity it was assessed at is excepted no longer: it is failing, marked
 * `listedAs` with the list's severity, if high or critical, and ignored if not. With `omitDev` (a
 * report of the shipped dependencies alone) nothing is excepted, since the list holds advisories
 * assessed as not shipped: a listed one npm reports there is failing, marked `listed: true`, if
 * high or critical, and ignored if not. Throws a Fault.
 * @param {unknown} report
 * @param {Exception[]} exceptions
 * @param {{ omitDev?: boolean }} [options]
 */
export function decide(report, exceptions, { omitDev = false } = {}) {
  const listed = new Map(exceptions.map((e) => [`${e.package}\0${e.id}`, e]))
  /** @type {Failing[]} */
  const failing = []
  /** @type {Advisory[]} */
  const excepted = []
  /** @type {Advisory[]} */
  const ignored = []
  const seen = new Set()
  for (const advisory of readAdvisories(report)) {
    const key = `${advisory.package}\0${advisory.id}`
    seen.add(key)
    const entry = listed.get(key)
    const raised = entry !== undefined && rank(advisory.severity) > rank(entry.severity)
    if (entry && !omitDev && !raised) excepted.push(advisory)
    else if (!FAILING.has(advisory.severity)) ignored.push(advisory)
    else if (!entry) failing.push(advisory)
    else failing.push(omitDev ? { ...advisory, listed: true } : { ...advisory, listedAs: entry.severity })
  }
  const unreported = exceptions.filter((e) => !seen.has(`${e.package}\0${e.id}`))
  return { failing, excepted, unreported, ignored }
}

/**
 * Reads the command line: --omit=dev and --exceptions <file>. Throws a Fault on anything else.
 * @param {string[]} argv
 */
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

const line = (/** @type {Advisory | Exception} */ a) => `  ${a.package}  ${a.severity}  ${a.id}  ${a.title}`

/**
 * npm's arguments for each run. Each names its scope, since npm leaves out the dev dependencies by
 * itself under NODE_ENV=production or an omit setting in its config (an --include beats an --omit).
 * Each turns npm's offline setting off (P1.16q): with it on, npm audit asks no registry and prints a
 * well-formed report with no vulnerability, exit 0, which would pass the gate unseen.
 * @param {boolean} omitDev
 */
export function auditArgs(omitDev) {
  return ['audit', '--json', ...(omitDev ? ['--omit=dev'] : ['--include=dev']), '--include=optional', '--include=peer', '--offline=false']
}

/**
 * Runs npm audit and returns its report as parsed JSON, for decide() to read. Throws a Fault.
 * @param {boolean} omitDev
 * @returns {unknown}
 */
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
  const stderr = r.stderr ? `: ${r.stderr.trim().split('\n').pop()}` : ''
  // npm audit exits 0 when it finds nothing and 1 when it finds anything (or when the audit endpoint
  // answers with an error report), so its status can't say which, and the report decides. A signal,
  // or any other status, means npm was killed, crashed or failed on an error of its own (it exits
  // with the error's number), perhaps after printing a whole report: never a finished audit. No
  // output at all is a fault whatever the status (cmd's 9009 when npm.cmd can't be found included).
  if (r.signal) throw new Fault(`npm audit was stopped by ${r.signal} before it finished${stderr}${out ? `; it printed ${out.slice(0, 200)}` : ''}`)
  if (out === '') throw new Fault(`npm audit printed no report (exit ${r.status}${stderr})`)
  if (r.status !== 0 && r.status !== 1) throw new Fault(`npm audit exited ${r.status}, which it never does for a finished audit${stderr}; it printed ${out.slice(0, 200)}`)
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
      // readFileSync throws an Error (ENOENT, EACCES, EISDIR …).
      throw new Fault(`the list ${options.exceptions} could not be read (${/** @type {Error} */ (e).message})`)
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
    const unlisted = failing.filter((a) => !a.listed && !a.listedAs)
    const shipped = failing.filter((a) => a.listed)
    const raised = failing.filter((a) => a.listedAs)
    if (unlisted.length) {
      console.error(`Audit gate: ${unlisted.length} high or critical advisor${unlisted.length === 1 ? 'y is' : 'ies are'} not on the list:\n${unlisted.map(line).join('\n')}`)
      console.error('Upgrade past each one, or assess it in docs/04_TRD.md §2.7 and add it to the list; never lower the audit level.')
    }
    if (shipped.length) {
      const n = shipped.length === 1 ? 'y is' : 'ies are'
      console.error(`Audit gate: ${shipped.length} listed advisor${n} in the shipped dependencies, where the list excepts none:\n${shipped.map(line).join('\n')}`)
      console.error('Each was assessed as not shipped (docs/04_TRD.md §2.7); upgrade past it, or assess it again for the shipped app.')
    }
    if (raised.length) {
      const n = raised.length === 1 ? 'y is' : 'ies are'
      const lines = raised.map((a) => `${line(a)}  (listed as ${a.listedAs})`).join('\n')
      console.error(`Audit gate: ${raised.length} listed advisor${n} rated higher by npm than on the list, so excepted no longer:\n${lines}`)
      console.error('Upgrade past each one, or assess it again in docs/04_TRD.md §2.7 and give the list its new severity.')
    }
    if (failing.length) process.exit(1)
    console.log('Audit gate: no high or critical advisory outside the list.')
  } catch (e) {
    // Any error is a fault: one the script did not expect must not read as an unlisted advisory (1).
    const why = e instanceof Fault ? e.message : `an error it did not expect (${e instanceof Error ? (e.stack ?? e.message) : String(e)})`
    console.error(`Audit gate: can't decide, so it fails: ${why}`)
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
