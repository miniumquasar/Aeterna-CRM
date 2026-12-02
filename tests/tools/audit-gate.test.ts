/**
 * P1.10b (OD-122 (b)): the audit gate, scripts/audit-gate.mjs.
 *
 * docs/04_TRD.md §2.7: both audit steps stay at high, and the gate fails on any high or critical
 * advisory whose GHSA id is not on docs/audit-exceptions.json for the package npm reports it on.
 * The decision is tried on made-up reports shaped like npm 10's `npm audit --json` (copied from a
 * real run on 2 Dec 2026; the packages and ids are invented), and the command is run against a
 * stand-in `npm` that prints such a report, so its exit status is tried too: 0 passes, 1 fails,
 * 2 is a fault, and a fault never passes.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  decide,
  Fault,
  ghsaId,
  parseArgs,
  parseExceptions,
  readAdvisories
  // @ts-expect-error — a plain .mjs script, used here for its decision
} from '../../scripts/audit-gate.mjs'

const ROOT = resolve(__dirname, '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'audit-gate.mjs')

type Severity = 'info' | 'low' | 'moderate' | 'high' | 'critical'
type Via = string | Record<string, unknown>

let source = 9_000_000
/** One advisory as npm prints it in a vulnerability's `via`. */
function advisory(pkg: string, id: string, severity: Severity, title = `${pkg}: a made-up flaw`): Record<string, unknown> {
  source += 1
  return {
    source,
    name: pkg,
    dependency: pkg,
    title,
    url: `https://github.com/advisories/${id}`,
    severity,
    cwe: ['CWE-22'],
    cvss: { score: 0, vectorString: null },
    range: '<9.0.0'
  }
}

/** One vulnerable package as npm prints it under `vulnerabilities`. */
function vulnerability(pkg: string, severity: Severity, via: Via[]): Record<string, unknown> {
  return { name: pkg, severity, isDirect: false, via, effects: [], range: '<9.0.0', nodes: [`node_modules/${pkg}`], fixAvailable: true }
}

/** A whole report, with npm's metadata block. */
function report(...vulnerabilities: Record<string, unknown>[]): Record<string, unknown> {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: vulnerabilities.length }
  for (const v of vulnerabilities) counts[v.severity as Severity] += 1
  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(vulnerabilities.map((v) => [v.name, v])),
    metadata: {
      vulnerabilities: counts,
      dependencies: { prod: 4, dev: 900, optional: 30, peer: 0, peerOptional: 0, total: 933 }
    }
  }
}

/** A list entry as docs/audit-exceptions.json holds it. */
function listed(pkg: string, id: string, severity: Severity = 'high'): Record<string, string> {
  return { id, package: pkg, severity, title: 'made up', assessed: '2026-12-02', why: 'a reason', clears: 'a release' }
}

const ids = (advisories: { id: string }[]): string[] => advisories.map((a) => a.id)

describe('the decision', () => {
  it('fails on an unlisted high advisory, with its package, severity, GHSA id and title', () => {
    const r = report(vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high', 'unpacker: links escape the folder')]))
    const { failing, excepted } = decide(r, [])
    expect(failing).toEqual([{ package: 'unpacker', severity: 'high', id: 'GHSA-aa11-bb22-cc33', title: 'unpacker: links escape the folder' }])
    expect(excepted).toEqual([])
  })

  it('fails on an unlisted critical advisory', () => {
    const r = report(vulnerability('spawner', 'critical', [advisory('spawner', 'GHSA-dd44-ee55-ff66', 'critical')]))
    expect(ids(decide(r, []).failing)).toEqual(['GHSA-dd44-ee55-ff66'])
  })

  it('passes a listed high advisory, as excepted, and still fails on a new one beside it', () => {
    const r = report(
      vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), advisory('unpacker', 'GHSA-gg77-hh88-jj99', 'high')])
    )
    const { failing, excepted } = decide(r, [listed('unpacker', 'GHSA-aa11-bb22-cc33')])
    expect(ids(excepted)).toEqual(['GHSA-aa11-bb22-cc33'])
    expect(ids(failing)).toEqual(['GHSA-gg77-hh88-jj99'])
    expect(decide(report(vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high')])), [listed('unpacker', 'GHSA-aa11-bb22-cc33')]).failing).toEqual([])
  })

  it('fails on a listed id when npm reports it on another package', () => {
    const r = report(vulnerability('packer', 'high', [advisory('packer', 'GHSA-aa11-bb22-cc33', 'high')]))
    const { failing, excepted } = decide(r, [listed('unpacker', 'GHSA-aa11-bb22-cc33')])
    expect(failing).toEqual([expect.objectContaining({ package: 'packer', id: 'GHSA-aa11-bb22-cc33' })])
    expect(excepted).toEqual([])
  })

  it('never fails on a moderate, low or info advisory', () => {
    const r = report(
      vulnerability('globber', 'moderate', [advisory('globber', 'GHSA-kk11-mm22-nn33', 'moderate')]),
      vulnerability('ider', 'low', [advisory('ider', 'GHSA-pp44-qq55-rr66', 'low'), advisory('ider', 'GHSA-ss77-tt88-vv99', 'info')])
    )
    const { failing, ignored } = decide(r, [])
    expect(failing).toEqual([])
    expect(ids(ignored)).toEqual(['GHSA-kk11-mm22-nn33', 'GHSA-pp44-qq55-rr66', 'GHSA-ss77-tt88-vv99'])
  })

  it('adds nothing for a string in via: it names a package whose own advisories are read once', () => {
    const r = report(
      vulnerability('builder', 'high', ['unpacker', 'globber']),
      vulnerability('installer', 'high', ['builder']),
      vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high')]),
      vulnerability('globber', 'moderate', [advisory('globber', 'GHSA-kk11-mm22-nn33', 'moderate')])
    )
    expect(readAdvisories(r).map((a: { package: string; id: string }) => `${a.package} ${a.id}`)).toEqual([
      'unpacker GHSA-aa11-bb22-cc33',
      'globber GHSA-kk11-mm22-nn33'
    ])
    const { failing, excepted } = decide(r, [listed('unpacker', 'GHSA-aa11-bb22-cc33')])
    expect(failing).toEqual([])
    expect(ids(excepted)).toEqual(['GHSA-aa11-bb22-cc33'])
  })

  it('names a listed advisory npm no longer reports, without failing', () => {
    const r = report(vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high')]))
    const { failing, unreported } = decide(r, [listed('unpacker', 'GHSA-aa11-bb22-cc33'), listed('unpacker', 'GHSA-gg77-hh88-jj99')])
    expect(failing).toEqual([])
    expect(ids(unreported)).toEqual(['GHSA-gg77-hh88-jj99'])
    expect(decide(report(), [listed('unpacker', 'GHSA-aa11-bb22-cc33')])).toEqual({
      failing: [],
      excepted: [],
      unreported: [listed('unpacker', 'GHSA-aa11-bb22-cc33')],
      ignored: []
    })
  })

  it("reads the GHSA id from the advisory's url, and fails a high one whose url has none", () => {
    expect(ghsaId('https://github.com/advisories/GHSA-aa11-bb22-cc33')).toBe('GHSA-aa11-bb22-cc33')
    expect(ghsaId('https://www.npmjs.com/advisories/1234')).toBeNull()
    const odd = { ...advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), url: 'https://www.npmjs.com/advisories/1234' }
    const { failing } = decide(report(vulnerability('unpacker', 'high', [odd])), [listed('unpacker', 'GHSA-aa11-bb22-cc33')])
    expect(failing).toEqual([expect.objectContaining({ package: 'unpacker', id: 'no GHSA id (https://www.npmjs.com/advisories/1234)' })])
  })
})

describe('the shipped dependencies (--omit=dev)', () => {
  it('excepts nothing there: a listed high advisory fails, marked as listed, and a listed moderate one is ignored', () => {
    const r = report(
      vulnerability('runtime-unzipper', 'high', ['unpacker']),
      vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), advisory('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate')])
    )
    const list = [listed('unpacker', 'GHSA-aa11-bb22-cc33'), listed('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate')]
    const shipped = decide(r, list, { omitDev: true })
    expect(shipped.failing).toEqual([expect.objectContaining({ package: 'unpacker', id: 'GHSA-aa11-bb22-cc33', listed: true })])
    expect(shipped.excepted).toEqual([])
    expect(ids(shipped.ignored)).toEqual(['GHSA-gg77-hh88-jj99'])
    expect(shipped.unreported).toEqual([])
    const whole = decide(r, list)
    expect(whole.failing).toEqual([])
    expect(ids(whole.excepted)).toEqual(['GHSA-aa11-bb22-cc33', 'GHSA-gg77-hh88-jj99'])
  })
})

describe('a fault never passes', () => {
  it("is npm's error report with no network", () => {
    const offline = {
      message: 'request to https://registry.npmjs.org/-/npm/v1/security/audits/quick failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org',
      error: { summary: '', detail: '' }
    }
    expect(() => decide(offline, [])).toThrow(Fault)
    expect(() => decide(offline, [])).toThrow(/reported an error: request to .* ENOTFOUND/)
  })

  it("is npm's error report with no lockfile", () => {
    const noLock = {
      error: {
        code: 'ENOLOCK',
        summary: 'This command requires an existing lockfile.',
        detail: 'Try creating one first with: npm i --package-lock-only\nOriginal error: loadVirtual requires existing shrinkwrap file'
      }
    }
    expect(() => decide(noLock, [])).toThrow(/reported an error: ENOLOCK; This command requires an existing lockfile/)
  })

  it('is a report of a shape the gate does not know', () => {
    expect(() => decide(null, [])).toThrow(Fault)
    expect(() => decide([], [])).toThrow(Fault)
    expect(() => decide({ auditReportVersion: 2, metadata: {} }, [])).toThrow(/does not know/)
    expect(() => decide({ auditReportVersion: 1, advisories: {}, vulnerabilities: {} }, [])).toThrow(/does not know/)
    expect(() => decide(report({ name: 'unpacker', severity: 'high' }), [])).toThrow(/no "via" list/)
    expect(() => decide(report(vulnerability('builder', 'high', ['unpacker'])), [])).toThrow(/names unpacker, which the report does not list/)
    const unknown = { ...advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), severity: 'severe' }
    expect(() => decide(report(vulnerability('unpacker', 'high', [unknown])), [])).toThrow(/no known severity/)
  })

  it('is a list entry without an id or a package, or a list that is not one', () => {
    const list = (...advisories: unknown[]): string => JSON.stringify({ about: 'made up', advisories })
    expect(parseExceptions(list(listed('unpacker', 'GHSA-aa11-bb22-cc33')))).toEqual([listed('unpacker', 'GHSA-aa11-bb22-cc33')])
    const { id: _id, ...noId } = listed('unpacker', 'GHSA-aa11-bb22-cc33')
    expect(() => parseExceptions(list(listed('unpacker', 'GHSA-aa11-bb22-cc33'), noId))).toThrow(/entry 2 has no GHSA id and package/)
    const { package: _package, ...noPackage } = listed('unpacker', 'GHSA-aa11-bb22-cc33')
    expect(() => parseExceptions(list(noPackage))).toThrow(/entry 1 has no GHSA id and package/)
    expect(() => parseExceptions(list(listed('unpacker', 'CVE-2026-0001')))).toThrow(Fault)
    expect(() => parseExceptions(list(listed('', 'GHSA-aa11-bb22-cc33')))).toThrow(Fault)
    expect(() => parseExceptions(list('GHSA-aa11-bb22-cc33'))).toThrow(Fault)
    expect(() => parseExceptions('{"advisories": [')).toThrow(/not JSON/)
    expect(() => parseExceptions('[]')).toThrow(/no "advisories" array/)
  })

  it('is an argument the gate does not take', () => {
    expect(parseArgs([])).toEqual({ omitDev: false, exceptions: 'docs/audit-exceptions.json' })
    expect(parseArgs(['--omit=dev', '--exceptions', 'other.json'])).toEqual({ omitDev: true, exceptions: 'other.json' })
    expect(parseArgs(['--exceptions=other.json'])).toEqual({ omitDev: false, exceptions: 'other.json' })
    expect(() => parseArgs(['--audit-level=critical'])).toThrow(/unknown argument --audit-level=critical/)
    expect(() => parseArgs(['--exceptions'])).toThrow(Fault)
    expect(() => parseArgs(['--omit=optional'])).toThrow(Fault)
  })
})

describe('the list in the repository', () => {
  it('reads, and gives every entry its package, severity, title, date, reason and what clears it', () => {
    const entries: Record<string, unknown>[] = parseExceptions(readFileSync(join(ROOT, 'docs', 'audit-exceptions.json'), 'utf8'))
    expect(entries.length).toBeGreaterThan(0)
    expect(new Set(entries.map((e) => `${e.package} ${e.id}`)).size).toBe(entries.length)
    for (const e of entries) {
      expect(['info', 'low', 'moderate', 'high', 'critical']).toContain(e.severity)
      for (const field of ['title', 'why', 'clears']) expect(String(e[field] ?? '').trim(), `${e.id} ${field}`).not.toBe('')
      expect(e.assessed, `${e.id} assessed`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })
})

describe('the command', () => {
  const made: string[] = []
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  /**
   * A folder holding a stand-in npm that prints `whole` for `npm audit --json`, `omit` for
   * `npm audit --json --omit=dev`, and exits 1 as npm audit does when it finds anything. It writes
   * the arguments of each call it gets, one line each, to args.log beside it.
   */
  function standIn(whole: unknown, omit: unknown = whole): string {
    const dir = mkdtempSync(join(tmpdir(), 'audit-gate-'))
    made.push(dir)
    writeFileSync(join(dir, 'whole.json'), JSON.stringify(whole, null, 2))
    writeFileSync(join(dir, 'omit.json'), JSON.stringify(omit, null, 2))
    const sh = [
      '#!/bin/sh',
      'printf \'%s\\n\' "$*" >> "$(dirname "$0")/args.log"',
      'case " $* " in *" --omit=dev "*) cat "$(dirname "$0")/omit.json" ;; *) cat "$(dirname "$0")/whole.json" ;; esac',
      'exit 1',
      ''
    ].join('\n')
    writeFileSync(join(dir, 'npm'), sh)
    chmodSync(join(dir, 'npm'), 0o755)
    const cmd = [
      '@echo off',
      'echo %*>>"%~dp0args.log"',
      'echo %*| findstr /c:"--omit=dev" >nul',
      'if errorlevel 1 (type "%~dp0whole.json") else (type "%~dp0omit.json")',
      'exit /b 1',
      ''
    ].join('\r\n')
    writeFileSync(join(dir, 'npm.cmd'), cmd)
    return dir
  }

  function listFile(...advisories: unknown[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'audit-gate-list-'))
    made.push(dir)
    const file = join(dir, 'list.json')
    writeFileSync(file, JSON.stringify({ about: 'made up', advisories }))
    return file
  }

  /** Runs the gate with `bin` first on the PATH (or alone on it, with `only`); `script` is the path it is run by, `extra` more environment. */
  function gate(bin: string, args: string[], only = false, script = SCRIPT, extra: Record<string, string> = {}): { status: number | null; out: string } {
    const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
    const env = { ...process.env, ...extra, ELECTRON_RUN_AS_NODE: '1', [key]: only ? bin : `${bin}${delimiter}${process.env[key] ?? ''}` }
    const r = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8', env })
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  }

  const tarLike = report(
    vulnerability('builder', 'moderate', ['unpacker']),
    vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), advisory('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate')])
  )
  const shipped = report(vulnerability('ider', 'moderate', [advisory('ider', 'GHSA-pp44-qq55-rr66', 'moderate')]))

  it('exits 0 when every high or critical advisory is listed, printing the excepted ones', () => {
    const list = listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'), listed('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate'))
    const { status, out } = gate(standIn(tarLike), ['--exceptions', list])
    expect(out).toMatch(/Excepted, assessed in docs\/04_TRD\.md §2\.7 \(2\):\n {2}unpacker {2}high {2}GHSA-aa11-bb22-cc33/)
    expect(out).toMatch(/no high or critical advisory outside the list/)
    expect(status).toBe(0)
  }, 30_000)

  it('exits 1 and names a high advisory taken off the list', () => {
    const list = listFile(listed('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate'))
    const { status, out } = gate(standIn(tarLike), [`--exceptions=${list}`])
    expect(out).toMatch(/1 high or critical advisory is not on the list:\n {2}unpacker {2}high {2}GHSA-aa11-bb22-cc33 {2}unpacker: a made-up flaw/)
    expect(status).toBe(1)
  }, 30_000)

  it('passes --omit=dev through to npm audit, and there names no listed advisory as one to lose', () => {
    const list = listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'))
    const omit = gate(standIn(report(vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-zz99-yy88-xx77', 'high')])), shipped), ['--omit=dev', '--exceptions', list])
    expect(omit.out).toMatch(/the shipped dependencies \(npm audit --omit=dev\)/)
    expect(omit.out).toMatch(/1 listed advisory is not in this report; the whole-tree run says which the list can lose/)
    expect(omit.status).toBe(0)
    const whole = gate(standIn(report(), shipped), ['--exceptions', list])
    expect(whole.out).toMatch(/npm no longer reports them; the list can lose them \(1\):\n {2}unpacker {2}high {2}GHSA-aa11-bb22-cc33/)
    expect(whole.status).toBe(0)
  }, 30_000)

  it('exits 2 when the list cannot be read or holds an entry without an id', () => {
    const missing = gate(standIn(report()), ['--exceptions', join(tmpdir(), 'no-such-audit-list.json')])
    expect(missing.out).toMatch(/can't decide, so it fails: the list .* could not be read/)
    expect(missing.status).toBe(2)
    const { id: _id, ...noId } = listed('unpacker', 'GHSA-aa11-bb22-cc33')
    const bad = gate(standIn(report()), ['--exceptions', listFile(noId)])
    expect(bad.out).toMatch(/entry 1 has no GHSA id and package/)
    expect(bad.status).toBe(2)
  }, 30_000)

  it('exits 2 when npm reports an error, prints no report, or cannot be found', () => {
    const list = listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'))
    const offline = gate(standIn({ message: 'request to https://registry.npmjs.org failed, reason: ENOTFOUND', error: { summary: '', detail: '' } }), ['--exceptions', list])
    expect(offline.out).toMatch(/npm audit reported an error: request to .* ENOTFOUND/)
    expect(offline.status).toBe(2)
    const empty = standIn(report())
    writeFileSync(join(empty, 'whole.json'), '')
    const silent = gate(empty, ['--exceptions', list])
    expect(silent.out).toMatch(/npm audit printed no report/)
    expect(silent.status).toBe(2)
    const noNpm = mkdtempSync(join(tmpdir(), 'audit-gate-empty-'))
    made.push(noNpm)
    const nowhere = gate(noNpm, ['--exceptions', list], true)
    expect(nowhere.out).toMatch(/can't decide, so it fails: npm audit (could not run|printed no report)/)
    expect(nowhere.status).toBe(2)
  }, 30_000)

  it('exits 1 with --omit=dev on a listed advisory npm reports in the shipped dependencies, saying it was assessed as not shipped', () => {
    const list = listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'), listed('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate'))
    const shippedTar = report(
      vulnerability('runtime-unzipper', 'high', ['unpacker']),
      vulnerability('unpacker', 'high', [advisory('unpacker', 'GHSA-aa11-bb22-cc33', 'high'), advisory('unpacker', 'GHSA-gg77-hh88-jj99', 'moderate')])
    )
    const { status, out } = gate(standIn(report(), shippedTar), ['--omit=dev', '--exceptions', list])
    expect(out).toMatch(/1 listed advisory is in the shipped dependencies, where the list excepts none:\n {2}unpacker {2}high {2}GHSA-aa11-bb22-cc33/)
    expect(out).not.toMatch(/Excepted/)
    expect(status).toBe(1)
  }, 30_000)

  it("names each run's scope to npm, so NODE_ENV=production or an omit setting can't shrink the whole-tree run", () => {
    const bin = standIn(report())
    const list = listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'))
    const production = { NODE_ENV: 'production', npm_config_omit: 'dev' }
    expect(gate(bin, ['--exceptions', list], false, SCRIPT, production).status).toBe(0)
    expect(gate(bin, ['--omit=dev', '--exceptions', list], false, SCRIPT, production).status).toBe(0)
    const calls = readFileSync(join(bin, 'args.log'), 'utf8').trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/))
    expect(calls).toHaveLength(2)
    const [whole, shipped] = calls
    expect(whole).toEqual(expect.arrayContaining(['audit', '--json', '--include=dev', '--include=optional', '--include=peer']))
    expect(whole.filter((a) => a.startsWith('--omit'))).toEqual([])
    expect(shipped).toEqual(expect.arrayContaining(['audit', '--json', '--omit=dev', '--include=optional', '--include=peer']))
    expect(shipped).not.toContain('--include=dev')
  }, 30_000)

  it('decides when run through a symlinked folder (a junction on Windows), never exiting 0 without a word', () => {
    const dir = mkdtempSync(join(tmpdir(), 'audit-gate-link-'))
    made.push(dir)
    const link = join(dir, 'scripts')
    symlinkSync(join(ROOT, 'scripts'), link, 'junction')
    const linked = join(link, 'audit-gate.mjs')
    const unlisted = report(vulnerability('spawner', 'critical', [advisory('spawner', 'GHSA-dd44-ee55-ff66', 'critical')]))
    const failing = gate(standIn(unlisted), ['--exceptions', listFile(listed('unpacker', 'GHSA-aa11-bb22-cc33'))], false, linked)
    expect(failing.out).toMatch(/1 high or critical advisory is not on the list:\n {2}spawner {2}critical {2}GHSA-dd44-ee55-ff66/)
    expect(failing.status).toBe(1)
    const fault = gate(standIn(report()), ['--audit-level=low'], false, linked)
    expect(fault.out).toMatch(/can't decide, so it fails: unknown argument --audit-level=low/)
    expect(fault.status).toBe(2)
  }, 30_000)
})
